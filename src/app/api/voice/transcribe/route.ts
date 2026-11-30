import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { cleanVoiceTranscript } from "../../../../lib/voiceCleaner.ts";
import {
  expandSnippetsInText,
  type VoicePortalCategory,
} from "../../../../lib/clinicStore.ts";
import { checkRateLimit } from "../../../../lib/security.ts";

export const dynamic = "force-dynamic";

const execFileAsync = promisify(execFile);

const LANG_NAMES: Record<string, string> = {
  en: "English",
  english: "English",
  hi: "Hindi",
  hindi: "Hindi",
  kn: "Kannada",
  kannada: "Kannada",
  ta: "Tamil",
  tamil: "Tamil",
  te: "Telugu",
  telugu: "Telugu",
  mr: "Marathi",
  marathi: "Marathi",
  bn: "Bengali",
  bengali: "Bengali",
  gu: "Gujarati",
  gujarati: "Gujarati",
  ml: "Malayalam",
  malayalam: "Malayalam",
  pa: "Punjabi",
  punjabi: "Punjabi",
  ur: "Urdu",
  urdu: "Urdu",
};

function getWhisperServerUrl(): string {
  return (
    process.env.WHISPER_SERVER_URL?.trim() || "http://127.0.0.1:8080"
  ).replace(/\/$/, "");
}

function getFileExtension(mimeType: string, fileName: string): string {
  const fromName = path.extname(fileName || "").replace(/^\./, "").toLowerCase();
  if (["webm", "ogg", "mp4", "m4a", "wav", "mp3", "aiff"].includes(fromName)) {
    return fromName;
  }
  const base = (mimeType || "").split(";")[0].trim().toLowerCase();
  if (base.includes("ogg")) return "ogg";
  if (base.includes("mp4") || base.includes("m4a")) return "mp4";
  if (base.includes("wav")) return "wav";
  if (base.includes("mp3") || base.includes("mpeg")) return "mp3";
  return "webm";
}

export async function GET(): Promise<Response> {
  const serverUrl = getWhisperServerUrl();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1500);
  try {
    const res = await fetch(`${serverUrl}/health`, {
      cache: "no-store",
      signal: controller.signal,
    });
    const ok = res.ok;
    return Response.json({
      ok,
      engine: "whisper.cpp-metal",
      serverUrl,
      model: process.env.WHISPER_MODEL_NAME || "large-v3-turbo-q5_0",
      languageMode: "auto",
      status: ok ? "ready" : "warming_up",
    });
  } catch {
    const hasCloudFallback = Boolean(
      process.env.GROQ_API_KEY?.trim() || process.env.GEMINI_API_KEY?.trim()
    );
    return Response.json(
      {
        ok: hasCloudFallback,
        engine: hasCloudFallback ? "cloud-fallback" : "whisper.cpp-metal",
        serverUrl,
        status: hasCloudFallback ? "ready" : "warming_up",
      },
      { status: hasCloudFallback ? 200 : 503 }
    );
  } finally {
    clearTimeout(timer);
  }
}

