import crypto from "node:crypto";
import { cleanVoiceTranscript } from "../../../../lib/voiceCleaner.ts";
import { getNotetakerSessionStore } from "../../../../lib/clinicStore.ts";

export const dynamic = "force-dynamic";

export async function POST(req: Request): Promise<Response> {
  const store = getNotetakerSessionStore();
  const ct = req.headers.get("content-type") || "";

  let sessionId = "";
  let portal = "doctor";
  let text = "";
  let language = "en";

  if (ct.includes("multipart/form-data")) {
    const fd = await req.formData();
    sessionId = String(fd.get("sessionId") || "").trim() || crypto.randomUUID();
    portal = String(fd.get("portal") || "doctor").trim();
    const audio = fd.get("audio");
    if (audio instanceof File && audio.size > 0) {
      // Forward to local /api/voice/transcribe logic via whisper-server
      const origin = new URL(req.url).origin;
      const forwardFd = new FormData();
      forwardFd.append("audio", audio);
      forwardFd.append("portal", portal);
      const tRes = await fetch(`${origin}/api/voice/transcribe`, {
        method: "POST",
        headers: { Origin: origin },
        body: forwardFd,
      });
      const tJson = (await tRes.json()) as {
        ok?: boolean;
        final_text?: string;
        clean_text?: string;
        detected_language?: string;
        error?: string;
      };
      if (!tRes.ok || !tJson.ok) {
        return Response.json(
          { ok: false, error: tJson.error || "Chunk transcription failed." },
          { status: 502 }
        );
      }
      text = (tJson.final_text || tJson.clean_text || "").trim();
      language = tJson.detected_language || "en";
    } else {
      text = String(fd.get("text") || "").trim();
      language = String(fd.get("language") || "en").trim();
    }
  } else {
    const body = (await req.json().catch(() => ({}))) as {
      sessionId?: string;
      portal?: string;
      text?: string;
      language?: string;
    };
    sessionId = (body.sessionId || "").trim() || crypto.randomUUID();
    portal = (body.portal || "doctor").trim();
    const cleaned = await cleanVoiceTranscript(body.text || "", body.language, portal);
    text = cleaned.clean_text;
    language = body.language || "en";
  }

  let session = store.get(sessionId);
  if (!session) {
    session = { id: sessionId, portal, startedAt: Date.now(), segments: [] };
    store.set(sessionId, session);
  }

  if (text) {
    session.segments.push({
      timestamp: new Date().toISOString(),
      text,
      language,
    });
  }

  return Response.json({
    ok: true,
    sessionId: session.id,
    segmentCount: session.segments.length,
    latestSegment: session.segments[session.segments.length - 1] ?? null,
    segments: session.segments,
  });
}
