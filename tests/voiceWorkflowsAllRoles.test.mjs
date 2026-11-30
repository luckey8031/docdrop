import test from "node:test";
import assert from "node:assert/strict";
import {
  applyPatientVoiceCorrection,
  extractPatientVoiceDraft,
} from "../src/lib/patientVoiceExtractor.ts";
import {
  applyDoctorVoiceCorrection,
  extractDoctorVoiceDraft,
} from "../src/lib/doctorVoiceExtractor.ts";
import { extractPharmacyVoiceDraft } from "../src/lib/pharmacyVoiceExtractor.ts";
import {
  applyReceptionCorrection,
  extractReceptionDraft,
} from "../src/lib/receptionExtractor.ts";

test("Patient Voice: extracts symptoms, 'do din se' duration, negation, unknown medicine ('dawai ka naam yaad nahi'), and allergy", () => {
  const transcript =
    "Do din se bukhar aur khansi hai, ulti nahi hai, kal ek goli li thi dawai ka naam yaad nahi, allergy to penicillin";
  const d = extractPatientVoiceDraft(transcript);

  assert.equal(d.source, "patient_reported");
  assert.equal(d.original_wording, transcript);
  assert.deepEqual(
    d.symptoms.map((s) => s.text),
    ["fever", "cough"]
  );
  assert.equal(d.onset_or_duration.value, "2 days");
  assert.deepEqual(
    d.denied_symptoms.map((s) => s.text),
    ["vomiting"]
  );
  assert.ok(
    d.mentioned_medicines.some((m) => m.unknown === true),
    "records unknown medicine name when patient says 'dawai ka naam yaad nahi'"
  );
  assert.ok(
    d.allergies.some((a) => /penicillin/i.test(a.substance) && !a.denied),
    "extracts stated penicillin allergy"
  );

  // Follow-up correction updates duration without losing symptoms/meds/allergies
  const patched = applyPatientVoiceCorrection(d, "2 din nahi 4 din se");
  assert.equal(patched.onset_or_duration.value, "4 days");
  assert.equal(patched.symptoms.length, 2);
  assert.equal(patched.allergies.length, 1);
});

test("Patient Voice: asks one short follow-up in speaker language when unclear", () => {
  const hi = extractPatientVoiceDraft("Namaste doctor, mujhe thoda ajeeb lag raha hai");
  assert.ok(hi.follow_up_question);
  assert.match(hi.follow_up_question, /takleef/i);

  const en = extractPatientVoiceDraft("Hello doctor, I am not feeling well");
  assert.ok(en.follow_up_question);
  assert.match(en.follow_up_question, /symptom/i);
});

test("Doctor Voice: distinguishes history vs proposed vs actual order, parses 'din mein do baar' & 'do goli', requires confirmation", () => {
  const transcript =
    "Findings: throat congested, lungs clear. Assessment: acute viral pharyngitis. Already taking Metformin 500. Agar fever rahe toh Azithral 500 de sakte hain. Start Dolo 650 mg do goli din mein do baar for 3 days. CBC test. Follow up in 3 days.";
  const d = extractDoctorVoiceDraft(transcript);

  assert.match(d.findings.value || "", /throat congested/i);
  assert.match(d.assessment.value || "", /viral pharyngitis/i);
  assert.ok(d.tests.some((t) => t.name === "CBC"));
  assert.match(d.follow_up.value || "", /3 days/i);
  assert.equal(d.confirmed_for_pharmacy, false, "must require explicit confirmation");

  const met = d.medications.find((m) => /metformin/i.test(m.name));
  const az = d.medications.find((m) => /azithral/i.test(m.name));
  const dolo = d.medications.find((m) => /dolo/i.test(m.name));

  assert.equal(met?.category, "history", "Metformin classified as history");
  assert.equal(az?.category, "proposed", "Azithral classified as proposed");
  assert.equal(dolo?.category, "order", "Dolo classified as actual order");
  assert.equal(dolo?.strength, "650 mg");
  assert.equal(dolo?.dose, "2 tablets");
  assert.equal(dolo?.frequency, "twice daily (BD)");
  assert.equal(dolo?.duration, "3 days");
  assert.equal(dolo?.missing_details.length, 0);

  // Follow-up correction changes duration to 5 days while preserving other fields
  const patched = applyDoctorVoiceCorrection(d, "3 din nahi 5 din");
  const patchedDolo = patched.medications.find((m) => /dolo/i.test(m.name));
  assert.equal(patchedDolo?.duration, "5 days");
  assert.equal(patchedDolo?.frequency, "twice daily (BD)");
  assert.equal(patched.tests.length, 1);
});

