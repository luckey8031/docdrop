import { z } from "zod";
import { resolveClinicId, withClinicContext } from "../../../../lib/db.ts";
import { appendAuditChain } from "../../../../lib/engines.ts";

export const dynamic = "force-dynamic";

const pharmacyActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("fill_line"),
    clinicId: z.string().optional(),
    lineId: z.string().uuid(),
    quantity: z.number().int().positive(),
    idempotencyKey: z.string().min(4).max(120),
    actorRole: z.string().optional().default("pharmacist"),
  }),
  z.object({
    action: z.literal("mark_unavailable"),
    clinicId: z.string().optional(),
    lineId: z.string().uuid(),
    reason: z.string().trim().min(2).max(300),
    actorRole: z.string().optional().default("pharmacist"),
  }),
  z.object({
    action: z.literal("receive_batch"),
    clinicId: z.string().optional(),
    inventoryItemId: z.string().uuid(),
    batchNumber: z.string().trim().min(2).max(60),
    expiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD"),
    quantity: z.number().int().positive(),
    actorRole: z.string().optional().default("pharmacist"),
  }),
  z.object({
    action: z.literal("adjust_stock"),
    clinicId: z.string().optional(),
    batchId: z.string().uuid(),
    delta: z.number().int().refine((v) => v !== 0, "Adjustment delta cannot be 0"),
    reason: z.string().trim().min(3, "A reason is required for stock adjustments"),
    actorRole: z.string().optional().default("pharmacist"),
  }),
]);

