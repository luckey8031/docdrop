import { z } from "zod";
import { resolveClinicId, withClinicContext } from "../../../lib/db.ts";
import {
  appendAuditChain,
  checkPrescriptionSafety,
} from "../../../lib/engines.ts";
import type { RxItem } from "../../../lib/engines.ts";
import { parseRxAndCommand } from "../../../lib/parser.ts";
import type { InventoryCatalogItem } from "../../../lib/parser.ts";

export const dynamic = "force-dynamic";

const rxBodySchema = z
  .object({
    clinicId: z.string().optional(),
    encounterId: z.string().uuid("encounterId must be a valid UUID"),
    text: z.string().optional(),
    commandEdit: z.string().optional(),
    overrideReason: z.string().optional(),
  })
  .refine(
    (data) =>
      Boolean(data.text && data.text.trim().length > 0) ||
      Boolean(data.commandEdit && data.commandEdit.trim().length > 0),
    { message: "text or commandEdit is required" }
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

  const validated = rxBodySchema.safeParse(rawBody);
  if (!validated.success) {
    return Response.json(
      {
        ok: false,
        error:
          validated.error.issues[0]?.message || "Invalid Rx request payload",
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

  const { encounterId, text, commandEdit, overrideReason } = validated.data;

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

      const invRes = await client.query(
        `SELECT brand_name, generic_salt, salt_class, pediatric_safe, max_single_mg, unit_price, current_stock
         FROM pharmacy_inventory
         WHERE clinic_id = $1`,
        [clinicId]
      );
      const inventory: InventoryCatalogItem[] = invRes.rows.map((row) => ({
        brand_name: String(row.brand_name),
        generic_salt: String(row.generic_salt),
        salt_class: String(row.salt_class),
        pediatric_safe: Boolean(row.pediatric_safe),
        max_single_mg: Number(row.max_single_mg ?? 1000),
        unit_price: Number(row.unit_price ?? 0),
        current_stock: Number(row.current_stock ?? 0),
      }));

      const hasFreshText = Boolean(text && text.trim().length > 0);
      const existingState = hasFreshText
        ? undefined
        : {
            rxList: Array.isArray(encounter.prescription_json)
              ? (encounter.prescription_json as RxItem[])
              : [],
            labTests: Array.isArray(encounter.lab_tests_json)
              ? (encounter.lab_tests_json as string[])
              : [],
            cleanNotes: String(encounter.clinical_notes ?? ""),
          };

      const allergies = Array.isArray(patient.allergies)
        ? (patient.allergies as string[])
        : [];
      const patientAge = Number(patient.age ?? 0);
      const weightKg =
        patient.weight_kg !== null && patient.weight_kg !== undefined
          ? Number(patient.weight_kg)
          : undefined;

      let effectiveCommandEdit = commandEdit;
      if (effectiveCommandEdit && effectiveCommandEdit.trim().length > 0) {
        const genericDirectiveMatch = effectiveCommandEdit
          .trim()
          .match(
            /^(?:swap|replace|change|switch|use)\s+([^:]{1,80}):\s*(.+)$/i
          );
        if (genericDirectiveMatch) {
          const directiveHead = genericDirectiveMatch[1].toLowerCase();
          const directiveBody = genericDirectiveMatch[2].trim();
          const baseParsed = await parseRxAndCommand(
            text ?? "",
            inventory,
            undefined,
            existingState
          );
          const baseSafety = checkPrescriptionSafety(
            baseParsed.rxList,
            allergies,
            patientAge,
            weightKg
          );
          const blockedDrugs = new Set(
            baseSafety.warnings.flatMap((w) => w.drugs ?? [])
          );
          const sourceItem =
            baseParsed.rxList.find((item) => blockedDrugs.has(item.brand)) ??
            baseParsed.rxList.find((item) => {
              const cls = (item.salt_class ?? "").toLowerCase();
              if (
                directiveHead.includes("antibiotic") ||
                directiveHead.includes("penicillin")
              ) {
                return (
                  cls.includes("penicillin") ||
                  cls.includes("macrolide") ||
                  cls.includes("beta")
                );
              }
              if (directiveHead.includes("pediatric")) {
                return item.pediatric_safe === false;
              }
              return true;
            }) ??
            baseParsed.rxList[0];

          if (sourceItem) {
            const clauses = directiveBody
              .split(/\s+(?:and|aur)\s+|[,;]/i)
              .map((c) => c.trim())
              .filter(Boolean);
            const firstClause = clauses[0] ?? directiveBody;
            const trailing = clauses.slice(1).join(", ");
            effectiveCommandEdit = trailing
              ? `swap ${sourceItem.brand} with ${firstClause}, ${trailing}`
              : `swap ${sourceItem.brand} with ${firstClause}`;
          }
        }
      }

      const parsed = await parseRxAndCommand(
        text ?? "",
        inventory,
        effectiveCommandEdit,
        existingState
      );

      const safety = checkPrescriptionSafety(
        parsed.rxList,
        allergies,
        patientAge,
        weightKg
      );

      const trimmedOverride = overrideReason?.trim() || null;
      const nextStatus =
        encounter.status === "completed" ? "completed" : "in_consult";

      const updatedEncRes = await client.query(
        `UPDATE encounters
         SET clinical_notes = $1,
             prescription_json = $2::jsonb,
             lab_tests_json = $3::jsonb,
             safety_override_reason = COALESCE($4, safety_override_reason),
             status = $5
         WHERE id = $6 AND clinic_id = $7
         RETURNING *`,
        [
          parsed.cleanNotes,
          JSON.stringify(parsed.rxList),
          JSON.stringify(parsed.labTests),
          trimmedOverride,
          nextStatus,
          encounterId,
          clinicId,
        ]
      );

      if (trimmedOverride) {
        await appendAuditChain(
          client,
          clinicId,
          "doctor",
          "SAFETY_OVERRIDE",
          encounterId,
          {
            overrideReason: trimmedOverride,
            warningCodes: safety.warnings.map((w) => w.code),
          }
        );
      }

      await appendAuditChain(
        client,
        clinicId,
        "doctor",
        "RX_UPDATED",
        encounterId,
        {
          rxCount: parsed.rxList.length,
          labCount: parsed.labTests.length,
          blocked: safety.blocked,
          appliedProtocols: parsed.appliedProtocols,
        }
      );

      const updatedEncounter = {
        ...updatedEncRes.rows[0],
        token_number: Number(updatedEncRes.rows[0].token_number),
      };

      return {
        encounter: updatedEncounter,
        rxList: parsed.rxList,
        labTests: parsed.labTests,
        cleanNotes: parsed.cleanNotes,
        appliedProtocols: parsed.appliedProtocols,
        actionDetected: parsed.actionDetected,
        safety,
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
        rxList: result.rxList,
        labTests: result.labTests,
        cleanNotes: result.cleanNotes,
        appliedProtocols: result.appliedProtocols,
        ...(result.actionDetected
          ? { actionDetected: result.actionDetected }
          : {}),
        safety: result.safety,
        mode: result.mode,
        ...(result.keyNotice ? { keyNotice: result.keyNotice } : {}),
      },
      { status: 200 }
    );
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to parse prescription";
    return Response.json({ ok: false, error: message }, { status: 500 });
  }
}
