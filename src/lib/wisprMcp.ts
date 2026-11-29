export const DEFAULT_WISPR_FLOW_MCP_URL = "https://api.wisprflow.ai/connect/mcp";
export const WISPR_MCP_TIMEOUT_MS = 8000;

export const READ_ONLY_WISPR_TOOLS = [
  "search_meetings",
  "get_meeting",
  "get_meeting_participants_enriched",
  "get_participant_contacts",
  "resolve_share_link",
  "list_meeting_series",
  "search_scratchpad_notes",
  "get_scratchpad_note",
  "search_calendar_events",
  "resolve_calendar_link",
  "get_calendar_event",
  "get_meeting_by_calendar_id",
  "list_upcoming_meetings",
  "get_upcoming_meeting",
  "list_folders",
  "list_folder_meetings",
] as const;

export type WisprReadOnlyToolName = (typeof READ_ONLY_WISPR_TOOLS)[number];

const READ_ONLY_TOOL_SET = new Set<string>(READ_ONLY_WISPR_TOOLS);

const KEY_NOT_SET_MESSAGE =
  "WISPR_FLOW_MCP_TOKEN is not set — Wispr Flow OS Dictation, CSV Pack & local note/transcript ingestion active.";

export type WisprMcpStatusCode =
  | "KEY_NOT_SET"
  | "CONNECTED"
  | "ERROR"
  | "FORBIDDEN_TOOL";

export type WisprMcpVerificationResult = {
  status: WisprMcpStatusCode;
  connected: boolean;
  serverUrl: string;
  toolCount: number;
  readOnly: true;
  tools?: string[];
  message: string;
};

export type WisprMcpToolResult<T = Record<string, unknown>> = {
  ok: boolean;
  status: WisprMcpStatusCode;
  mode: "mcp" | "local_fallback";
  data?: T;
  rawText?: string;
  error?: string;
};

export type WisprScratchpadNote = {
  id: string;
  title: string;
  content: string;
  modifiedAtUtc?: string;
  modifiedAtLocal?: string;
  createdAtUtc?: string;
  createdAtLocal?: string;
};

export type WisprMeetingItem = {
  id: string;
  title: string;
  summary: string;
  content?: string;
  transcript?: string;
  hasTranscript: boolean;
  startTimeUtc?: string;
  startTimeLocal?: string;
  endTimeUtc?: string;
  endTimeLocal?: string;
  shared: boolean;
  sharedBy?: string;
  shareLink?: string;
  attendees?: Array<Record<string, unknown>>;
  folders?: Array<{ id: string; name: string }>;
};

export type WisprShareLinkResult = {
  ok: boolean;
  status: WisprMcpStatusCode;
  mode: "mcp" | "local_fallback";
  url: string;
  title?: string;
  summary?: string;
  content?: string;
  transcript?: string;
  transcriptAccess?: string;
  callerRole?: string;
  shared: boolean;
  sharedBy?: string;
  createdAtUtc?: string;
  createdAtLocal?: string;
  message?: string;
};

export type WisprUpcomingMeeting = {
  calendarId: string;
  title: string;
  startTimeUtc?: string;
  startTimeLocal?: string;
  endTimeUtc?: string;
  endTimeLocal?: string;
  conferenceUrl?: string;
  preread?: unknown;
  attendeeCount?: number;
  attendees?: Array<Record<string, unknown>>;
};

export type WisprCollectionResult<T> = {
  ok: boolean;
  status: WisprMcpStatusCode;
  mode: "mcp" | "local_fallback";
  items: T[];
  hasMore?: boolean;
  nextCursor?: string;
  message?: string;
};

let nextRpcId = 1;

function getMcpConfig(): { token: string; serverUrl: string } {
  const token = process.env.WISPR_FLOW_MCP_TOKEN?.trim() ?? "";
  const serverUrl =
    process.env.WISPR_FLOW_MCP_URL?.trim() || DEFAULT_WISPR_FLOW_MCP_URL;
  return { token, serverUrl };
}

/**
 * Converts a UTC ISO-8601 timestamp (e.g. "2026-11-29T10:00:00Z") into
 * clinic-local Asia/Kolkata display format. Never throws or returns raw trailing 'Z'
 * for valid dates.
 */
