import { z } from "zod";
import { resolveClinicId, withClinicContext } from "../../../lib/db.ts";
import { clampVitals } from "../../../lib/dataQuality.ts";
import type { ClampedVitals } from "../../../lib/dataQuality.ts";
import { appendAuditChain, evaluateTriage } from "../../../lib/engines.ts";
import {
  parseVitalsUtterance,
  verifyGoogleHealthIdentity,
} from "../../../lib/parser.ts";

export const dynamic = "force-dynamic";

const vitalsBodySchema = z
  .object({
    clinicId: z.string().optional(),
    encounterId: z.string().uuid("encounterId must be a valid UUID"),
    utterance: z.string().optional(),
    vitals: z.record(z.unknown()).optional(),
    checkGoogleHealth: z.boolean().optional(),
  })
  .refine(
    (data) =>
      Boolean(data.utterance && data.utterance.trim().length > 0) ||
      Boolean(data.vitals && Object.keys(data.vitals).length > 0),
    { message: "Either utterance or non-empty vitals object is required" }
  );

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

  const validated = vitalsBodySchema.safeParse(rawBody);
  if (!validated.success) {
    return Response.json(
      {
        ok: false,
        error:
          validated.error.issues[0]?.message ||
          "Invalid vitals request payload",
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

  const { encounterId, utterance, vitals } = validated.data;

  let mode: "gemini" | "local_fallback" = "local_fallback";
  let keyNotice: string | undefined;
  let mergedVitals: ClampedVitals = {};

  if (utterance && utterance.trim().length > 0) {
    const parsed = await parseVitalsUtterance(utterance);
    mode = parsed.mode;
    keyNotice = parsed.keyNotice;
    mergedVitals = { ...parsed.vitals };
  }

  if (vitals && Object.keys(vitals).length > 0) {
    const clampedInput = clampVitals(vitals);
    mergedVitals = { ...mergedVitals, ...clampedInput };
  }

  const googleHealth = await verifyGoogleHealthIdentity();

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

      const triage = evaluateTriage(
        String(encounter.chief_complaint ?? ""),
        (encounter.intake_json as Record<string, unknown>) ?? {},
        mergedVitals as Record<string, unknown>,
        Number(patient.age ?? 0)
      );

      const nextStatus =
        encounter.status === "queued" || encounter.status === "intake_confirmed"
          ? "vitals_done"
          : String(encounter.status);

      const updatedEncRes = await client.query(
        `UPDATE encounters
         SET vitals_json = $1::jsonb,
             status = $2,
             triage_priority = $3,
             triage_reasons = $4::jsonb
         WHERE id = $5 AND clinic_id = $6
         RETURNING *`,
        [
          JSON.stringify(mergedVitals),
          nextStatus,
          triage.priority,
          JSON.stringify(triage.reasons),
          encounterId,
          clinicId,
        ]
      );

      if (typeof mergedVitals.weight_kg === "number") {
        await client.query(
          `UPDATE patients SET weight_kg = $1 WHERE id = $2 AND clinic_id = $3`,
          [mergedVitals.weight_kg, patient.id, clinicId]
        );
      }

      await appendAuditChain(
        client,
        clinicId,
        "nurse",
        "VITALS_RECORDED",
        encounterId,
        {
          vitals: mergedVitals,
          triagePriority: triage.priority,
          googleHealthStatus: googleHealth.status,
        }
      );

      const updatedEncounter = {
        ...updatedEncRes.rows[0],
        token_number: Number(updatedEncRes.rows[0].token_number),
      };

      return {
        encounter: updatedEncounter,
        triage,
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
        vitals: mergedVitals,
        triage: result.triage,
        googleHealth,
        mode,
        ...(keyNotice ? { keyNotice } : {}),
      },
      { status: 200 }
    );
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to record vitals";
    return Response.json({ ok: false, error: message }, { status: 500 });
  }
}
