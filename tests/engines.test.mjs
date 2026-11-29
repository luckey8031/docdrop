import test from "node:test";
import assert from "node:assert/strict";

import {
  GENESIS_PREV_HASH,
  evaluateTriage,
  checkPrescriptionSafety,
  canonicalizeJson,
  computeAuditPayloadHash,
  appendAuditChain,
  verifyAuditChain,
} from "../src/lib/engines.ts";
import { DEFAULT_CLINIC_ID, CLINIC_2_ID } from "../src/lib/db.ts";

test("evaluateTriage classifies Hinglish/English red flags and exact vital boundaries deterministically", () => {
  // Hinglish red flags
  const hinglishCardiac = evaluateTriage(
    "Seene mein dard aur paseena aa raha hai",
    {},
    { bp_sys: 130, spo2: 97, temp_f: 98.4 },
    54
  );
  assert.equal(hinglishCardiac.priority, "red_flag");
  assert.ok(hinglishCardiac.reasons.length >= 2);

  const hinglishResp = evaluateTriage(
    "Routine check",
    { symptoms: ["saans phoolna", "chhati mein jakdan"] },
    {},
    45
  );
  assert.equal(hinglishResp.priority, "red_flag");

  const seizureCase = evaluateTriage(
    "Patient behosh ho gaya with seizure",
    {},
    {},
    28
  );
  assert.equal(seizureCase.priority, "red_flag");

  // SpO2 boundary: < 92 is red_flag, 92 is normal
  assert.equal(evaluateTriage("Cough", {}, { spo2: 91 }, 40).priority, "red_flag");
  assert.equal(evaluateTriage("Cough", {}, { spo2: 92 }, 40).priority, "normal");

  // BP boundaries: bp_sys >= 180 or bp_dia >= 120 -> red_flag; bp_sys >= 150 -> urgent
  assert.equal(evaluateTriage("Headache", {}, { bp_sys: 180 }, 50).priority, "red_flag");
  assert.equal(evaluateTriage("Headache", {}, { bp_dia: 120 }, 50).priority, "red_flag");
  assert.equal(evaluateTriage("Headache", {}, { bp_sys: 179 }, 50).priority, "urgent");
  assert.equal(evaluateTriage("Headache", {}, { bp_sys: 150 }, 50).priority, "urgent");
  assert.equal(evaluateTriage("Headache", {}, { bp_sys: 149 }, 50).priority, "normal");

  // Infant fever boundary: age <= 1 && temp_f >= 102 -> red_flag
  assert.equal(evaluateTriage("Fever", {}, { temp_f: 102 }, 1).priority, "red_flag");
  assert.equal(evaluateTriage("Fever", {}, { temp_f: 102 }, 0).priority, "red_flag");
  assert.equal(evaluateTriage("Fever", {}, { temp_f: 102 }, 2).priority, "urgent");

  // Fever & pulse urgent boundaries
  assert.equal(evaluateTriage("Fever", {}, { temp_f: 101 }, 25).priority, "urgent");
  assert.equal(evaluateTriage("Fever", {}, { temp_f: 100.9 }, 25).priority, "normal");
  assert.equal(evaluateTriage("Palpitation", {}, { pulse: 120 }, 25).priority, "urgent");
  assert.equal(evaluateTriage("Palpitation", {}, { pulse: 119 }, 25).priority, "normal");
});

