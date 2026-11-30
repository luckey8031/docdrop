/**
 * Phase 7: WhatsApp Business Platform (Meta Cloud API) Adapter.
 * Env-driven, zero hardcoded secrets, uses safeFetch SSRF protection (#05).
 * Returns truthful "not_connected" status when Meta credentials are unset.
 */

import { safeFetch, logSecure } from "../security.ts";

export interface WhatsAppTemplateRequest {
  toPhone: string;
  templateName:
    | "swasthya_booking_confirmed"
    | "swasthya_booking_reminder"
    | "swasthya_intake_link"
    | "swasthya_visit_summary"
    | "swasthya_followup_reminder";
  languageCode?: string;
  bodyParams: string[];
}

export interface WhatsAppSendResult {
  ok: boolean;
  status: "sent" | "not_connected" | "failed";
  providerMessageId: string | null;
  message: string;
}

export function getWhatsAppStatus(): {
  connected: boolean;
  label: "Connected" | "Not connected";
  phoneNumberIdConfigured: boolean;
  webhookSecretConfigured: boolean;
} {
  const token = process.env.WHATSAPP_ACCESS_TOKEN?.trim();
  const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();
  const webhookSecret = process.env.WHATSAPP_APP_SECRET?.trim();
  const connected = Boolean(token && phoneId);
  return {
    connected,
    label: connected ? "Connected" : "Not connected",
    phoneNumberIdConfigured: Boolean(phoneId),
    webhookSecretConfigured: Boolean(webhookSecret),
  };
}

export async function sendWhatsAppTemplate(
  req: WhatsAppTemplateRequest
): Promise<WhatsAppSendResult> {
  const token = process.env.WHATSAPP_ACCESS_TOKEN?.trim();
  const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();

  if (!token || !phoneId) {
    return {
      ok: false,
      status: "not_connected",
      providerMessageId: null,
      message:
        "WhatsApp Business API not connected. Set WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID.",
    };
  }

  const cleanPhone = req.toPhone.replace(/\D/g, "");
  const e164 = cleanPhone.length === 10 ? `91${cleanPhone}` : cleanPhone;

  try {
    const res = await safeFetch(
      `https://graph.facebook.com/v20.0/${encodeURIComponent(phoneId)}/messages`,
      ["graph.facebook.com"],
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          to: e164,
          type: "template",
          template: {
            name: req.templateName,
            language: { code: req.languageCode || "en" },
            components: [
              {
                type: "body",
                parameters: req.bodyParams.map((text) => ({
                  type: "text",
                  text,
                })),
              },
            ],
          },
        }),
      }
    );

    const data = (await res.json()) as {
      messages?: Array<{ id: string }>;
      error?: { message?: string };
    };

    if (!res.ok) {
      logSecure("warn", "WhatsApp send failed", {
        httpStatus: res.status,
        template: req.templateName,
      });
      return {
        ok: false,
        status: "failed",
        providerMessageId: null,
        message: data.error?.message || `WhatsApp API HTTP ${res.status}`,
      };
    }

    return {
      ok: true,
      status: "sent",
      providerMessageId: data.messages?.[0]?.id || null,
      message: "WhatsApp template accepted by Meta Cloud API.",
    };
  } catch (err) {
    return {
      ok: false,
      status: "failed",
      providerMessageId: null,
      message: err instanceof Error ? err.message : "WhatsApp delivery failed.",
    };
  }
}
