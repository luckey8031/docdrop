import { resolveClinicId, withClinicContext } from "../../../../lib/db.ts";
import { verifyHmacSha256Signature, logSecure } from "../../../../lib/security.ts";

export const dynamic = "force-dynamic";

/**
 * Phase 7: Exotel Voicebot & Call Status Webhook.
 * Enforces Security Control #17: raw-body HMAC-SHA256 signature verification.
 * Handles DTMF consent & language selection (1 = Consent / Continue, 2 = Decline).
 */
export async function POST(req: Request): Promise<Response> {
  const rawBody = await req.text();
  const sigHeader = req.headers.get("x-exotel-signature");
  const secret = process.env.EXOTEL_WEBHOOK_SECRET?.trim() || "";

  if (!verifyHmacSha256Signature(rawBody, sigHeader, secret, "sha256=")) {
    return Response.json(
      { ok: false, error: "Invalid or missing X-Exotel-Signature header." },
      { status: 401 }
    );
  }

  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(rawBody) as Record<string, unknown>;
  } catch {
    return Response.json({ ok: false, error: "Invalid JSON body." }, { status: 400 });
  }

  const clinicId = resolveClinicId(String(payload.clinicId || "") || null);
  const callSid = String(payload.CallSid || payload.callSid || "");
  const callStatus = String(payload.Status || payload.status || "").toLowerCase();
  const digits = String(payload.digits || payload.Digits || "").trim();

  if (!callSid) {
    return Response.json({ ok: false, error: "CallSid required" }, { status: 400 });
  }

  await withClinicContext(clinicId, async (client) => {
    await client.query(
      `INSERT INTO webhook_events (clinic_id, provider, event_id, event_type, payload_json)
       VALUES ($1, 'exotel', $2, $3, $4::jsonb)
       ON CONFLICT (event_id) DO NOTHING`,
      [clinicId, `exo-${callSid}-${callStatus || digits || "ev"}`, `call:${callStatus}`, JSON.stringify({ callSid, callStatus, digits })]
    );

    if (digits === "2") {
      await client.query(
        `UPDATE callback_jobs
         SET status = 'declined', notes = 'Patient pressed 2 to decline automated call', updated_at = NOW()
         WHERE clinic_id = $1 AND provider_ref = $2 AND status <> 'completed'`,
        [clinicId, callSid]
      );
    } else if (callStatus === "completed") {
      await client.query(
        `UPDATE callback_jobs
         SET status = CASE WHEN status = 'completed' THEN 'completed' ELSE 'answered' END,
             updated_at = NOW()
         WHERE clinic_id = $1 AND provider_ref = $2`,
        [clinicId, callSid]
      );
    } else if (callStatus === "failed" || callStatus === "no-answer" || callStatus === "busy") {
      await client.query(
        `UPDATE callback_jobs
         SET status = 'failed', notes = $3, updated_at = NOW()
         WHERE clinic_id = $1 AND provider_ref = $2 AND status <> 'completed'`,
        [clinicId, callSid, `Carrier status: ${callStatus}`]
      );
    }
  });

  logSecure("info", "Processed signed Exotel webhook", { callSid, callStatus });
  return Response.json({ ok: true });
}