export function formatUtcToClinicLocal(isoUtc: string): string {
  if (typeof isoUtc !== "string") {
    return "";
  }
  const trimmed = isoUtc.trim();
  if (!trimmed) {
    return "";
  }
  const date = new Date(trimmed);
  if (Number.isNaN(date.getTime())) {
    return trimmed;
  }

  const formatted = new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).format(date);

  return `${formatted} IST`;
}

type JsonRpcEnvelope = {
  jsonrpc?: string;
  id?: number | string | null;
  result?: unknown;
  error?: { code?: number; message?: string; data?: unknown };
};

function parseMcpResponseBody(
  contentType: string,
  bodyText: string,
  expectedId: number
): JsonRpcEnvelope | undefined {
  const trimmed = bodyText.trim();
  if (!trimmed) {
    return undefined;
  }

  const isSse =
    contentType.toLowerCase().includes("text/event-stream") ||
    trimmed.startsWith("data:") ||
    trimmed.startsWith("event:") ||
    trimmed.startsWith(":");

  if (isSse) {
    const blocks = trimmed.split(/\r?\n\r?\n/);
    const candidates: JsonRpcEnvelope[] = [];

    for (const block of blocks) {
      const dataLines: string[] = [];
      for (const line of block.split(/\r?\n/)) {
        if (line.startsWith("data:")) {
          dataLines.push(line.replace(/^data:\s?/, ""));
        }
      }
      const payload = dataLines.join("\n").trim();
      if (!payload || payload === "[DONE]") {
        continue;
      }
      try {
        const parsed = JSON.parse(payload) as JsonRpcEnvelope;
        if (parsed && typeof parsed === "object") {
          candidates.push(parsed);
        }
      } catch {
        // Skip non-JSON SSE event chunks
      }
    }

    const exact = candidates.find((c) => c.id === expectedId);
    if (exact) {
      return exact;
    }
    for (let i = candidates.length - 1; i >= 0; i -= 1) {
      if ("result" in candidates[i] || "error" in candidates[i]) {
        return candidates[i];
      }
    }
    return candidates[candidates.length - 1];
  }

  try {
    const parsed = JSON.parse(trimmed) as JsonRpcEnvelope | JsonRpcEnvelope[];
    if (Array.isArray(parsed)) {
      return (
        parsed.find((c) => c.id === expectedId) ?? parsed[parsed.length - 1]
      );
    }
    return parsed;
  } catch {
    return undefined;
  }
}

async function postJsonRpc(
  method: string,
  params: Record<string, unknown>,
  fetchImpl: typeof fetch = fetch
): Promise<
  | { ok: true; result: unknown }
  | { ok: false; status: "KEY_NOT_SET" | "ERROR"; error: string }
> {
  const { token, serverUrl } = getMcpConfig();
  if (!token) {
    return { ok: false, status: "KEY_NOT_SET", error: KEY_NOT_SET_MESSAGE };
  }

  const rpcId = nextRpcId;
  nextRpcId += 1;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), WISPR_MCP_TIMEOUT_MS);

  try {
    const res = await fetchImpl(serverUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: rpcId,
        method,
        params,
      }),
      signal: controller.signal,
    });

    const contentType = res.headers.get("content-type") ?? "";
    const bodyText = await res.text();
    const rpc = parseMcpResponseBody(contentType, bodyText, rpcId);

    if (!res.ok) {
      const errMsg =
        rpc?.error?.message || `Wispr Flow MCP HTTP ${res.status}`;
      return { ok: false, status: "ERROR", error: errMsg };
    }

    if (!rpc) {
      return {
        ok: false,
        status: "ERROR",
        error: "Invalid or empty JSON-RPC response from Wispr Flow MCP",
      };
    }

    if (rpc.error) {
      return {
        ok: false,
        status: "ERROR",
        error: rpc.error.message || "Wispr Flow MCP JSON-RPC error",
      };
    }

    return { ok: true, result: rpc.result };
  } catch (err) {
    const errMsg =
      err instanceof Error
        ? err.name === "AbortError"
          ? `Wispr Flow MCP request timed out after ${WISPR_MCP_TIMEOUT_MS}ms`
          : err.message
        : "Wispr Flow MCP network error";
    return { ok: false, status: "ERROR", error: errMsg };
  } finally {
    clearTimeout(timer);
  }
}

