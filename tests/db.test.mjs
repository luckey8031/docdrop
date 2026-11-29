import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import net from "node:net";
import { fileURLToPath } from "node:url";
import { z } from "zod";

import {
  DEFAULT_CLINIC_ID,
  CLINIC_2_ID,
  resolveClinicId,
  getPool,
  withClinicContext,
} from "../src/lib/db.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");

function readWorkspaceFile(relPath) {
  return fs.readFileSync(path.join(ROOT_DIR, relPath), "utf8");
}

function parseCsvLines(content) {
  return content
    .trim()
    .split(/\r?\n/)
    .map((line) => line.split(",").map((cell) => cell.trim()));
}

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

test("M1 manifests and configs satisfy project and zero-key requirements", () => {
  const pkg = JSON.parse(readWorkspaceFile("package.json"));
  assert.equal(pkg.type, "module");
  assert.equal(pkg.private, true);
  assert.ok(pkg.dependencies["@google/genai"]);
  assert.equal(pkg.dependencies.next, "14.2.35");
  assert.ok(pkg.dependencies.pg);
  assert.ok(pkg.dependencies.zod);
  assert.ok(pkg.dependencies.gsap);
  assert.ok(pkg.dependencies["@gsap/react"]);
  assert.ok(pkg.dependencies.lenis);
  assert.ok(pkg.dependencies["lucide-react"]);
  assert.ok(pkg.dependencies["qrcode.react"]);
  assert.equal(pkg.dependencies["@google/generative-ai"], undefined);

  const tsconfig = JSON.parse(readWorkspaceFile("tsconfig.json"));
  assert.equal(tsconfig.compilerOptions.strict, true);
  assert.equal(tsconfig.compilerOptions.allowImportingTsExtensions, true);
  assert.equal(tsconfig.compilerOptions.noEmit, true);
  assert.deepEqual(tsconfig.compilerOptions.paths, { "@/*": ["./src/*"] });

  const envExample = readWorkspaceFile(".env.example");
  for (const key of [
    "DATABASE_URL",
    "GEMINI_API_KEY",
    "GOOGLE_HEALTH_ACCESS_TOKEN",
    "NEXT_PUBLIC_FIREBASE_PROJECT_ID",
    "CLINIC_UPI_ID",
  ]) {
    assert.ok(envExample.includes(`${key}=`), `Missing ${key} in .env.example`);
  }
  assert.ok(!/AIza[0-9A-Za-z_-]{20,}/.test(envExample), "Must not contain real Google API key");

  const dockerfile = readWorkspaceFile("Dockerfile");
  assert.match(dockerfile, /FROM\s+node:22-alpine/);
  assert.match(dockerfile, /EXPOSE\s+3000/);
  assert.match(dockerfile, /npm\s+run\s+build/);

  const compose = readWorkspaceFile("docker-compose.yml");
  assert.match(compose, /image:\s*postgres:16-alpine/);
  assert.match(compose, /pg_isready\s+-U\s+clinic\s+-d\s+clinic_os/);
  assert.match(compose, /"5432:5432"/);
  assert.match(compose, /"3000:3000"/);
  assert.match(compose, /\.\/db\/init\.sql:\/docker-entrypoint-initdb\.d\/01_init\.sql:ro/);

  const prd = JSON.parse(readWorkspaceFile("prd.json"));
  assert.ok(Array.isArray(prd.stories) && prd.stories.length >= 6);
  assert.ok(fs.existsSync(path.join(ROOT_DIR, "progress.txt")));
});

