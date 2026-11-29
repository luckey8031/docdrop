import { z } from "zod";
import { resolveClinicId, withClinicContext } from "../../../lib/db.ts";
import { appendAuditChain, evaluateTriage } from "../../../lib/engines.ts";
import {
  normalizeLanguage,
  normalizeWisprInput,
  parseIntakeTranscript,
} from "../../../lib/parser.ts";

export const dynamic = "force-dynamic";

const intakeBodySchema = z.object({
  clinicId: z.string().optional(),
  encounterId: z.string().uuid("encounterId must be a valid UUID"),
  language: z.string().optional().default("auto"),
  transcript: z.string().trim().min(1, "transcript is required"),
  confirm: z.boolean().optional().default(true),
});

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

  const validated = intakeBodySchema.safeParse(rawBody);
  if (!validated.success) {
    return Response.json(
      {
        ok: false,
        error:
          validated.error.issues[0]?.message ||
          "Invalid intake request payload",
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

  const { encounterId, language, transcript, confirm } = validated.data;
  const safeRequestedLang = String(
    normalizeLanguage(language, transcript)
  ).slice(0, 32);

  try {
    const result = await withClinicContext(clinicId, async (client) => {
      const encRes = await client.query(
        `SELECT * FROM encounters WHERE id = $1 AND clinic_id = $2 FOR UPDATE`,
        [encounterId, clinicId]
      );
      if (encRes.rows.length === 0) {
        return null;
      }
      const encounter = encRes.rows[0];

      const patRes = await client.query(
        `SELECT * FROM patients WHERE id = $1 AND clinic_id = $2`,
        [encounter.patient_id, clinicId]
      );
      if (patRes.rows.length === 0) {
        return null;
      }
      const patient = patRes.rows[0];

      const parsed = await parseIntakeTranscript(transcript, safeRequestedLang, {
        regular_meds: patient.regular_meds,
        allergies: patient.allergies,
        chronic_conditions: patient.chronic_conditions,
        vaccination_notes: patient.vaccination_notes,
      });

      const resolvedLang = String(
        normalizeLanguage(parsed.language, transcript)
      ).slice(0, 32);

      const intakeJson = {
        language: resolvedLang,
        transcript: normalizeWisprInput(transcript),
        symptoms: parsed.symptoms,
        duration: parsed.duration,
        med_adherence: parsed.med_adherence,
        red_flag_symptoms: parsed.red_flag_symptoms,
        summary_text: parsed.summary_text,
        guardrail_enforced: true as const,
        no_diagnosis_confirmed: true as const,
        confirmation_prompt: parsed.confirmation_prompt,
      };

      const triage = evaluateTriage(
        String(encounter.chief_complaint ?? ""),
        intakeJson,
        (encounter.vitals_json as Record<string, unknown>) ?? {},
        Number(patient.age ?? 0)
      );

      const nextStatus =
        confirm && encounter.status === "queued"
          ? "intake_confirmed"
          : String(encounter.status);

      const updatedEncRes = await client.query(
        `UPDATE encounters
         SET intake_json = $1::jsonb,
             intake_confirmed = $2,
             status = $3,
             triage_priority = $4,
             triage_reasons = $5::jsonb
         WHERE id = $6 AND clinic_id = $7
         RETURNING *`,
        [
          JSON.stringify(intakeJson),
          confirm,
          nextStatus,
          triage.priority,
          JSON.stringify(triage.reasons),
          encounterId,
          clinicId,
        ]
      );

      await client.query(
        `UPDATE patients SET preferred_lang = $1 WHERE id = $2 AND clinic_id = $3`,
        [resolvedLang, patient.id, clinicId]
      );

      await appendAuditChain(
        client,
        clinicId,
        "nurse",
        "INTAKE_CONFIRMED",
        encounterId,
        {
          language: resolvedLang,
          confirmed: confirm,
          guardrailEnforced: true,
          triagePriority: triage.priority,
        }
      );

      const updatedEncounter = {
        ...updatedEncRes.rows[0],
        token_number: Number(updatedEncRes.rows[0].token_number),
      };

      return {
        encounter: updatedEncounter,
        intake: intakeJson,
        triage,
        mode: parsed.mode,
        keyNotice: parsed.keyNotice,
      };
    });

    if (!result) {
      return Response.json(
        { ok: false, error: "Encounter not found for clinic" },
        { status: 404 }
      );
    }

    return Response.json(
      {
        ok: true,
        encounter: result.encounter,
        intake: result.intake,
        guardrail: "No-Diagnosis Guardrail Active — context summary only",
        triage: result.triage,
        mode: result.mode,
        ...(result.keyNotice ? { keyNotice: result.keyNotice } : {}),
      },
      { status: 200 }
    );
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to save patient intake";
    return Response.json({ ok: false, error: message }, { status: 500 });
  }
}
