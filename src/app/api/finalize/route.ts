import { z } from "zod";
import { resolveClinicId, withClinicContext } from "../../../lib/db.ts";
import {
  appendAuditChain,
  checkPrescriptionSafety,
} from "../../../lib/engines.ts";
import type { RxItem } from "../../../lib/engines.ts";
import { generatePillGuideScript } from "../../../lib/parser.ts";

export const dynamic = "force-dynamic";

const finalizeBodySchema = z.object({
  clinicId: z.string().optional(),
  encounterId: z.string().uuid("encounterId must be a valid UUID"),
  overrideReason: z.string().optional(),
  consultFee: z.number().finite().nonnegative().optional(),
  referralNote: z.string().optional(),
});

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function normalizeOrderRow(row: Record<string, unknown>): Record<string, unknown> {
  return {
    ...row,
    consult_fee: Number(row.consult_fee ?? 0),
    pharmacy_total: Number(row.pharmacy_total ?? 0),
    gst_amount: Number(row.gst_amount ?? 0),
    grand_total: Number(row.grand_total ?? 0),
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

  const validated = finalizeBodySchema.safeParse(rawBody);
  if (!validated.success) {
    return Response.json(
      {
        ok: false,
        error:
          validated.error.issues[0]?.message ||
          "Invalid finalize request payload",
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

  const { encounterId, overrideReason, consultFee, referralNote } =
    validated.data;

  try {
    const outcome = await withClinicContext(clinicId, async (client) => {
      const clinicRes = await client.query(
        `SELECT * FROM clinics WHERE id = $1`,
        [clinicId]
      );
      if (clinicRes.rows.length === 0) {
        return { kind: "not_found" as const, error: "Clinic not found" };
      }
      const clinic = clinicRes.rows[0];

      const encRes = await client.query(
        `SELECT * FROM encounters WHERE id = $1 AND clinic_id = $2 FOR UPDATE`,
        [encounterId, clinicId]
      );
      if (encRes.rows.length === 0) {
        return {
          kind: "not_found" as const,
          error: "Encounter not found for clinic",
        };
      }
      const encounter = encRes.rows[0];

      const patRes = await client.query(
        `SELECT * FROM patients WHERE id = $1 AND clinic_id = $2`,
        [encounter.patient_id, clinicId]
      );
      if (patRes.rows.length === 0) {
        return {
          kind: "not_found" as const,
          error: "Patient not found for encounter",
        };
      }
      const patient = patRes.rows[0];

      const existingOrderRes = await client.query(
        `SELECT * FROM orders_and_bills WHERE encounter_id = $1 AND clinic_id = $2`,
        [encounterId, clinicId]
      );
      if (existingOrderRes.rows.length > 0) {
        const auditRes = await client.query(
          `SELECT payload_hash FROM audit_logs
           WHERE clinic_id = $1 AND entity_id = $2 AND action_type = 'CONSULT_FINALIZED'
           ORDER BY id DESC LIMIT 1`,
          [clinicId, encounterId]
        );
        const existingOrder = normalizeOrderRow(existingOrderRes.rows[0]);
        const script = String(encounter.pill_guide_script ?? "");
        return {
          kind: "ok" as const,
          idempotent: true,
          encounter: {
            ...encounter,
            token_number: Number(encounter.token_number),
          },
          orderAndBill: existingOrder,
          pillGuideScript: script,
          pillGuide: {
            language: String(patient.preferred_lang || "hi-IN"),
            script,
          },
          auditHash: String(auditRes.rows[0]?.payload_hash ?? ""),
        };
      }

      const rxList = Array.isArray(encounter.prescription_json)
        ? (encounter.prescription_json as RxItem[])
        : [];
      const allergies = Array.isArray(patient.allergies)
        ? (patient.allergies as string[])
        : [];
      const weightKg =
        patient.weight_kg !== null && patient.weight_kg !== undefined
          ? Number(patient.weight_kg)
          : undefined;

      const safety = checkPrescriptionSafety(
        rxList,
        allergies,
        Number(patient.age ?? 0),
        weightKg
      );

      const trimmedOverride = overrideReason?.trim() || "";
      const existingOverride =
        typeof encounter.safety_override_reason === "string"
          ? encounter.safety_override_reason.trim()
          : "";
      const effectiveOverride = trimmedOverride || existingOverride;

      if (safety.blocked && !effectiveOverride) {
        return {
          kind: "blocked" as const,
          safety,
        };
      }

      if (trimmedOverride) {
        await client.query(
          `UPDATE encounters
           SET safety_override_reason = $1
           WHERE id = $2 AND clinic_id = $3`,
          [trimmedOverride, encounterId, clinicId]
        );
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

      const invRes = await client.query(
        `SELECT brand_name, unit_price FROM pharmacy_inventory WHERE clinic_id = $1`,
        [clinicId]
      );
      const priceMap = new Map<string, number>();
      for (const row of invRes.rows) {
        priceMap.set(
          String(row.brand_name).trim().toLowerCase(),
          Number(row.unit_price ?? 0)
        );
      }

      let rawPharmacyTotal = 0;
      for (const item of rxList) {
        const brandKey = String(item.brand ?? "").trim().toLowerCase();
        const unitPrice = priceMap.get(brandKey) ?? 50;
        rawPharmacyTotal += unitPrice;
      }

      const finalConsultFee = round2(consultFee ?? 500);
      const pharmacyTotal = round2(rawPharmacyTotal);
      const gstAmount = round2(pharmacyTotal * 0.05);
      const grandTotal = round2(finalConsultFee + pharmacyTotal + gstAmount);

      const upiId = String(clinic.upi_id || "careclinic@upi");
      const clinicName = String(clinic.name || "Clinic Voice OS");
      const tokenNumber = Number(encounter.token_number ?? 1);
      const upiUri =
        `upi://pay?pa=${encodeURIComponent(upiId)}` +
        `&pn=${encodeURIComponent(clinicName)}` +
        `&am=${grandTotal.toFixed(2)}` +
        `&cu=INR` +
        `&tn=${encodeURIComponent(`OPD-Token-${tokenNumber}`)}`;

      const pillGuide = await generatePillGuideScript(
        String(patient.full_name || "Patient"),
        String(patient.preferred_lang || "hi-IN"),
        rxList
      );

      const updatedEncRes = await client.query(
        `UPDATE encounters
         SET status = 'completed',
             pill_guide_script = $1,
             finalized_at = NOW()
         WHERE id = $2 AND clinic_id = $3
         RETURNING *`,
        [pillGuide.script, encounterId, clinicId]
      );

      const insertedOrderRes = await client.query(
        `INSERT INTO orders_and_bills (
           clinic_id, encounter_id, pharmacy_status, lab_status,
           consult_fee, pharmacy_total, gst_amount, grand_total,
           upi_uri, followup_due_at, referral_note
         )
         VALUES (
           $1, $2, 'pending', 'pending',
           $3, $4, $5, $6,
           $7, NOW() + INTERVAL '72 hours', $8
         )
         RETURNING *`,
        [
          clinicId,
          encounterId,
          finalConsultFee,
          pharmacyTotal,
          gstAmount,
          grandTotal,
          upiUri,
          referralNote?.trim() || null,
        ]
      );

      const orderAndBill = normalizeOrderRow(insertedOrderRes.rows[0]);

      const auditHash = await appendAuditChain(
        client,
        clinicId,
        "doctor",
        "CONSULT_FINALIZED",
        encounterId,
        {
          orderId: orderAndBill.id,
          grandTotal,
          rxCount: rxList.length,
          language: pillGuide.language,
        }
      );

      return {
        kind: "ok" as const,
        idempotent: false,
        encounter: {
          ...updatedEncRes.rows[0],
          token_number: Number(updatedEncRes.rows[0].token_number),
        },
        orderAndBill,
        pillGuideScript: pillGuide.script,
        pillGuide,
        safety,
        auditHash,
      };
    });

    if (outcome.kind === "not_found") {
      return Response.json(
        { ok: false, error: outcome.error },
        { status: 404 }
      );
    }

    if (outcome.kind === "blocked") {
      return Response.json(
        {
          ok: false,
          error:
            "Prescription safety blockers must be resolved or overridden with overrideReason before finalizing.",
          safety: outcome.safety,
        },
        { status: 409 }
      );
    }

    return Response.json(
      {
        ok: true,
        idempotent: outcome.idempotent,
        encounter: outcome.encounter,
        orderAndBill: outcome.orderAndBill,
        pillGuideScript: outcome.pillGuideScript,
        pillGuide: outcome.pillGuide,
        ...(outcome.safety ? { safety: outcome.safety } : {}),
        auditHash: outcome.auditHash,
      },
      { status: 200 }
    );
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to finalize encounter";
    return Response.json({ ok: false, error: message }, { status: 500 });
  }
}