function unwrapCallToolResult<T>(result: unknown): {
  ok: boolean;
  data?: T;
  rawText?: string;
  error?: string;
} {
  if (!result || typeof result !== "object") {
    return { ok: true, data: {} as T };
  }

  const rec = result as Record<string, unknown>;
  const contentArr = Array.isArray(rec.content)
    ? (rec.content as Array<Record<string, unknown>>)
    : [];
  const textParts = contentArr
    .filter((item) => item && item.type === "text" && typeof item.text === "string")
    .map((item) => item.text as string);
  const joinedText = textParts.join("\n").trim();

  if (rec.isError === true) {
    return {
      ok: false,
      rawText: joinedText || undefined,
      error: joinedText || "Wispr Flow MCP tool returned an error",
    };
  }

  if (
    rec.structuredContent &&
    typeof rec.structuredContent === "object"
  ) {
    return {
      ok: true,
      data: rec.structuredContent as T,
      ...(joinedText ? { rawText: joinedText } : {}),
    };
  }

  if (joinedText) {
    try {
      const parsed = JSON.parse(joinedText) as T;
      return { ok: true, data: parsed, rawText: joinedText };
    } catch {
      return {
        ok: true,
        data: { text: joinedText } as unknown as T,
        rawText: joinedText,
      };
    }
  }

  return { ok: true, data: rec as T };
}

export async function verifyWisprFlowMcp(
  fetchImpl: typeof fetch = fetch
): Promise<WisprMcpVerificationResult> {
  const { token, serverUrl } = getMcpConfig();
  if (!token) {
    return {
      status: "KEY_NOT_SET",
      connected: false,
      serverUrl,
      toolCount: READ_ONLY_WISPR_TOOLS.length,
      readOnly: true,
      message: KEY_NOT_SET_MESSAGE,
    };
  }

  const rpc = await postJsonRpc("tools/list", {}, fetchImpl);
  if (!rpc.ok) {
    return {
      status: rpc.status,
      connected: false,
      serverUrl,
      toolCount: READ_ONLY_WISPR_TOOLS.length,
      readOnly: true,
      message: rpc.error,
    };
  }

  const resObj =
    rpc.result && typeof rpc.result === "object"
      ? (rpc.result as Record<string, unknown>)
      : {};
  const rawTools = Array.isArray(resObj.tools) ? resObj.tools : [];
  const toolNames = rawTools
    .map((t) =>
      t && typeof t === "object" && typeof (t as Record<string, unknown>).name === "string"
        ? ((t as Record<string, unknown>).name as string)
        : ""
    )
    .filter(Boolean);

  return {
    status: "CONNECTED",
    connected: true,
    serverUrl,
    toolCount: toolNames.length || READ_ONLY_WISPR_TOOLS.length,
    readOnly: true,
    tools: toolNames,
    message: `Wispr Flow MCP connected (${toolNames.length || READ_ONLY_WISPR_TOOLS.length} read-only tools available).`,
  };
}

export async function callWisprMcpTool<T = Record<string, unknown>>(
  toolName: string,
  args: Record<string, unknown> = {},
  fetchImpl: typeof fetch = fetch
): Promise<WisprMcpToolResult<T>> {
  if (!READ_ONLY_TOOL_SET.has(toolName)) {
    return {
      ok: false,
      status: "FORBIDDEN_TOOL",
      mode: "local_fallback",
      error: `Tool "${toolName}" is blocked: only the 16 read-only Wispr Flow MCP tools are permitted.`,
    };
  }

  const rpc = await postJsonRpc(
    "tools/call",
    { name: toolName, arguments: args ?? {} },
    fetchImpl
  );

  if (!rpc.ok) {
    return {
      ok: false,
      status: rpc.status,
      mode: "local_fallback",
      error: rpc.error,
    };
  }

  const unwrapped = unwrapCallToolResult<T>(rpc.result);
  if (!unwrapped.ok) {
    return {
      ok: false,
      status: "ERROR",
      mode: "mcp",
      rawText: unwrapped.rawText,
      error: unwrapped.error,
    };
  }

  return {
    ok: true,
    status: "CONNECTED",
    mode: "mcp",
    data: unwrapped.data,
    ...(unwrapped.rawText ? { rawText: unwrapped.rawText } : {}),
  };
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : undefined;
}

