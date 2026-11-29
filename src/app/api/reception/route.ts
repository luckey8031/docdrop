import crypto from "node:crypto";
import { z } from "zod";
import { resolveClinicId, withClinicContext } from "../../../lib/db.ts";
import { sanitizePhone } from "../../../lib/dataQuality.ts";
import { appendAuditChain, evaluateTriage } from "../../../lib/engines.ts";
import {
  normalizeLanguage,
  parseReceptionUtterance,
} from "../../../lib/parser.ts";

export const dynamic = "force-dynamic";

const receptionBodySchema = z.object({
  clinicId: z.string().optional(),
  utterance: z.string().trim().min(1, "utterance is required"),
  channel: z.enum(["qr_web", "senior_callback"]).optional(),
  language: z.string().optional(),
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
  const parsed = await parseReceptionUtterance(utterance);

  const explicitLanguageProvided =
    Boolean(validated.data.language?.trim()) ||
    EXPLICIT_LANG_CUE_RE.test(utterance);

  const preferredLang = String(
    validated.data.language?.trim()
      ? normalizeLanguage(validated.data.language, utterance)
      : parsed.preferred_lang
  ).slice(0, 32);

  const initialPhone = sanitizePhone(parsed.phone);

  try {
    const result = await withClinicContext(clinicId, async (client) => {
      const clinicRes = await client.query(
        `SELECT * FROM clinics WHERE id = $1`,
        [clinicId]
      );
      if (clinicRes.rows.length === 0) {
        return null;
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
          .toLowerCase() !== parsed.full_name.trim().toLowerCase()
      ) {
        const sameNameRes = await client.query(
          `SELECT * FROM patients
           WHERE clinic_id = $1 AND LOWER(full_name) = LOWER($2) AND phone LIKE '99999%'
           LIMIT 1`,
          [clinicId, parsed.full_name.trim()]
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
            parsed.full_name,
            parsed.age,
            parsed.gender,
            preferredLang,
          ]
        );
        patientRow = insertedPatient.rows[0];
      }

      const patientId = String(patientRow.id);
      const patientAge = Number(patientRow.age ?? parsed.age);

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

      const tokenRes = await client.query(
        `SELECT COALESCE(MAX(token_number), 0) + 1 AS next_token
         FROM encounters
         WHERE clinic_id = $1 AND created_at::date = CURRENT_DATE`,
        [clinicId]
      );
      const tokenNumber = Number(tokenRes.rows[0]?.next_token ?? 1);

      const triage = evaluateTriage(parsed.chief_complaint, {}, {}, patientAge);

      const encRes = await client.query(
        `INSERT INTO encounters (
           clinic_id, patient_id, department, token_number, channel,
           triage_priority, triage_reasons, status, chief_complaint
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, 'queued', $8)
         RETURNING *`,
        [
          clinicId,
          patientId,
          parsed.department,
          tokenNumber,
          channel,
          triage.priority,
          JSON.stringify(triage.reasons),
          parsed.chief_complaint,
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
    return Response.json({ ok: false, error: message }, { status: 500 });
  }
}
