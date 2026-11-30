/**
 * WP4: Offline Call-Conversation Simulator.
 * Runs recorded fixtures (Hinglish self-correction, silence, red flag, opt-out)
 * through `callAgent.ts` with zero external vendor credentials.
 */

import {
  createCallAgentSession,
  getOpeningPrompt,
  processCallAgentTurn,
} from "../src/lib/callAgent.ts";

function runScenario(name, inputs, defaultLang = "hinglish") {
  console.log(`\n=== Scenario: ${name} ===`);
  const session = createCallAgentSession(defaultLang);
  console.log(`AGENT [${session.state}]: ${getOpeningPrompt("CareClinic")}`);
  for (const inp of inputs) {
    const out = processCallAgentTurn(session, inp);
    console.log(
      `PATIENT: ${inp.dtmf ? `[DTMF ${inp.dtmf}]` : ""} ${inp.speechText ?? "(silence)"}`
    );
    console.log(
      `AGENT [${out.nextState}] (notifyStaff=${out.notifyStaff}, cancelJobs=${out.cancelPendingJobs}): ${out.prompt}`
    );
    if (out.ended) break;
  }
  console.log(`Recorded turns: ${session.turns.length}, Final state: ${session.state}`);
}

runScenario("Hinglish 7-Question Call with Self-Correction", [
  { dtmf: "1" },
  { speechText: "Hinglish" },
  {
    speechText:
      "Kal se right ankle mein dard hai. Stairs se utarte time pair mud gaya. Actually left ankle, right nahi.",
  },
  { speechText: "Kal shaam se" },
  { speechText: "Chalne mein dikkat hai" },
  { speechText: "No fever" },
  { speechText: "Dolo 650 liya tha" },
  { speechText: "No allergies" },
  { speechText: "No earlier report" },
  { dtmf: "1" },
]);

runScenario("Red-Flag Chest Pain Emergency Interrupt", [
  { dtmf: "1" },
  { dtmf: "1" },
  { speechText: "Subah se seene mein tez dard aur saans phool rahi hai" },
]);

runScenario("Silence Reprompt & Mid-Call Opt-Out", [
  { dtmf: "1" },
  { dtmf: "1" },
  { speechText: "" },
  { dtmf: "9" },
]);
