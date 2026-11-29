import { z } from "zod";
import { resolveClinicId, withClinicContext } from "../../../lib/db.ts";
import { appendAuditChain } from "../../../lib/engines.ts";
import {
  normalizeLanguage,
  normalizeWisprInput,
  parseEhrSearchQuery,
  parseIntakeTranscript,
  parseReceptionUtterance,
  parseRxAndCommand,
  parseVitalsUtterance,
} from "../../../lib/parser.ts";
import type { InventoryCatalogItem } from "../../../lib/parser.ts";
import {
  callWisprMcpTool,
  fetchWisprMeetings,
  fetchWisprScratchpadNotes,
  formatUtcToClinicLocal,
  listWisprUpcoming,
  resolveWisprShareLink,
  verifyWisprFlowMcp,
} from "../../../lib/wisprMcp.ts";

export const dynamic = "force-dynamic";

const ALLOWED_GET_ACTIONS = new Set([
  "status",
  "scratchpad",
  "meetings",
  "upcoming",
]);

const LOCAL_SAMPLE_SCRATCHPAD = [
  {
    id: "sample-note-rx-dengue",
    title: "Wispr Scratchpad — Fever & Dengue Protocol",
    content:
      "## Wispr Flow Note\n[PROTOCOL:DENGUE] Advise plenty of fluids and platelet check after 24 hours.",
    modifiedAtUtc: "2026-11-29T09:30:00Z",
    modifiedAtLocal: formatUtcToClinicLocal("2026-11-29T09:30:00Z"),
  },
  {
    id: "sample-note-intake-hi",
    title: "Wispr Scratchpad — Hindi Patient Intake",
    content:
      "मरीज को कल से हल्का बुखार और खांसी है। Metformin 500mg नियमित ले रहे हैं।",
    modifiedAtUtc: "2026-11-29T08:45:00Z",
    modifiedAtLocal: formatUtcToClinicLocal("2026-11-29T08:45:00Z"),
  },
];

const LOCAL_SAMPLE_MEETINGS = [
  {
    id: "sample-meeting-opd-huddle",
    title: "Morning OPD Triage Huddle",
    summary:
      "Prioritize chest pain and SpO2 < 92% patients at Rank #1; verify Penicillin allergies before prescribing.",
    transcript:
      "Receptionist: Ramesh Verma arrived with chest tightness. Nurse: BP 150/94, SpO2 90 recorded.",
    hasTranscript: true,
    startTimeUtc: "2026-11-29T03:30:00Z",
    startTimeLocal: formatUtcToClinicLocal("2026-11-29T03:30:00Z"),
    shared: false,
  },
];

const LOCAL_SAMPLE_UPCOMING = [
  {
    calendarId: "sample-cal-followup-1",
    title: "Day-3 Post-Consult Follow-Up Review",
    startTimeUtc: "2026-11-30T05:00:00Z",
    startTimeLocal: formatUtcToClinicLocal("2026-11-30T05:00:00Z"),
    attendeeCount: 2,
  },
];

const wisprPostSchema = z
  .object({
    clinicId: z.string().optional(),
    target: z
      .enum(["reception", "intake", "vitals", "rx", "search", "auto"])
      .optional()
      .default("auto"),
    rawText: z.string().optional(),
    shareUrl: z.string().optional(),
    noteId: z.string().optional(),
    meetingId: z.string().optional(),
    language: z.string().optional(),
  })
  .refine(
    (data) =>
      Boolean(
        data.rawText?.trim() ||
          data.shareUrl?.trim() ||
          data.noteId?.trim() ||
          data.meetingId?.trim()
      ),
    {
      message:
        "Provide rawText or a Wispr Flow shareUrl, noteId, or meetingId.",
    }
  );

function inferWisprTarget(
  text: string
): "reception" | "intake" | "vitals" | "rx" | "search" {
  const lower = text.toLowerCase();
  if (
    /\[(?:protocol|action):[a-z0-9_]+\]/i.test(text) ||
    /\b(?:augmentin|azithral|dolo|ultracet|calpol|metformin|electral|pan\s*40|montair|crocin|combiflam|zerodol|telma|glycomet|pantocid|ecosprin|allegra|atorva|shelcal|1-0-1|1-1-1|1-0-0|0-0-1)\b/i.test(
      lower
    )
  ) {
    return "rx";
  }
  if (
    /\b(?:bp|blood\s*pressure|spo2|sp\s*o2|pulse|temp|temperature|weight)\b/i.test(
      lower
    ) &&
    /\d/.test(text)
  ) {
    return "vitals";
  }
  if (
    /\b(?:\+?91[\s-]?)?\d{10}\b/.test(text) &&
    /\b(?:male|female|yrs?|years?|saal|opd|general medicine|pediatrics)\b/i.test(
      lower
    )
  ) {
    return "reception";
  }
  if (
    /^\s*(?:show|find|search|list|fetch|check)\b/i.test(lower) ||
    /\b(?:blood sugar|visits|history|records)\b/i.test(lower)
  ) {
    return "search";
  }
  return "intake";
}