test("Wispr CSV packs contain required headers, Indian terms, and protocol/action snippets", () => {
  const dictRows = parseCsvLines(readWorkspaceFile("public/wispr_pack/wispr_dictionary.csv"));
  assert.deepEqual(dictRows[0], ["term", "category", "notes"]);
  const dictEntries = dictRows.slice(1);
  assert.ok(dictEntries.length >= 35, `Expected >=35 dictionary rows, got ${dictEntries.length}`);
  for (const row of dictEntries) {
    assert.equal(row.length, 3, `Expected 3 columns in row: ${row.join(",")}`);
    assert.ok(row[0].length > 0 && row[1].length > 0 && row[2].length > 0);
  }
  const terms = new Set(dictEntries.map((r) => r[0]));
  for (const expected of [
    "Dolo 650",
    "Augmentin 625",
    "Azithral 500",
    "Calpol Pediatric Syrup",
    "Ultracet",
    "NS1 Antigen",
    "HbA1c",
    "ABHA",
  ]) {
    assert.ok(terms.has(expected), `Missing dictionary term: ${expected}`);
  }

  const snippetRows = parseCsvLines(readWorkspaceFile("public/wispr_pack/wispr_snippets.csv"));
  assert.deepEqual(snippetRows[0], ["spoken_cue", "expansion", "description"]);
  const snippetEntries = snippetRows.slice(1);
  assert.equal(snippetEntries.length, 4);
  const expansions = new Set(snippetEntries.map((r) => r[1]));
  for (const token of [
    "[PROTOCOL:DENGUE]",
    "[PROTOCOL:DIABETES]",
    "[ACTION:FINALIZE]",
    "[ACTION:DISPENSE]",
  ]) {
    assert.ok(expansions.has(token), `Missing snippet expansion: ${token}`);
  }
});

test("db/init.sql defines all 7 tables, btree indexes, RLS, RFC-4122 UUIDs, and genesis SHA-256 hash", () => {
  const sql = readWorkspaceFile("db/init.sql");

  assert.match(sql, /CREATE EXTENSION IF NOT EXISTS pgcrypto;/);
  for (const table of [
    "clinics",
    "patients",
    "encounters",
    "pharmacy_inventory",
    "orders_and_bills",
    "audit_logs",
    "automation_rules",
  ]) {
    assert.match(sql, new RegExp(`CREATE TABLE\\s+${table}\\s*\\(`), `Missing table ${table}`);
  }

  assert.match(
    sql,
    /lab_status\s+TEXT\s+CHECK\s*\(\s*lab_status\s+IN\s*\(\s*'pending'\s*,\s*'sample_collected'\s*,\s*'completed'\s*\)\s*\)/
  );

  for (const idx of [
    "idx_patients_clinic_phone",
    "idx_encounters_queue",
    "idx_encounters_patient",
    "idx_inventory_clinic",
    "idx_orders_clinic",
    "idx_audit_logs_clinic_id",
    "idx_automation_rules_clinic",
  ]) {
    assert.match(sql, new RegExp(`CREATE INDEX\\s+${idx}\\s+ON\\s+.+USING\\s+btree`), `Missing btree index ${idx}`);
  }

  assert.match(sql, /CREATE ROLE clinic_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE;/);
  assert.match(sql, /ALTER TABLE patients ENABLE ROW LEVEL SECURITY;/);
  assert.match(sql, /ALTER TABLE patients FORCE ROW LEVEL SECURITY;/);
  assert.match(
    sql,
    /NULLIF\(current_setting\('app\.current_clinic_id',\s*true\),\s*''\)::uuid/
  );

  // Verify every UUID literal in db/init.sql conforms to RFC-4122 (valid Zod .uuid())
  const uuidMatches = sql.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi) || [];
  assert.ok(uuidMatches.length >= 10);
  const uuidSchema = z.string().uuid();
  for (const id of uuidMatches) {
    assert.equal(uuidSchema.safeParse(id).success, true, `Invalid RFC-4122 UUID in init.sql: ${id}`);
  }

  // Pediatric Calpol bound check (max_single_mg <= 225 for 15kg * 15mg/kg) & Azithral stock=6, threshold=5
  assert.match(sql, /'Calpol Pediatric Syrup',\s*'Paracetamol',\s*'Analgesic',\s*TRUE,\s*200,/);
  assert.match(sql, /'Azithral 500',\s*'Azithromycin',\s*'Macrolide',\s*FALSE,\s*500,\s*120\.00,\s*6,\s*5/);

  // Recompute genesis SHA-256 hash dynamically and assert exact match in SQL seed
  const expectedHash = crypto
    .createHash("sha256")
    .update(
      "GENESIS_0000000000000000|" +
        JSON.stringify({
          clinicId: DEFAULT_CLINIC_ID,
          actorRole: "system",
          actionType: "CLINIC_SEED_GENESIS",
          entityId: DEFAULT_CLINIC_ID,
          metadata: { note: "Clinic Voice OS genesis seed" },
        })
    )
    .digest("hex");
  assert.equal(expectedHash, "d2cdf2c6116c0cdc83082da6d55a5a47fa5281ec13020e2098202cfce18053b0");
  assert.ok(sql.includes(expectedHash), "db/init.sql must contain computed genesis payload_hash");
});