function extractOwnerName(raw: Record<string, unknown>): string | undefined {
  if (raw.owner && typeof raw.owner === "object") {
    const ownerObj = raw.owner as Record<string, unknown>;
    const name = asString(ownerObj.name) ?? asString(ownerObj.email);
    if (name) return name;
  }
  return asString(raw.owner_name) ?? asString(raw.sharedBy) ?? asString(raw.shared_by);
}

function extractArrayField(
  data: unknown,
  keys: string[]
): Array<Record<string, unknown>> {
  if (Array.isArray(data)) {
    return data.filter(
      (x): x is Record<string, unknown> => Boolean(x && typeof x === "object")
    );
  }
  if (!data || typeof data !== "object") {
    return [];
  }
  const rec = data as Record<string, unknown>;
  for (const key of keys) {
    if (Array.isArray(rec[key])) {
      return (rec[key] as unknown[]).filter(
        (x): x is Record<string, unknown> => Boolean(x && typeof x === "object")
      );
    }
  }
  return [];
}

export async function fetchWisprScratchpadNotes(
  query?: string,
  limit = 10,
  fetchImpl: typeof fetch = fetch
): Promise<WisprCollectionResult<WisprScratchpadNote>> {
  const clampedLimit = Math.max(
    1,
    Math.min(200, Number.isFinite(limit) ? Math.round(limit) : 10)
  );
  const args: Record<string, unknown> = { limit: clampedLimit };
  if (query && query.trim()) {
    args.query = query.trim();
  }

  const res = await callWisprMcpTool<Record<string, unknown>>(
    "search_scratchpad_notes",
    args,
    fetchImpl
  );
  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      mode: res.mode,
      items: [],
      message: res.error,
    };
  }

  const rawItems = extractArrayField(res.data, ["notes", "items", "results"]);
  const items: WisprScratchpadNote[] = [];

  for (let i = 0; i < rawItems.length; i += 1) {
    const raw = rawItems[i];
    const id =
      asString(raw.note_id) ?? asString(raw.id) ?? `note-${i + 1}`;
    let content =
      asString(raw.content) ?? asString(raw.text) ?? asString(raw.markdown) ?? "";
    let title = asString(raw.title) ?? "Wispr Scratchpad Note";

    if (!content && i < 5 && (asString(raw.note_id) || asString(raw.id))) {
      const detail = await callWisprMcpTool<Record<string, unknown>>(
        "get_scratchpad_note",
        {
          note_id: id,
          view_content: { start_char: 0, char_limit: 12000 },
        },
        fetchImpl
      );
      if (detail.ok && detail.data) {
        content =
          asString(detail.data.content) ??
          asString(detail.data.text) ??
          detail.rawText ??
          "";
        title = asString(detail.data.title) ?? title;
      }
    }

    const modifiedAtUtc =
      asString(raw.modified_at) ??
      asString(raw.modifiedAt) ??
      asString(raw.updated_at);
    const createdAtUtc = asString(raw.created_at) ?? asString(raw.createdAt);

    items.push({
      id,
      title,
      content,
      ...(modifiedAtUtc
        ? {
            modifiedAtUtc,
            modifiedAtLocal: formatUtcToClinicLocal(modifiedAtUtc),
          }
        : {}),
      ...(createdAtUtc
        ? {
            createdAtUtc,
            createdAtLocal: formatUtcToClinicLocal(createdAtUtc),
          }
        : {}),
    });
  }

  const meta = res.data ?? {};
  return {
    ok: true,
    status: "CONNECTED",
    mode: "mcp",
    items,
    hasMore: Boolean(meta.has_more ?? meta.hasMore),
    nextCursor: asString(meta.next_cursor) ?? asString(meta.nextCursor),
  };
}