test("checkPrescriptionSafety blocks Penicillin/Sulfa allergies, multi-salt duplicates, and pediatric mg/kg violations", () => {
  // 1. Penicillin allergy cross-reactivity (Ramesh Verma + Augmentin 625)
  const penRes = checkPrescriptionSafety(
    [
      {
        brand: "Augmentin 625",
        salt: "Amoxicillin + Clavulanic Acid",
        salt_class: "Penicillin",
        pediatric_safe: false,
        max_single_mg: 625,
        freq: "1-0-1",
        days: 5,
      },
    ],
    ["Penicillin"],
    54,
    74
  );
  assert.equal(penRes.blocked, true);
  assert.equal(penRes.warnings[0].code, "ALLERGY_CROSS_REACTIVITY");
  assert.equal(penRes.warnings[0].severity, "blocker");
  assert.deepEqual(penRes.warnings[0].drugs, ["Augmentin 625"]);

  // Sulfa allergy check (Meera Nair)
  const sulfaRes = checkPrescriptionSafety(
    [
      {
        brand: "Septran DS",
        salt: "Sulfamethoxazole + Trimethoprim",
        salt_class: "Sulfonamide",
        freq: "1-0-1",
        days: 5,
      },
    ],
    ["Sulfa"],
    30
  );
  assert.equal(sulfaRes.blocked, true);
  assert.equal(sulfaRes.warnings[0].code, "ALLERGY_CROSS_REACTIVITY");

  // 2. Duplicate active salt across multi-salt brands (Dolo 650 + Ultracet -> paracetamol)
  const dupRes = checkPrescriptionSafety(
    [
      {
        brand: "Dolo 650",
        salt: "Paracetamol",
        salt_class: "Analgesic",
        freq: "1-0-1",
        days: 3,
      },
      {
        brand: "Ultracet",
        salt: "Tramadol + Paracetamol",
        salt_class: "Opioid + Analgesic",
        freq: "1-0-1",
        days: 3,
      },
    ],
    [],
    40,
    70
  );
  assert.equal(dupRes.blocked, true);
  assert.equal(dupRes.warnings[0].code, "DUPLICATE_ACTIVE_SALT");
  assert.deepEqual(dupRes.warnings[0].drugs, ["Dolo 650", "Ultracet"]);

  // 3. Pediatric dosing bound: Aarav Sharma (4y, 15kg) -> max 225 mg
  const pedsBlocked = checkPrescriptionSafety(
    [
      {
        brand: "Dolo 650",
        salt: "Paracetamol",
        salt_class: "Analgesic",
        pediatric_safe: false,
        max_single_mg: 650,
        freq: "1-0-1",
        days: 3,
      },
    ],
    [],
    4,
    15
  );
  assert.equal(pedsBlocked.blocked, true);
  assert.equal(pedsBlocked.warnings[0].code, "PEDIATRIC_DOSING_BOUND");
  assert.match(pedsBlocked.warnings[0].message, /Calpol Pediatric Syrup/);
  assert.deepEqual(pedsBlocked.warnings[0].drugs, ["Dolo 650"]);

  // Calpol Pediatric Syrup (200 mg <= 225 mg) is safe for 4y / 15kg
  const pedsSafe = checkPrescriptionSafety(
    [
      {
        brand: "Calpol Pediatric Syrup",
        salt: "Paracetamol",
        salt_class: "Analgesic",
        pediatric_safe: true,
        max_single_mg: 200,
        freq: "SOS",
        days: 3,
      },
    ],
    [],
    4,
    15
  );
  assert.equal(pedsSafe.blocked, false);
  assert.equal(pedsSafe.warnings.length, 0);

  // Explicit dose_mg overrides max_single_mg for smaller child (3y, 10kg -> cap 150mg)
  const pedsDoseOverride = checkPrescriptionSafety(
    [
      {
        brand: "Calpol Pediatric Syrup",
        salt: "Paracetamol",
        salt_class: "Analgesic",
        pediatric_safe: true,
        max_single_mg: 120,
        dose_mg: 200,
        freq: "1-1-1",
        days: 3,
      },
    ],
    [],
    3,
    10
  );
  assert.equal(pedsDoseOverride.blocked, true);
  assert.equal(pedsDoseOverride.warnings[0].code, "PEDIATRIC_DOSING_BOUND");

  // Unknown weight pediatric cap (> 250mg)
  const pedsUnknownWeight = checkPrescriptionSafety(
    [
      {
        brand: "Pediatric Susp",
        salt: "Azithromycin",
        salt_class: "Macrolide",
        pediatric_safe: true,
        max_single_mg: 300,
        freq: "1-0-0",
        days: 3,
      },
    ],
    [],
    6
  );
  assert.equal(pedsUnknownWeight.blocked, true);
});

test("canonicalizeJson and computeAuditPayloadHash match db/init.sql genesis hash and survive Postgres JSONB reordering", () => {
  const genesisHash = computeAuditPayloadHash(
    GENESIS_PREV_HASH,
    DEFAULT_CLINIC_ID,
    "system",
    "CLINIC_SEED_GENESIS",
    DEFAULT_CLINIC_ID,
    { note: "Clinic Voice OS genesis seed" }
  );
  assert.equal(
    genesisHash,
    "d2cdf2c6116c0cdc83082da6d55a5a47fa5281ec13020e2098202cfce18053b0"
  );

  // Simulate Postgres JSONB key reordering (length-first, then bytewise)
  const insertedMetadata = {
    overrideReason: "Confirmed with specialist",
    z: 1,
    nested: { longKeyName: true, a: [undefined, 42, new Date("2026-01-01T00:00:00.000Z")] },
    aa: "first-in-pg",
    omitted: undefined,
  };
  const pgReorderedMetadata = {
    z: 1,
    aa: "first-in-pg",
    nested: { a: [null, 42, "2026-01-01T00:00:00.000Z"], longKeyName: true },
    overrideReason: "Confirmed with specialist",
  };

  assert.deepEqual(
    canonicalizeJson(insertedMetadata),
    canonicalizeJson(pgReorderedMetadata)
  );

  const hashBefore = computeAuditPayloadHash(
    genesisHash,
    DEFAULT_CLINIC_ID,
    "doctor",
    "SAFETY_OVERRIDE",
    "enc-1",
    insertedMetadata
  );
  const hashAfter = computeAuditPayloadHash(
    genesisHash,
    DEFAULT_CLINIC_ID,
    "doctor",
    "SAFETY_OVERRIDE",
    "enc-1",
    pgReorderedMetadata
  );
  assert.equal(hashBefore, hashAfter);
});

