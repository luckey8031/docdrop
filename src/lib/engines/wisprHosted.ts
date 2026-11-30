/**
 * Official Wispr Flow Voice Interface API Adapter
 * - WebSocket Client Token Generation: POST https://platform-api.wisprflow.ai/api/v1/dash/generate_access_token
 * - WebSocket Client Streaming URL:    wss://platform-api.wisprflow.ai/api/v1/dash/client_ws?client_key=Bearer%20<token>
 * - REST Fallback:                     POST https://platform-api.wisprflow.ai/api/v1/dash/api
 *
 * Security:
 * - Permanent `WISPR_API_KEY` stays strictly on the backend (never exposed to browser bundles).
 * - Outbound calls SSRF-allowlisted to `platform-api.wisprflow.ai`.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { safeFetch } from "../security.ts";

const execFileAsync = promisify(execFile);

export type WisprLanguageMode = "en" | "hi-en";

export interface WisprFlowApiOutput {
  ok: boolean;
  text: string;
  lang: string;
  status: "connected" | "not_connected" | "failed";
  message: string;
}

export interface WisprClientTokenResult {
  ok: boolean;
  missingKey?: boolean;
  accessToken?: string;
  expiresIn?: number;
  wsUrl?: string;
  dictionaryContext: string[];
  message: string;
}

const CLINIC_CORE_VOCABULARY: string[] = [
  // Departments
  "General Medicine",
  "Pediatrics",
  "Gynecology",
  "Obstetrics",
  "Orthopedics",
  "Cardiology",
  "Dermatology",
  "ENT",
  "Ophthalmology",
  "Pulmonology",
  "Neurology",
  "Diabetology",
  // Clinicians
  "Dr. Priya Nair",
  "Dr. Arjun Mehta",
  "Dr. Kavita Rao",
  "Dr. Suresh Kulkarni",
  "Dr. Ananya Deshmukh",
  "Dr. Rajesh Iyer",
  // Clinic & Indian intake vocabulary
  "SwasthyaFlow",
  "DocDrop",
  "CareClinic",
  "OPD",
  "Hinglish",
  "SpO2",
  "BP",
  "CBC",
  "HbA1c",
];

let cachedDictionaryTerms: string[] | null = null;

export function getClinicDictionaryContext(): string[] {
  if (cachedDictionaryTerms) return cachedDictionaryTerms;
  const merged = new Set<string>(CLINIC_CORE_VOCABULARY);
  try {
    const csvPath = path.resolve(
      process.cwd(),
      "public",
      "wispr_pack",
      "wispr_dictionary.csv"
    );
    const raw = fs.readFileSync(csvPath, "utf8");
    const lines = raw.split(/\r?\n/).slice(1);
    for (const line of lines) {
      const term = line.split(",")[0]?.replace(/^"|"$/g, "").trim();
      if (term) merged.add(term);
      if (merged.size >= 100) break;
    }
  } catch {
    for (const fallback of [
      "Augmentin 625",
      "Azithral 500",
      "Dolo 650",
      "Calpol",
      "Metformin",
      "Telma 40",
      "Ultracet",
      "Pan 40",
    ]) {
      merged.add(fallback);
    }
  }
  cachedDictionaryTerms = Array.from(merged).slice(0, 100);
  return cachedDictionaryTerms;
}

export function isHostedWisprEnabled(): boolean {
  return Boolean(process.env.WISPR_API_KEY?.trim());
}

/**
 * Resolve Wispr Flow `languages` expected-language hint array:
 * - English mode -> ["en"]
 * - Mixed Hindi-English / Hinglish -> ["hi", "en"]
 */
export function resolveWisprLanguages(langHint?: string): string[] {
  const hint = (langHint || "").trim().toLowerCase();
  if (hint === "en" || hint === "en-in" || hint === "en-us" || hint === "english") {
    return ["en"];
  }
  if (
    !hint ||
    hint === "hi-en" ||
    hint === "hinglish" ||
    hint === "mixed" ||
    hint === "auto" ||
    hint === "hi" ||
    hint === "hi-in"
  ) {
    return ["hi", "en"];
  }
  const iso = hint.split(/[-_]/)[0];
  return iso && iso.length === 2 ? [iso, "en"] : ["hi", "en"];
}

/**
 * Issue a short-lived client JWT from Wispr Flow's `/generate_access_token` endpoint
 * so the browser can stream directly to `client_ws` without ever seeing `WISPR_API_KEY`.
 */
