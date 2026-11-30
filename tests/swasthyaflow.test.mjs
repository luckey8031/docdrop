import test from "node:test";
import assert from "node:assert/strict";
import {
  extractTurnDetails,
  buildDoctorBrief,
} from "../src/lib/intakeController.ts";
import {
  getTranscriptionEngineStatus,
  transcribeAudioTurn,
} from "../src/lib/transcription.ts";

test("Acceptance Fixture: Hinglish self-corrected ankle statement keeps severity & allergies unknown", () => {
  const raw =
    "Kal se right ankle mein dard hai. Stairs se utarte time pair mud gaya. Actually left ankle, right nahi.";
  const extracted = extractTurnDetails(raw, "main_concern");

  assert.equal(extracted.laterality, "left");
  assert.equal(extracted.correctedFromLaterality, "right");
  assert.equal(extracted.onset, "since yesterday");
  assert.match(extracted.circumstance || "", /stairs|twist/i);
  assert.equal(extracted.severity, null);
  assert.equal(extracted.allergyMention, null);
  assert.equal(extracted.urgentFlag, false);

  const brief = buildDoctorBrief([
    {
      id: "00000000-0000-4000-8000-000000000001",
      turn_number: 1,
      question_key: "main_concern",
      question_text: "What would you like the doctor to help you with today?",
      raw_text: raw,
      transcript_lang: "hinglish",
      response_lang: "hinglish",
      engine_status: "synthetic_fixture",
      extracted_json: extracted,
      supersedes_turn_id: null,
      corrected_by_role: "patient",
      urgent_flag: false,
      created_at: new Date().toISOString(),
    },
  ]);

  assert.match(brief.statedConcern || "", /left ankle pain since yesterday/i);
  assert.equal(brief.allergiesStatus, "Allergy answer missing");
  assert.match(brief.severity, /unknown/i);
  assert.equal(brief.corrections.length, 1);
  assert.match(brief.corrections[0].summary, /right to left/i);
});

test("Embedded Wispr invariant: truthful unavailable state, zero external egress, silence rejected", async () => {
  const status = getTranscriptionEngineStatus();
  assert.equal(status.externalEgressDisabled, true);
  assert.equal(status.state, "unavailable");

  const emptyFixture = await transcribeAudioTurn({
    channel: "web_mic",
    syntheticFixtureText: "   ",
  });
  assert.equal(emptyFixture.ok, false);
  assert.equal(emptyFixture.engineState, "failed");

  const validFixture = await transcribeAudioTurn({
    channel: "telephony",
    syntheticFixtureText: "Left ankle dard hai",
    syntheticFixtureLang: "hinglish",
  });
  assert.equal(validFixture.ok, true);
  assert.equal(validFixture.isSyntheticFixture, true);
  assert.equal(validFixture.externalEgressDisabled, true);
});