function getLocalFallbackItems(action: string, query: string) {
  const q = query.trim().toLowerCase();
  if (action === "scratchpad") {
    return q
      ? LOCAL_SAMPLE_SCRATCHPAD.filter(
          (n) =>
            n.title.toLowerCase().includes(q) ||
            n.content.toLowerCase().includes(q)
        )
      : LOCAL_SAMPLE_SCRATCHPAD;
  }
  if (action === "meetings") {
    return q
      ? LOCAL_SAMPLE_MEETINGS.filter(
          (m) =>
            m.title.toLowerCase().includes(q) ||
            m.summary.toLowerCase().includes(q)
        )
      : LOCAL_SAMPLE_MEETINGS;
  }
  if (action === "upcoming") {
    return LOCAL_SAMPLE_UPCOMING;
  }
  return [];
}

export async function GET(req: Request): Promise<Response> {
  const url = new URL(req.url);

  try {
    resolveClinicId(url.searchParams.get("clinicId"));
  } catch {
    return Response.json(
      { ok: false, error: "Invalid clinicId UUID" },
      { status: 400 }
    );
  }

  const action = (url.searchParams.get("action") || "status").trim();
  if (!ALLOWED_GET_ACTIONS.has(action)) {
    return Response.json(
      {
        ok: false,
        error:
          "Invalid action. Expected one of: status, scratchpad, meetings, upcoming.",
      },
      { status: 400 }
    );
  }

  const query = url.searchParams.get("query") || "";
  const mcpStatus = await verifyWisprFlowMcp();

  if (mcpStatus.status === "KEY_NOT_SET" || !mcpStatus.connected) {
    return Response.json(
      {
        ok: true,
        action,
        mcpStatus,
        items: getLocalFallbackItems(action, query),
        mode: "local_fallback",
      },
      { status: 200 }
    );
  }

  if (action === "status") {
    return Response.json(
      {
        ok: true,
        action,
        mcpStatus,
        items: [],
        mode: "mcp",
      },
      { status: 200 }
    );
  }

  if (action === "scratchpad") {
    const notes = await fetchWisprScratchpadNotes(query || undefined, 10);
    return Response.json(
      {
        ok: true,
        action,
        mcpStatus,
        items: notes.ok ? notes.items : getLocalFallbackItems(action, query),
        mode: notes.ok ? "mcp" : "local_fallback",
      },
      { status: 200 }
    );
  }

  if (action === "meetings") {
    const meetings = await fetchWisprMeetings(query || undefined, 10);
    return Response.json(
      {
        ok: true,
        action,
        mcpStatus,
        items: meetings.ok
          ? meetings.items
          : getLocalFallbackItems(action, query),
        mode: meetings.ok ? "mcp" : "local_fallback",
      },
      { status: 200 }
    );
  }

  const upcoming = await listWisprUpcoming(24);
  return Response.json(
    {
      ok: true,
      action,
      mcpStatus,
      items: upcoming.ok
        ? upcoming.items
        : getLocalFallbackItems(action, query),
      mode: upcoming.ok ? "mcp" : "local_fallback",
    },
    { status: 200 }
  );
}

