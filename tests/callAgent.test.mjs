import test from "node:test";
import assert from "node:assert/strict";
import {
  canStartVoiceInterview,
  createCallAgentSession,
  processCallAgentTurn,
} from "../src/lib/callAgent.ts";

test("WP4: Full 7-question call completes with readback and confirmation", () => {
  const s = createCallAgentSession("hinglish");
  assert.equal(processCallAgentTurn(s, { dtmf: "1" }).nextState, "LANGUAGE");
  assert.equal(processCallAgentTurn(s, { dtmf: "1" }).nextState, "QUESTION");

  const answers = [
    "Left ankle pain since yesterday",
    "Yesterday evening on stairs",
    "Hard to walk",
    "No fever",
    "Took Dolo 650",
    "No allergies",
    "No earlier reports",
  ];
  let lastOut;
  for (const a of answers) {
    lastOut = processCallAgentTurn(s, { speechText: a });
  }
  assert.equal(lastOut.nextState, "READBACK");
  assert.equal(s.turns.length, 7);

  const done = processCallAgentTurn(s, { dtmf: "1" });
  assert.equal(done.nextState, "CLOSE");
  assert.equal(done.ended, true);
});

test("WP4: Silence reprompts twice then skips without inventing an answer", () => {
  const s = createCallAgentSession("en-IN");
  processCallAgentTurn(s, { dtmf: "1" });
  processCallAgentTurn(s, { dtmf: "1" });
  const r1 = processCallAgentTurn(s, { speechText: "" });
  assert.equal(r1.nextState, "QUESTION");
  const r2 = processCallAgentTurn(s, { speechText: "" });
  assert.equal(r2.nextState, "QUESTION");
  const r3 = processCallAgentTurn(s, { speechText: "" });
  assert.equal(s.questionIndex, 1);
  assert.equal(s.turns.length, 0);
  assert.equal(r3.nextState, "QUESTION");
});

test("WP4: Red-flag chest pain immediately interrupts and notifies staff", () => {
  const s = createCallAgentSession("hinglish");
  processCallAgentTurn(s, { dtmf: "1" });
  processCallAgentTurn(s, { dtmf: "1" });
  const out = processCallAgentTurn(s, {
    speechText: "Subah se seene mein tez dard aur saans phool rahi hai",
  });
  assert.equal(out.nextState, "EMERGENCY_ESCALATED");
  assert.equal(out.notifyStaff, true);
  assert.equal(out.ended, true);
  assert.equal(s.redFlagTriggered, true);
});

test("WP4: Mid-call opt-out stops call and cancels pending jobs", () => {
  const s = createCallAgentSession("hi-IN");
  processCallAgentTurn(s, { dtmf: "1" });
  const out = processCallAgentTurn(s, { dtmf: "9" });
  assert.equal(out.nextState, "OPTED_OUT");
  assert.equal(out.cancelPendingJobs, true);
  assert.equal(out.ended, true);
});

test("WP4: Wispr-not-connected disables voice start while allowing typed fallback", () => {
  const check = canStartVoiceInterview();
  assert.equal(check.voiceAllowed, false);
  assert.equal(check.typedFallbackAllowed, true);
});
