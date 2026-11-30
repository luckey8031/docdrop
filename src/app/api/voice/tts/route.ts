import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

export const dynamic = "force-dynamic";

const execFileAsync = promisify(execFile);

const ALLOWED_VOICES = new Set([
  "hi-IN-SwaraNeural",
  "hi-IN-MadhurNeural",
  "kn-IN-SapnaNeural",
  "ta-IN-PallaviNeural",
  "te-IN-ShrutiNeural",
  "mr-IN-AarohiNeural",
  "bn-IN-TanishaaNeural",
  "gu-IN-DhwaniNeural",
  "ml-IN-SobhanaNeural",
  "en-IN-NeerjaNeural",
  "en-IN-PrabhatNeural",
]);

/**
 * POST /api/voice/tts
 * Synthesizes natural neural speech using free `edge-tts` for the session's locked language voice.
 */
export async function POST(req: Request): Promise<Response> {
  let body: { text?: string; voice?: string };
  try {
    body = (await req.json()) as { text?: string; voice?: string };
  } catch {
    return Response.json({ ok: false, error: "Invalid JSON" }, { status: 400 });
  }

  const text = (body.text || "").trim().slice(0, 600);
  const voice = ALLOWED_VOICES.has(body.voice || "")
    ? String(body.voice)
    : "en-IN-NeerjaNeural";

  if (!text) {
    return Response.json({ ok: false, error: "text is required" }, { status: 400 });
  }

  const tmpMp3 = path.join(os.tmpdir(), `edge-tts-${crypto.randomUUID()}.mp3`);
  try {
    await execFileAsync(process.env.PYTHON_BIN || "python3", [
      "-m",
      "edge_tts",
      "--voice",
      voice,
      "--text",
      text,
      "--write-media",
      tmpMp3,
    ]);
    const mp3 = await fs.promises.readFile(tmpMp3);
    return new Response(mp3, {
      status: 200,
      headers: {
        "Content-Type": "audio/mpeg",
        "X-TTS-Voice": voice,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return Response.json(
      {
        ok: false,
        voice,
        fallback: "browser_speech_synthesis",
        error: err instanceof Error ? err.message : "edge-tts unavailable",
      },
      { status: 503 }
    );
  } finally {
    await fs.promises.unlink(tmpMp3).catch(() => {});
  }
}
