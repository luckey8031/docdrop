import {
  getTranscriptionEngineStatus,
  transcribe,
} from "../../../lib/transcription.ts";
import { checkRateLimit, validateMagicBytes } from "../../../lib/security.ts";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  return Response.json({
    ok: true,
    speech: getTranscriptionEngineStatus(),
  });
}

export async function POST(req: Request): Promise<Response> {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  const rl = checkRateLimit(`speech:${ip}`, 20, 60_000);
  if (!rl.allowed) {
    return Response.json(
      { ok: false, error: "Too many transcription requests. Please wait." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
    );
  }

  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return Response.json(
      { ok: false, error: "Expected multipart/form-data with audio field." },
      { status: 400 }
    );
  }

  const audio = formData.get("audio");
  const langHint = String(formData.get("langHint") || "").trim() || undefined;
  const beforeText = String(formData.get("beforeText") || "").trim() || undefined;
  if (!(audio instanceof File)) {
    return Response.json(
      { ok: false, error: "Audio file is required." },
      { status: 400 }
    );
  }

  if (audio.size > 10 * 1024 * 1024) {
    return Response.json(
      { ok: false, error: "Audio file exceeds 10 MB limit." },
      { status: 413 }
    );
  }

  const bytes = Buffer.from(await audio.arrayBuffer());
  const baseMime = (audio.type || "audio/webm").split(";")[0].trim();
  const magic = validateMagicBytes(bytes, baseMime);
  if (!magic.valid && baseMime !== "audio/ogg" && baseMime !== "audio/mp4") {
    return Response.json(
      { ok: false, error: "Invalid audio binary signature." },
      { status: 400 }
    );
  }

  const result = await transcribe(bytes, {
    langHint,
    mimeType: baseMime,
    beforeText,
  });

  return Response.json({
    ok: result.status === "connected",
    ...result,
  });
}