test("src/lib/db.ts resolveClinicId and singleton pool behave deterministically", () => {
  assert.equal(DEFAULT_CLINIC_ID, "11111111-1111-4111-8111-111111111111");
  assert.equal(CLINIC_2_ID, "22222222-2222-4222-8222-222222222222");

  assert.equal(resolveClinicId(undefined), DEFAULT_CLINIC_ID);
  assert.equal(resolveClinicId(null), DEFAULT_CLINIC_ID);
  assert.equal(resolveClinicId("   "), DEFAULT_CLINIC_ID);
  assert.equal(
    resolveClinicId(`  ${CLINIC_2_ID.toUpperCase()}  `),
    CLINIC_2_ID
  );

  assert.throws(() => resolveClinicId("not-a-uuid"), /Invalid clinicId UUID/);
  assert.throws(
    () => resolveClinicId("11111111-1111-1111-1111-111111111111"),
    /Invalid clinicId UUID/
  );

  const poolA = getPool();
  const poolB = getPool();
  assert.equal(poolA, poolB);
  assert.equal(poolA.options.max, 10);
});

test("withClinicContext sets transaction-scoped role and GUC, commits on success, and rolls back on error", async () => {
  const queries = [];
  let released = 0;
  const fakeClient = {
    async query(sql, params) {
      queries.push({ sql, params });
      return { rows: [{ ok: true }] };
    },
    release() {
      released += 1;
    },
  };

  const pool = getPool();
  const originalConnect = pool.connect.bind(pool);
  pool.connect = async () => fakeClient;

  try {
    const out = await withClinicContext(CLINIC_2_ID, async (client) => {
      const res = await client.query("SELECT 1");
      return res.rows[0];
    });
    assert.deepEqual(out, { ok: true });
    assert.equal(released, 1);
    assert.deepEqual(queries, [
      { sql: "BEGIN", params: undefined },
      { sql: "SET LOCAL ROLE clinic_app", params: undefined },
      {
        sql: "SELECT set_config('app.current_clinic_id', $1, true)",
        params: [CLINIC_2_ID],
      },
      { sql: "SELECT 1", params: undefined },
      { sql: "COMMIT", params: undefined },
    ]);

    queries.length = 0;
    await assert.rejects(
      () =>
        withClinicContext(DEFAULT_CLINIC_ID, async () => {
          throw new Error("boom");
        }),
      /boom/
    );
    assert.equal(released, 2);
    assert.equal(queries[queries.length - 1].sql, "ROLLBACK");

    await assert.rejects(
      () => withClinicContext("invalid-uuid", async () => "never"),
      /Invalid clinicId UUID/
    );
    assert.equal(released, 2, "Invalid clinicId must fail before connecting to pool");
  } finally {
    pool.connect = originalConnect;
  }
});

const livePortOpen = await isPortOpen("127.0.0.1", 5432);
const runLive = process.env.RUN_LIVE_DB_TESTS === "1" || livePortOpen;

