import crypto from "node:crypto";
import { z } from "zod";
import { resolveClinicId, withClinicContext } from "../../../lib/db.ts";
import {
  issueQueueToken,
  upsertUnifiedSummary,
} from "../../../lib/clinicStore.ts";
import { sanitizePhone } from "../../../lib/dataQuality.ts";
import { appendAuditChain, evaluateTriage } from "../../../lib/engines.ts";
import {
  normalizeLanguage,
  parseReceptionUtterance,
} from "../../../lib/parser.ts";

export const dynamic = "force-dynamic";

const receptionDraftSchema = z
  .object({
    full_name: z.string().trim().min(1).optional(),
    age: z.number().min(0).max(120).nullable().optional(),
    age_unit: z.enum(["years", "months", "weeks", "days"]).nullable().optional(),
    gender: z.enum(["Male", "Female", "Other", ""]).nullable().optional(),
    phone: z.string().trim().optional(),
    preferred_language: z.string().trim().nullable().optional(),
    reason_for_visit: z.string().trim().optional(),
    transcript: z.string().optional(),
  })
  .optional();

const receptionBodySchema = z.object({
  clinicId: z.string().optional(),
  utterance: z.string().trim().min(1, "utterance is required"),
  channel: z.enum(["qr_web", "senior_callback"]).optional(),
  language: z.string().optional(),
  idempotencyKey: z.string().trim().min(4).max(128).optional(),
  draft: receptionDraftSchema,
});

const EXPLICIT_LANG_CUE_RE =
  /(?:\b(?:auto|detect|hinglish|hindi|tamil|kannada|marathi|bengali|bangla|english|telugu|malayalam|gujarati|punjabi|panjabi|odia|oriya|assamese|urdu|nepali|sanskrit|konkani|spanish|french|german|portuguese|arabic|chinese|mandarin|japanese|korean|russian|italian|swahili|indonesian|vietnamese|thai|turkish|dutch|persian|farsi|hebrew|ukrainian)\b|\b[a-z]{2,3}(?:-[A-Z][a-z]{3})?-(?:[A-Z]{2}|\d{3})\b|[^\x00-\x7F])/i;

function normalizePatientRow(row: Record<string, unknown>): Record<string, unknown> {
  return {
    ...row,
    age: Number(row.age ?? 0),
    weight_kg:
      row.weight_kg !== null && row.weight_kg !== undefined
        ? Number(row.weight_kg)
        : null,
  };
}

