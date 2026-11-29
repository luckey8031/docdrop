import { resolveClinicId, withClinicContext } from "../../../lib/db.ts";
import { verifyAuditChain } from "../../../lib/engines.ts";
import type { AuditLogRow } from "../../../lib/engines.ts";

export const dynamic = "force-dynamic";

function toFiniteNumber(value: unknown, fallback = 0): number {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : fallback;
  }
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  }
  return fallback;
}

function toNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") {
    return null;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export async function GET(req: Request): Promise<Response> {
  const url = new URL(req.url);
  let clinicId: string;
  try {
    clinicId = resolveClinicId(url.searchParams.get("clinicId"));
  } catch {
    return Response.json(
      { ok: false, error: "Invalid clinicId UUID" },
      { status: 400 }
    );
  }

  try {
    const state = await withClinicContext(clinicId, async (client) => {
      const clinicsRes = await client.query(
        `SELECT * FROM clinics ORDER BY created_at ASC`
      );
      const clinics = clinicsRes.rows.map((c) => ({
        ...c,
        active_seats: Number(c.active_seats ?? 0),
        monthly_voice_intakes: Number(c.monthly_voice_intakes ?? 0),
        wispr_dict_version: Number(c.wispr_dict_version ?? 1),
      }));

      const activeClinic = clinics.find((c) => c.id === clinicId);
      if (!activeClinic) {
        return null;
      }

      const queueRes = await client.query(
        `SELECT
           e.*,
           p.full_name,
           p.full_name AS patient_name,
           p.phone,
           p.phone AS patient_phone,
           p.age,
           p.gender,
           p.weight_kg,
           p.preferred_lang,
           p.allergies,
           p.chronic_conditions,
           p.regular_meds,
           p.vaccination_notes,
           p.abha_id
         FROM encounters e
         JOIN patients p ON e.patient_id = p.id
         WHERE e.clinic_id = $1 AND e.status <> 'completed'
         ORDER BY
           CASE e.triage_priority
             WHEN 'red_flag' THEN 0
             WHEN 'urgent' THEN 1
             ELSE 2
           END ASC,
           e.token_number ASC,
           e.created_at ASC`,
        [clinicId]
      );

      const queue = queueRes.rows.map((row) => ({
        ...row,
        token_number: Number(row.token_number),
        age: Number(row.age),
        weight_kg: toNullableNumber(row.weight_kg),
      }));

      const patientsRes = await client.query(
        `SELECT * FROM patients WHERE clinic_id = $1 ORDER BY full_name ASC`,
        [clinicId]
      );
      const patients = patientsRes.rows.map((p) => ({
        ...p,
        age: Number(p.age),
        weight_kg: toNullableNumber(p.weight_kg),
      }));

      const inventoryRes = await client.query(
        `SELECT * FROM pharmacy_inventory WHERE clinic_id = $1 ORDER BY brand_name ASC`,
        [clinicId]
      );
      const inventory = inventoryRes.rows.map((item) => ({
        ...item,
        max_single_mg: Number(item.max_single_mg ?? 0),
        unit_price: toFiniteNumber(item.unit_price),
        current_stock: Number(item.current_stock ?? 0),
        reorder_threshold: Number(item.reorder_threshold ?? 5),
      }));

      const ordersRes = await client.query(
        `SELECT
           o.*,
           e.token_number,
           e.chief_complaint,
           e.prescription_json,
           e.lab_tests_json,
           e.pill_guide_script,
           e.status AS encounter_status,
           p.full_name AS patient_name,
           p.phone AS patient_phone,
           p.preferred_lang
         FROM orders_and_bills o
         JOIN encounters e ON o.encounter_id = e.id
         JOIN patients p ON e.patient_id = p.id
         WHERE o.clinic_id = $1
         ORDER BY o.created_at DESC`,
        [clinicId]
      );
      const ordersAndBills = ordersRes.rows.map((o) => ({
        ...o,
        token_number: Number(o.token_number ?? 0),
        consult_fee: toFiniteNumber(o.consult_fee),
        pharmacy_total: toFiniteNumber(o.pharmacy_total),
        gst_amount: toFiniteNumber(o.gst_amount),
        grand_total: toFiniteNumber(o.grand_total),
      }));

      const auditRes = await client.query(
        `SELECT * FROM audit_logs WHERE clinic_id = $1 ORDER BY id ASC`,
        [clinicId]
      );
      const allAuditLogs = auditRes.rows as AuditLogRow[];
      const chainVerified = verifyAuditChain(allAuditLogs);
      const auditLogs = [...allAuditLogs].reverse();

      const rulesRes = await client.query(
        `SELECT * FROM automation_rules WHERE clinic_id = $1 ORDER BY updated_at DESC`,
        [clinicId]
      );

      const visitStatsRes = await client.query(
        `SELECT
           COUNT(*)::int AS total_visits,
           COUNT(*) FILTER (WHERE status = 'completed')::int AS completed_visits,
           COUNT(*) FILTER (WHERE status <> 'completed' AND triage_priority = 'red_flag')::int AS active_red_flags,
           COUNT(*) FILTER (WHERE triage_priority = 'red_flag')::int AS total_red_flags
         FROM encounters
         WHERE clinic_id = $1`,
        [clinicId]
      );

      const statsRow = visitStatsRes.rows[0] ?? {};
      const totalVisits = Number(statsRow.total_visits ?? 0);
      const completedVisits = Number(statsRow.completed_visits ?? 0);
      const activeQueueCount = queue.length;
      const redFlagCount = Number(statsRow.active_red_flags ?? 0);
      const pendingLabs = ordersAndBills.filter(
        (o) => o.lab_status !== "completed"
      ).length;
      const unpaidBills = ordersAndBills.filter(
        (o) => o.pharmacy_status !== "dispensed"
      ).length;
      const lowStockCount = inventory.filter(
        (i) => i.current_stock <= i.reorder_threshold
      ).length;
      const totalRevenue = Math.round(
        ordersAndBills.reduce((acc, o) => acc + toFiniteNumber(o.grand_total), 0) *
          100
      ) / 100;
      const timeSavedMinutes = totalVisits * 4;

      const roiMetrics = {
        totalVisits,
        completedVisits,
        activeQueueCount,
        redFlagCount,
        totalRedFlags: Number(statsRow.total_red_flags ?? 0),
        pendingLabs,
        unpaidBills,
        lowStockCount,
        totalRevenue,
        timeSavedMinutes,
        estimatedMonthlySavingsInr: Math.max(12000, totalVisits * 180),
        voiceIntakesMonthly: activeClinic.monthly_voice_intakes,
        activeSeats: activeClinic.active_seats,
      };

      return {
        clinics,
        activeClinic,
        queue,
        patients,
        inventory,
        ordersAndBills,
        auditLogs,
        chainVerified,
        automationRules: rulesRes.rows,
        roiMetrics,
      };
    });

    if (!state) {
      return Response.json(
        { ok: false, error: "Clinic not found" },
        { status: 404 }
      );
    }

    return Response.json({ ok: true, ...state }, { status: 200 });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to load clinic state";
    return Response.json({ ok: false, error: message }, { status: 500 });
  }
}
