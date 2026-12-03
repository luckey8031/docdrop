import { z } from "zod";
import { resolveClinicId, withClinicContext } from "../../../lib/db.ts";
import { appendAuditChain } from "../../../lib/engines.ts";
import { createEncounterPatientInvite } from "../../../lib/auth.ts";
import { sendWhatsAppTemplate } from "../../../lib/channels/whatsapp.ts";
import { getMedicinePrecaution } from "../../../lib/precautions.ts";
import { listUnifiedSummaries } from "../../../lib/clinicStore.ts";

export const dynamic = "force-dynamic";

const dispatchSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("sign_and_send"),
    clinicId: z.string().optional(),
    encounterId: z.string().uuid(),
    plainDiagnosis: z.string().trim().min(1, "Plain-language diagnosis is required"),
    advice: z.string().trim().default("Rest well, stay hydrated, and follow prescribed doses."),
    followupDays: z.number().int().min(1).max(180).default(5),
    redFlagWarnings: z.string().optional(),
    signedBy: z.string().default("Dr. Vikram Menon"),
  }),
  z.object({
    action: z.literal("send_to_patient"),
    clinicId: z.string().optional(),
    summaryId: z.string().uuid(),
  }),
  z.object({
    action: z.literal("save_consult"),
    clinicId: z.string().optional(),
    encounterId: z.string().uuid(),
    clinicalNotes: z.string().default(""),
    examNotes: z.string().default(""),
    plainDiagnosis: z.string().default(""),
  }),
]);

export async function GET(req: Request): Promise<Response> {
  const url = new URL(req.url);
  let clinicId: string;
  try {
    clinicId = resolveClinicId(url.searchParams.get("clinicId"));
  } catch {
    return Response.json({ ok: false, error: "Invalid clinicId" }, { status: 400 });
  }

  try {
    const summaries = await withClinicContext(clinicId, async (client) => {
      const res = await client.query(
        `SELECT
           vs.*,
           e.token_number,
           e.chief_complaint,
           p.id AS patient_id,
           p.full_name AS patient_name,
           p.phone AS patient_phone,
           p.preferred_lang
         FROM visit_summaries vs
         JOIN encounters e ON vs.encounter_id = e.id
         JOIN patients p ON e.patient_id = p.id
         WHERE vs.clinic_id = $1
         ORDER BY vs.signed_at DESC
         LIMIT 50`,
        [clinicId]
      );
      return res.rows;
    });

    return Response.json({ ok: true, summaries });
  } catch {
    return Response.json({
      ok: true,
      summaries: listUnifiedSummaries(50),
      mode: "serverless",
    });
  }
}

