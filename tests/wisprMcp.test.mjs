import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";

import {
  DEFAULT_WISPR_FLOW_MCP_URL,
  WISPR_MCP_TIMEOUT_MS,
  READ_ONLY_WISPR_TOOLS,
  formatUtcToClinicLocal,
  verifyWisprFlowMcp,
  callWisprMcpTool,
  fetchWisprScratchpadNotes,
  fetchWisprMeetings,
  resolveWisprShareLink,
  listWisprUpcoming,
} from "../src/lib/wisprMcp.ts";

async function withWisprEnv(overrides, fn) {
  const prevToken = process.env.WISPR_FLOW_MCP_TOKEN;
  const prevUrl = process.env.WISPR_FLOW_MCP_URL;

  if (overrides.WISPR_FLOW_MCP_TOKEN === undefined) {
    delete process.env.WISPR_FLOW_MCP_TOKEN;
  } else {
    process.env.WISPR_FLOW_MCP_TOKEN = overrides.WISPR_FLOW_MCP_TOKEN;
  }

  if (overrides.WISPR_FLOW_MCP_URL === undefined) {
    delete process.env.WISPR_FLOW_MCP_URL;
  } else {
    process.env.WISPR_FLOW_MCP_URL = overrides.WISPR_FLOW_MCP_URL;
  }

  try {
    await fn();
  } finally {
    if (prevToken !== undefined) process.env.WISPR_FLOW_MCP_TOKEN = prevToken;
    else delete process.env.WISPR_FLOW_MCP_TOKEN;
    if (prevUrl !== undefined) process.env.WISPR_FLOW_MCP_URL = prevUrl;
    else delete process.env.WISPR_FLOW_MCP_URL;
  }
}

test("KEY_NOT_SET fallback returns cleanly with zero network calls when WISPR_FLOW_MCP_TOKEN is unset or blank", async () => {
  for (const tokenVal of [undefined, "", "   "]) {
    await withWisprEnv({ WISPR_FLOW_MCP_TOKEN: tokenVal }, async () => {
      let fetchCalls = 0;
      const spyFetch = async () => {
        fetchCalls += 1;
        throw new Error("Network call should not happen without token");
      };

      const v = await verifyWisprFlowMcp(spyFetch);
      assert.equal(v.status, "KEY_NOT_SET");
      assert.equal(v.connected, false);
      assert.equal(v.serverUrl, DEFAULT_WISPR_FLOW_MCP_URL);
      assert.equal(v.toolCount, 16);
      assert.equal(v.readOnly, true);

      const t = await callWisprMcpTool("search_meetings", { query: "dengue" }, spyFetch);
      assert.equal(t.ok, false);
      assert.equal(t.status, "KEY_NOT_SET");
      assert.equal(t.mode, "local_fallback");

      const notes = await fetchWisprScratchpadNotes("fever", 5, spyFetch);
      assert.equal(notes.ok, false);
      assert.equal(notes.status, "KEY_NOT_SET");
      assert.deepEqual(notes.items, []);

      const meetings = await fetchWisprMeetings("rounds", 5, spyFetch);
      assert.equal(meetings.ok, false);
      assert.equal(meetings.status, "KEY_NOT_SET");

      const share = await resolveWisprShareLink(
        "https://notes.wisprflow.ai/shared/opd-handover",
        spyFetch
      );
      assert.equal(share.ok, false);
      assert.equal(share.status, "KEY_NOT_SET");

      const upcoming = await listWisprUpcoming(24, spyFetch);
      assert.equal(upcoming.ok, false);
      assert.equal(upcoming.status, "KEY_NOT_SET");

      assert.equal(fetchCalls, 0);
    });
  }
});