export async function generateWisprClientToken(options?: {
  clientId?: string;
  durationSecs?: number;
  userName?: string;
}): Promise<WisprClientTokenResult> {
  const dictionaryContext = getClinicDictionaryContext();
  const apiKey = process.env.WISPR_API_KEY?.trim();
  if (!apiKey) {
    return {
      ok: false,
      missingKey: true,
      dictionaryContext,
      message:
        "WISPR_API_KEY is not configured on the server. Add WISPR_API_KEY to .env.local (from platform.wisprflow.ai) to enable live Wispr Flow voice intake.",
    };
  }

  const tokenEndpoint =
    process.env.WISPR_TOKEN_API_URL?.trim() ||
    "https://platform-api.wisprflow.ai/api/v1/dash/generate_access_token";

  const clientId = options?.clientId || `docdrop-${crypto.randomUUID()}`;
  const durationSecs = Math.max(60, Math.min(3600, options?.durationSecs ?? 600));

  try {
    const res = await safeFetch(
      tokenEndpoint,
      ["platform-api.wisprflow.ai", "api.wisprflow.ai"],
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          client_id: clientId,
          duration_secs: durationSecs,
          metadata: {
            user_name: options?.userName || "SwasthyaFlow Clinic Staff",
            company: "SwasthyaFlow DocDrop",
          },
        }),
      }
    );

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      return {
        ok: false,
        dictionaryContext,
        message: `Wispr Flow token endpoint returned HTTP ${res.status}${
          errText ? `: ${errText.slice(0, 140)}` : ""
        }`,
      };
    }

    const data = (await res.json()) as {
      access_token?: string;
      expires_in?: number;
    };

    if (!data.access_token) {
      return {
        ok: false,
        dictionaryContext,
        message: "Wispr Flow token response did not include access_token.",
      };
    }

    const wsBase =
      process.env.WISPR_CLIENT_WS_URL?.trim() ||
      "wss://platform-api.wisprflow.ai/api/v1/dash/client_ws";
    const wsUrl = `${wsBase}?client_key=${encodeURIComponent(
      `Bearer ${data.access_token}`
    )}`;

    return {
      ok: true,
      accessToken: data.access_token,
      expiresIn: Number(data.expires_in ?? durationSecs),
      wsUrl,
      dictionaryContext,
      message: "Short-lived Wispr Flow client token issued.",
    };
  } catch (err) {
    return {
      ok: false,
      dictionaryContext,
      message:
        err instanceof Error
          ? `Could not reach Wispr Flow token service: ${err.message}`
          : "Could not reach Wispr Flow token service.",
    };
  }
}

async function convertTo16kMonoWav(audioBytes: Uint8Array): Promise<Buffer> {
  // If already a valid 16 kHz mono 16-bit PCM WAV, skip ffmpeg overhead
  if (
    audioBytes.byteLength >= 44 &&
    audioBytes[0] === 0x52 &&
    audioBytes[1] === 0x49 &&
    audioBytes[2] === 0x46 &&
    audioBytes[3] === 0x46
  ) {
    const view = new DataView(
      audioBytes.buffer,
      audioBytes.byteOffset,
      audioBytes.byteLength
    );
    const audioFormat = view.getUint16(20, true);
    const numChannels = view.getUint16(22, true);
    const sampleRate = view.getUint32(24, true);
    const bitsPerSample = view.getUint16(34, true);
    if (
      audioFormat === 1 &&
      numChannels === 1 &&
      sampleRate === 16000 &&
      bitsPerSample === 16
    ) {
      return Buffer.from(audioBytes);
    }
  }

  const id = crypto.randomUUID();
  const tmpIn = path.join(os.tmpdir(), `wispr-in-${id}.webm`);
  const tmpWav = path.join(os.tmpdir(), `wispr-wav-${id}.wav`);
  try {
    fs.writeFileSync(tmpIn, Buffer.from(audioBytes));
    await execFileAsync(process.env.FFMPEG_BIN || "ffmpeg", [
      "-y",
      "-i",
      tmpIn,
      "-ar",
      "16000",
      "-ac",
      "1",
      "-c:a",
      "pcm_s16le",
      tmpWav,
    ]);
    return fs.readFileSync(tmpWav);
  } finally {
    try {
      if (fs.existsSync(tmpIn)) fs.unlinkSync(tmpIn);
    } catch {}
    try {
      if (fs.existsSync(tmpWav)) fs.unlinkSync(tmpWav);
    } catch {}
  }
}

export async function transcribeWithWisprHosted(
  audioBytes: Uint8Array,
  options?: {
    langHint?: string;
    beforeText?: string;
    userIdentifier?: string;
  }
): Promise<WisprFlowApiOutput> {
  const apiKey = process.env.WISPR_API_KEY?.trim();
  if (!apiKey) {
    return {
      ok: false,
      text: "",
      lang: options?.langHint || "hi-en",
      status: "not_connected",
      message:
        "WISPR_API_KEY is not configured on the server. Add WISPR_API_KEY to .env.local to enable Wispr Flow voice recognition.",
    };
  }

  const endpoint =
    process.env.WISPR_HOSTED_API_URL?.trim() ||
    "https://platform-api.wisprflow.ai/api/v1/dash/api";

  try {
    const wavBuf = await convertTo16kMonoWav(audioBytes);
    const base64Audio = wavBuf.toString("base64");
    const languageArray = resolveWisprLanguages(options?.langHint);

    const payload: Record<string, unknown> = {
      audio: base64Audio,
      language: languageArray,
      context: {
        app: {
          name: "SwasthyaFlow DocDrop Clinic OS",
          type: "other",
        },
        dictionary_context: getClinicDictionaryContext(),
        ...(options?.userIdentifier
          ? { user_identifier: options.userIdentifier }
          : {}),
        ...(options?.beforeText
          ? {
              textbox_contents: {
                before_text: options.beforeText.slice(-400),
                selected_text: "",
                after_text: "",
              },
            }
          : {}),
      },
    };

    const res = await safeFetch(
      endpoint,
      ["platform-api.wisprflow.ai", "api.wisprflow.ai"],
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      }
    );

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      return {
        ok: false,
        text: "",
        lang: options?.langHint || "hi-en",
        status: "failed",
        message: `Wispr Flow API HTTP ${res.status}${
          errText ? `: ${errText.slice(0, 140)}` : ""
        }`,
      };
    }

    const data = (await res.json()) as {
      text?: string;
      detected_language?: string;
      language?: string;
    };
    const text = (data.text || "").trim();
    const detected =
      data.detected_language || data.language || languageArray.join(",");

    return {
      ok: Boolean(text),
      text,
      lang: detected,
      status: "connected",
      message: "Transcribed via official Wispr Flow Voice Interface API.",
    };
  } catch (err) {
    return {
      ok: false,
      text: "",
      lang: options?.langHint || "hi-en",
      status: "failed",
      message: err instanceof Error ? err.message : "Wispr Flow API failed.",
    };
  }
}