test("appendAuditChain and verifyAuditChain support empty clinics, multi-row chains, ASC/DESC, and tamper detection", async () => {
  assert.equal(verifyAuditChain([]), true);

  const dbRows = [];
  const mockClient = {
    async query(sql, params = []) {
      if (sql.includes("SELECT payload_hash FROM audit_logs")) {
        const clinicRows = dbRows.filter((r) => r.clinic_id === params[0]);
        const latest = clinicRows[clinicRows.length - 1];
        return { rows: latest ? [{ payload_hash: latest.payload_hash }] : [] };
      }
      if (sql.includes("INSERT INTO audit_logs")) {
        // Simulate Postgres JSONB reordering (keys sorted by length ASC, then bytewise)
        const rawMeta = JSON.parse(params[6]);
        const reordered = {};
        for (const k of Object.keys(rawMeta).sort(
          (a, b) => a.length - b.length || a.localeCompare(b)
        )) {
          reordered[k] = rawMeta[k];
        }
        dbRows.push({
          id: dbRows.length + 1,
          clinic_id: params[0],
          actor_role: params[1],
          action_type: params[2],
          entity_id: params[3],
          prev_hash: params[4],
          payload_hash: params[5],
          metadata: reordered,
        });
        return { rows: [] };
      }
      return { rows: [] };
    },
  };

  const h1 = await appendAuditChain(
    mockClient,
    CLINIC_2_ID,
    "reception",
    "ENCOUNTER_REGISTERED",
    "enc-101",
    { tokenNumber: 1, z: "last", a: "first" }
  );
  const h2 = await appendAuditChain(
    mockClient,
    CLINIC_2_ID,
    "doctor",
    "CONSULT_FINALIZED",
    "enc-101",
    { grandTotal: 605, rxCount: 2 }
  );

  assert.equal(dbRows[0].prev_hash, GENESIS_PREV_HASH);
  assert.equal(dbRows[1].prev_hash, h1);
  assert.equal(dbRows[1].payload_hash, h2);

  // ASC and DESC verification
  assert.equal(verifyAuditChain(dbRows), true);
  assert.equal(verifyAuditChain([...dbRows].reverse()), true);

  // Stringified metadata verification
  const stringified = dbRows.map((r) => ({
    ...r,
    metadata: JSON.stringify(r.metadata),
  }));
  assert.equal(verifyAuditChain(stringified), true);

  // Tampering detection
  const tamperedMeta = dbRows.map((r, i) =>
    i === 1 ? { ...r, metadata: { ...r.metadata, grandTotal: 9999 } } : r
  );
  assert.equal(verifyAuditChain(tamperedMeta), false);

  const tamperedLink = dbRows.map((r, i) =>
    i === 1 ? { ...r, prev_hash: "0".repeat(64) } : r
  );
  assert.equal(verifyAuditChain(tamperedLink), false);
});

test("evaluateTriage detects native Unicode script red-flag complaints across Indian and global languages (F19)", () => {
  const redFlagInputs = [
    "सीने में दर्द",
    "सांस फूलना",
    "நெஞ்சு வலி",
    "மூச்சு திணறல்",
    "ಎದೆ ನೋವು",
    "বুকে ব্যথা",
    "ఛాతీ నొప్పి",
    "നെഞ്ചു വേദന",
    "છાતીમાં દુખાવો",
    "ਛਾਤੀ ਵਿੱਚ ਦਰਦ",
    "ألم في الصدر",
    "سینے میں درد",
    "dolor de pecho",
    "douleur thoracique",
    "dor no peito",
    "Brustschmerzen",
    "胸痛",
    "胸の痛み",
    "가슴 통증",
  ];

  for (const complaint of redFlagInputs) {
    const res = evaluateTriage(complaint, {}, {}, 50);
    assert.equal(
      res.priority,
      "red_flag",
      `Expected red_flag priority for "${complaint}"`
    );
    assert.ok(res.reasons.length >= 1);
  }

  // NFD decomposed Devanagari input should still normalize to NFC and match
  const nfdDevanagari = "सीने में दर्द".normalize("NFD");
  assert.equal(evaluateTriage(nfdDevanagari, {}, {}, 45).priority, "red_flag");

  // Non-red-flag native complaint stays normal
  assert.equal(evaluateTriage("हल्का बुखार और जुकाम", {}, {}, 30).priority, "normal");
});
