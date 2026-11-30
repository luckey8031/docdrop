import test from "node:test";
import assert from "node:assert/strict";
import {
  createVoiceCallSession,
  processVoiceCallTurn,
} from "../src/lib/voiceCallEngine.ts";

test("VoiceCallEngine: Turn 1 Hinglish locks language to Hindi/Hinglish, selects hi-IN-SwaraNeural, asks Turn 2 in Hinglish, and outputs English doctor_brief", () => {
  const session = createVoiceCallSession({
    mode: "prebooking",
    doctorName: "Dr. Priya Nair",
  });

  // Turn 1: Rahul speaks in Hindi/Hinglish
  const t1 = processVoiceCallTurn(session, {
    patientText: "Mera naam Rahul hai, kal se mujhe tez bukhar aur sar dard hai",
    whisperDetectedLanguage: "hindi",
  });

  assert.equal(t1.lockedLanguage, "hinglish");
  assert.equal(t1.lockedLanguageLabel, "Hindi / Hinglish");
  assert.equal(t1.ttsVoice, "hi-IN-SwaraNeural");
  assert.match(t1.assistantReply, /takleef kab se shuru hui/i, "Turn 2 asked in natural Hinglish");
  assert.match(t1.systemPromptDirective, /STRICT LANGUAGE RULE/);
  assert.equal(t1.completed, false);

  // Turn 2: Onset / suddenness
  const t2 = processVoiceCallTurn(session, {
    patientText: "Kal raat se achanak shuru hua",
  });
  assert.equal(t2.lockedLanguage, "hinglish");
  assert.equal(t2.ttsVoice, "hi-IN-SwaraNeural");
  assert.match(t2.assistantReply, /1 se 10/);

  // Turn 3: Severity + red flag screening
  const t3 = processVoiceCallTurn(session, {
    patientText: "7 out of 10, seene mein dard nahi hai, ulti nahi hai",
  });
  assert.equal(t3.ttsVoice, "hi-IN-SwaraNeural");
  assert.match(t3.assistantReply, /dawai|allergy/i);

  // Turn 4: Meds & allergies -> completes call and generates English doctor brief
  const t4 = processVoiceCallTurn(session, {
    patientText: "Dolo 650 li thi, koi allergy nahi hai",
  });
  assert.equal(t4.completed, true);
  assert.ok(t4.summary);
  assert.equal(t4.summary.patient_info.name, "Rahul");
  assert.equal(t4.summary.detected_language, "hinglish");
  assert.equal(t4.summary.tts_voice, "hi-IN-SwaraNeural");
  assert.ok(t4.summary.symptoms.includes("fever"));
  assert.ok(t4.summary.symptoms.includes("headache"));
  assert.ok(t4.summary.denied_symptoms.includes("vomiting"));
  assert.equal(t4.summary.red_flags.length, 0);
  assert.match(t4.summary.doctor_brief, /English Handover/);
  assert.match(t4.summary.doctor_brief, /fever/i);
  assert.match(t4.summary.doctor_brief, /headache/i);
  assert.ok(t4.summary.transcript_original.length >= 9);
  assert.ok(t4.summary.transcript_english.length >= 9);
});
