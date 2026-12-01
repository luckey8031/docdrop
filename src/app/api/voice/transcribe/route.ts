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
export const maxDuration = 60;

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

function isLocalhostUrl(url: string): boolean {
  return /^https?:\/\/(127\.0\.0\.1|localhost|0\.0\.0\.0)(:\d+)?(\/|$)/i.test(url);
}

function canUseWhisperServer(): boolean {
  const url = getWhisperServerUrl();
  // On Vercel serverless, 127.0.0.1:8080 never exists — skip straight to cloud engines
  if (process.env.VERCEL === "1" && isLocalhostUrl(url)) {
    return false;
  }
  return true;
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

function getCleanMimeType(mimeType: string, ext: string): string {
  const base = (mimeType || "").split(";")[0].trim().toLowerCase();
  if (base.startsWith("audio/")) return base;
  if (ext === "wav") return "audio/wav";
  if (ext === "mp3") return "audio/mpeg";
  if (ext === "ogg") return "audio/ogg";
  if (ext === "mp4" || ext === "m4a") return "audio/mp4";
  return "audio/webm";
}

function normalizePortal(raw: string): VoicePortalCategory {
  const v = String(raw || "general").toLowerCase();
  return (
    ["reception", "doctor", "patient", "pharmacy", "general"].includes(v)
      ? v
      : "general"
  ) as VoicePortalCategory;
}

function getCloudProviderName(): string | null {
  if (process.env.GROQ_API_KEY?.trim()) return "groq-whisper-large-v3-turbo";
  if (process.env.OPENAI_API_KEY?.trim()) return "openai-whisper-1";
  if (process.env.GEMINI_API_KEY?.trim()) return "gemini-flash-lite-latest";
  return null;
}

export async function GET(): Promise<Response> {
  const serverUrl = getWhisperServerUrl();
  const cloudProvider = getCloudProviderName();

  if (canUseWhisperServer()) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    try {
      const res = await fetch(`${serverUrl}/health`, {
        cache: "no-store",
        signal: controller.signal,
      });
      if (res.ok) {
        return Response.json({
          ok: true,
          engine: "whisper.cpp-metal",
          serverUrl,
          model: process.env.WHISPER_MODEL_NAME || "large-v3-turbo-q5_0",
          languageMode: "auto",
          status: "ready",
        });
      }
    } catch {
      // fall through to cloud status
    } finally {
      clearTimeout(timer);
    }
  }

  return Response.json(
    {
      ok: Boolean(cloudProvider),
      engine: cloudProvider || "browser-speech-fallback",
      serverUrl: canUseWhisperServer() ? serverUrl : "vercel-serverless",
      languageMode: "auto",
      status: cloudProvider ? "ready" : "browser_fallback",
    },
    { status: cloudProvider ? 200 : 200 }
  );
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

  // JSON mode: clean + snippet-expand browser Web Speech API transcript
  const contentType = req.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    try {
      const body = (await req.json()) as {
        text?: string;
        detected_language?: string;
        portal?: string;
      };
      const raw_text = String(body.text || "").trim();
      if (!raw_text) {
        return Response.json(
          { ok: false, error: "Non-empty 'text' is required." },
          { status: 400 }
        );
      }
      const portal = normalizePortal(body.portal || "general");
      const detected_language = String(body.detected_language || "auto").trim();
      const cleaned = await cleanVoiceTranscript(raw_text, detected_language, portal);
      const { final_text, matched_snippets } = expandSnippetsInText(
        cleaned.clean_text,
        portal
      );
      const latency_ms = Date.now() - startedAt;
      const langKey = detected_language.toLowerCase().split("-")[0];
      const language_name =
        LANG_NAMES[langKey] ||
        (detected_language.length > 0
          ? detected_language.charAt(0).toUpperCase() + detected_language.slice(1)
          : "Auto");
      return Response.json({
        ok: true,
        portal,
        engine: "browser-speech-cleaned",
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
          error: err instanceof Error ? err.message : "Invalid JSON payload.",
        },
        { status: 400 }
      );
    }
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
  const portal = normalizePortal(String(formData.get("portal") || "general"));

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
  const rawMime = getCleanMimeType(audio.type, ext);
  const tmpIn = path.join(os.tmpdir(), `voice-in-${id}.${ext}`);
  const tmpWav = path.join(os.tmpdir(), `voice-16k-${id}.wav`);

  try {
    const rawBytes = Buffer.from(await audio.arrayBuffer());

    // Optional ffmpeg normalization (available locally / Docker; skipped cleanly on Vercel serverless)
    let uploadBytes: Buffer = rawBytes;
    let uploadMime = rawMime;
    let uploadName = `audio.${ext}`;

    if (process.env.VERCEL !== "1") {
      try {
        await fs.promises.writeFile(tmpIn, rawBytes);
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
        uploadBytes = await fs.promises.readFile(tmpWav);
        uploadMime = "audio/wav";
        uploadName = "audio.wav";
      } catch {
        // Fallback to raw browser audio (WebM/MP4/OGG/WAV) if ffmpeg is absent
        uploadBytes = rawBytes;
        uploadMime = rawMime;
        uploadName = `audio.${ext}`;
      }
    }

    const uploadBlob = new Blob([new Uint8Array(uploadBytes)], {
      type: uploadMime,
    });
    let raw_text = "";
    let detected_language = "auto";
    let engineUsed = "whisper-server-local";
    let lastError: unknown = null;

    // 1. Primary (local / Docker / remote whisper-server)
    if (canUseWhisperServer()) {
      try {
        const upstreamForm = new FormData();
        upstreamForm.append(
          "file",
          uploadBlob,
          uploadName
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
        lastError = localErr;
      }
    }

    // 2. Cloud Fallback A: Groq Whisper Large v3 Turbo (99-lang auto-detect, native WebM/MP4/OGG/WAV)
    if (!raw_text && process.env.GROQ_API_KEY?.trim()) {
      try {
        const gForm = new FormData();
        gForm.append(
          "file",
          uploadBlob,
          uploadName
        );
        gForm.append("model", "whisper-large-v3-turbo");
        gForm.append("response_format", "verbose_json");
        gForm.append("temperature", "0");
        const gRes = await fetch(
          "https://api.groq.com/openai/v1/audio/transcriptions",
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${process.env.GROQ_API_KEY.trim()}`,
            },
            body: gForm,
          }
        );
        if (!gRes.ok) {
          throw new Error(`Groq STT HTTP ${gRes.status}: ${await gRes.text()}`);
        }
        const gJson = (await gRes.json()) as { text?: string; language?: string };
        raw_text = (gJson.text || "").trim();
        detected_language = (gJson.language || "auto").trim();
        engineUsed = "groq-whisper-large-v3-turbo";
      } catch (err) {
        lastError = err;
      }
    }

    // 3. Cloud Fallback B: OpenAI Whisper-1 (99-lang auto-detect, native WebM/MP4/OGG/WAV)
    if (!raw_text && process.env.OPENAI_API_KEY?.trim()) {
      try {
        const oForm = new FormData();
        oForm.append(
          "file",
          uploadBlob,
          uploadName
        );
        oForm.append("model", "whisper-1");
        oForm.append("response_format", "verbose_json");
        const oRes = await fetch(
          "https://api.openai.com/v1/audio/transcriptions",
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${process.env.OPENAI_API_KEY.trim()}`,
            },
            body: oForm,
          }
        );
        if (!oRes.ok) {
          throw new Error(`OpenAI STT HTTP ${oRes.status}: ${await oRes.text()}`);
        }
        const oJson = (await oRes.json()) as { text?: string; language?: string };
        raw_text = (oJson.text || "").trim();
        detected_language = (oJson.language || "auto").trim();
        engineUsed = "openai-whisper-1";
      } catch (err) {
        lastError = err;
      }
    }

    // 4. Cloud Fallback C: Gemini Flash multimodal audio transcription (resilient model list)
    if (!raw_text && process.env.GEMINI_API_KEY?.trim()) {
      const geminiModels = [
        process.env.GEMINI_STT_MODEL?.trim(),
        "gemini-flash-lite-latest",
        "gemini-flash-latest",
        "gemini-3.1-flash-lite",
        "gemini-3-flash-preview",
        "gemini-2.5-flash-lite",
      ].filter((m): m is string => Boolean(m));

      const geminiBody = JSON.stringify({
        contents: [
          {
            parts: [
              {
                text: 'Transcribe this clinical audio accurately in the exact original spoken language (Hindi, Hinglish, English, Tamil, Kannada, etc.). Do not translate. Return strict JSON only: {"text":"...","language":"iso_code"}',
              },
              {
                inline_data: {
                  mime_type: uploadMime,
                  data: uploadBytes.toString("base64"),
                },
              },
            ],
          },
        ],
      });

      for (const model of geminiModels) {
        try {
          const gemRes = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(process.env.GEMINI_API_KEY.trim())}`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: geminiBody,
            }
          );
          if (!gemRes.ok) {
            lastError = new Error(`Gemini STT (${model}) HTTP ${gemRes.status}`);
            continue;
          }
          const gemJson = (await gemRes.json()) as {
            candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
          };
          const out = gemJson?.candidates?.[0]?.content?.parts?.[0]?.text || "";
          const m = out.match(/\{[\s\S]*\}/);
          const parsed = m
            ? (JSON.parse(m[0]) as { text?: string; language?: string })
            : { text: out.trim(), language: "auto" };
          const candidateText = (parsed.text || "").trim();
          if (candidateText) {
            raw_text = candidateText;
            detected_language = (parsed.language || "auto").trim();
            engineUsed = model;
            break;
          }
        } catch (err) {
          lastError = err;
        }
      }
    }

    if (!raw_text) {
      return Response.json(
        {
          ok: false,
          code: "NO_CLOUD_STT_KEY",
          error:
            lastError instanceof Error
              ? lastError.message
              : "Add GROQ_API_KEY (free at console.groq.com) or GEMINI_API_KEY in Vercel Environment Variables for server-side 99-language voice transcription.",
        },
        { status: 503 }
      );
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
            : "Voice transcription failed.",
      },
      { status: 500 }
    );
  } finally {
    await fs.promises.unlink(tmpIn).catch(() => {});
    await fs.promises.unlink(tmpWav).catch(() => {});
  }
}