export async function POST(req: Request): Promise<Response> {
  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return Response.json(
      { ok: false, error: "Invalid JSON request body" },
      { status: 400 }
    );
  }

  const validated = wisprPostSchema.safeParse(rawBody);
  if (!validated.success) {
    return Response.json(
      {
        ok: false,
        error:
          validated.error.issues[0]?.message ||
          "Invalid Wispr Flow request payload",
      },
      { status: 400 }
    );
  }

  let clinicId: string;
  try {
    clinicId = resolveClinicId(validated.data.clinicId);
  } catch {
    return Response.json(
      { ok: false, error: "Invalid clinicId UUID" },
      { status: 400 }
    );
  }

  const { target, rawText, shareUrl, noteId, meetingId, language } =
    validated.data;

  const mcpStatus = await verifyWisprFlowMcp();
  let sourceText = rawText?.trim() ?? "";
  let usedMcp = false;

  if (!sourceText) {
    if (!process.env.WISPR_FLOW_MCP_TOKEN?.trim()) {
      return Response.json(
        {
          ok: false,
          status: "KEY_NOT_SET",
          error:
            "WISPR_FLOW_MCP_TOKEN is not set — paste rawText directly or configure WISPR_FLOW_MCP_TOKEN to resolve shareUrl, noteId, or meetingId.",
        },
        { status: 400 }
      );
    }

    if (shareUrl?.trim()) {
      const resolved = await resolveWisprShareLink(shareUrl.trim());
      if (!resolved.ok) {
        return Response.json(
          {
            ok: false,
            status: resolved.status,
            error:
              resolved.message ||
              "Unable to resolve Wispr Flow shareUrl via MCP",
          },
          { status: 422 }
        );
      }
      sourceText =
        resolved.transcript || resolved.content || resolved.summary || "";
      usedMcp = true;
    } else if (noteId?.trim()) {
      const noteRes = await callWisprMcpTool<Record<string, unknown>>(
        "get_scratchpad_note",
        {
          note_id: noteId.trim(),
          view_content: { start_char: 0, char_limit: 12000 },
        }
      );
      if (!noteRes.ok) {
        return Response.json(
          {
            ok: false,
            status: noteRes.status,
            error: noteRes.error || "Unable to fetch Wispr scratchpad note",
          },
          { status: 422 }
        );
      }
      sourceText = String(
        noteRes.data?.content ?? noteRes.data?.text ?? noteRes.rawText ?? ""
      ).trim();
      usedMcp = true;
    } else if (meetingId?.trim()) {
      const meetingRes = await callWisprMcpTool<Record<string, unknown>>(
        "get_meeting",
        {
          meeting_id: meetingId.trim(),
          view_transcript: { start_char: 0, char_limit: 12000 },
        }
      );
      if (!meetingRes.ok) {
        return Response.json(
          {
            ok: false,
            status: meetingRes.status,
            error: meetingRes.error || "Unable to fetch Wispr meeting",
          },
          { status: 422 }
        );
      }
      sourceText = String(
        meetingRes.data?.transcript ??
          meetingRes.data?.content ??
          meetingRes.data?.summary ??
          meetingRes.rawText ??
          ""
      ).trim();
      usedMcp = true;
    }

    if (!sourceText) {
      return Response.json(
        {
          ok: false,
          status: "ERROR",
          error: "Wispr Flow MCP item contained no clinical text",
        },
        { status: 422 }
      );
    }
  }

  const normalizedText = normalizeWisprInput(sourceText);
  const detectedLanguage = String(
    normalizeLanguage(language, normalizedText)
  ).slice(0, 32);
  const resolvedTarget =
    target === "auto" ? inferWisprTarget(normalizedText) : target;

  try {
    const dbResult = await withClinicContext(clinicId, async (client) => {
      const clinicRes = await client.query(
        `SELECT id FROM clinics WHERE id = $1`,
        [clinicId]
      );
      if (clinicRes.rows.length === 0) {
        return null;
      }

      let inventory: InventoryCatalogItem[] = [];
      if (resolvedTarget === "rx") {
        const invRes = await client.query(
          `SELECT brand_name, generic_salt, salt_class, pediatric_safe, max_single_mg, unit_price, current_stock
           FROM pharmacy_inventory
           WHERE clinic_id = $1`,
          [clinicId]
        );
        inventory = invRes.rows.map((row) => ({
          brand_name: String(row.brand_name),
          generic_salt: String(row.generic_salt),
          salt_class: String(row.salt_class),
          pediatric_safe: Boolean(row.pediatric_safe),
          max_single_mg: Number(row.max_single_mg ?? 1000),
          unit_price: Number(row.unit_price ?? 0),
          current_stock: Number(row.current_stock ?? 0),
        }));
      }

      let parsed: Record<string, unknown>;
      if (resolvedTarget === "reception") {
        parsed = await parseReceptionUtterance(normalizedText);
      } else if (resolvedTarget === "intake") {
        parsed = await parseIntakeTranscript(normalizedText, detectedLanguage);
      } else if (resolvedTarget === "vitals") {
        parsed = await parseVitalsUtterance(normalizedText);
      } else if (resolvedTarget === "rx") {
        parsed = await parseRxAndCommand(normalizedText, inventory);
      } else {
        parsed = await parseEhrSearchQuery(normalizedText);
      }

      await appendAuditChain(
        client,
        clinicId,
        "clinician",
        "WISPR_NOTE_IMPORTED",
        clinicId,
        {
          target: resolvedTarget,
          detectedLanguage,
          source: shareUrl
            ? "shareUrl"
            : noteId
              ? "noteId"
              : meetingId
                ? "meetingId"
                : "rawText",
          usedMcp,
        }
      );

      return parsed;
    });

    if (dbResult === null) {
      return Response.json(
        { ok: false, error: "Clinic not found" },
        { status: 404 }
      );
    }

    return Response.json(
      {
        ok: true,
        target: resolvedTarget,
        resolvedTarget,
        detectedLanguage,
        normalizedText,
        mcpStatus,
        parsed: dbResult,
        mode: usedMcp ? "mcp" : "local_fallback",
        parserMode: dbResult.mode ?? "local_fallback",
        ...(typeof dbResult.keyNotice === "string"
          ? { keyNotice: dbResult.keyNotice }
          : {}),
      },
      { status: 200 }
    );
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to process Wispr Flow note";
    return Response.json({ ok: false, error: message }, { status: 500 });
  }
}
