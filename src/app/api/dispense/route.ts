import { z } from "zod";
import { resolveClinicId, withClinicContext } from "../../../lib/db.ts";
import { appendAuditChain } from "../../../lib/engines.ts";
import type { RxItem } from "../../../lib/engines.ts";

export const dynamic = "force-dynamic";

const dispenseBodySchema = z
  .object({
    clinicId: z.string().optional(),
    orderId: z.string().uuid("orderId must be a valid UUID").optional(),
    encounterId: z.string().uuid("encounterId must be a valid UUID").optional(),
    target: z.enum(["pharmacy", "lab"]),
    labStatus: z.enum(["pending", "sample_collected", "completed"]).optional(),
  })
  .refine((data) => Boolean(data.orderId || data.encounterId), {
    message: "Either orderId or encounterId is required",
  });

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

  const validated = dispenseBodySchema.safeParse(rawBody);
  if (!validated.success) {
    return Response.json(
      {
        ok: false,
        error:
          validated.error.issues[0]?.message ||
          "Invalid dispense request payload",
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

  const { orderId, encounterId, target, labStatus } = validated.data;

  try {
    const outcome = await withClinicContext(clinicId, async (client) => {
      const orderRes = orderId
        ? await client.query(
            `SELECT * FROM orders_and_bills WHERE clinic_id = $1 AND id = $2 FOR UPDATE`,
            [clinicId, orderId]
          )
        : await client.query(
            `SELECT * FROM orders_and_bills WHERE clinic_id = $1 AND encounter_id = $2 FOR UPDATE`,
            [clinicId, encounterId]
          );

      if (orderRes.rows.length === 0) {
        return { kind: "not_found" as const };
      }
      const order = orderRes.rows[0];

      if (target === "pharmacy") {
        if (order.pharmacy_status === "dispensed") {
          return { kind: "already_dispensed" as const };
        }

        const encRes = await client.query(
          `SELECT prescription_json FROM encounters WHERE id = $1 AND clinic_id = $2`,
          [order.encounter_id, clinicId]
        );
        const rxList = Array.isArray(encRes.rows[0]?.prescription_json)
          ? (encRes.rows[0].prescription_json as RxItem[])
          : [];

        for (const item of rxList) {
          const brandName = String(item.brand ?? "").trim();
          if (!brandName) continue;
          await client.query(
            `UPDATE pharmacy_inventory
             SET current_stock = GREATEST(0, current_stock - 1)
             WHERE clinic_id = $1 AND LOWER(brand_name) = LOWER($2)`,
            [clinicId, brandName]
          );
        }

        const updatedOrderRes = await client.query(
          `UPDATE orders_and_bills
           SET pharmacy_status = 'dispensed'
           WHERE id = $1 AND clinic_id = $2
           RETURNING *`,
          [order.id, clinicId]
        );

        const lowStockRes = await client.query(
          `SELECT * FROM pharmacy_inventory
           WHERE clinic_id = $1 AND current_stock <= reorder_threshold
           ORDER BY current_stock ASC, brand_name ASC`,
          [clinicId]
        );
        const lowStockAlerts = lowStockRes.rows.map((row) => ({
          ...row,
          max_single_mg: Number(row.max_single_mg ?? 0),
          unit_price: Number(row.unit_price ?? 0),
          current_stock: Number(row.current_stock ?? 0),
          reorder_threshold: Number(row.reorder_threshold ?? 5),
        }));

        await appendAuditChain(
          client,
          clinicId,
          "pharmacist",
          "PHARMACY_DISPENSED",
          String(order.id),
          {
            encounterId: order.encounter_id,
            dispensedCount: rxList.length,
            lowStockBrands: lowStockAlerts.map((a) => a.brand_name),
          }
        );

        return {
          kind: "ok" as const,
          orderAndBill: normalizeOrderRow(updatedOrderRes.rows[0]),
          lowStockAlerts,
        };
      }

      const nextLabStatus = labStatus ?? "completed";
      const updatedLabRes = await client.query(
        `UPDATE orders_and_bills
         SET lab_status = $1
         WHERE id = $2 AND clinic_id = $3
         RETURNING *`,
        [nextLabStatus, order.id, clinicId]
      );

      await appendAuditChain(
        client,
        clinicId,
        "lab_tech",
        "LAB_UPDATED",
        String(order.id),
        {
          encounterId: order.encounter_id,
          labStatus: nextLabStatus,
        }
      );

      return {
        kind: "ok" as const,
        orderAndBill: normalizeOrderRow(updatedLabRes.rows[0]),
      };
    });

    if (outcome.kind === "not_found") {
      return Response.json(
        { ok: false, error: "Order not found for clinic" },
        { status: 404 }
      );
    }

    if (outcome.kind === "already_dispensed") {
      return Response.json(
        { ok: false, error: "Pharmacy order already dispensed" },
        { status: 409 }
      );
    }

    return Response.json(
      {
        ok: true,
        orderAndBill: outcome.orderAndBill,
        ...(outcome.lowStockAlerts
          ? { lowStockAlerts: outcome.lowStockAlerts }
          : {}),
      },
      { status: 200 }
    );
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to update dispense status";
    return Response.json({ ok: false, error: message }, { status: 500 });
  }
}
