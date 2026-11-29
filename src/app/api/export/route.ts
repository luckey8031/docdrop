import { resolveClinicId, withClinicContext } from "../../../lib/db.ts";

export const dynamic = "force-dynamic";

function csvEscape(value: unknown): string {
  const str = value === null || value === undefined ? "" : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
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
    const rows = await withClinicContext(clinicId, async (client) => {
      const clinicCheck = await client.query(
        `SELECT id FROM clinics WHERE id = $1`,
        [clinicId]
      );
      if (clinicCheck.rows.length === 0) {
        return null;
      }

      const res = await client.query(
        `SELECT
           e.id AS encounter_id,
           e.token_number,
           p.full_name AS patient_name,
           p.phone,
           e.department,
           e.triage_priority,
           e.status,
           COALESCE(o.consult_fee, 0) AS consult_fee,
           COALESCE(o.pharmacy_total, 0) AS pharmacy_total,
           COALESCE(o.gst_amount, 0) AS gst_amount,
           COALESCE(o.grand_total, 0) AS grand_total,
           COALESCE(o.pharmacy_status, 'n/a') AS pharmacy_status,
           COALESCE(o.lab_status, 'n/a') AS lab_status,
           e.finalized_at
         FROM encounters e
         JOIN patients p ON e.patient_id = p.id
         LEFT JOIN orders_and_bills o ON o.encounter_id = e.id
         WHERE e.clinic_id = $1
         ORDER BY e.created_at DESC`,
        [clinicId]
      );
      return res.rows;
    });

    if (rows === null) {
      return Response.json(
        { ok: false, error: "Clinic not found" },
        { status: 404 }
      );
    }

    const headers = [
      "encounter_id",
      "token_number",
      "patient_name",
      "phone",
      "department",
      "triage_priority",
      "status",
      "consult_fee",
      "pharmacy_total",
      "gst_amount",
      "grand_total",
      "pharmacy_status",
      "lab_status",
      "finalized_at",
    ];

    const lines = [headers.join(",")];
    for (const row of rows) {
      const finalizedAt =
        row.finalized_at instanceof Date
          ? row.finalized_at.toISOString()
          : row.finalized_at ?? "";
      lines.push(
        [
          row.encounter_id,
          Number(row.token_number ?? 0),
          row.patient_name,
          row.phone,
          row.department,
          row.triage_priority,
          row.status,
          Number(row.consult_fee ?? 0).toFixed(2),
          Number(row.pharmacy_total ?? 0).toFixed(2),
          Number(row.gst_amount ?? 0).toFixed(2),
          Number(row.grand_total ?? 0).toFixed(2),
          row.pharmacy_status,
          row.lab_status,
          finalizedAt,
        ]
          .map(csvEscape)
          .join(",")
      );
    }

    const csvBody = `${lines.join("\n")}\n`;
    return new Response(csvBody, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition":
          'attachment; filename="clinic-opd-gst-register.csv"',
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to export OPD GST register";
    return Response.json({ ok: false, error: message }, { status: 500 });
  }
}
