import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  createVoiceCallSession,
  generateEnglishDoctorBrief,
  processVoiceCallTurn,
  type VoiceCallSession,
} from "../../../../lib/voiceCallEngine.ts";
import { cleanVoiceTranscript } from "../../../../lib/voiceCleaner.ts";

export const dynamic = "force-dynamic";

const execFileAsync = promisify(execFile);

const globalForCallSessions = globalThis as unknown as {
  __swasthyaCallSessions?: Map<string, VoiceCallSession>;
};

function getSessionStore(): Map<string, VoiceCallSession> {
  if (!globalForCallSessions.__swasthyaCallSessions) {
    globalForCallSessions.__swasthyaCallSessions = new Map();
  }
  return globalForCallSessions.__swasthyaCallSessions;
}

async function transcribeWithLocalWhisper(
  audioFile: File,
  languageHint: string
): Promise<{ text: string; detectedLanguage: string }> {
  const id = crypto.randomUUID();
  const tmpIn = path.join(os.tmpdir(), `call-in-${id}.webm`);
  const tmpWav = path.join(os.tmpdir(), `call-16k-${id}.wav`);
  try {
    const bytes = Buffer.from(await audioFile.arrayBuffer());
    await fs.promises.writeFile(tmpIn, bytes);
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
    const wavBytes = await fs.promises.readFile(tmpWav);
    const fd = new FormData();
    fd.append("file", new Blob([wavBytes], { type: "audio/wav" }), "turn.wav");
    fd.append("language", languageHint);
    fd.append("response_format", "verbose_json");
    fd.append("temperature", "0.0");

    const serverUrl = (
      process.env.WHISPER_SERVER_URL?.trim() || "http://127.0.0.1:8080"
    ).replace(/\/$/, "");
    const res = await fetch(`${serverUrl}/inference`, {
      method: "POST",
      body: fd,
    });
    if (!res.ok) {
      throw new Error(`whisper-server HTTP ${res.status}`);
    }
    const json = (await res.json()) as {
      text?: string;
      language?: string;
      detected_language?: string;
    };
    const raw = (json.text || "").trim();
    const detected = (json.language || json.detected_language || "auto").trim();
    const cleaned = await cleanVoiceTranscript(raw, detected);
    return { text: cleaned.clean_text || raw, detectedLanguage: detected };
  } finally {
    await fs.promises.unlink(tmpIn).catch(() => {});
    await fs.promises.unlink(tmpWav).catch(() => {});
  }
}

/**
 * POST /api/voice/call
 * Supports both JSON (`start`, `turn` with text, `finish`) and multipart/form-data (`turn` with audio).
 */
export async function POST(req: Request): Promise<Response> {
  const store = getSessionStore();
  const contentType = req.headers.get("content-type") || "";

  // 1. Multipart audio turn
  if (contentType.includes("multipart/form-data")) {
    const fd = await req.formData();
    const sessionId = String(fd.get("sessionId") || "").trim();
    const audio = fd.get("audio");
    const session = store.get(sessionId);
    if (!session) {
      return Response.json(
        { ok: false, error: "Call session not found." },
        { status: 404 }
      );
    }
    if (!(audio instanceof File)) {
      return Response.json(
        { ok: false, error: "Audio file is required." },
        { status: 400 }
      );
    }

    try {
      // Turn 1 ALWAYS uses language=auto; subsequent turns keep auto for code-switching while LLM/TTS stay locked
      const { text, detectedLanguage } = await transcribeWithLocalWhisper(
        audio,
        "auto"
      );
      if (!text) {
        return Response.json(
          { ok: false, error: "No speech detected. Please speak again." },
          { status: 400 }
        );
      }
      const turnResult = processVoiceCallTurn(session, {
        patientText: text,
        whisperDetectedLanguage: detectedLanguage,
      });
      return Response.json({
        ok: true,
        patient_text: text,
        whisper_detected_language: detectedLanguage,
        ...turnResult,
      });
    } catch (err) {
      return Response.json(
        {
          ok: false,
          error:
            err instanceof Error
              ? err.message
              : "Could not transcribe voice call turn.",
        },
        { status: 502 }
      );
    }
  }

  // 2. JSON actions: start | turn (text) | finish
  let body: {
    action?: "start" | "turn" | "finish";
    sessionId?: string;
    mode?: "standalone" | "prebooking";
    doctorName?: string;
    slotTime?: string;
    text?: string;
    whisperDetectedLanguage?: string;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return Response.json({ ok: false, error: "Invalid JSON" }, { status: 400 });
  }

  if (body.action === "start") {
    const session = createVoiceCallSession({
      mode: body.mode ?? "standalone",
      doctorName: body.doctorName ?? null,
      slotTime: body.slotTime ?? null,
    });
    store.set(session.id, session);
    return Response.json({
      ok: true,
      session,
      assistantReply: session.turns[0].text,
      ttsVoice: session.tts_voice,
    });
  }

  const session = body.sessionId ? store.get(body.sessionId) : undefined;
  if (!session) {
    return Response.json(
      { ok: false, error: "Call session not found." },
      { status: 404 }
    );
  }

  if (body.action === "finish") {
    session.completed = true;
    session.summary = session.summary ?? generateEnglishDoctorBrief(session);
    return Response.json({
      ok: true,
      session,
      completed: true,
      summary: session.summary,
    });
  }

  if (body.action === "turn") {
    const text = (body.text || "").trim();
    if (!text) {
      return Response.json(
        { ok: false, error: "text is required for turn." },
        { status: 400 }
      );
    }
    const turnResult = processVoiceCallTurn(session, {
      patientText: text,
      whisperDetectedLanguage: body.whisperDetectedLanguage ?? null,
    });
    return Response.json({
      ok: true,
      patient_text: text,
      ...turnResult,
    });
  }

  return Response.json({ ok: false, error: "Unsupported action" }, { status: 400 });
}