test("READ_ONLY_WISPR_TOOLS enforces exact 16 read-only tools and blocks write tools before any network call", async () => {
  assert.equal(READ_ONLY_WISPR_TOOLS.length, 16);
  for (const expectedTool of [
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
  ]) {
    assert.ok(READ_ONLY_WISPR_TOOLS.includes(expectedTool));
  }

  await withWisprEnv({ WISPR_FLOW_MCP_TOKEN: "test-token" }, async () => {
    let fetchCalls = 0;
    const spyFetch = async () => {
      fetchCalls += 1;
      throw new Error("Forbidden tools must never trigger fetch");
    };

    for (const badTool of [
      "create_meeting",
      "delete_scratchpad_note",
      "update_calendar_event",
      "write_note",
    ]) {
      const res = await callWisprMcpTool(badTool, {}, spyFetch);
      assert.equal(res.ok, false);
      assert.equal(res.status, "FORBIDDEN_TOOL");
      assert.equal(res.mode, "local_fallback");
    }
    assert.equal(fetchCalls, 0);
  });
});

test("verifyWisprFlowMcp and callWisprMcpTool speak JSON-RPC 2.0 over application/json and handle HTTP/RPC errors", async () => {
  await withWisprEnv(
    {
      WISPR_FLOW_MCP_TOKEN: "secret-mcp-token",
      WISPR_FLOW_MCP_URL: "https://custom.wispr.test/mcp",
    },
    async () => {
      const verified = await verifyWisprFlowMcp(async (url, init) => {
        assert.equal(url, "https://custom.wispr.test/mcp");
        assert.equal(init.method, "POST");
        assert.equal(init.headers.Authorization, "Bearer secret-mcp-token");
        assert.equal(
          init.headers.Accept,
          "application/json, text/event-stream"
        );
        const body = JSON.parse(init.body);
        assert.equal(body.jsonrpc, "2.0");
        assert.equal(body.method, "tools/list");

        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: body.id,
            result: {
              tools: READ_ONLY_WISPR_TOOLS.map((name) => ({ name })),
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      });

      assert.equal(verified.status, "CONNECTED");
      assert.equal(verified.connected, true);
      assert.equal(verified.toolCount, 16);
      assert.equal(verified.readOnly, true);
      assert.equal(verified.serverUrl, "https://custom.wispr.test/mcp");

      // HTTP 401 unauthorized
      const unauth = await verifyWisprFlowMcp(async () => {
        return new Response(
          JSON.stringify({ error: { message: "Unauthorized token" } }),
          { status: 401, headers: { "Content-Type": "application/json" } }
        );
      });
      assert.equal(unauth.status, "ERROR");
      assert.equal(unauth.connected, false);
      assert.match(unauth.message, /Unauthorized|401/);

      // JSON-RPC error
      const rpcErr = await callWisprMcpTool(
        "list_folders",
        {},
        async (_url, init) => {
          const body = JSON.parse(init.body);
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: body.id,
              error: { code: -32602, message: "Invalid params" },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
      );
      assert.equal(rpcErr.ok, false);
      assert.equal(rpcErr.status, "ERROR");
      assert.match(rpcErr.error ?? "", /Invalid params/);
    }
  );
});

test("Streamable-HTTP SSE (text/event-stream) responses parse cleanly", async () => {
  await withWisprEnv({ WISPR_FLOW_MCP_TOKEN: "sse-token" }, async () => {
    const notesRes = await fetchWisprScratchpadNotes("bp", 10, async (_url, init) => {
      const body = JSON.parse(init.body);
      const rpcPayload = JSON.stringify({
        jsonrpc: "2.0",
        id: body.id,
        result: {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                notes: [
                  {
                    note_id: "n-1",
                    title: "Ramesh Morning Note",
                    content: "BP 140/90, advised hydration",
                    modified_at: "2026-11-29T10:00:00Z",
                  },
                ],
                has_more: false,
              }),
            },
          ],
        },
      });
      const sseBody = `: ping\n\nevent: message\ndata: ${rpcPayload}\n\ndata: [DONE]\n\n`;
      return new Response(sseBody, {
        status: 200,
        headers: { "Content-Type": "text/event-stream; charset=utf-8" },
      });
    });

    assert.equal(notesRes.ok, true);
    assert.equal(notesRes.status, "CONNECTED");
    assert.equal(notesRes.mode, "mcp");
    assert.equal(notesRes.items.length, 1);
    assert.equal(notesRes.items[0].id, "n-1");
    assert.equal(notesRes.items[0].modifiedAtUtc, "2026-11-29T10:00:00Z");
    assert.ok(notesRes.items[0].modifiedAtLocal);
    assert.ok(!notesRes.items[0].modifiedAtLocal.endsWith("Z"));
    assert.match(notesRes.items[0].modifiedAtLocal, /IST/);
  });
});