export async function fetchWisprMeetings(
  query?: string,
  limit = 10,
  fetchImpl: typeof fetch = fetch
): Promise<WisprCollectionResult<WisprMeetingItem>> {
  const clampedLimit = Math.max(
    1,
    Math.min(200, Number.isFinite(limit) ? Math.round(limit) : 10)
  );
  const args: Record<string, unknown> = { limit: clampedLimit };
  if (query && query.trim()) {
    args.query = query.trim();
  }

  const res = await callWisprMcpTool<Record<string, unknown>>(
    "search_meetings",
    args,
    fetchImpl
  );
  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      mode: res.mode,
      items: [],
      message: res.error,
    };
  }

  const rawItems = extractArrayField(res.data, ["meetings", "items", "results"]);
  const items: WisprMeetingItem[] = [];

  for (let i = 0; i < rawItems.length; i += 1) {
    let raw: Record<string, unknown> = rawItems[i];
    const id =
      asString(raw.id) ?? asString(raw.meeting_id) ?? `meeting-${i + 1}`;
    const hasTranscript = Boolean(raw.has_transcript ?? raw.hasTranscript);
    let summary = asString(raw.summary) ?? asString(raw.flow_summary) ?? "";
    let content = asString(raw.content);
    let transcript = asString(raw.transcript);

    if (
      i < 5 &&
      (hasTranscript || (!summary && !content)) &&
      (asString(raw.id) || asString(raw.meeting_id))
    ) {
      const detail = await callWisprMcpTool<Record<string, unknown>>(
        "get_meeting",
        {
          meeting_id: id,
          view_transcript: { start_char: 0, char_limit: 12000 },
        },
        fetchImpl
      );
      if (detail.ok && detail.data) {
        raw = { ...raw, ...detail.data };
        summary =
          asString(detail.data.summary) ??
          asString(detail.data.flow_summary) ??
          summary;
        content = asString(detail.data.content) ?? content;
        transcript = asString(detail.data.transcript) ?? transcript;
      }
    }

    const shared = Boolean(raw.shared);
    const sharedBy = shared
      ? extractOwnerName(raw) ?? "Shared Owner"
      : undefined;
    const startTimeUtc =
      asString(raw.start_time) ?? asString(raw.startTime) ?? asString(raw.start);
    const endTimeUtc =
      asString(raw.end_time) ?? asString(raw.endTime) ?? asString(raw.end);
    const folders = Array.isArray(raw.folders)
      ? (raw.folders as Array<Record<string, unknown>>)
          .filter((f) => f && typeof f === "object")
          .map((f) => ({
            id: asString(f.id) ?? "",
            name: asString(f.name) ?? "",
          }))
      : undefined;

    items.push({
      id,
      title: asString(raw.title) ?? "Wispr Meeting",
      summary,
      ...(content ? { content } : {}),
      ...(transcript ? { transcript } : {}),
      hasTranscript: hasTranscript || Boolean(transcript),
      ...(startTimeUtc
        ? { startTimeUtc, startTimeLocal: formatUtcToClinicLocal(startTimeUtc) }
        : {}),
      ...(endTimeUtc
        ? { endTimeUtc, endTimeLocal: formatUtcToClinicLocal(endTimeUtc) }
        : {}),
      shared,
      ...(sharedBy ? { sharedBy } : {}),
      ...(asString(raw.share_link) || asString(raw.shareLink)
        ? { shareLink: asString(raw.share_link) ?? asString(raw.shareLink) }
        : {}),
      ...(Array.isArray(raw.attendees)
        ? { attendees: raw.attendees as Array<Record<string, unknown>> }
        : {}),
      ...(folders ? { folders } : {}),
    });
  }

  const meta = res.data ?? {};
  return {
    ok: true,
    status: "CONNECTED",
    mode: "mcp",
    items,
    hasMore: Boolean(meta.has_more ?? meta.hasMore),
    nextCursor: asString(meta.next_cursor) ?? asString(meta.nextCursor),
  };
}

