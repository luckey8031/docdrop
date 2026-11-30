import test from "node:test";
import assert from "node:assert/strict";
import {
  WisprPacketizer,
  downsampleTo16kHz,
  encodePcm16ToWav,
  parseWavHeader,
  WISPR_TARGET_SAMPLE_RATE,
} from "../src/lib/wisprAudio.ts";
import {
  generateWisprClientToken,
  getClinicDictionaryContext,
  resolveWisprLanguages,
} from "../src/lib/engines/wisprHosted.ts";
import { getTranscriptionEngineStatus } from "../src/lib/transcription.ts";
import {
  applyReceptionCorrection,
  extractReceptionDraft,
} from "../src/lib/receptionExtractor.ts";

test("WisprAudio: encodes mono 16 kHz 16-bit PCM WAV with consistent packet_duration and tail flush", () => {
  const sourceRate = 48_000;
  // 2.35 seconds of audio at 48 kHz (simulating speech ending with a phone number in the final 0.35s)
  const totalSamples = Math.round(sourceRate * 2.35);
  const floatSamples = new Float32Array(totalSamples);
  for (let i = 0; i < totalSamples; i += 1) {
    floatSamples[i] = Math.sin((2 * Math.PI * 440 * i) / sourceRate) * 0.4;
  }

  const packetizer = new WisprPacketizer({ packetDurationSec: 1.0 });
  const emitted = [];

  // Feed in 4096-sample chunks just like browser AudioContext ScriptProcessorNode
  for (let offset = 0; offset < floatSamples.length; offset += 4096) {
    const chunk = floatSamples.subarray(
      offset,
      Math.min(floatSamples.length, offset + 4096)
    );
    emitted.push(...packetizer.pushFloat32(chunk, sourceRate));
  }

  assert.equal(emitted.length, 2, "2 full 1.0s packets emitted during stream");
  assert.ok(packetizer.pendingSampleCount > 0, "0.35s trailing speech buffered before Stop");

  // On Stop: flush trailing speech so end-of-recording phone number is never truncated
  const flushed = packetizer.flush();
  assert.ok(flushed, "flush() emits final padded packet");
  emitted.push(flushed);

  assert.equal(packetizer.totalPackets, 3, "exact total_packets = 3 for commit");
  assert.equal(emitted.length, packetizer.totalPackets);

  emitted.forEach((pkt, idx) => {
    assert.equal(pkt.position, idx, `packet position ${idx} is strictly monotonic`);
    assert.equal(pkt.packetDurationSec, 1.0, "consistent 1.0s packet duration");
    assert.ok(pkt.volume > 0, "non-zero RMS volume for speech");

    const hdr = parseWavHeader(pkt.wavBytes);
    assert.equal(hdr.valid, true, "valid RIFF/WAVE PCM header");
    assert.equal(hdr.audioFormat, 1, "PCM format = 1");
    assert.equal(hdr.numChannels, 1, "mono channel = 1");
    assert.equal(hdr.sampleRate, WISPR_TARGET_SAMPLE_RATE, "16 kHz sample rate");
    assert.equal(hdr.bitsPerSample, 16, "16-bit PCM");
    assert.equal(hdr.durationSec, 1.0, "exact 1.0s WAV duration");
  });

  // Direct downsample + WAV roundtrip check
  const pcm16 = downsampleTo16kHz(new Float32Array(16000), 16000);
  const wav = encodePcm16ToWav(pcm16, 16000);
  assert.equal(parseWavHeader(wav).valid, true);
});

test("WisprHosted: language hints, clinic dictionary, and graceful missing-key behavior", async () => {
  assert.deepEqual(resolveWisprLanguages("en"), ["en"]);
  assert.deepEqual(resolveWisprLanguages("hi-en"), ["hi", "en"]);
  assert.deepEqual(resolveWisprLanguages("hinglish"), ["hi", "en"]);

  const dict = getClinicDictionaryContext();
  assert.ok(dict.includes("General Medicine"), "includes clinic department");
  assert.ok(dict.includes("Dr. Priya Nair"), "includes clinician name");

  const prevKey = process.env.WISPR_API_KEY;
  delete process.env.WISPR_API_KEY;
  try {
    const status = getTranscriptionEngineStatus();
    assert.equal(status.connected, false);
    assert.equal(status.missingKey, true);
    assert.match(status.message, /WISPR_API_KEY/);

    const tok = await generateWisprClientToken({ clientId: "test-client" });
    assert.equal(tok.ok, false);
    assert.equal(tok.missingKey, true);
    assert.match(tok.message, /WISPR_API_KEY/);
  } finally {
    if (prevKey !== undefined) process.env.WISPR_API_KEY = prevKey;
  }
});

test("Extractor Case 1 (English): standard intake with duration, negation, and phone at end", () => {
  const transcript =
    "Patient Ramesh Verma, 34 male, fever for 3 days with cough, no vomiting, phone 9876543210";
  const d = extractReceptionDraft(transcript);

  assert.equal(d.fields.patient_name.value, "Ramesh Verma");
  assert.ok(d.fields.patient_name.evidence);
  assert.equal(d.fields.age.value, 34);
  assert.equal(d.fields.age_unit.value, "years");
  assert.equal(d.fields.gender.value, "Male");
  assert.equal(d.fields.phone.value, "9876543210");
  assert.equal(d.fields.preferred_language.value, null);
  assert.match(d.fields.reason_for_visit.value || "", /fever for 3 days/i);
  assert.match(d.fields.reason_for_visit.value || "", /no vomiting/i);
  assert.equal(d.warnings.length, 0);
  assert.equal(d.no_diagnosis_inferred, true);
});