test("High-level MCP helpers hydrate notes/transcripts, attribute sharedBy, clamp windowHours, and convert UTC->IST", async () => {
  await withWisprEnv({ WISPR_FLOW_MCP_TOKEN: "helper-token" }, async () => {
    const calls = [];
    const mockFetch = async (_url, init) => {
      const body = JSON.parse(init.body);
      calls.push({ method: body.method, params: body.params });
      const tool = body.params?.name;
      const args = body.params?.arguments ?? {};

      let toolData = {};
      if (tool === "search_scratchpad_notes") {
        toolData = {
          notes: [
            {
              note_id: "note-42",
              title: "Evening OPD Note",
              modified_at: "2026-11-29T10:00:00Z",
            },
          ],
        };
      } else if (tool === "get_scratchpad_note") {
        toolData = {
          note_id: args.note_id,
          title: "Evening OPD Note",
          content: "Hydrated scratchpad markdown content",
        };
      } else if (tool === "search_meetings") {
        toolData = {
          meetings: [
            {
              id: "mtg-shared",
              title: "Cardiology Handover",
              summary: "Patient stable",
              has_transcript: true,
              shared: true,
              owner: { name: "Dr. Meera" },
              start_time: "2026-11-29T08:00:00Z",
            },
            {
              id: "mtg-own",
              title: "Own Clinic Rounds",
              summary: "All discharged",
              has_transcript: false,
              shared: false,
              start_time: "2026-11-29T09:00:00Z",
            },
          ],
        };
      } else if (tool === "get_meeting") {
        toolData = {
          id: args.meeting_id,
          transcript: "Dr. Meera: Check troponin before discharge.",
        };
      } else if (tool === "resolve_share_link") {
        toolData = {
          title: "OPD Handover",
          summary: "Summary text",
          my_notes: "My personal note",
          transcript_access: "restricted_by_org_policy",
          caller_role: "viewer",
          owner: { name: "Dr. Anand" },
          created_at: "2026-11-29T10:00:00Z",
        };
      } else if (tool === "list_upcoming_meetings") {
        toolData = {
          events: [
            {
              calendar_id: "cal-1",
              title: "Tumor Board",
              start: "2026-11-29T12:00:00Z",
              preread: { bullets: ["Review lab panel"] },
            },
          ],
        };
      }

      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: body.id,
          result: { structuredContent: toolData },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    };

    const notes = await fetchWisprScratchpadNotes("OPD", 10, mockFetch);
    assert.equal(notes.items[0].content, "Hydrated scratchpad markdown content");

    const meetings = await fetchWisprMeetings("Handover", 10, mockFetch);
    assert.equal(meetings.items.length, 2);
    assert.equal(meetings.items[0].shared, true);
    assert.equal(meetings.items[0].sharedBy, "Dr. Meera");
    assert.match(meetings.items[0].transcript ?? "", /troponin/i);
    assert.equal(meetings.items[1].shared, false);
    assert.equal(meetings.items[1].sharedBy, undefined);

    const share = await resolveWisprShareLink(
      "https://notes.wisprflow.ai/shared/opd-handover",
      mockFetch
    );
    assert.equal(share.ok, true);
    assert.equal(share.transcriptAccess, "restricted_by_org_policy");
    assert.equal(share.shared, true);
    assert.equal(share.sharedBy, "Dr. Anand");
    assert.match(share.createdAtLocal ?? "", /IST/);

    const upLow = await listWisprUpcoming(0, mockFetch);
    assert.equal(upLow.items[0].calendarId, "cal-1");
    assert.deepEqual(upLow.items[0].preread, { bullets: ["Review lab panel"] });
    assert.match(upLow.items[0].startTimeLocal ?? "", /IST/);

    await listWisprUpcoming(500, mockFetch);
    const upcomingArgs = calls
      .filter((c) => c.params?.name === "list_upcoming_meetings")
      .map((c) => c.params.arguments.window_hours);
    assert.deepEqual(upcomingArgs, [1, 168]);
  });
});

