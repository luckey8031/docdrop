import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { DEFAULT_CLINIC_ID, CLINIC_2_ID, getPool } from "../src/lib/db.ts";
import { GET as healthGET } from "../src/app/api/health/route.ts";
import { GET as stateGET } from "../src/app/api/state/route.ts";
import { POST as receptionPOST } from "../src/app/api/reception/route.ts";
import { POST as intakePOST } from "../src/app/api/intake/route.ts";
import { POST as vitalsPOST } from "../src/app/api/vitals/route.ts";
import { POST as rxPOST } from "../src/app/api/rx/route.ts";
import { POST as finalizePOST } from "../src/app/api/finalize/route.ts";
import { POST as dispensePOST } from "../src/app/api/dispense/route.ts";
import { GET as exportGET } from "../src/app/api/export/route.ts";
import { POST as searchPOST } from "../src/app/api/search/route.ts";
import { POST as automationPOST } from "../src/app/api/automation/route.ts";
import { GET as wisprGET, POST as wisprPOST } from "../src/app/api/wispr/route.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");

async function isPortOpen(host, port, timeoutMs = 400) {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    const finish = (ok) => {
      if (!settled) {
        settled = true;
        socket.destroy();
        resolve(ok);
      }
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false));
    socket.once("error", () => finish(false));
    socket.connect(port, host);
  });
}