test("Extractor Case 2 (Hinglish parent speaking for infant): distinguishes patient from parent, no inferred gender/language", () => {
  const transcript =
    "Main Priya bol rahi hoon, mere bete Aarav Sharma ke liye aayi hoon, 6 mahine ka hai, do din se khansi aur bukhar hai, ulti nahi hai, phone 9811223344";
  const d = extractReceptionDraft(transcript);

  assert.equal(d.fields.patient_name.value, "Aarav Sharma", "must pick child patient, not parent Priya");
  assert.equal(d.fields.age.value, 6);
  assert.equal(d.fields.age_unit.value, "months");
  assert.equal(d.fields.gender.value, null, "name does not establish gender");
  assert.equal(
    d.fields.preferred_language.value,
    null,
    "speaking Hinglish does not establish preferred language"
  );
  assert.equal(d.fields.phone.value, "9811223344");
  assert.match(d.fields.reason_for_visit.value || "", /do din se/i);
  assert.match(d.fields.reason_for_visit.value || "", /ulti nahi hai/i);
});

test("Extractor Case 3 (Devanagari Hindi): extracts name, age, explicit gender, explicit language, negation, phone", () => {
  const transcript =
    "मरीज़ का नाम अनन्या वर्मा है, उम्र 28 साल, महिला, तीन दिन से सिरदर्द है, बुखार नहीं है, हिंदी भाषा पसंद है, फोन 9822334455";
  const d = extractReceptionDraft(transcript);

  assert.equal(d.fields.patient_name.value, "अनन्या वर्मा");
  assert.equal(d.fields.age.value, 28);
  assert.equal(d.fields.age_unit.value, "years");
  assert.equal(d.fields.gender.value, "Female");
  assert.equal(d.fields.preferred_language.value, "Hindi");
  assert.equal(d.fields.phone.value, "9822334455");
  assert.match(d.fields.reason_for_visit.value || "", /सिरदर्द/);
  assert.match(d.fields.reason_for_visit.value || "", /बुखार नहीं है/);
});

test("Extractor Case 4 (Spoken number words): parses English number words for age and phone", () => {
  const transcript =
    "Patient Vikram Nair, age thirty two years, male, prefers English, knee pain for 1 week, phone nine eight seven six five four three two one zero";
  const d = extractReceptionDraft(transcript);

  assert.equal(d.fields.patient_name.value, "Vikram Nair");
  assert.equal(d.fields.age.value, 32);
  assert.equal(d.fields.age_unit.value, "years");
  assert.equal(d.fields.gender.value, "Male");
  assert.equal(d.fields.preferred_language.value, "English");
  assert.equal(d.fields.phone.value, "9876543210");
  assert.match(d.fields.reason_for_visit.value || "", /knee pain for 1 week/i);
});

test("Extractor Case 5 (Spoken inline corrections): updates age and phone within utterance", () => {
  const transcript =
    "Patient Neha Patel, age 32 ki jagah 34 saal, female, sore throat since yesterday, phone 9876543210 nahi 9876543219";
  const d = extractReceptionDraft(transcript);

  assert.equal(d.fields.patient_name.value, "Neha Patel");
  assert.equal(d.fields.age.value, 34);
  assert.equal(d.fields.age_unit.value, "years");
  assert.equal(d.fields.gender.value, "Female");
  assert.equal(d.fields.phone.value, "9876543219");
});

test("Extractor Case 6 (Ambiguous age & incomplete phone): flags both clearly", () => {
  const transcript =
    "Patient Mohan Lal, around 60 or 65 years, chest discomfort since morning, no sweating, phone 98765432";
  const d = extractReceptionDraft(transcript);

  assert.equal(d.fields.patient_name.value, "Mohan Lal");
  assert.equal(d.fields.age.ambiguous, true);
  assert.equal(d.fields.phone.value, "98765432");
  assert.equal(d.fields.phone.ambiguous, true);
  assert.match(d.fields.phone.flag || "", /Incomplete phone/i);
  assert.ok(d.warnings.length >= 2);
});

test("Extractor Case 7 (Missing fields stay empty): no invented age, gender, phone, or language", () => {
  const transcript = "Patient Sunita Devi, headache since morning";
  const d = extractReceptionDraft(transcript);

  assert.equal(d.fields.patient_name.value, "Sunita Devi");
  assert.equal(d.fields.age.value, null);
  assert.equal(d.fields.gender.value, null);
  assert.equal(d.fields.phone.value, null);
  assert.equal(d.fields.preferred_language.value, null);
  assert.match(d.fields.reason_for_visit.value || "", /headache since morning/i);
});

test("Extractor Case 8 (Follow-up correction): 'Age 32 ki jagah 34 kar do.' updates ONLY age and preserves other fields", () => {
  const initial = extractReceptionDraft(
    "Patient Kavita Rao, age 32 years, female, prefers Kannada, fever for 2 days, no rash, phone 9845012345"
  );
  // Simulate a manual edit to reason_for_visit
  initial.fields.reason_for_visit.value = "Fever for 2 days, no rash (edited manually)";

  const { draft: updated, updatedFields } = applyReceptionCorrection(
    initial,
    "Age 32 ki jagah 34 kar do.",
    { reason_for_visit: true }
  );

  assert.deepEqual(updatedFields, ["age"]);
  assert.equal(updated.fields.age.value, 34);
  assert.equal(updated.fields.age_unit.value, "years");
  assert.equal(updated.fields.patient_name.value, "Kavita Rao");
  assert.equal(updated.fields.gender.value, "Female");
  assert.equal(updated.fields.preferred_language.value, "Kannada");
  assert.equal(updated.fields.phone.value, "9845012345");
  assert.equal(
    updated.fields.reason_for_visit.value,
    "Fever for 2 days, no rash (edited manually)"
  );
});
