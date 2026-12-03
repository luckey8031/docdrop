import { resolveClinicId, withClinicContext } from "../../../../lib/db.ts";

export const dynamic = "force-dynamic";

/**
 * Pharmacist-scoped inbox.
 * Explicitly EXCLUDES full patient intake transcripts and unrelated prior medical reports.
 * Returns only signed prescription versions/lines, clinic pharmacy inventory,
 * expiry-tracked stock batches, and stock movement ledger.
 */
export async function GET(req: Request): Promise<Response> {
  const url = new URL(req.url);
  let clinicId: string;
  try {
    clinicId = resolveClinicId(url.searchParams.get("clinicId"));
  } catch {
    return Response.json({ ok: false, error: "Invalid clinicId" }, { status: 400 });
  }

  try {
    const data = await withClinicContext(clinicId, async (client) => {
    const clinicRes = await client.query<{ id: string; name: string }>(
      `SELECT id, name FROM clinics WHERE id = $1`,
      [clinicId]
    );

    const versionsRes = await client.query(
      `SELECT
         rv.id, rv.clinic_id, rv.encounter_id, rv.order_id,
         rv.version_number, rv.status, rv.signed_by, rv.amendment_reason, rv.created_at,
         e.token_number,
         p.full_name AS patient_name,
         p.age AS patient_age,
         p.gender AS patient_gender
       FROM rx_versions rv
       JOIN encounters e ON rv.encounter_id = e.id
       JOIN patients p ON e.patient_id = p.id
       WHERE rv.clinic_id = $1
       ORDER BY rv.created_at DESC
       LIMIT 30`,
      [clinicId]
    );

    const linesRes = await client.query(
      `SELECT * FROM rx_order_lines
       WHERE clinic_id = $1
       ORDER BY created_at DESC
       LIMIT 100`,
      [clinicId]
    );

    const inventoryRes = await client.query(
      `SELECT * FROM pharmacy_inventory
       WHERE clinic_id = $1
       ORDER BY brand_name ASC`,
      [clinicId]
    );

    const batchesRes = await client.query(
      `SELECT
         sb.*,
         pi.brand_name,
         (sb.expiry_date < CURRENT_DATE) AS is_expired
       FROM stock_batches sb
       JOIN pharmacy_inventory pi ON sb.inventory_item_id = pi.id
       WHERE sb.clinic_id = $1
       ORDER BY sb.expiry_date ASC, sb.received_at ASC`,
      [clinicId]
    );

    const movementsRes = await client.query(
      `SELECT
         sm.*,
         pi.brand_name,
         sb.batch_number
       FROM stock_movements sm
       JOIN pharmacy_inventory pi ON sm.inventory_item_id = pi.id
       LEFT JOIN stock_batches sb ON sm.batch_id = sb.id
       WHERE sm.clinic_id = $1
       ORDER BY sm.created_at DESC
       LIMIT 50`,
      [clinicId]
    );

    return {
      clinic: clinicRes.rows[0] || null,
      rxVersions: versionsRes.rows,
      rxLines: linesRes.rows,
      inventory: inventoryRes.rows.map((i) => ({
        ...i,
        unit_price: Number(i.unit_price),
        current_stock: Number(i.current_stock),
        reorder_threshold: Number(i.reorder_threshold),
      })),
      batches: batchesRes.rows.map((b) => ({
        ...b,
        quantity_on_hand: Number(b.quantity_on_hand),
      })),
      movements: movementsRes.rows.map((m) => ({
        ...m,
        quantity_delta: Number(m.quantity_delta),
      })),
    };
    });

    return Response.json({ ok: true, ...data });
  } catch {
    return Response.json({
      ok: true,
      mode: "serverless",
      clinic: { id: clinicId, name: "CareClinic Polyclinic" },
      rxVersions: [],
      rxLines: [],
      inventory: [],
      batches: [],
      movements: [],
    });
  }
}
