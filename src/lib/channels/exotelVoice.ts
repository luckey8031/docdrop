/**
 * Phase 7: Exotel Outbound Telephony & Voicebot Adapter.
 * Env-driven, zero hardcoded secrets, uses safeFetch SSRF protection (#05).
 * Respects quiet hours and returns truthful "not_connected" when Exotel creds are unset.
 */

import { safeFetch, logSecure } from "../security.ts";

export interface OutboundCallRequest {
  toPhone: string;
  encounterId: string;
  clinicId: string;
  languageHint?: string;
}

export interface OutboundCallResult {
  ok: boolean;
  status: "dialing" | "not_connected" | "failed" | "quiet_hours";
  providerCallSid: string | null;
  message: string;
}

export function isWithinQuietHours(now = new Date()): boolean {
  // India IST quiet hours: 21:30 to 07:30 unless overridden via ALLOW_QUIET_HOURS_CALLS=true
  if (process.env.ALLOW_QUIET_HOURS_CALLS === "true") return false;
  const istHour = (now.getUTCHours() + 5 + (now.getUTCMinutes() + 30 >= 60 ? 1 : 0)) % 24;
  return istHour >= 22 || istHour < 7;
}

export function getExotelStatus(): {
  connected: boolean;
  label: "Connected" | "Not connected";
  callerIdConfigured: boolean;
} {
  const sid = process.env.EXOTEL_ACCOUNT_SID?.trim();
  const key = process.env.EXOTEL_API_KEY?.trim();
  const token = process.env.EXOTEL_API_TOKEN?.trim();
  const callerId = process.env.EXOTEL_CALLER_ID?.trim();
  const connected = Boolean(sid && key && token && callerId);
  return {
    connected,
    label: connected ? "Connected" : "Not connected",
    callerIdConfigured: Boolean(callerId),
  };
}

export async function triggerExotelOutboundCall(
  req: OutboundCallRequest
): Promise<OutboundCallResult> {
  if (isWithinQuietHours()) {
    return {
      ok: false,
      status: "quiet_hours",
      providerCallSid: null,
      message: "Deferred: outside permitted calling hours (07:00–22:00 IST).",
    };
  }

  const sid = process.env.EXOTEL_ACCOUNT_SID?.trim();
  const apiKey = process.env.EXOTEL_API_KEY?.trim();
  const apiToken = process.env.EXOTEL_API_TOKEN?.trim();
  const callerId = process.env.EXOTEL_CALLER_ID?.trim();
  const appUrl = process.env.PUBLIC_APP_URL?.trim();

  if (!sid || !apiKey || !apiToken || !callerId || !appUrl) {
    return {
      ok: false,
      status: "not_connected",
      providerCallSid: null,
      message:
        "Exotel telephony not connected. Configure EXOTEL_ACCOUNT_SID, EXOTEL_API_KEY, EXOTEL_API_TOKEN, EXOTEL_CALLER_ID, and PUBLIC_APP_URL.",
    };
  }

  const authHeader = Buffer.from(`${apiKey}:${apiToken}`).toString("base64");
  const form = new URLSearchParams({
    From: req.toPhone.replace(/\D/g, "").slice(-10),
    CallerId: callerId,
    Url: `${appUrl.replace(/\/$/, "")}/api/webhooks/exotel?encounterId=${encodeURIComponent(req.encounterId)}`,
    StatusCallback: `${appUrl.replace(/\/$/, "")}/api/webhooks/exotel`,
  });

  try {
    const res = await safeFetch(
      `https://api.exotel.com/v1/Accounts/${encodeURIComponent(sid)}/Calls/connect.json`,
      ["api.exotel.com"],
      {
        method: "POST",
        headers: {
          Authorization: `Basic ${authHeader}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: form.toString(),
      }
    );

    const data = (await res.json()) as {
      Call?: { Sid?: string };
      RestException?: { Message?: string };
    };

    if (!res.ok) {
      logSecure("warn", "Exotel outbound call failed", { httpStatus: res.status });
      return {
        ok: false,
        status: "failed",
        providerCallSid: null,
        message: data.RestException?.Message || `Exotel HTTP ${res.status}`,
      };
    }

    return {
      ok: true,
      status: "dialing",
      providerCallSid: data.Call?.Sid || null,
      message: "Outbound call initiated via Exotel.",
    };
  } catch (err) {
    return {
      ok: false,
      status: "failed",
      providerCallSid: null,
      message: err instanceof Error ? err.message : "Exotel call trigger failed.",
    };
  }
}
