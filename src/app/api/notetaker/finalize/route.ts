import {
  getNotetakerSessionStore,
  saveNotetakerNote,
  type VoicePortalCategory,
} from "../../../../lib/clinicStore.ts";

export const dynamic = "force-dynamic";

export async function POST(req: Request): Promise<Response> {
  let body: {
    sessionId?: string;
    title?: string;
    portal?: VoicePortalCategory;
    rawTranscript?: string;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return Response.json({ ok: false, error: "Invalid JSON" }, { status: 400 });
  }

  const store = getNotetakerSessionStore();
  const session = body.sessionId ? store.get(body.sessionId) : undefined;
  const segments = session?.segments ?? [];
  const raw_transcript =
    segments.map((s) => s.text).join(" ").trim() ||
    (body.rawTranscript || "").trim();

  if (!raw_transcript) {
    return Response.json(
      { ok: false, error: "No transcript content to finalize." },
      { status: 400 }
    );
  }

  const detected_languages = Array.from(
    new Set(segments.map((s) => s.language).filter(Boolean))
  );
  if (detected_languages.length === 0) detected_languages.push("en");

  const sentences = raw_transcript
    .split(/(?<=[.!?।])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const key_points = sentences.slice(0, 6);
  const action_items = sentences.filter((s) =>
    /\b(?:prescribe|order|follow[\s-]?up|schedule|dispense|test|cbc|review|start|give|call|send)\b/i.test(
      s
    )
  );
  const clinical_tags = Array.from(
    new Set(
      [
        /\bfever|bukhar|बुखार\b/iu.test(raw_transcript) ? "fever" : null,
        /\bcough|khansi|खांसी\b/iu.test(raw_transcript) ? "cough" : null,
        /\bpain|dard|दर्द\b/iu.test(raw_transcript) ? "pain" : null,
        /\bfollow[\s-]?up\b/i.test(raw_transcript) ? "follow-up" : null,
        /\brx|prescribe|mg|tablet|paracetamol|dolo|augmentin\b/i.test(raw_transcript)
          ? "medication"
          : null,
      ].filter((t): t is string => Boolean(t))
    )
  );

  const portal: VoicePortalCategory =
    body.portal || (session?.portal as VoicePortalCategory) || "doctor";
  const title =
    body.title?.trim() ||
    `Clinical Note (${new Date().toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    })})`;
  const duration_sec = session
    ? Math.max(1, Math.round((Date.now() - session.startedAt) / 1000))
    : 1;

  const clean_notes_markdown = [
    `## ${title}`,
    `**Portal:** ${portal} • **Languages:** ${detected_languages.join(", ")}`,
    "",
    "### Key Points",
    ...key_points.map((k) => `- ${k}`),
    ...(action_items.length > 0
      ? ["", "### Action Items", ...action_items.map((a) => `- [ ] ${a}`)]
      : []),
  ].join("\n");

  const saved = saveNotetakerNote({
    title,
    portal,
    detected_languages,
    raw_transcript,
    clean_notes_markdown,
    key_points,
    action_items,
    clinical_tags,
    duration_sec,
  });

  if (body.sessionId) store.delete(body.sessionId);

  return Response.json({ ok: true, note: saved }, { status: 201 });
}