test("Live E2E: Scoped patient invite, Hinglish correction, doctor brief, and idempotent partial/complete pharmacy fill", async (t) => {
  const baseUrl = process.env.BASE_URL;
  if (!baseUrl) {
    t.skip("Set BASE_URL to run live HTTP acceptance test");
    return;
  }

  const clinicId = "11111111-1111-4111-8111-111111111111";

  // 1. Unauthenticated patient session must fail with 401 (no clinic directory leak)
  const unauthRes = await fetch(`${baseUrl}/api/patient/session`);
  assert.equal(unauthRes.status, 401);

  // 2. Reception registers a visit and creates a verified encounter-scoped invite
  const regRes = await fetch(`${baseUrl}/api/reception`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      clinicId,
      utterance: "Ramesh Verma, 54 male, phone 9876543210, complaint ankle pain",
      language: "hinglish",
    }),
  });
  const regJson = await regRes.json();
  assert.equal(regRes.status, 200);
  assert.equal(regJson.ok, true);
  const encounterId = regJson.encounter.id;
  const patientId = regJson.patient.id;

  const invRes = await fetch(`${baseUrl}/api/reception/callback`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      action: "create_invite",
      clinicId,
      patientId,
      encounterId,
    }),
  });
  const invJson = await invRes.json();
  assert.equal(invRes.status, 201);
  assert.ok(invJson.token);

  // 3. Patient opens verified session via token and gets HttpOnly cookie
  const patSessionRes = await fetch(
    `${baseUrl}/api/patient/session?token=${encodeURIComponent(invJson.token)}`
  );
  assert.equal(patSessionRes.status, 200);
  const setCookie = patSessionRes.headers.get("set-cookie");
  assert.ok(setCookie && setCookie.includes("swasthya_patient_session="));
  const cookieHeader = setCookie.split(";")[0];

  // 4. Patient records corrected Hinglish ankle statement
  const turnRes = await fetch(`${baseUrl}/api/patient/intake-turn`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Cookie: cookieHeader,
    },
    body: JSON.stringify({
      questionKey: "main_concern",
      rawText:
        "Kal se right ankle mein dard hai. Stairs se utarte time pair mud gaya. Actually left ankle, right nahi.",
      transcriptLang: "hinglish",
      engineStatus: "synthetic_fixture",
    }),
  });
  const turnJson = await turnRes.json();
  assert.equal(turnRes.status, 201);
  assert.match(turnJson.brief.statedConcern, /left ankle pain/i);

  // 5. Doctor reads brief and signs a quantified Rx for 6 tablets of Dolo 650
  const briefRes = await fetch(
    `${baseUrl}/api/doctor/brief?clinicId=${clinicId}&encounterId=${encounterId}`
  );
  const briefJson = await briefRes.json();
  assert.equal(briefRes.status, 200);
  assert.equal(briefJson.brief.corrections.length, 1);

  const signRes = await fetch(`${baseUrl}/api/doctor/brief`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      clinicId,
      encounterId,
      signedBy: "Dr. Vikram Menon",
      lines: [
        {
          brandName: "Dolo 650",
          unit: "tablet",
          directions: "1-0-1 after food",
          quantityPrescribed: 6,
        },
      ],
    }),
  });
  const signJson = await signRes.json();
  assert.equal(signRes.status, 201);
  const lineId = signJson.lines[0].id;
  const inventoryItemId = signJson.lines[0].inventory_item_id;
  assert.ok(inventoryItemId);

  // 6. Pharmacy receives a lot of 10 tablets, fills 4, replays fill 4 (no double deduct), then fills 2
  const recvRes = await fetch(`${baseUrl}/api/pharmacy/stock`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      action: "receive_batch",
      clinicId,
      inventoryItemId,
      batchNumber: `TEST-LOT-${Date.now()}`,
      expiryDate: "2028-06-30",
      quantity: 10,
    }),
  });
  assert.equal(recvRes.status, 201);

  const idemKey = `test-fill-4-${Date.now()}`;
  const fill1Res = await fetch(`${baseUrl}/api/pharmacy/stock`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      action: "fill_line",
      clinicId,
      lineId,
      quantity: 4,
      idempotencyKey: idemKey,
    }),
  });
  const fill1Json = await fill1Res.json();
  assert.equal(fill1Res.status, 200);
  assert.equal(fill1Json.line.quantity_dispensed, 4);
  assert.equal(fill1Json.line.status, "partial");

  // Idempotent replay
  const replayRes = await fetch(`${baseUrl}/api/pharmacy/stock`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      action: "fill_line",
      clinicId,
      lineId,
      quantity: 4,
      idempotencyKey: idemKey,
    }),
  });
  const replayJson = await replayRes.json();
  assert.equal(replayRes.status, 200);
  assert.equal(replayJson.idempotentReplay, true);
  assert.equal(replayJson.line.quantity_dispensed, 4);

  // Final fill of remaining 2 tablets
  const fill2Res = await fetch(`${baseUrl}/api/pharmacy/stock`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      action: "fill_line",
      clinicId,
      lineId,
      quantity: 2,
      idempotencyKey: `test-fill-2-${Date.now()}`,
    }),
  });
  const fill2Json = await fill2Res.json();
  assert.equal(fill2Res.status, 200);
  assert.equal(fill2Json.line.quantity_dispensed, 6);
  assert.equal(fill2Json.line.status, "dispensed");
});