export async function resolveWisprShareLink(
  url: string,
  fetchImpl: typeof fetch = fetch
): Promise<WisprShareLinkResult> {
  const safeUrl = typeof url === "string" ? url.trim() : "";
  if (!safeUrl) {
    return {
      ok: false,
      status: "ERROR",
      mode: "local_fallback",
      url: "",
      shared: false,
      message: "Wispr Flow share link URL or slug is required.",
    };
  }

  const res = await callWisprMcpTool<Record<string, unknown>>(
    "resolve_share_link",
    {
      url: safeUrl,
      view_transcript: { start_char: 0, char_limit: 12000 },
    },
    fetchImpl
  );

  if (!res.ok || !res.data) {
    return {
      ok: false,
      status: res.status,
      mode: res.mode,
      url: safeUrl,
      shared: false,
      message: res.error,
    };
  }

  const d = res.data;
  const callerRole = asString(d.caller_role) ?? asString(d.callerRole);
  const ownerName = extractOwnerName(d);
  const shared = callerRole
    ? callerRole.toLowerCase() !== "owner"
    : Boolean(d.shared ?? ownerName);
  const sharedBy = shared ? ownerName ?? "Shared Owner" : ownerName;
  const createdAtUtc = asString(d.created_at) ?? asString(d.createdAt);

  return {
    ok: true,
    status: "CONNECTED",
    mode: "mcp",
    url: safeUrl,
    ...(asString(d.title) ? { title: asString(d.title) } : {}),
    ...(asString(d.summary) || asString(d.flow_summary)
      ? { summary: asString(d.summary) ?? asString(d.flow_summary) }
      : {}),
    ...(asString(d.my_notes) || asString(d.content)
      ? { content: asString(d.my_notes) ?? asString(d.content) }
      : {}),
    ...(asString(d.transcript) ? { transcript: asString(d.transcript) } : {}),
    ...(asString(d.transcript_access) || asString(d.transcriptAccess)
      ? {
          transcriptAccess:
            asString(d.transcript_access) ?? asString(d.transcriptAccess),
        }
      : {}),
    ...(callerRole ? { callerRole } : {}),
    shared,
    ...(sharedBy ? { sharedBy } : {}),
    ...(createdAtUtc
      ? {
          createdAtUtc,
          createdAtLocal: formatUtcToClinicLocal(createdAtUtc),
        }
      : {}),
  };
}

export async function listWisprUpcoming(
  windowHours = 24,
  fetchImpl: typeof fetch = fetch
): Promise<WisprCollectionResult<WisprUpcomingMeeting>> {
  const clampedHours = Math.max(
    1,
    Math.min(168, Number.isFinite(windowHours) ? Math.round(windowHours) : 24)
  );

  const res = await callWisprMcpTool<Record<string, unknown>>(
    "list_upcoming_meetings",
    { window_hours: clampedHours, limit: 25 },
    fetchImpl
  );

  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      mode: res.mode,
      items: [],
      message: res.error,
    };
  }

  const rawItems = extractArrayField(res.data, [
    "events",
    "meetings",
    "items",
    "results",
  ]);

  const items: WisprUpcomingMeeting[] = rawItems.map((raw, i) => {
    const startTimeUtc =
      asString(raw.start) ?? asString(raw.start_time) ?? asString(raw.startTime);
    const endTimeUtc =
      asString(raw.end) ?? asString(raw.end_time) ?? asString(raw.endTime);

    return {
      calendarId:
        asString(raw.calendar_id) ??
        asString(raw.calendarId) ??
        asString(raw.id) ??
        `cal-${i + 1}`,
      title: asString(raw.title) ?? "Upcoming Event",
      ...(startTimeUtc
        ? { startTimeUtc, startTimeLocal: formatUtcToClinicLocal(startTimeUtc) }
        : {}),
      ...(endTimeUtc
        ? { endTimeUtc, endTimeLocal: formatUtcToClinicLocal(endTimeUtc) }
        : {}),
      ...(asString(raw.conference_url) || asString(raw.conferenceUrl)
        ? {
            conferenceUrl:
              asString(raw.conference_url) ?? asString(raw.conferenceUrl),
          }
        : {}),
      ...(raw.preread !== undefined ? { preread: raw.preread } : {}),
      ...(typeof raw.attendee_count === "number"
        ? { attendeeCount: raw.attendee_count }
        : {}),
      ...(Array.isArray(raw.attendees)
        ? { attendees: raw.attendees as Array<Record<string, unknown>> }
        : {}),
    };
  });

  const meta = res.data ?? {};
  return {
    ok: true,
    status: "CONNECTED",
    mode: "mcp",
    items,
    hasMore: Boolean(meta.has_more ?? meta.hasMore),
    nextCursor: asString(meta.next_cursor) ?? asString(meta.nextCursor),
  };
}
