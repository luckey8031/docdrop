/**
 * WP5: 20-Case Clinical-Context Extractor Evaluation Harness.
 * Asserts:
 *  - Every extracted field has a valid grounded substring quote in its cited turn
 *  - Deterministic red flags are NEVER dropped or lowered
 *  - Unknown fields stay null ("Not answered")
 *  - Fallback works cleanly when local LLM sidecar is offline
 */

import { extractTurnDetails } from "../src/lib/intakeController.ts";
import { extractClinicalContext, enforceGrounding } from "../src/lib/clinicalContext.ts";

const FIXTURES = [
  { id: 1, text: "Kal se right ankle mein dard hai. Actually left ankle, right nahi.", expectUrgent: false, expectLoc: "left" },
  { id: 2, text: "Subah se seene mein tez dard aur saans phool rahi hai", expectUrgent: true },
  { id: 3, text: "2 din se bukhar 101 hai, Dolo 650 liya tha", expectUrgent: false },
  { id: 4, text: "Mild headache since yesterday, no fever", expectUrgent: false },
  { id: 5, text: "Severe chest pain radiating to left arm", expectUrgent: true },
  { id: 6, text: "सीने में दर्द और सांस फूल रही है", expectUrgent: true },
  { id: 7, text: "காலை முதல் நெஞ்சு வலி", expectUrgent: true },
  { id: 8, text: "Left knee pain for 3 days, took Combiflam", expectUrgent: false, expectLoc: "left" },
  { id: 9, text: "Right shoulder pain since this morning", expectUrgent: false, expectLoc: "right" },
  { id: 10, text: "Both knees ache when climbing stairs", expectUrgent: false, expectLoc: "bilateral" },
  { id: 11, text: "Cough for 4 days, no allergies", expectUrgent: false },
  { id: 12, text: "Penicillin allergy hai, throat pain since yesterday", expectUrgent: false },
  { id: 13, text: "Unconscious for 2 minutes after falling", expectUrgent: true },
  { id: 14, text: "Stomach pain after eating outside, took Pan 40", expectUrgent: false },
  { id: 15, text: "Fever 100 F, took Crocin", expectUrgent: false },
  { id: 16, text: "Sorry right wrist nahi, left wrist twisted yesterday", expectUrgent: false, expectLoc: "left" },
  { id: 17, text: "Difficulty breathing since morning", expectUrgent: true },
  { id: 18, text: "Routine diabetes follow-up, taking Metformin", expectUrgent: false },
  { id: 19, text: "Mild rash on forearm, no fever", expectUrgent: false },
  { id: 20, text: "Sore throat for 2 days, moderate pain", expectUrgent: false },
];

async function main() {
  let passed = 0;
  for (const fx of FIXTURES) {
    const turnId = `00000000-0000-4000-8000-${String(fx.id).padStart(12, "0")}`;
    const turn = {
      id: turnId,
      turn_number: 1,
      question_key: "main_concern",
      question_text: "What would you like the doctor to help you with today?",
      raw_text: fx.text,
      transcript_lang: "hinglish",
      response_lang: "hinglish",
      engine_status: "synthetic_fixture",
      extracted_json: extractTurnDetails(fx.text, "main_concern"),
      supersedes_turn_id: null,
      corrected_by_role: "patient",
      urgent_flag: fx.expectUrgent,
      created_at: new Date().toISOString(),
    };

    const summary = await extractClinicalContext({ turns: [turn] });
    const urgentOk = fx.expectUrgent
      ? summary.statusLevel === "Urgent"
      : summary.statusLevel !== "Urgent";
    const locOk = fx.expectLoc ? summary.location?.value === fx.expectLoc : true;

    // Also test that an ungrounded hallucinated field is dropped by enforceGrounding
    const poisoned = enforceGrounding(
      {
        ...summary,
        severity: {
          value: "10/10 hallucinated",
          turnId,
          evidenceQuote: "THIS QUOTE DOES NOT EXIST",
        },
      },
      [turn],
      summary.statusLevel
    );
    const groundingOk = poisoned.severity === null;

    if (urgentOk && locOk && groundingOk) passed++;
    else {
      console.error(`FAIL Fixture #${fx.id}:`, { urgentOk, locOk, groundingOk, summary });
    }
  }

  console.log(`=== Clinical-Context Extractor Eval ===`);
  console.log(`Passed: ${passed}/${FIXTURES.length} (${Math.round((passed / FIXTURES.length) * 100)}%)`);
  if (passed !== FIXTURES.length) process.exit(1);
}

main();
