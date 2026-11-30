import test from "node:test";
import assert from "node:assert/strict";
import { extractTurnDetails } from "../src/lib/intakeController.ts";
import {
  extractClinicalContext,
  enforceGrounding,
} from "../src/lib/clinicalContext.ts";

test("WP5: Grounding validator drops hallucinated quotes and preserves deterministic Urgent floor", async () => {
  const turnId = "00000000-0000-4000-8000-000000000099";
  const raw = "Subah se seene mein tez dard hai";
  const turn = {
    id: turnId,
    turn_number: 1,
    question_key: "main_concern",
    question_text: "Main concern",
    raw_text: raw,
    transcript_lang: "hinglish",
    response_lang: "hinglish",
    engine_status: "synthetic_fixture",
    extracted_json: extractTurnDetails(raw, "main_concern"),
    supersedes_turn_id: null,
    corrected_by_role: "patient",
    urgent_flag: true,
    created_at: new Date().toISOString(),
  };

  const ctx = await extractClinicalContext({ turns: [turn] });
  assert.equal(ctx.statusLevel, "Urgent");

  // Attempt to downgrade Urgent -> Routine and inject fake quote
  const tampered = enforceGrounding(
    {
      ...ctx,
      statusLevel: "Routine",
      severity: {
        value: "Mild",
        turnId,
        evidenceQuote: "not in transcript",
      },
    },
    [turn],
    "Urgent"
  );
  assert.equal(tampered.statusLevel, "Urgent");
  assert.equal(tampered.severity, null);
});