test(
  "Live Postgres schema, seeds, JSONB genesis hash, and clinic_app RLS isolation",
  { skip: !runLive },
  async () => {
    const pool = getPool();

    const tablesRes = await pool.query(
      `SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`
    );
    assert.deepEqual(
      tablesRes.rows.map((r) => r.tablename),
      [
        "audit_logs",
        "automation_rules",
        "clinics",
        "encounters",
        "orders_and_bills",
        "patients",
        "pharmacy_inventory",
      ]
    );

    const idxRes = await pool.query(
      `SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND indexname LIKE 'idx_%' ORDER BY indexname`
    );
    assert.deepEqual(
      idxRes.rows.map((r) => r.indexname),
      [
        "idx_audit_logs_clinic_id",
        "idx_automation_rules_clinic",
        "idx_encounters_patient",
        "idx_encounters_queue",
        "idx_inventory_clinic",
        "idx_orders_clinic",
        "idx_patients_clinic_phone",
      ]
    );

    // Clinic 1 context via RLS
    const c1Patients = await withClinicContext(DEFAULT_CLINIC_ID, async (client) => {
      const res = await client.query(`SELECT full_name, clinic_id FROM patients ORDER BY full_name`);
      return res.rows;
    });
    assert.deepEqual(
      c1Patients.map((r) => r.full_name),
      ["Aarav Sharma", "Ramesh Verma"]
    );

    // Clinic 2 context via RLS
    const c2Patients = await withClinicContext(CLINIC_2_ID, async (client) => {
      const res = await client.query(`SELECT full_name, clinic_id FROM patients ORDER BY full_name`);
      return res.rows;
    });
    assert.deepEqual(
      c2Patients.map((r) => r.full_name),
      ["Meera Nair"]
    );

    // Cross-tenant INSERT blocked by RLS WITH CHECK
    await assert.rejects(
      () =>
        withClinicContext(DEFAULT_CLINIC_ID, async (client) => {
          await client.query(
            `INSERT INTO patients (clinic_id, phone, full_name, age, gender) VALUES ($1, '9000011111', 'Intruder', 30, 'Male')`,
            [CLINIC_2_ID]
          );
        }),
      (err) => err && err.code === "42501"
    );

    // Unset app.current_clinic_id as clinic_app yields 0 rows (fail-closed)
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL ROLE clinic_app");
      const unsetRes = await client.query(`SELECT COUNT(*)::int AS cnt FROM patients`);
      assert.equal(unsetRes.rows[0].cnt, 0);
      await client.query("ROLLBACK");
    } finally {
      client.release();
    }

    // Seed counts and live SHA-256 genesis audit verification
    const counts = await withClinicContext(DEFAULT_CLINIC_ID, async (c) => {
      const clinics = (await c.query(`SELECT COUNT(*)::int AS cnt FROM clinics`)).rows[0].cnt;
      const encounters = (
        await c.query(`SELECT COUNT(*)::int AS cnt FROM encounters WHERE clinic_id = $1`, [
          DEFAULT_CLINIC_ID,
        ])
      ).rows[0].cnt;
      const inv1 = (
        await c.query(`SELECT COUNT(*)::int AS cnt FROM pharmacy_inventory WHERE clinic_id = $1`, [
          DEFAULT_CLINIC_ID,
        ])
      ).rows[0].cnt;
      const rules = (await c.query(`SELECT COUNT(*)::int AS cnt FROM automation_rules`)).rows[0]
        .cnt;
      const audit = (
        await c.query(
          `SELECT clinic_id, actor_role, action_type, entity_id, prev_hash, payload_hash, metadata FROM audit_logs ORDER BY id ASC`
        )
      ).rows;
      return { clinics, encounters, inv1, rules, audit };
    });

    assert.equal(counts.clinics, 2);
    assert.equal(counts.encounters, 3);
    assert.equal(counts.inv1, 13);
    assert.equal(counts.rules, 1);
    assert.equal(counts.audit.length, 1);

    const genesis = counts.audit[0];
    const recomputed = crypto
      .createHash("sha256")
      .update(
        `${genesis.prev_hash}|${JSON.stringify({
          clinicId: genesis.clinic_id,
          actorRole: genesis.actor_role,
          actionType: genesis.action_type,
          entityId: genesis.entity_id,
          metadata: genesis.metadata,
        })}`
      )
      .digest("hex");
    assert.equal(recomputed, genesis.payload_hash);

    await pool.end();
  }
);