export async function POST(req: Request): Promise<Response> {
  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return Response.json(
      { ok: false, error: "Invalid JSON request body" },
      { status: 400 }
    );
  }

  const validated = receptionBodySchema.safeParse(rawBody);
  if (!validated.success) {
    return Response.json(
      {
        ok: false,
        error:
          validated.error.issues[0]?.message ||
          "Invalid reception request payload",
      },
      { status: 400 }
    );
  }

  let clinicId: string;
  try {
    clinicId = resolveClinicId(validated.data.clinicId);
  } catch {
    return Response.json(
      { ok: false, error: "Invalid clinicId UUID" },
      { status: 400 }
    );
  }

  const channel = validated.data.channel ?? "qr_web";
  const utterance = validated.data.utterance;
  const idempotencyKey = validated.data.idempotencyKey;
  const draft = validated.data.draft;
  const parsed = await parseReceptionUtterance(utterance);

  const effectiveFullName = draft?.full_name?.trim() || parsed.full_name;
  const effectiveAge =
    draft?.age !== undefined && draft?.age !== null
      ? Math.max(0, Math.min(120, Math.round(draft.age)))
      : parsed.age;
  const effectiveAgeUnit = draft?.age_unit ?? "years";
  const effectiveGender =
    draft?.gender && draft.gender.trim()
      ? draft.gender
      : draft
      ? "Unspecified"
      : parsed.gender;
  const effectiveComplaint =
    draft?.reason_for_visit?.trim() || parsed.chief_complaint;

  const explicitLanguageProvided =
    Boolean(draft?.preferred_language?.trim()) ||
    Boolean(validated.data.language?.trim()) ||
    EXPLICIT_LANG_CUE_RE.test(utterance);

  const preferredLang = String(
    draft?.preferred_language?.trim()
      ? normalizeLanguage(draft.preferred_language, utterance)
      : validated.data.language?.trim()
      ? normalizeLanguage(validated.data.language, utterance)
      : parsed.preferred_lang
  ).slice(0, 32);

  const initialPhone = sanitizePhone(draft?.phone || parsed.phone);

  try {
    const result = await withClinicContext(clinicId, async (client) => {
      const clinicRes = await client.query(
        `SELECT * FROM clinics WHERE id = $1`,
        [clinicId]
      );
      if (clinicRes.rows.length === 0) {
        return null;
      }

      // Idempotency check: a retry or repeated confirmation with the same key returns the existing visit
      if (idempotencyKey) {
        const existingEncRes = await client.query(
          `SELECT * FROM encounters
           WHERE clinic_id = $1 AND intake_json->>'idempotency_key' = $2
           LIMIT 1`,
          [clinicId, idempotencyKey]
        );
        if (existingEncRes.rows.length > 0) {
          const existingEnc = {
            ...existingEncRes.rows[0],
            token_number: Number(existingEncRes.rows[0].token_number),
          };
          const existingPatRes = await client.query(
            `SELECT * FROM patients WHERE clinic_id = $1 AND id = $2 LIMIT 1`,
            [clinicId, existingEnc.patient_id]
          );
          const existingPat = existingPatRes.rows[0] ?? {};
          return {
            encounter: existingEnc,
            patient: normalizePatientRow(existingPat),
            isReturning: false,
            idempotentReplay: true,
            longitudinalSummary: {
              visitCount: 0,
              lastVisitAt: null,
              lastComplaint: null,
              lastVitals: null,
              lastNotes: null,
              lastRx: [],
              lastLabs: [],
              allergies: [],
              chronicConditions: [],
              regularMeds: [],
              vaccinationNotes: null,
              priorVisits: [],
            },
            triage: {
              priority: String(existingEnc.triage_priority || "normal"),
              reasons: Array.isArray(existingEnc.triage_reasons)
                ? existingEnc.triage_reasons
                : [],
            },
          };
        }
      }

      let phone = initialPhone;
      const existingByPhoneRes = await client.query(
        `SELECT * FROM patients WHERE clinic_id = $1 AND phone = $2`,
        [clinicId, phone]
      );

      let existingPatient = existingByPhoneRes.rows[0];

      // Prevent "9999900000" fallback phone collisions between distinct no-phone patients
      if (
        phone === "9999900000" &&
        existingPatient &&
        String(existingPatient.full_name || "")
          .trim()
          .toLowerCase() !== effectiveFullName.trim().toLowerCase()
      ) {
        const sameNameRes = await client.query(
          `SELECT * FROM patients
           WHERE clinic_id = $1 AND LOWER(full_name) = LOWER($2) AND phone LIKE '99999%'
           LIMIT 1`,
          [clinicId, effectiveFullName.trim()]
        );

        if (sameNameRes.rows.length > 0) {
          existingPatient = sameNameRes.rows[0];
          phone = String(existingPatient.phone);
        } else {
          existingPatient = undefined;
          for (let attempt = 0; attempt < 20; attempt += 1) {
            const candidate = `99999${String(crypto.randomInt(10000, 99999))}`;
            const check = await client.query(
              `SELECT 1 FROM patients WHERE clinic_id = $1 AND phone = $2`,
              [clinicId, candidate]
            );
            if (check.rows.length === 0) {
              phone = candidate;
              break;
            }
          }
        }
      }

      let patientRow: Record<string, unknown>;
      let isReturning = false;

      if (existingPatient) {
        isReturning = true;
        const resolvedLang = explicitLanguageProvided
          ? preferredLang
          : String(existingPatient.preferred_lang || preferredLang).slice(0, 32);

        if (resolvedLang !== existingPatient.preferred_lang) {
          const updated = await client.query(
            `UPDATE patients SET preferred_lang = $1 WHERE id = $2 AND clinic_id = $3 RETURNING *`,
            [resolvedLang, existingPatient.id, clinicId]
          );
          patientRow = updated.rows[0] ?? existingPatient;
        } else {
          patientRow = existingPatient;
        }
      } else {
        const insertedPatient = await client.query(
          `INSERT INTO patients (
             clinic_id, phone, full_name, age, gender, preferred_lang
           )
           VALUES ($1, $2, $3, $4, $5, $6)
           RETURNING *`,
          [
            clinicId,
            phone,
            effectiveFullName,
            effectiveAge,
            effectiveGender.slice(0, 10),
            preferredLang,
          ]
        );
        patientRow = insertedPatient.rows[0];
      }

      const patientId = String(patientRow.id);
      const patientAge = Number(patientRow.age ?? effectiveAge);

      const priorVisitsRes = await client.query(
        `SELECT id, token_number, chief_complaint, vitals_json, clinical_notes,
                prescription_json, lab_tests_json, created_at, finalized_at
         FROM encounters
         WHERE clinic_id = $1 AND patient_id = $2 AND status = 'completed'
         ORDER BY created_at DESC
         LIMIT 5`,
        [clinicId, patientId]
      );

      const priorVisits = priorVisitsRes.rows;
      const latestVisit = priorVisits[0];

      const longitudinalSummary = {
        visitCount: priorVisits.length,
        lastVisitAt: latestVisit?.finalized_at ?? latestVisit?.created_at ?? null,
        lastComplaint: latestVisit?.chief_complaint ?? null,
        lastVitals: latestVisit?.vitals_json ?? null,
        lastNotes: latestVisit?.clinical_notes ?? null,
        lastRx: latestVisit?.prescription_json ?? [],
        lastLabs: latestVisit?.lab_tests_json ?? [],
        allergies: Array.isArray(patientRow.allergies) ? patientRow.allergies : [],
        chronicConditions: Array.isArray(patientRow.chronic_conditions)
          ? patientRow.chronic_conditions
          : [],
        regularMeds: Array.isArray(patientRow.regular_meds)
          ? patientRow.regular_meds
          : [],
        vaccinationNotes: patientRow.vaccination_notes ?? null,
        priorVisits,
      };

      await client.query(`SELECT pg_advisory_xact_lock(hashtext($1::text))`, [
        `token:${clinicId}`,
      ]);

      const tokenRes = await client.query(
        `SELECT COALESCE(MAX(token_number), 0) + 1 AS next_token
         FROM encounters
         WHERE clinic_id = $1 AND created_at::date = CURRENT_DATE`,
        [clinicId]
      );
      const tokenNumber = Number(tokenRes.rows[0]?.next_token ?? 1);

      const triage = evaluateTriage(effectiveComplaint, {}, {}, patientAge);

      const initialIntakeJson: Record<string, unknown> = {
        ...(idempotencyKey ? { idempotency_key: idempotencyKey } : {}),
        ...(draft
          ? {
              reception_draft: {
                age_unit: effectiveAgeUnit,
                explicit_gender: draft.gender || null,
                explicit_preferred_language: draft.preferred_language || null,
                transcript: draft.transcript || null,
              },
            }
          : {}),
      };

      const encRes = await client.query(
        `INSERT INTO encounters (
           clinic_id, patient_id, department, token_number, channel,
           triage_priority, triage_reasons, status, chief_complaint, intake_json
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, 'queued', $8, $9::jsonb)
         RETURNING *`,
        [
          clinicId,
          patientId,
          parsed.department,
          tokenNumber,
          channel,
          triage.priority,
          JSON.stringify(triage.reasons),
          effectiveComplaint,
          JSON.stringify(initialIntakeJson),
        ]
      );

      const encounter = {
        ...encRes.rows[0],
        token_number: Number(encRes.rows[0].token_number),
      };

      await client.query(
        `UPDATE clinics
         SET monthly_voice_intakes = monthly_voice_intakes + 1
         WHERE id = $1`,
        [clinicId]
      );

      await appendAuditChain(
        client,
        clinicId,
        "receptionist",
        "ENCOUNTER_REGISTERED",
        String(encounter.id),
        {
          patientId,
          tokenNumber,
          channel,
          isReturning,
          triagePriority: triage.priority,
          preferredLang: patientRow.preferred_lang,
        }
      );

      return {
        encounter,
        patient: normalizePatientRow(patientRow),
        isReturning,
        longitudinalSummary,
        triage,
      };
    });

    if (!result) {
      return Response.json(
        { ok: false, error: "Clinic not found" },
        { status: 404 }
      );
    }

    return Response.json(
      {
        ok: true,
        ...result,
        mode: parsed.mode,
        ...(parsed.keyNotice ? { keyNotice: parsed.keyNotice } : {}),
      },
      { status: 200 }
    );
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to register patient";
    if (
      process.env.VERCEL === "1" ||
      /ECONNREFUSED|ENOTFOUND|Connection terminated/i.test(message)
    ) {
      const fallbackPhone = initialPhone || "9999999999";
      const { token } = issueQueueToken({
        patient_name: effectiveFullName,
        phone: fallbackPhone,
        doctor_name: "Duty Doctor",
        source: "walk_in",
        notes: effectiveComplaint,
      });
      const encId = crypto.randomUUID();
      const patId = crypto.randomUUID();
      upsertUnifiedSummary({
        id: encId,
        call_summary_id: encId,
        booking_id: null,
        patient_name: effectiveFullName,
        patient_age: effectiveAge,
        detected_language: preferredLang || "en-IN",
        locked_language_label: preferredLang || "English",
        tts_voice: "en-IN-NeerjaNeural",
        chief_complaint: effectiveComplaint || "General outpatient visit",
        history_of_present_illness: `Registered at reception (Token #${token.token_number}): ${effectiveComplaint}`,
        symptoms: effectiveComplaint ? [effectiveComplaint] : [],
        red_flags: false,
        red_flag_details: [],
        medications_and_allergies: "Pending doctor review.",
        doctor_brief: `[Reception Token #${token.token_number}] ${effectiveFullName} (${effectiveAge}y ${effectiveGender}). Complaint: ${effectiveComplaint || "General checkup"}.`,
        transcript: [],
        status: "pending",
        created_at: new Date().toISOString(),
      });
      return Response.json(
        {
          ok: true,
          mode: "serverless",
          encounter: {
            id: encId,
            clinic_id: clinicId,
            patient_id: patId,
            token_number: token.token_number,
            status: "waiting",
            chief_complaint: effectiveComplaint,
            created_at: token.created_at,
          },
          patient: {
            id: patId,
            full_name: effectiveFullName,
            phone: fallbackPhone,
            age: effectiveAge,
            gender: effectiveGender,
            preferred_lang: preferredLang,
          },
          isReturning: false,
          longitudinalSummary: { visitCount: 0, priorVisits: [], allergies: [] },
          triage: { priority: "routine", reasons: [] },
        },
        { status: 200 }
      );
    }
    return Response.json({ ok: false, error: message }, { status: 500 });
  }
}