test("formatUtcToClinicLocal converts UTC timestamps to Asia/Kolkata and handles invalid/empty values safely", () => {
  const ist = formatUtcToClinicLocal("2026-11-29T10:00:00Z");
  assert.match(ist, /3:30\s*pm\s*IST/i);
  assert.ok(!ist.endsWith("Z"));
  assert.equal(formatUtcToClinicLocal(""), "");
  assert.equal(formatUtcToClinicLocal("invalid-date"), "invalid-date");
});

test("8s AbortController timeout attaches AbortSignal, handles AbortError, and runs clearTimeout in finally", async () => {
  assert.equal(WISPR_MCP_TIMEOUT_MS, 8000);
  await withWisprEnv({ WISPR_FLOW_MCP_TOKEN: "timeout-token" }, async () => {
    const origClearTimeout = globalThis.clearTimeout;
    let clearedCount = 0;
    globalThis.clearTimeout = (...args) => {
      clearedCount += 1;
      return origClearTimeout(...args);
    };

    try {
      const res = await callWisprMcpTool(
        "list_folders",
        {},
        async (_url, init) => {
          assert.ok(init.signal instanceof AbortSignal);
          const err = new Error("Aborted");
          err.name = "AbortError";
          throw err;
        }
      );
      assert.equal(res.ok, false);
      assert.equal(res.status, "ERROR");
      assert.match(res.error ?? "", /timed out/i);
      assert.equal(clearedCount, 1);
    } finally {
      globalThis.clearTimeout = origClearTimeout;
    }
  });
});

test("R3 Wispr pack: wispr_multilingual_cues.csv has uniform 4 columns and wispr_snippets.csv retains exact 4 data rows", async () => {
  const cuesPath = path.resolve("public/wispr_pack/wispr_multilingual_cues.csv");
  const cuesRaw = await fs.readFile(cuesPath, "utf8");
  const lines = cuesRaw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  assert.ok(lines.length >= 20, "Expected curated multilingual cues rows");
  assert.equal(
    lines[0],
    "language_bcp47,spoken_cue,canonical_meaning,category"
  );
  for (const line of lines) {
    const cols = line.split(",");
    assert.equal(
      cols.length,
      4,
      `Expected exact 4 columns (zero internal commas) on line: ${line}`
    );
  }
  assert.ok(cuesRaw.includes("hi-IN,सीने में दर्द,chest pain,red_flag"));
  assert.ok(cuesRaw.includes("es-ES,dolor de pecho,chest pain,red_flag"));
  assert.ok(cuesRaw.includes("ar-SA,ألم في الصدر,chest pain,red_flag"));
  assert.ok(cuesRaw.includes("[PROTOCOL:DENGUE]"));
  assert.ok(cuesRaw.includes("[ACTION:FINALIZE]"));

  const snippetsPath = path.resolve("public/wispr_pack/wispr_snippets.csv");
  const snippetsRaw = await fs.readFile(snippetsPath, "utf8");
  const snippetRows = snippetsRaw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(1);
  assert.equal(snippetRows.length, 4);
});
