import { z } from "zod";
import { resolveClinicId, withClinicContext } from "../../../../lib/db.ts";
import { appendAuditChain } from "../../../../lib/engines.ts";
import {
  buildDoctorBrief,
  type IntakeTurnRow,
} from "../../../../lib/intakeController.ts";

export const dynamic = "force-dynamic";

const signRxSchema = z.object({
  clinicId: z.string().optional(),
  encounterId: z.string().uuid(),
  signedBy: z.string().trim().min(1).default("Doctor"),
  amendmentReason: z.string().optional(),
  lines: z
    .array(
      z.object({
        brandName: z.string().trim().min(1),
        genericSalt: z.string().optional().default(""),
        strength: z.string().optional().default(""),
        form: z.string().optional().default("Tablet"),
        unit: z.string().optional().default("tablet"),
        directions: z.string().optional().default(""),
        quantityPrescribed: z.number().int().positive(),
      })
    )
    .min(1, "At least one explicitly quantified prescription line is required."),
});

export async function GET(req: Request): Promise<Response> {
  const url = new URL(req.url);
  let clinicId: string;
  try {
    clinicId = resolveClinicId(url.searchParams.get("clinicId"));
  } catch {
    return Response.json({ ok: false, error: "Invalid clinicId" }, { status: 400 });
  }

  const encounterId = url.searchParams.get("encounterId");
  if (!encounterId) {
    return Response.json(
      { ok: false, error: "encounterId query parameter is required" },
      { status: 400 }
    );
  }

  const data = await withClinicContext(clinicId, async (client) => {
    const encRes = await client.query(
      `SELECT
         e.*,
         p.full_name, p.age, p.gender, p.phone, p.weight_kg,
         p.preferred_lang, p.allergies, p.chronic_conditions,
         p.regular_meds, p.vaccination_notes
       FROM encounters e
       JOIN patients p ON e.patient_id = p.id
       WHERE e.clinic_id = $1 AND e.id = $2
       LIMIT 1`,
      [clinicId, encounterId]
    );
    const encounter = encRes.rows[0] || null;

    let previousVisits: Array<Record<string, unknown>> = [];
    if (encounter?.patient_id) {
      const prevRes = await client.query(
        `SELECT id, created_at, chief_complaint, plain_diagnosis, status
         FROM encounters
         WHERE clinic_id = $1 AND patient_id = $2 AND id <> $3
         ORDER BY created_at DESC
         LIMIT 2`,
        [clinicId, encounter.patient_id, encounterId]
      );
      previousVisits = prevRes.rows;
    }

    const turnsRes = await client.query<IntakeTurnRow>(
      `SELECT * FROM intake_turns
       WHERE clinic_id = $1 AND encounter_id = $2
       ORDER BY turn_number ASC, created_at ASC`,
      [clinicId, encounterId]
    );

    const reportsRes = await client.query(
      `SELECT id, file_name, mime_type, byte_size, ocr_status,
              extracted_results_json, ocr_notes, clinician_verified, uploaded_at
       FROM patient_reports
       WHERE clinic_id = $1 AND encounter_id = $2
       ORDER BY uploaded_at DESC`,
      [clinicId, encounterId]
    );

    const versionsRes = await client.query(
      `SELECT * FROM rx_versions
       WHERE clinic_id = $1 AND encounter_id = $2
       ORDER BY version_number DESC`,
      [clinicId, encounterId]
    );

    const linesRes = await client.query(
      `SELECT * FROM rx_order_lines
       WHERE clinic_id = $1
         AND rx_version_id IN (
           SELECT id FROM rx_versions WHERE clinic_id = $1 AND encounter_id = $2
         )
       ORDER BY created_at ASC`,
      [clinicId, encounterId]
    );

    const summaryRes = await client.query(
      `SELECT * FROM visit_summaries
       WHERE clinic_id = $1 AND encounter_id = $2
       ORDER BY summary_version DESC
       LIMIT 1`,
      [clinicId, encounterId]
    );

    const turns = turnsRes.rows;
    return {
      encounter,
      previousVisits,
      turns,
      brief: buildDoctorBrief(turns),
      reports: reportsRes.rows,
      rxVersions: versionsRes.rows,
      rxLines: linesRes.rows,
      visitSummary: summaryRes.rows[0] || null,
    };
  });

  return Response.json({ ok: true, ...data });
}