export async function POST(req: Request): Promise<Response> {
  const startedAt = Date.now();
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  const rl = checkRateLimit(`voice-transcribe:${ip}`, 60, 60_000);
  if (!rl.allowed) {
    return Response.json(
      { ok: false, error: "Too many voice requests. Please wait." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
    );
  }

  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return Response.json(
      { ok: false, error: "Expected multipart/form-data with an 'audio' file." },
      { status: 400 }
    );
  }

  const audio = formData.get("audio") ?? formData.get("file");
  const portalRaw = String(formData.get("portal") || "general").toLowerCase();
  const portal: VoicePortalCategory = (
    ["reception", "doctor", "patient", "pharmacy", "general"].includes(portalRaw)
      ? portalRaw
      : "general"
  ) as VoicePortalCategory;

  if (!(audio instanceof File) || audio.size === 0) {
    return Response.json(
      { ok: false, error: "Valid non-empty 'audio' file upload is required." },
      { status: 400 }
    );
  }
  if (audio.size > 20 * 1024 * 1024) {
    return Response.json(
      { ok: false, error: "Audio file exceeds 20 MB limit." },
      { status: 413 }
    );
  }

  const id = crypto.randomUUID();
  const ext = getFileExtension(audio.type, audio.name);
  const tmpIn = path.join(os.tmpdir(), `voice-in-${id}.${ext}`);
  const tmpWav = path.join(os.tmpdir(), `voice-16k-${id}.wav`);

  try {
    const rawBytes = Buffer.from(await audio.arrayBuffer());
    await fs.promises.writeFile(tmpIn, rawBytes);

    // High-pass + loudnorm + 16 kHz mono 16-bit PCM WAV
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
      "-af",
      "highpass=f=80,loudnorm",
      tmpWav,
    ]);

    const wavBytes = await fs.promises.readFile(tmpWav);
    let raw_text = "";
    let detected_language = "auto";
    let engineUsed = "whisper-server-local";

    // 1. Primary: Local whisper-server with 6s timeout
    try {
      const upstreamForm = new FormData();
      upstreamForm.append(
        "file",
        new Blob([wavBytes], { type: "audio/wav" }),
        "audio.wav"
      );
      upstreamForm.append("language", "auto");
      upstreamForm.append("response_format", "verbose_json");
      upstreamForm.append("temperature", "0.0");

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12_000);
      try {
        const res = await fetch(`${getWhisperServerUrl()}/inference`, {
          method: "POST",
          body: upstreamForm,
          signal: controller.signal,
        });
        if (!res.ok) throw new Error(`whisper-server HTTP ${res.status}`);
        const whisperJson = (await res.json()) as {
          text?: string;
          language?: string;
          detected_language?: string;
        };
        raw_text = (whisperJson.text || "").trim();
        detected_language = (
          whisperJson.language ||
          whisperJson.detected_language ||
          "auto"
        ).trim();
      } finally {
        clearTimeout(timer);
      }
    } catch (localErr) {
      const groqKey = process.env.GROQ_API_KEY?.trim();
      const geminiKey = process.env.GEMINI_API_KEY?.trim();
      if (groqKey) {
        const gForm = new FormData();
        gForm.append("file", new Blob([wavBytes], { type: "audio/wav" }), "audio.wav");
        gForm.append("model", "whisper-large-v3-turbo");
        gForm.append("response_format", "verbose_json");
        const gRes = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
          method: "POST",
          headers: { Authorization: `Bearer ${groqKey}` },
          body: gForm,
        });
        if (!gRes.ok) throw localErr;
        const gJson = (await gRes.json()) as { text?: string; language?: string };
        raw_text = (gJson.text || "").trim();
        detected_language = (gJson.language || "auto").trim();
        engineUsed = "groq-whisper-large-v3-turbo";
      } else if (geminiKey) {
        const gemRes = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(geminiKey)}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              contents: [
                {
                  parts: [
                    {
                      text: 'Transcribe accurately in the original spoken language. Return JSON: {"text":"...","language":"iso"}',
                    },
                    {
                      inline_data: {
                        mime_type: "audio/wav",
                        data: wavBytes.toString("base64"),
                      },
                    },
                  ],
                },
              ],
            }),
          }
        );
        if (!gemRes.ok) throw localErr;
        const gemJson = (await gemRes.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        const out = gemJson?.candidates?.[0]?.content?.parts?.[0]?.text || "";
        const m = out.match(/\{[\s\S]*\}/);
        const parsed = m ? (JSON.parse(m[0]) as { text?: string; language?: string }) : {};
        raw_text = (parsed.text || "").trim();
        detected_language = (parsed.language || "auto").trim();
        engineUsed = "gemini-2.5-flash";
      } else {
        throw localErr;
      }
    }

    const cleaned = await cleanVoiceTranscript(raw_text, detected_language, portal);
    const { final_text, matched_snippets } = expandSnippetsInText(
      cleaned.clean_text,
      portal
    );
    const latency_ms = Date.now() - startedAt;
    const langKey = detected_language.toLowerCase();
    const language_name =
      LANG_NAMES[langKey] ||
      (detected_language.length > 0
        ? detected_language.charAt(0).toUpperCase() + detected_language.slice(1)
        : "Auto");

    return Response.json({
      ok: true,
      portal,
      engine: engineUsed,
      raw_text,
      clean_text: cleaned.clean_text,
      final_text,
      detected_language,
      language_name,
      matched_snippets,
      edits_applied: cleaned.edits_applied,
      latency_ms,
      duration_ms: latency_ms,
    });
  } catch (err) {
    return Response.json(
      {
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : "Local voice transcription failed.",
      },
      { status: 500 }
    );
  } finally {
    await fs.promises.unlink(tmpIn).catch(() => {});
    await fs.promises.unlink(tmpWav).catch(() => {});
  }
}