function makeJsonReq(url, body) {
  return new Request(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

async function withEnv(overrides, fn) {
  const saved = {};
  for (const [k, v] of Object.entries(overrides)) {
    saved[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    return await fn();
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

// =============================================================================
// Offline Tier (Zero Postgres, Zero API Keys)
// =============================================================================

test("Offline API: GET /api/health reports zero-key readiness and allLanguagesSupported", async () => {
  await withEnv(
    {
      GEMINI_API_KEY: undefined,
      GOOGLE_HEALTH_ACCESS_TOKEN: undefined,
      WISPR_FLOW_MCP_TOKEN: undefined,
      NEXT_PUBLIC_FIREBASE_PROJECT_ID: undefined,
    },
    async () => {
      const res = await healthGET();
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.ok, true);
      assert.equal(typeof data.dbConnected, "boolean");
      assert.equal(data.geminiConfigured, false);
      assert.equal(data.googleHealthConfigured, false);
      assert.equal(data.firebaseConfigured, false);
      assert.equal(data.wisprMcpConfigured, false);
      assert.match(data.wisprMcpUrl, /api\.wisprflow\.ai\/connect\/mcp/i);
      assert.equal(data.allLanguagesSupported, true);
      assert.equal(data.mode, "local_fallback");
    }
  );
});

test("Offline API: GET /api/wispr handles status, local_fallback sample items, and invalid inputs without 500", async () => {
  await withEnv({ WISPR_FLOW_MCP_TOKEN: undefined }, async () => {
    for (const action of ["status", "scratchpad", "meetings", "upcoming"]) {
      const res = await wisprGET(
        new Request(
          `http://localhost:3000/api/wispr?clinicId=${DEFAULT_CLINIC_ID}&action=${action}`
        )
      );
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.ok, true);
      assert.equal(data.mcpStatus.status, "KEY_NOT_SET");
      assert.equal(data.mcpStatus.connected, false);
      assert.equal(data.mode, "local_fallback");
      assert.ok(Array.isArray(data.items));
      if (action !== "status") {
        assert.ok(data.items.length >= 1, `Expected sample items for ${action}`);
      }
    }

    const badAction = await wisprGET(
      new Request("http://localhost:3000/api/wispr?action=delete_notes")
    );
    assert.equal(badAction.status, 400);
    assert.equal((await badAction.json()).ok, false);

    const badClinic = await wisprGET(
      new Request("http://localhost:3000/api/wispr?clinicId=not-a-uuid")
    );
    assert.equal(badClinic.status, 400);
    assert.equal((await badClinic.json()).ok, false);
  });
});

test("Offline API: POST /api/wispr ingests multilingual rawText with mocked pool and rejects unkeyed shareUrl cleanly", async () => {
  const recordedAudits = [];
  const fakeClient = {
    async query(sql, params) {
      if (sql.includes("FROM clinics WHERE id")) {
        return { rows: [{ id: DEFAULT_CLINIC_ID }] };
      }
      if (sql.includes("FROM pharmacy_inventory")) {
        return { rows: [] };
      }
      if (sql.includes("SELECT payload_hash FROM audit_logs")) {
        return { rows: [] };
      }
      if (sql.includes("INSERT INTO audit_logs")) {
        recordedAudits.push({ sql, params });
        return { rows: [] };
      }
      return { rows: [] };
    },
    release() {},
  };

  const pool = getPool();
  const originalConnect = pool.connect.bind(pool);
  pool.connect = async () => fakeClient;

  try {
    await withEnv(
      { GEMINI_API_KEY: undefined, WISPR_FLOW_MCP_TOKEN: undefined },
      async () => {
        const unkeyedShare = await wisprPOST(
          makeJsonReq("http://localhost:3000/api/wispr", {
            clinicId: DEFAULT_CLINIC_ID,
            target: "intake",
            shareUrl: "https://notes.wisprflow.ai/shared/clinic-demo",
          })
        );
        assert.equal(unkeyedShare.status, 400);
        const shareJson = await unkeyedShare.json();
        assert.equal(shareJson.ok, false);
        assert.equal(shareJson.status, "KEY_NOT_SET");

        const autoVitals = await wisprPOST(
          makeJsonReq("http://localhost:3000/api/wispr", {
            clinicId: DEFAULT_CLINIC_ID,
            target: "auto",
            rawText: "## Wispr Flow Note\nBP 134/86, SpO2 97, pulse 84",
          })
        );
        assert.equal(autoVitals.status, 200);
        const vitalsData = await autoVitals.json();
        assert.equal(vitalsData.ok, true);
        assert.equal(vitalsData.resolvedTarget, "vitals");
        assert.equal(vitalsData.parsed.bp_sys, 134);
        assert.equal(vitalsData.parsed.spo2, 97);

        const teluguIntake = await wisprPOST(
          makeJsonReq("http://localhost:3000/api/wispr", {
            clinicId: DEFAULT_CLINIC_ID,
            target: "intake",
            language: "auto",
            rawText: "జ్వరం మరియు దగ్గు రెండు రోజులుగా ఉంది",
          })
        );
        assert.equal(teluguIntake.status, 200);
        const teData = await teluguIntake.json();
        assert.equal(teData.detectedLanguage, "te-IN");
        assert.equal(teData.parsed.guardrail_enforced, true);

        assert.equal(recordedAudits.length, 2);
        assert.equal(recordedAudits[0].params[2], "WISPR_NOTE_IMPORTED");
      }
    );
  } finally {
    pool.connect = originalConnect;
  }
});

test("Offline API: all routes reject malformed JSON, invalid clinicId UUID, and invalid payloads with HTTP 400", async () => {
  const badJsonRoutes = [
    ["reception", receptionPOST],
    ["intake", intakePOST],
    ["vitals", vitalsPOST],
    ["rx", rxPOST],
    ["finalize", finalizePOST],
    ["dispense", dispensePOST],
    ["search", searchPOST],
    ["automation", automationPOST],
    ["wispr", wisprPOST],
  ];

  for (const [name, handler] of badJsonRoutes) {
    const res = await handler(
      makeJsonReq(`http://localhost:3000/api/${name}`, '{"broken":')
    );
    assert.equal(res.status, 400, `${name} malformed JSON must return 400`);
    const body = await res.json();
    assert.equal(body.ok, false);
    assert.match(body.error, /invalid json/i);
  }

  const badState = await stateGET(
    new Request("http://localhost:3000/api/state?clinicId=bad-uuid")
  );
  assert.equal(badState.status, 400);
  assert.equal((await badState.json()).ok, false);

  const badExport = await exportGET(
    new Request("http://localhost:3000/api/export?clinicId=bad-uuid")
  );
  assert.equal(badExport.status, 400);
  assert.equal((await badExport.json()).ok, false);

  const validUuid = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const validationChecks = [
    ["reception empty utterance", receptionPOST, { clinicId: DEFAULT_CLINIC_ID, utterance: "   " }],
    ["reception bad clinicId", receptionPOST, { clinicId: "bad", utterance: "Raj, 30 male, fever" }],
    ["intake missing encounterId", intakePOST, { clinicId: DEFAULT_CLINIC_ID, transcript: "fever" }],
    ["intake blank transcript", intakePOST, { clinicId: DEFAULT_CLINIC_ID, encounterId: validUuid, transcript: "  " }],
    ["vitals missing data", vitalsPOST, { clinicId: DEFAULT_CLINIC_ID, encounterId: validUuid }],
    ["rx empty text", rxPOST, { clinicId: DEFAULT_CLINIC_ID, encounterId: validUuid, text: "   " }],
    ["finalize missing encounterId", finalizePOST, { clinicId: DEFAULT_CLINIC_ID }],
    ["dispense invalid target", dispensePOST, { clinicId: DEFAULT_CLINIC_ID, orderId: validUuid, target: "billing" }],
    ["dispense missing ids", dispensePOST, { clinicId: DEFAULT_CLINIC_ID, target: "pharmacy" }],
    ["search empty query", searchPOST, { clinicId: DEFAULT_CLINIC_ID, query: "  " }],
    ["automation invalid action", automationPOST, { clinicId: DEFAULT_CLINIC_ID, action: "drop_all" }],
    ["automation empty spokenRule", automationPOST, { clinicId: DEFAULT_CLINIC_ID, action: "compile", spokenRule: "  " }],
    ["wispr invalid target", wisprPOST, { clinicId: DEFAULT_CLINIC_ID, target: "billing", rawText: "hello" }],
    ["wispr missing text", wisprPOST, { clinicId: DEFAULT_CLINIC_ID, target: "rx" }],
  ];

  for (const [label, handler, payload] of validationChecks) {
    const res = await handler(makeJsonReq("http://localhost:3000/api/test", payload));
    assert.equal(res.status, 400, `${label} expected 400, got ${res.status}`);
    const body = await res.json();
    assert.equal(body.ok, false);
    assert.ok(typeof body.error === "string" && body.error.length > 0);
  }
});

// =============================================================================
// Live Integration Tier (Postgres 16 + Next.js 14 Server on 127.0.0.1:3103)
// =============================================================================

const liveDbOpen = await isPortOpen("127.0.0.1", 5432);
const runLiveApi =
  process.env.RUN_LIVE_API_TESTS === "1" ||
  process.env.RUN_LIVE_DB_TESTS === "1" ||
  liveDbOpen;

const NEXT_PORT = 3103;
const LIVE_BASE = `http://127.0.0.1:${NEXT_PORT}`;

test(
  "Live API Integration: all 12 routes end-to-end against Postgres 16",
  { skip: !runLiveApi },
  async (t) => {
    const hasBuild = fs.existsSync(path.join(ROOT_DIR, ".next", "BUILD_ID"));
    if (!hasBuild) {
      assert.fail("Missing .next/BUILD_ID — run `npm run build` before RUN_LIVE_API_TESTS=1");
    }

    const child = spawn(
      process.execPath,
      [
        path.join(ROOT_DIR, "node_modules", "next", "dist", "bin", "next"),
        "start",
        "-H",
        "127.0.0.1",
        "-p",
        String(NEXT_PORT),
      ],
      {
        cwd: ROOT_DIR,
        env: {
          ...process.env,
          NODE_ENV: "production",
          PORT: String(NEXT_PORT),
        },
        stdio: ["ignore", "pipe", "pipe"],
      }
    );

    let stderrBuf = "";
    child.stderr.on("data", (chunk) => {
      stderrBuf += chunk.toString();
    });

    async function apiJson(pathAndQuery, opts = {}) {
      const res = await fetch(`${LIVE_BASE}${pathAndQuery}`, {
        method: opts.method || "GET",
        headers: {
          Accept: "application/json",
          ...(opts.body ? { "Content-Type": "application/json" } : {}),
        },
        body: opts.body ? JSON.stringify(opts.body) : undefined,
      });
      const text = await res.text();
      let data = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch (err) {
        throw new Error(`Non-JSON response from ${pathAndQuery} (${res.status}): ${err.message}\n${text}`);
      }
      return { status: res.status, headers: res.headers, data, text };
    }

    try {
      // Wait for Next.js server readiness
      let ready = false;
      for (let i = 0; i < 40; i += 1) {
        try {
          const probe = await apiJson("/api/health");
          if (probe.status === 200 && probe.data?.dbConnected === true) {
            ready = true;
            break;
          }
        } catch {
          // Server still starting
        }
        await new Promise((r) => setTimeout(r, 250));
      }
      assert.equal(ready, true, `Next.js server failed to start on ${LIVE_BASE}. stderr: ${stderrBuf}`);

      await t.test("1. GET /api/health & GET /api/state multi-tenant isolation", async () => {
        const h = await apiJson("/api/health");
        assert.equal(h.status, 200);
        assert.equal(h.data.ok, true);
        assert.equal(h.data.dbConnected, true);
        assert.equal(h.data.allLanguagesSupported, true);

        const s1 = await apiJson(`/api/state?clinicId=${DEFAULT_CLINIC_ID}`);
        assert.equal(s1.status, 200);
        assert.equal(s1.data.chainVerified, true);
        assert.equal(s1.data.activeClinic.id, DEFAULT_CLINIC_ID);
        assert.ok(s1.data.patients.some((p) => p.phone === "9876543210"));
        assert.equal(typeof s1.data.inventory[0].unit_price, "number");

        const s2 = await apiJson(`/api/state?clinicId=${CLINIC_2_ID}`);
        assert.equal(s2.status, 200);
        assert.equal(s2.data.chainVerified, true);
        assert.equal(s2.data.activeClinic.id, CLINIC_2_ID);
        assert.equal(s2.data.patients.some((p) => p.phone === "9876543210"), false);

        const badClinic = await apiJson("/api/state?clinicId=not-a-uuid");
        assert.equal(badClinic.status, 400);

        const missingClinic = await apiJson(
          "/api/state?clinicId=99999999-9999-4999-8999-999999999999"
        );
        assert.equal(missingClinic.status, 404);
      });

      await t.test("2. Returning Ramesh Verma full 6-in-1 clinical safety + dispense + lowStockAlerts pipeline", async () => {
        const rec = await apiJson("/api/reception", {
          method: "POST",
          body: {
            clinicId: DEFAULT_CLINIC_ID,
            utterance:
              "Ramesh Verma, 54 male, +91 98765-43210, Hindi, General Medicine, chest tightness since morning",
          },
        });
        assert.equal(rec.status, 200);
        assert.equal(rec.data.isReturning, true);
        assert.equal(rec.data.patient.phone, "9876543210");
        assert.equal(rec.data.encounter.triage_priority, "red_flag");
        assert.ok(rec.data.longitudinalSummary.visitCount >= 2);
        const encounterId = rec.data.encounter.id;

        const intake = await apiJson("/api/intake", {
          method: "POST",
          body: {
            clinicId: DEFAULT_CLINIC_ID,
            encounterId,
            language: "hi-IN",
            transcript:
              "Seene mein jakdan aur saans phool rahi hai. Please prescribe Augmentin 625.",
            confirm: true,
          },
        });
        assert.equal(intake.status, 200);
        assert.equal(intake.data.encounter.intake_confirmed, true);
        assert.equal(intake.data.encounter.prescription_json.length, 0);
        assert.match(intake.data.guardrail, /no-diagnosis/i);

        const vitals = await apiJson("/api/vitals", {
          method: "POST",
          body: {
            clinicId: DEFAULT_CLINIC_ID,
            encounterId,
            utterance: "BP १५० by ९४, SpO2 ९०, pulse 96, temp 99.1",
          },
        });
        assert.equal(vitals.status, 200);
        assert.equal(vitals.data.vitals.bp_sys, 150);
        assert.equal(vitals.data.vitals.spo2, 90);
        assert.equal(vitals.data.encounter.triage_priority, "red_flag");
        assert.equal(vitals.data.googleHealth.status, "KEY_NOT_SET");

        const blockedRx = await apiJson("/api/rx", {
          method: "POST",
          body: {
            clinicId: DEFAULT_CLINIC_ID,
            encounterId,
            text: "Augmentin 625 1-0-1 for 5 days. Order 12-Lead ECG.",
          },
        });
        assert.equal(blockedRx.status, 200);
        assert.equal(blockedRx.data.safety.blocked, true);

        const finBlocked = await apiJson("/api/finalize", {
          method: "POST",
          body: { clinicId: DEFAULT_CLINIC_ID, encounterId },
        });
        assert.equal(finBlocked.status, 409);
        assert.equal(finBlocked.data.ok, false);

        const cleanRx = await apiJson("/api/rx", {
          method: "POST",
          body: {
            clinicId: DEFAULT_CLINIC_ID,
            encounterId,
            text: "Augmentin 625 1-0-1 for 5 days. Order 12-Lead ECG.",
            commandEdit:
              "Swap antibiotic for penicillin allergy: Azithral 500 1-0-0 for 3 days and keep 12-Lead ECG",
          },
        });
        assert.equal(cleanRx.status, 200);
        assert.equal(cleanRx.data.safety.blocked, false);

        const fin1 = await apiJson("/api/finalize", {
          method: "POST",
          body: { clinicId: DEFAULT_CLINIC_ID, encounterId },
        });
        assert.equal(fin1.status, 200);
        assert.equal(fin1.data.idempotent, false);
        assert.equal(typeof fin1.data.orderAndBill.grand_total, "number");
        assert.ok(fin1.data.orderAndBill.upi_uri.startsWith("upi://pay?"));
        assert.ok(fin1.data.pillGuideScript.length > 15);
        assert.match(fin1.data.auditHash, /^[0-9a-f]{64}$/i);

        const fin2 = await apiJson("/api/finalize", {
          method: "POST",
          body: { clinicId: DEFAULT_CLINIC_ID, encounterId },
        });
        assert.equal(fin2.status, 200);
        assert.equal(fin2.data.idempotent, true);
        assert.equal(fin2.data.orderAndBill.id, fin1.data.orderAndBill.id);

        const disp1 = await apiJson("/api/dispense", {
          method: "POST",
          body: {
            clinicId: DEFAULT_CLINIC_ID,
            orderId: fin1.data.orderAndBill.id,
            target: "pharmacy",
          },
        });
        assert.equal(disp1.status, 200);
        assert.equal(disp1.data.orderAndBill.pharmacy_status, "dispensed");
        assert.ok(
          disp1.data.lowStockAlerts.some((a) => /azithral 500/i.test(a.brand_name))
        );

        const dispDup = await apiJson("/api/dispense", {
          method: "POST",
          body: {
            clinicId: DEFAULT_CLINIC_ID,
            orderId: fin1.data.orderAndBill.id,
            target: "pharmacy",
          },
        });
        assert.equal(dispDup.status, 409);

        const labDone = await apiJson("/api/dispense", {
          method: "POST",
          body: {
            clinicId: DEFAULT_CLINIC_ID,
            orderId: fin1.data.orderAndBill.id,
            target: "lab",
            labStatus: "completed",
          },
        });
        assert.equal(labDone.status, 200);
        assert.equal(labDone.data.orderAndBill.lab_status, "completed");
      });

      await t.test("3. Universal BCP-47 (kok-Deva-IN, es-ES), no-phone collision guard, and pediatric safety", async () => {
        const noPhone1 = await apiJson("/api/reception", {
          method: "POST",
          body: {
            clinicId: DEFAULT_CLINIC_ID,
            utterance: "NoPhone Alpha, 40 male, no phone, kok-Deva-IN, General Medicine, mild fever",
          },
        });
        assert.equal(noPhone1.status, 200);
        assert.equal(noPhone1.data.patient.preferred_lang, "kok-Deva-IN");

        const noPhone2 = await apiJson("/api/reception", {
          method: "POST",
          body: {
            clinicId: DEFAULT_CLINIC_ID,
            utterance: "NoPhone Beta, 35 female, no phone, es-ES, General Medicine, fiebre",
          },
        });
        assert.equal(noPhone2.status, 200);
        assert.notEqual(noPhone2.data.patient.id, noPhone1.data.patient.id);
        assert.notEqual(noPhone2.data.patient.phone, noPhone1.data.patient.phone);

        // Oversized invalid tag in intake never causes Postgres 22001 / 500
        const longTagIntake = await apiJson("/api/intake", {
          method: "POST",
          body: {
            clinicId: DEFAULT_CLINIC_ID,
            encounterId: noPhone2.data.encounter.id,
            language: "xx-INVALID-LONGTAG-12345678901234567890",
            transcript: "Fiebre leve desde ayer",
            confirm: true,
          },
        });
        assert.equal(longTagIntake.status, 200);
        assert.ok(longTagIntake.data.intake.language.length <= 32);

        // Pediatric safety for Aarav Sharma + override unblock
        const aarav = await apiJson("/api/reception", {
          method: "POST",
          body: {
            clinicId: DEFAULT_CLINIC_ID,
            utterance: "Aarav Sharma, 4 male, 9876500001, hi-IN, Pediatrics, fever",
          },
        });
        assert.equal(aarav.status, 200);
        assert.equal(aarav.data.isReturning, true);

        const pedBlocked = await apiJson("/api/rx", {
          method: "POST",
          body: {
            clinicId: DEFAULT_CLINIC_ID,
            encounterId: aarav.data.encounter.id,
            text: "Dolo 650 1-0-1 for 3 days",
          },
        });
        assert.equal(pedBlocked.data.safety.blocked, true);

        const pedSwapped = await apiJson("/api/rx", {
          method: "POST",
          body: {
            clinicId: DEFAULT_CLINIC_ID,
            encounterId: aarav.data.encounter.id,
            text: "Dolo 650 1-0-1 for 3 days",
            commandEdit:
              "Use pediatric safe syrup: Calpol Pediatric Syrup 180mg 1-0-1 for 3 days",
          },
        });
        assert.equal(pedSwapped.status, 200);
        assert.equal(pedSwapped.data.safety.blocked, false);
        assert.ok(pedSwapped.data.rxList.some((r) => /calpol/i.test(r.brand)));

        const pedOverride = await apiJson("/api/finalize", {
          method: "POST",
          body: {
            clinicId: DEFAULT_CLINIC_ID,
            encounterId: aarav.data.encounter.id,
            overrideReason: "Weight-adjusted tablet splitting reviewed",
          },
        });
        assert.equal(pedOverride.status, 200);
        assert.equal(pedOverride.data.encounter.status, "completed");
      });

      await t.test("4. Search (Unicode), Export (CSV), Automation (compile/edit/briefing), Wispr & Audit Verification", async () => {
        const uniSearch = await apiJson("/api/search", {
          method: "POST",
          body: { clinicId: DEFAULT_CLINIC_ID, query: "Ramesh Verma blood sugar" },
        });
        assert.equal(uniSearch.status, 200);
        assert.ok(uniSearch.data.results.some((r) => r.phone === "9876543210"));

        const comp = await apiJson("/api/automation", {
          method: "POST",
          body: {
            clinicId: DEFAULT_CLINIC_ID,
            action: "compile",
            spokenRule: "Har raat 8 baje unpaid bills summary bhejo",
          },
        });
        assert.equal(comp.status, 200);
        const ruleId = comp.data.rule.id;

        const edited = await apiJson("/api/automation", {
          method: "POST",
          body: {
            clinicId: DEFAULT_CLINIC_ID,
            action: "command_edit",
            ruleId,
            instruction: "Change schedule to 9 PM daily",
          },
        });
        assert.equal(edited.status, 200);
        assert.equal(edited.data.rule.id, ruleId);
        assert.match(edited.data.rule.rule_dsl.trigger_cron, /21/);

        const briefing = await apiJson("/api/automation", {
          method: "POST",
          body: { clinicId: DEFAULT_CLINIC_ID, action: "briefing" },
        });
        assert.equal(briefing.status, 200);
        assert.ok(briefing.data.script.length > 20);

        const csvRes = await fetch(`${LIVE_BASE}/api/export?clinicId=${DEFAULT_CLINIC_ID}`);
        assert.equal(csvRes.status, 200);
        assert.match(csvRes.headers.get("content-type") || "", /text\/csv/i);
        const csvText = await csvRes.text();
        assert.match(csvText, /encounter_id,token_number,patient_name/);
        assert.match(csvText, /Ramesh Verma/);

        const wisprRes = await apiJson("/api/wispr", {
          method: "POST",
          body: {
            clinicId: DEFAULT_CLINIC_ID,
            target: "rx",
            rawText: "[PROTOCOL:DENGUE] Hydrate well",
          },
        });
        assert.equal(wisprRes.status, 200);
        assert.ok(wisprRes.data.parsed.labTests.includes("NS1 Antigen"));

        const finalState = await apiJson(`/api/state?clinicId=${DEFAULT_CLINIC_ID}`);
        assert.equal(finalState.status, 200);
        assert.equal(finalState.data.chainVerified, true);
        assert.ok(
          finalState.data.auditLogs.some((l) => l.action_type === "WISPR_NOTE_IMPORTED")
        );
        assert.ok(
          finalState.data.auditLogs.some((l) => l.action_type === "SAFETY_OVERRIDE")
        );
      });
    } finally {
      child.kill("SIGTERM");
      await new Promise((resolve) => {
        const timer = setTimeout(() => {
          child.kill("SIGKILL");
          resolve();
        }, 3000);
        child.once("exit", () => {
          clearTimeout(timer);
          resolve();
        });
      });
      await getPool().end().catch(() => {});
    }
  }
);