/**
 * Create a versioned signed prescription with explicit quantities & stable inventory links.
 * If an item is not found in clinic inventory, price_resolved=false and unit_price=NULL
 * (never silently invents a default price for live orders).
 */
export async function POST(req: Request): Promise<Response> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return Response.json({ ok: false, error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = signRxSchema.safeParse(raw);
  if (!parsed.success) {
    return Response.json(
      { ok: false, error: parsed.error.issues[0]?.message || "Invalid Rx payload" },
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

  const result = await withClinicContext(clinicId, async (client) => {
    const orderRes = await client.query<{ id: string }>(
      `SELECT id FROM orders_and_bills
       WHERE clinic_id = $1 AND encounter_id = $2
       LIMIT 1`,
      [clinicId, body.encounterId]
    );
    const orderId = orderRes.rows[0]?.id || null;

    // Supersede any previous signed versions
    const prevRes = await client.query<{ max_ver: number }>(
      `SELECT COALESCE(MAX(version_number), 0)::int AS max_ver
       FROM rx_versions
       WHERE clinic_id = $1 AND encounter_id = $2`,
      [clinicId, body.encounterId]
    );
    const nextVersion = (prevRes.rows[0]?.max_ver ?? 0) + 1;

    if (nextVersion > 1) {
      await client.query(
        `UPDATE rx_versions
         SET status = 'superseded'
         WHERE clinic_id = $1 AND encounter_id = $2 AND status = 'signed'`,
        [clinicId, body.encounterId]
      );
    }

    const versionRes = await client.query<{ id: string; version_number: number }>(
      `INSERT INTO rx_versions (
         clinic_id, encounter_id, order_id, version_number, status, signed_by, amendment_reason
       ) VALUES ($1, $2, $3, $4, 'signed', $5, $6)
       RETURNING *`,
      [
        clinicId,
        body.encounterId,
        orderId,
        nextVersion,
        body.signedBy,
        body.amendmentReason || null,
      ]
    );
    const rxVersion = versionRes.rows[0];

    const insertedLines = [];
    for (const line of body.lines) {
      const invRes = await client.query<{
        id: string;
        generic_salt: string;
        unit_price: string;
        strength: string;
        form: string;
        unit: string;
      }>(
        `SELECT id, generic_salt, unit_price, strength, form, unit
         FROM pharmacy_inventory
         WHERE clinic_id = $1 AND LOWER(brand_name) = LOWER($2)
         LIMIT 1`,
        [clinicId, line.brandName]
      );
      const inv = invRes.rows[0] || null;
      const priceResolved = Boolean(inv);
      const unitPrice = inv ? Number(inv.unit_price) : null;

      const lineRes = await client.query(
        `INSERT INTO rx_order_lines (
           clinic_id, rx_version_id, order_id, inventory_item_id,
           brand_name, generic_salt, strength, form, unit, directions,
           quantity_prescribed, quantity_dispensed, unit_price, price_resolved, status
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 0, $12, $13, 'pending')
         RETURNING *`,
        [
          clinicId,
          rxVersion.id,
          orderId,
          inv?.id || null,
          line.brandName,
          line.genericSalt || inv?.generic_salt || "",
          line.strength || inv?.strength || "",
          line.form || inv?.form || "Tablet",
          line.unit || inv?.unit || "tablet",
          line.directions || "",
          line.quantityPrescribed,
          unitPrice,
          priceResolved,
        ]
      );
      insertedLines.push(lineRes.rows[0]);
    }

    await appendAuditChain(
      client,
      clinicId,
      "doctor",
      nextVersion > 1 ? "RX_VERSION_AMENDED" : "RX_VERSION_SIGNED",
      body.encounterId,
      {
        rxVersionId: rxVersion.id,
        versionNumber: nextVersion,
        lineCount: insertedLines.length,
        unresolvedPrices: insertedLines.filter((l) => !l.price_resolved).length,
      }
    );

    return { rxVersion, lines: insertedLines };
  });

  return Response.json({ ok: true, ...result }, { status: 201 });
}