test("Doctor Voice: flags missing details on incomplete order and asks short follow-up", () => {
  const d = extractDoctorVoiceDraft("Give Augmentin 625");
  const aug = d.medications[0];
  assert.equal(aug.category, "order");
  assert.ok(aug.missing_details.includes("frequency"));
  assert.ok(aug.missing_details.includes("duration"));
  assert.ok(d.warnings.length > 0);
  assert.ok(d.follow_up_question);
});

test("Pharmacy Voice: matches confirmed Rx, parses 'do goli', keeps 'one strip' unless pack_size known, disambiguates 2 matches", () => {
  const confirmedRx = [
    {
      id: "line-1",
      brand_name: "Dolo 650",
      generic_salt: "Paracetamol",
      unit: "tablets",
      quantity_prescribed: 10,
      quantity_dispensed: 0,
      pack_size: null,
    },
    {
      id: "line-2",
      brand_name: "Calpol Syrup",
      generic_salt: "Paracetamol",
      unit: "bottle",
      quantity_prescribed: 1,
      quantity_dispensed: 0,
      pack_size: null,
    },
    {
      id: "line-3",
      brand_name: "Augmentin 625",
      generic_salt: "Amoxicillin + Clavulanic Acid",
      unit: "tablets",
      quantity_prescribed: 10,
      quantity_dispensed: 0,
      pack_size: null,
    },
  ];

  // 1. "do goli" partial supply
  const p1 = extractPharmacyVoiceDraft(
    "Dolo 650 do goli partial de rahe hain",
    confirmedRx
  );
  assert.equal(p1.matched_item?.id, "line-1");
  assert.equal(p1.quantity.value, 2);
  assert.equal(p1.unit.value, "tablets");
  assert.equal(p1.supply_status.value, "partial");
  assert.equal(p1.confirmed, false);

  // 2. "one strip" kept as 1 strip when pack_size is unknown
  const p2 = extractPharmacyVoiceDraft("Augmentin 625 one strip full", confirmedRx);
  assert.equal(p2.matched_item?.id, "line-3");
  assert.equal(p2.quantity.value, 1);
  assert.equal(p2.unit.value, "strip");
  assert.equal(p2.resolved_pack_units, null);
  assert.ok(p2.warnings.some((w) => /pack size/i.test(w)));

  // 3. "one strip" resolves pack units when pack_size IS known
  const p2Known = extractPharmacyVoiceDraft("Augmentin 625 one strip", [
    { ...confirmedRx[2], pack_size: 10 },
  ]);
  assert.equal(p2Known.quantity.value, 1);
  assert.equal(p2Known.unit.value, "strip");
  assert.equal(p2Known.resolved_pack_units, 10);

  // 4. Two items match "paracetamol" -> asks disambiguating question
  const p3 = extractPharmacyVoiceDraft("Paracetamol de diya", confirmedRx);
  assert.equal(p3.matched_item, null);
  assert.equal(p3.ambiguous_matches.length, 2);
  assert.ok(p3.follow_up_question);
  assert.match(p3.follow_up_question, /Dolo 650.*Calpol Syrup/);

  // 5. Unavailable item
  const p4 = extractPharmacyVoiceDraft(
    "Augmentin 625 stock mein nahi hai",
    confirmedRx
  );
  assert.equal(p4.matched_item?.id, "line-3");
  assert.equal(p4.supply_status.value, "unavailable");
});

test("Hinglish Correction: '32 nahi, 34' updates age on active draft while preserving unrelated fields", () => {
  const base = extractReceptionDraft(
    "Patient Priya Nair, age 32 years, female, fever for 2 days, phone 9876543210"
  );
  const { draft, updatedFields } = applyReceptionCorrection(
    base,
    "32 nahi, 34"
  );
  assert.deepEqual(updatedFields, ["age"]);
  assert.equal(draft.fields.age.value, 34);
  assert.equal(draft.fields.patient_name.value, "Priya Nair");
  assert.equal(draft.fields.phone.value, "9876543210");
});