export async function POST(req: Request): Promise<Response> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return Response.json({ ok: false, error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = dispatchSchema.safeParse(raw);
  if (!parsed.success) {
    return Response.json(
      { ok: false, error: parsed.error.issues[0]?.message || "Invalid dispatch request" },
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

  if (body.action === "save_consult") {
    const updated = await withClinicContext(clinicId, async (client) => {
      const res = await client.query(
        `UPDATE encounters
         SET clinical_notes = $3,
             exam_notes = $4,
             plain_diagnosis = $5,
             status = CASE WHEN status = 'completed' THEN 'completed' ELSE 'in_consult' END
         WHERE clinic_id = $1 AND id = $2
         RETURNING id, clinical_notes, exam_notes, plain_diagnosis, status`,
        [clinicId, body.encounterId, body.clinicalNotes, body.examNotes, body.plainDiagnosis]
      );
      return res.rows[0] || null;
    });
    if (!updated) {
      return Response.json({ ok: false, error: "Encounter not found" }, { status: 404 });
    }
    return Response.json({ ok: true, encounter: updated });
  }

  if (body.action === "sign_and_send") {
    const out = await withClinicContext(clinicId, async (client) => {
      const encRes = await client.query<{
        id: string;
        patient_id: string;
        pill_guide_script: string | null;
        prescription_json: Array<{ brand?: string; salt?: string }>;
      }>(
        `SELECT id, patient_id, pill_guide_script, prescription_json
         FROM encounters
         WHERE clinic_id = $1 AND id = $2
         LIMIT 1`,
        [clinicId, body.encounterId]
      );
      const enc = encRes.rows[0];
      if (!enc) return { status: 404, error: "Encounter not found" };

      const rxVerRes = await client.query<{ id: string }>(
        `SELECT id FROM rx_versions
         WHERE clinic_id = $1 AND encounter_id = $2 AND status = 'signed'
         ORDER BY version_number DESC LIMIT 1`,
        [clinicId, body.encounterId]
      );
      const rxVersionId = rxVerRes.rows[0]?.id || null;

      const linesRes = await client.query<{
        brand_name: string;
        generic_salt: string;
      }>(
        `SELECT brand_name, generic_salt FROM rx_order_lines
         WHERE clinic_id = $1 AND rx_version_id = $2`,
        [clinicId, rxVersionId]
      );

      const medList =
        linesRes.rows.length > 0
          ? linesRes.rows
          : (enc.prescription_json || []).map((r) => ({
              brand_name: r.brand || "Medicine",
              generic_salt: r.salt || "",
            }));

      const precautions = medList.map((m) =>
        getMedicinePrecaution(m.brand_name, m.generic_salt)
      );

      const clinicRes = await client.query<{ name: string; upi_id: string }>(
        `SELECT name, upi_id FROM clinics WHERE id = $1`,
        [clinicId]
      );
      const clinicUpi = clinicRes.rows[0]?.upi_id || "careclinic@upi";
      const clinicName = clinicRes.rows[0]?.name || "Clinic";

      const orderRes = await client.query<{ upi_uri: string }>(
        `SELECT upi_uri FROM orders_and_bills
         WHERE clinic_id = $1 AND encounter_id = $2 LIMIT 1`,
        [clinicId, body.encounterId]
      );
      const upiUri =
        orderRes.rows[0]?.upi_uri ||
        `upi://pay?pa=${encodeURIComponent(clinicUpi)}&pn=${encodeURIComponent(clinicName)}&am=500.00&cu=INR`;

      const verRes = await client.query<{ next_ver: number }>(
        `SELECT COALESCE(MAX(summary_version), 0)::int + 1 AS next_ver
         FROM visit_summaries
         WHERE clinic_id = $1 AND encounter_id = $2`,
        [clinicId, body.encounterId]
      );
      const nextVer = verRes.rows[0]?.next_ver ?? 1;
      const followupDate = new Date(
        Date.now() + body.followupDays * 24 * 60 * 60 * 1000
      ).toISOString();

      const inserted = await client.query(
        `INSERT INTO visit_summaries (
           clinic_id, encounter_id, rx_version_id, summary_version,
           plain_diagnosis, advice, precautions_json, followup_date,
           red_flag_warnings, pill_guide, upi_uri, delivery_status, signed_by
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, $11, 'pending', $12)
         RETURNING *`,
        [
          clinicId,
          body.encounterId,
          rxVersionId,
          nextVer,
          body.plainDiagnosis,
          body.advice,
          JSON.stringify(precautions),
          followupDate,
          body.redFlagWarnings ||
            "Return immediately or visit emergency care if you develop chest pain, severe breathlessness, fainting, or high persistent fever.",
          enc.pill_guide_script ||
            "Take medicines after food as listed on your signed prescription.",
          upiUri,
          body.signedBy,
        ]
      );

      await client.query(
        `UPDATE encounters
         SET plain_diagnosis = $3, status = 'completed', finalized_at = COALESCE(finalized_at, NOW())
         WHERE clinic_id = $1 AND id = $2`,
        [clinicId, body.encounterId, body.plainDiagnosis]
      );

      await appendAuditChain(
        client,
        clinicId,
        "doctor",
        "VISIT_SUMMARY_SIGNED",
        body.encounterId,
        { summaryId: inserted.rows[0].id, version: nextVer }
      );

      return { status: 201, summary: inserted.rows[0] };
    });

    if ("error" in out) {
      return Response.json({ ok: false, error: out.error }, { status: out.status });
    }
    return Response.json({ ok: true, summary: out.summary }, { status: 201 });
  }

  // send_to_patient: generate one-time patient link and send via WhatsApp adapter
  const sendOut = await withClinicContext(clinicId, async (client) => {
    const res = await client.query<{
      id: string;
      encounter_id: string;
      patient_id: string;
      patient_name: string;
      patient_phone: string;
    }>(
      `SELECT vs.id, vs.encounter_id, e.patient_id, p.full_name AS patient_name, p.phone AS patient_phone
       FROM visit_summaries vs
       JOIN encounters e ON vs.encounter_id = e.id
       JOIN patients p ON e.patient_id = p.id
       WHERE vs.clinic_id = $1 AND vs.id = $2
       LIMIT 1`,
      [clinicId, body.summaryId]
    );
    return res.rows[0] || null;
  });

  if (!sendOut) {
    return Response.json({ ok: false, error: "Visit summary not found" }, { status: 404 });
  }

  const invite = await createEncounterPatientInvite(
    clinicId,
    sendOut.patient_id,
    sendOut.encounter_id,
    72 * 60
  );
  const patientLinkPath = `/patient?token=${encodeURIComponent(invite.rawToken)}`;
  const publicBase = process.env.PUBLIC_APP_URL?.trim() || "https://docdrop-sooty.vercel.app";
  const fullUrl = `${publicBase.replace(/\/$/, "")}${patientLinkPath}`;

  const waResult = await sendWhatsAppTemplate({
    toPhone: sendOut.patient_phone,
    templateName: "swasthya_visit_summary",
    bodyParams: [sendOut.patient_name, fullUrl],
  });

  const nextStatus = waResult.ok ? "sent" : "failed";

  await withClinicContext(clinicId, async (client) => {
    await client.query(
      `UPDATE visit_summaries
       SET delivery_status = $3,
           delivery_message_id = $4,
           updated_at = NOW()
       WHERE clinic_id = $1 AND id = $2`,
      [clinicId, sendOut.id, nextStatus, waResult.providerMessageId]
    );
    await appendAuditChain(
      client,
      clinicId,
      "receptionist",
      "VISIT_SUMMARY_DISPATCH_ATTEMPT",
      sendOut.encounter_id,
      { summaryId: sendOut.id, deliveryStatus: nextStatus, waStatus: waResult.status }
    );
  });

  return Response.json({
    ok: true,
    deliveryStatus: nextStatus,
    whatsappStatus: waResult.status,
    whatsappMessage: waResult.message,
    patientLinkPath,
  });
}
