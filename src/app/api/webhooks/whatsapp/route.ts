import { resolveClinicId, withClinicContext } from "../../../../lib/db.ts";
import { verifyHmacSha256Signature, logSecure } from "../../../../lib/security.ts";

export const dynamic = "force-dynamic";

/**
 * Phase 7: Meta WhatsApp Cloud API Webhook (GET verification + POST signed events).
 * Enforces Security Control #17: raw-body HMAC-SHA256 verification before parsing.
 */
export async function GET(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const mode = url.searchParams.get("hub.mode");
  const token = url.searchParams.get("hub.verify_token");
  const challenge = url.searchParams.get("hub.challenge");
  const expectedToken = process.env.WHATSAPP_VERIFY_TOKEN?.trim();

  if (mode === "subscribe" && expectedToken && token === expectedToken && challenge) {
    return new Response(challenge, { status: 200 });
  }
  return Response.json({ ok: false, error: "Webhook verification failed." }, { status: 403 });
}

export async function POST(req: Request): Promise<Response> {
  const rawBody = await req.text();
  const sigHeader = req.headers.get("x-hub-signature-256");
  const secret = process.env.WHATSAPP_APP_SECRET?.trim() || "";

  if (!verifyHmacSha256Signature(rawBody, sigHeader, secret, "sha256=")) {
    return Response.json(
      { ok: false, error: "Invalid or missing X-Hub-Signature-256 header." },
      { status: 401 }
    );
  }

  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(rawBody) as Record<string, unknown>;
  } catch {
    return Response.json({ ok: false, error: "Invalid JSON body." }, { status: 400 });
  }

  const clinicId = resolveClinicId(null);
  const entries = Array.isArray(payload.entry) ? payload.entry : [];

  for (const entry of entries as Array<Record<string, unknown>>) {
    const changes = Array.isArray(entry.changes) ? entry.changes : [];
    for (const change of changes as Array<Record<string, unknown>>) {
      const value = (change.value || {}) as Record<string, unknown>;

      // 1. Delivery status updates (sent / delivered / read / failed)
      const statuses = Array.isArray(value.statuses) ? value.statuses : [];
      for (const st of statuses as Array<Record<string, unknown>>) {
        const msgId = String(st.id || "");
        const statusVal = String(st.status || "");
        if (!msgId || !["sent", "delivered", "read", "failed"].includes(statusVal)) continue;

        await withClinicContext(clinicId, async (client) => {
          await client.query(
            `INSERT INTO webhook_events (clinic_id, provider, event_id, event_type, payload_json)
             VALUES ($1, 'whatsapp', $2, $3, $4::jsonb)
             ON CONFLICT (event_id) DO NOTHING`,
            [clinicId, `wa-st-${msgId}-${statusVal}`, `status:${statusVal}`, JSON.stringify(st)]
          );
          await client.query(
            `UPDATE visit_summaries
             SET delivery_status = $2, updated_at = NOW()
             WHERE clinic_id = $1 AND delivery_message_id = $3`,
            [clinicId, statusVal, msgId]
          );
        });
      }

      // 2. Inbound patient messages (STOP / START / CANCEL / RESCHEDULE)
      const messages = Array.isArray(value.messages) ? value.messages : [];
      for (const msg of messages as Array<Record<string, unknown>>) {
        const msgId = String(msg.id || "");
        const fromPhone = String(msg.from || "").replace(/\D/g, "").slice(-10);
        const textObj = (msg.text || {}) as Record<string, unknown>;
        const textBody = String(textObj.body || "").trim().toUpperCase();
        if (!msgId || !fromPhone) continue;

        await withClinicContext(clinicId, async (client) => {
          const dedup = await client.query(
            `INSERT INTO webhook_events (clinic_id, provider, event_id, event_type, payload_json)
             VALUES ($1, 'whatsapp', $2, 'inbound_message', $3::jsonb)
             ON CONFLICT (event_id) DO NOTHING
             RETURNING id`,
            [clinicId, `wa-msg-${msgId}`, JSON.stringify({ from: "[PHONE_REDACTED]", keyword: textBody.slice(0, 24) })]
          );
          if (dedup.rows.length === 0) return; // Idempotent replay

          const patRes = await client.query<{ id: string }>(
            `SELECT id FROM patients
             WHERE clinic_id = $1 AND RIGHT(REGEXP_REPLACE(phone, '\\D', '', 'g'), 10) = $2
             LIMIT 1`,
            [clinicId, fromPhone]
          );
          const patientId = patRes.rows[0]?.id;
          if (!patientId) return;

          if (textBody === "STOP" || textBody === "UNSUBSCRIBE") {
            await client.query(
              `INSERT INTO patient_consents (clinic_id, patient_id, consent_type, granted, purpose, withdrawn_at)
               VALUES
                 ($1, $2, 'whatsapp_opt_in', FALSE, 'Patient sent STOP on WhatsApp', NOW()),
                 ($1, $2, 'call_permission', FALSE, 'Patient sent STOP on WhatsApp', NOW())`,
              [clinicId, patientId]
            );
            await client.query(
              `UPDATE callback_jobs
               SET status = 'cancelled', notes = 'Cancelled via WhatsApp STOP', updated_at = NOW()
               WHERE clinic_id = $1 AND patient_id = $2 AND status IN ('scheduled', 'dialing')`,
              [clinicId, patientId]
            );
          } else if (textBody === "CANCEL") {
            await client.query(
              `UPDATE bookings
               SET status = 'cancelled', updated_at = NOW()
               WHERE clinic_id = $1 AND patient_id = $2 AND status IN ('booked', 'intake_done')`,
              [clinicId, patientId]
            );
          }
        });
      }
    }
  }

  logSecure("info", "Processed signed WhatsApp webhook", { entryCount: entries.length });
  return Response.json({ ok: true });
}