export async function POST(req: Request): Promise<Response> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return Response.json({ ok: false, error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = pharmacyActionSchema.safeParse(raw);
  if (!parsed.success) {
    return Response.json(
      { ok: false, error: parsed.error.issues[0]?.message || "Invalid pharmacy request" },
      { status: 400 }
    );
  }

  const body = parsed.data;
  let clinicId: string;
  try {
    clinicId = resolveClinicId(body.clinicId);
  } catch {
    return Response.json({ ok: false, error: "Invalid clinicId" }, { status: 400 });
  }

  if (body.action === "fill_line") {
    const out = await withClinicContext(clinicId, async (client) => {
      // Idempotency check: replayed fill returns existing movement with zero second deduction
      const existingMove = await client.query(
        `SELECT * FROM stock_movements
         WHERE clinic_id = $1 AND idempotency_key = $2
         LIMIT 1`,
        [clinicId, body.idempotencyKey]
      );
      if (existingMove.rows.length > 0) {
        const lineRes = await client.query(
          `SELECT * FROM rx_order_lines WHERE clinic_id = $1 AND id = $2`,
          [clinicId, body.lineId]
        );
        return {
          status: 200,
          idempotentReplay: true,
          line: lineRes.rows[0],
          movement: existingMove.rows[0],
        };
      }

      // Lock the signed order line
      const lineRes = await client.query<{
        id: string;
        inventory_item_id: string | null;
        brand_name: string;
        quantity_prescribed: number;
        quantity_dispensed: number;
        status: string;
      }>(
        `SELECT id, inventory_item_id, brand_name, quantity_prescribed, quantity_dispensed, status
         FROM rx_order_lines
         WHERE clinic_id = $1 AND id = $2
         FOR UPDATE`,
        [clinicId, body.lineId]
      );
      const line = lineRes.rows[0];
      if (!line) return { status: 404, error: "Prescription line not found." };
      if (!line.inventory_item_id) {
        return {
          status: 409,
          error: `"${line.brand_name}" is not linked to a clinic inventory item. Link or receive stock first.`,
        };
      }

      const remaining = line.quantity_prescribed - line.quantity_dispensed;
      if (remaining <= 0 || line.status === "dispensed") {
        return { status: 409, error: "This prescription line is already completely dispensed." };
      }
      if (body.quantity > remaining) {
        return {
          status: 409,
          error: `Requested fill (${body.quantity}) exceeds remaining quantity owed (${remaining}).`,
        };
      }

      // Lock eligible non-expired, non-quarantined batches in FEFO order (earliest expiry first)
      const batchesRes = await client.query<{
        id: string;
        batch_number: string;
        quantity_on_hand: number;
      }>(
        `SELECT id, batch_number, quantity_on_hand
         FROM stock_batches
         WHERE clinic_id = $1
           AND inventory_item_id = $2
           AND quarantined = FALSE
           AND expiry_date >= CURRENT_DATE
           AND quantity_on_hand > 0
         ORDER BY expiry_date ASC, id ASC
         FOR UPDATE`,
        [clinicId, line.inventory_item_id]
      );

      const totalAvailable = batchesRes.rows.reduce(
        (sum, b) => sum + Number(b.quantity_on_hand),
        0
      );
      if (totalAvailable < body.quantity) {
        return {
          status: 409,
          error: `Insufficient non-expired stock for ${line.brand_name}: ${totalAvailable} available, ${body.quantity} requested.`,
        };
      }

      let toDeduct = body.quantity;
      const movements: Array<Record<string, unknown>> = [];
      for (const batch of batchesRes.rows) {
        if (toDeduct <= 0) break;
        const take = Math.min(toDeduct, Number(batch.quantity_on_hand));
        await client.query(
          `UPDATE stock_batches
           SET quantity_on_hand = quantity_on_hand - $2
           WHERE id = $1`,
          [batch.id, take]
        );
        const moveKey: string =
          movements.length === 0
            ? body.idempotencyKey
            : `${body.idempotencyKey}-b${movements.length}`;
        const moveRes = await client.query<Record<string, unknown>>(
          `INSERT INTO stock_movements (
             clinic_id, inventory_item_id, batch_id, rx_order_line_id,
             idempotency_key, movement_type, quantity_delta, reason, actor_role
           ) VALUES ($1, $2, $3, $4, $5, 'dispense', $6, $7, $8)
           RETURNING *`,
          [
            clinicId,
            line.inventory_item_id,
            batch.id,
            line.id,
            moveKey,
            -take,
            `Dispensed ${take} from batch ${batch.batch_number}`,
            body.actorRole,
          ]
        );
        movements.push(moveRes.rows[0]);
        toDeduct -= take;
      }

      // Recompute inventory current_stock from active non-expired batches
      await client.query(
        `UPDATE pharmacy_inventory
         SET current_stock = COALESCE((
           SELECT SUM(quantity_on_hand)::int
           FROM stock_batches
           WHERE clinic_id = $1 AND inventory_item_id = $2
             AND quarantined = FALSE AND expiry_date >= CURRENT_DATE
         ), 0)
         WHERE clinic_id = $1 AND id = $2`,
        [clinicId, line.inventory_item_id]
      );

      const nextDispensed = line.quantity_dispensed + body.quantity;
      const nextStatus =
        nextDispensed >= line.quantity_prescribed ? "dispensed" : "partial";
      const updatedLineRes = await client.query(
        `UPDATE rx_order_lines
         SET quantity_dispensed = $3, status = $4, updated_at = NOW()
         WHERE clinic_id = $1 AND id = $2
         RETURNING *`,
        [clinicId, line.id, nextDispensed, nextStatus]
      );

      await appendAuditChain(
        client,
        clinicId,
        body.actorRole,
        "PHARMACY_LINE_FILLED",
        line.id,
        {
          brand: line.brand_name,
          filled: body.quantity,
          totalDispensed: nextDispensed,
          prescribed: line.quantity_prescribed,
          status: nextStatus,
        }
      );

      return {
        status: 200,
        idempotentReplay: false,
        line: updatedLineRes.rows[0],
        movements,
      };
    });

    if ("error" in out) {
      return Response.json({ ok: false, error: out.error }, { status: out.status });
    }
    return Response.json({ ok: true, ...out });
  }

  if (body.action === "mark_unavailable") {
    const line = await withClinicContext(clinicId, async (client) => {
      const res = await client.query(
        `UPDATE rx_order_lines
         SET status = 'unavailable', updated_at = NOW()
         WHERE clinic_id = $1 AND id = $2
         RETURNING *`,
        [clinicId, body.lineId]
      );
      if (res.rows[0]) {
        await appendAuditChain(
          client,
          clinicId,
          body.actorRole,
          "PHARMACY_LINE_UNAVAILABLE",
          body.lineId,
          { reason: body.reason }
        );
      }
      return res.rows[0] || null;
    });
    if (!line) {
      return Response.json({ ok: false, error: "Line not found" }, { status: 404 });
    }
    return Response.json({ ok: true, line });
  }

  if (body.action === "receive_batch") {
    const out = await withClinicContext(clinicId, async (client) => {
      const batchRes = await client.query<{ id: string }>(
        `INSERT INTO stock_batches (
           clinic_id, inventory_item_id, batch_number, expiry_date, quantity_on_hand, quarantined
         ) VALUES ($1, $2, $3, $4::date, $5, FALSE)
         ON CONFLICT (clinic_id, inventory_item_id, batch_number)
         DO UPDATE SET
           quantity_on_hand = stock_batches.quantity_on_hand + EXCLUDED.quantity_on_hand,
           expiry_date = EXCLUDED.expiry_date
         RETURNING *`,
        [
          clinicId,
          body.inventoryItemId,
          body.batchNumber,
          body.expiryDate,
          body.quantity,
        ]
      );
      const batch = batchRes.rows[0];

      const moveRes = await client.query(
        `INSERT INTO stock_movements (
           clinic_id, inventory_item_id, batch_id, movement_type,
           quantity_delta, reason, actor_role
         ) VALUES ($1, $2, $3, 'receive', $4, $5, $6)
         RETURNING *`,
        [
          clinicId,
          body.inventoryItemId,
          batch.id,
          body.quantity,
          `Received batch ${body.batchNumber} (exp ${body.expiryDate})`,
          body.actorRole,
        ]
      );

      await client.query(
        `UPDATE pharmacy_inventory
         SET current_stock = COALESCE((
           SELECT SUM(quantity_on_hand)::int
           FROM stock_batches
           WHERE clinic_id = $1 AND inventory_item_id = $2
             AND quarantined = FALSE AND expiry_date >= CURRENT_DATE
         ), 0)
         WHERE clinic_id = $1 AND id = $2`,
        [clinicId, body.inventoryItemId]
      );

      return { batch, movement: moveRes.rows[0] };
    });

    return Response.json({ ok: true, ...out }, { status: 201 });
  }

  // adjust_stock: signed delta with mandatory reason
  const out = await withClinicContext(clinicId, async (client) => {
    const batchRes = await client.query<{
      id: string;
      inventory_item_id: string;
      quantity_on_hand: number;
    }>(
      `SELECT id, inventory_item_id, quantity_on_hand
       FROM stock_batches
       WHERE clinic_id = $1 AND id = $2
       FOR UPDATE`,
      [clinicId, body.batchId]
    );
    const batch = batchRes.rows[0];
    if (!batch) return { status: 404, error: "Stock batch not found." };

    const nextQty = Number(batch.quantity_on_hand) + body.delta;
    if (nextQty < 0) {
      return {
        status: 409,
        error: `Adjustment would make batch stock negative (${nextQty}).`,
      };
    }

    await client.query(
      `UPDATE stock_batches SET quantity_on_hand = $2 WHERE id = $1`,
      [batch.id, nextQty]
    );

    const moveRes = await client.query(
      `INSERT INTO stock_movements (
         clinic_id, inventory_item_id, batch_id, movement_type,
         quantity_delta, reason, actor_role
       ) VALUES ($1, $2, $3, 'adjustment', $4, $5, $6)
       RETURNING *`,
      [
        clinicId,
        batch.inventory_item_id,
        batch.id,
        body.delta,
        body.reason,
        body.actorRole,
      ]
    );

    await client.query(
      `UPDATE pharmacy_inventory
       SET current_stock = COALESCE((
         SELECT SUM(quantity_on_hand)::int
         FROM stock_batches
         WHERE clinic_id = $1 AND inventory_item_id = $2
           AND quarantined = FALSE AND expiry_date >= CURRENT_DATE
       ), 0)
       WHERE clinic_id = $1 AND id = $2`,
      [clinicId, batch.inventory_item_id]
    );

    return { status: 200, movement: moveRes.rows[0], newQuantity: nextQty };
  });

  if ("error" in out) {
    return Response.json({ ok: false, error: out.error }, { status: out.status });
  }
  return Response.json({ ok: true, ...out });
}
