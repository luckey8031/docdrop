import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CLINIC_ID,
  RUN_TAG,
  assertErrorEnvelope,
  discoverClinics,
  extractPillGuide,
  extractPreferredLang,
  fetchCsv,
  fetchJson,
  fetchRaw,
  findDrug,
  getClinicState,
  ingestWisprNote,
  parseCsvLine,
  pick,
  registerPatient,
  runConsultPipeline,
  uniquePatientName,
  uniquePhone,
  uniqueUnicodePatientName,
} from './helpers.mjs';

let primaryClinic;
let secondaryClinic;

before(async () => {
  const discovered = await discoverClinics();
  primaryClinic = discovered.primaryClinic;
  secondaryClinic = discovered.secondaryClinic;
});

describe('F1 Boundary: Multi-Tenant Clinic Switcher & Isolation', () => {
  it('1.1 Invalid non-UUID clinicId on GET /api/state safely defaults or returns 400 (never 500)', async () => {
    const res = await fetchJson('/api/state?clinicId=not-a-uuid');
    assert.notEqual(res.status, 500, `Invalid UUID must never 500: ${res.rawText}`);
    if (res.status === 200) {
      assert.equal(res.data.ok, true);
      assert.equal(res.data.activeClinic.id, DEFAULT_CLINIC_ID);
    } else {
      assertErrorEnvelope(res, [400, 404]);
    }
  });

  it('1.2 Unknown valid UUID clinicId on GET /api/state handles cleanly (404 or default, never 500)', async () => {
    const res = await fetchJson('/api/state?clinicId=99999999-9999-4999-8999-999999999999');
    assert.notEqual(res.status, 500);
    if (res.status === 200) {
      assert.equal(res.data.ok, true);
      assert.ok(res.data.activeClinic?.id);
    } else {
      assertErrorEnvelope(res, [400, 404]);
    }
  });

  it('1.3 Patient registered in Clinic 2 is absent from Clinic 1 patients and queue', async () => {
    const name = uniquePatientName('TenantOnlyC2');
    const phone = uniquePhone();
    const rec = await registerPatient(
      secondaryClinic.id,
      `${name}, 5 male, ${phone}, en-IN, Pediatrics, ear ache`
    );
    const s1 = await getClinicState(primaryClinic.id);
    assert.equal(s1.patients.some((p) => p.id === rec.patient.id || p.phone === phone), false);
    assert.equal(s1.queue.some((q) => q.id === rec.encounter.id), false);
  });

  it('1.4 POST /api/state is rejected with HTTP 405 Method Not Allowed', async () => {
    const raw = await fetchRaw('/api/state', { method: 'POST', body: { clinicId: primaryClinic.id } });
    assert.equal(raw.status, 405);
  });

  it('1.5 All seeded clinics expose finite non-negative seat and voice-intake counters', async () => {
    const state = await getClinicState(primaryClinic.id);
    for (const clinic of state.clinics) {
      const seats = Number(pick(clinic, 'active_seats', 'activeSeats'));
      const intakes = Number(pick(clinic, 'monthly_voice_intakes', 'monthlyVoiceIntakes'));
      assert.ok(Number.isInteger(seats) && seats >= 0, `Invalid active_seats on ${clinic.name}`);
      assert.ok(Number.isInteger(intakes) && intakes >= 0, `Invalid monthly_voice_intakes on ${clinic.name}`);
    }
  });
});

describe('F2 Boundary: Wispr CSV Pack Integrity', () => {
  it('2.1 GET /wispr_pack/nonexistent_pack.csv returns HTTP 404', async () => {
    const raw = await fetchRaw('/wispr_pack/nonexistent_pack.csv');
    assert.equal(raw.status, 404);
  });

  it('2.2 Every data row in wispr_dictionary.csv matches header column count', async () => {
    const csv = await fetchCsv('/wispr_pack/wispr_dictionary.csv');
    assert.ok(csv.headers.length >= 1);
    for (let i = 0; i < csv.rows.length; i += 1) {
      assert.equal(
        csv.rows[i].length,
        csv.headers.length,
        `Dictionary CSV row ${i + 1} column count mismatch: ${JSON.stringify(csv.rows[i])}`
      );
    }
  });

  it('2.3 Every data row in wispr_snippets.csv has non-empty cells', async () => {
    const csv = await fetchCsv('/wispr_pack/wispr_snippets.csv');
    for (let i = 0; i < csv.rows.length; i += 1) {
      assert.ok(csv.rows[i][0]?.length > 0, `Snippets CSV row ${i + 1} has empty trigger`);
      if (csv.headers.length >= 2) {
        assert.ok(csv.rows[i][1]?.length > 0, `Snippets CSV row ${i + 1} has empty expansion`);
      }
    }
  });

  it('2.4 wispr_dictionary.csv payload size exceeds 100 bytes', async () => {
    const csv = await fetchCsv('/wispr_pack/wispr_dictionary.csv');
    assert.ok(Buffer.byteLength(csv.rawText, 'utf8') > 100);
  });

  it('2.5 Repeated GET /wispr_pack/wispr_snippets.csv calls are deterministic', async () => {
    const a = await fetchCsv('/wispr_pack/wispr_snippets.csv');
    const b = await fetchCsv('/wispr_pack/wispr_snippets.csv');
    assert.equal(a.rawText, b.rawText);
    assert.deepEqual(parseCsvLine(a.lines[0]), parseCsvLine(b.lines[0]));
  });
});

describe('F3 Boundary: Voice Omni-Bar & Token Edge Cases', () => {
  it('3.1 Unknown token [PROTOCOL:UNKNOWN_999] in /api/rx does not crash (no 500)', async () => {
    const rec = await registerPatient(
      primaryClinic.id,
      `${uniquePatientName('UnkTok')}, 30 male, ${uniquePhone()}, en-IN, OPD, fever`
    );
    const res = await fetchJson('/api/rx', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: rec.encounter.id,
        text: '[PROTOCOL:UNKNOWN_999] Advise rest and fluids.',
      },
    });
    assert.equal(res.status, 200);
    assert.equal(res.data.ok, true);
  });

  it('3.2 Whitespace-only text in POST /api/rx returns HTTP 400 error envelope', async () => {
    const rec = await registerPatient(
      primaryClinic.id,
      `${uniquePatientName('BlankRx')}, 30 female, ${uniquePhone()}, en-IN, OPD, cough`
    );
    const res = await fetchJson('/api/rx', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, encounterId: rec.encounter.id, text: '    \n  ' },
    });
    assertErrorEnvelope(res, [400]);
  });

  it('3.3 Combined [PROTOCOL:DENGUE] and [PROTOCOL:DIABETES] expands both protocols cleanly', async () => {
    const pipe = await runConsultPipeline(primaryClinic.id, {
      rxText: '[PROTOCOL:DENGUE] [PROTOCOL:DIABETES]',
    });
    assert.ok(pipe.rx.labTests.some((l) => /ns1/i.test(String(l))));
    assert.ok(pipe.rx.labTests.some((l) => /hba1c/i.test(String(l))));
  });

  it('3.4 Token embedded without spaces around punctuation still processes without 500', async () => {
    const pipe = await runConsultPipeline(primaryClinic.id, {
      rxText: 'Check fever.[PROTOCOL:DENGUE]Follow up in 2 days.',
    });
    assert.equal(pipe.rx.ok, true);
  });

  it('3.5 Very long >2000-char clinical note in POST /api/rx succeeds without truncation crash', async () => {
    const longText = `Dolo 650 1-0-1 for 3 days. ${'Clinical observation note. '.repeat(90)}`;
    const pipe = await runConsultPipeline(primaryClinic.id, { rxText: longText });
    assert.equal(pipe.rx.ok, true);
    assert.ok(pipe.rx.rxList.some((r) => /dolo/i.test(r.brand)));
  });
});

describe('F4 Boundary: Reception Phone Sanitization & Validation', () => {
  it('4.1 +91 formatted phone "+91 98765-43210" sanitizes to 9876543210 and matches Ramesh Verma', async () => {
    const data = await registerPatient(
      primaryClinic.id,
      'Ramesh Verma, 54 male, +91 98765-43210, Hindi, General Medicine, checkup'
    );
    assert.equal(data.isReturning, true);
    assert.equal(data.patient.phone, '9876543210');
  });

  it('4.2 Utterance with zero digits falls back safely to 10-digit default phone without 500', async () => {
    const name = uniquePatientName('NoDigits');
    const data = await registerPatient(
      primaryClinic.id,
      `${name}, forty male, no phone available, Hindi, OPD, mild cough`
    );
    assert.match(String(data.patient.phone), /^\d{10}$/);
  });

  it('4.3 Empty utterance on POST /api/reception returns HTTP 400 error envelope', async () => {
    const res = await fetchJson('/api/reception', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, utterance: '   ' },
    });
    assertErrorEnvelope(res, [400]);
  });

  it('4.4 Unknown clinicId on POST /api/reception returns 400 or 404 (never 500)', async () => {
    const res = await fetchJson('/api/reception', {
      method: 'POST',
      body: {
        clinicId: 'not-a-valid-uuid',
        utterance: `${uniquePatientName('BadClinic')}, 30 male, ${uniquePhone()}, en-IN, OPD, fever`,
      },
    });
    assert.notEqual(res.status, 500);
    assertErrorEnvelope(res, [400, 404]);
  });

  it('4.5 Two rapid registrations for the same new phone reuse the exact same patient.id', async () => {
    const name = uniquePatientName('DupPhone');
    const phone = uniquePhone();
    const first = await registerPatient(primaryClinic.id, `${name}, 38 male, ${phone}, en-IN, OPD, fever`);
    const second = await registerPatient(primaryClinic.id, `${name}, 38 male, ${phone}, en-IN, OPD, follow up`);
    assert.equal(first.isReturning, false);
    assert.equal(second.isReturning, true);
    assert.equal(second.patient.id, first.patient.id);
    assert.notEqual(second.encounter.id, first.encounter.id);
  });
});

describe('F5 Boundary: Dual-Channel QR & Mobile Route Resilience', () => {
  it('5.1 GET /intake/00000000-0000-4000-8000-000000000000 handles missing encounter cleanly (never 500)', async () => {
    const raw = await fetchRaw('/intake/00000000-0000-4000-8000-000000000000');
    assert.ok([200, 404].includes(raw.status), `Expected 200 or 404, got ${raw.status}`);
    assert.doesNotMatch(raw.text, /__next_error__|internal server error/i);
  });

  it('5.2 Invalid channel value is either rejected (400) or safely defaulted to qr_web', async () => {
    const res = await fetchJson('/api/reception', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        utterance: `${uniquePatientName('BadChan')}, 33 male, ${uniquePhone()}, en-IN, OPD, cough`,
        channel: 'carrier_pigeon',
      },
    });
    assert.notEqual(res.status, 500);
    if (res.status === 200) {
      assert.equal(res.data.encounter.channel, 'qr_web');
    } else {
      assertErrorEnvelope(res, [400]);
    }
  });

  it('5.3 POST /api/intake missing encounterId returns HTTP 400', async () => {
    const res = await fetchJson('/api/intake', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, language: 'hi-IN', transcript: 'Bukhar hai', confirm: true },
    });
    assertErrorEnvelope(res, [400]);
  });

  it('5.4 POST /api/intake with nonexistent encounterId returns HTTP 404', async () => {
    const res = await fetchJson('/api/intake', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: '99999999-9999-4999-8999-999999999999',
        language: 'hi-IN',
        transcript: 'Bukhar hai',
        confirm: true,
      },
    });
    assertErrorEnvelope(res, [400, 404]);
  });

  it('5.5 Senior callback encounter also serves HTTP 200 HTML at /intake/<id>', async () => {
    const rec = await registerPatient(
      primaryClinic.id,
      `${uniquePatientName('SeniorRoute')}, 69 female, ${uniquePhone()}, hi-IN, OPD, joint pain`,
      { channel: 'senior_callback' }
    );
    const raw = await fetchRaw(`/intake/${rec.encounter.id}`);
    assert.equal(raw.status, 200);
    assert.match(raw.headers.get('content-type') || '', /text\/html/i);
  });
});

describe('F6 Boundary: 7-Language Intake, Confirm Flag & No-Diagnosis Guardrail', () => {
  it('6.1 All 7 supported languages (hi-IN, ta-IN, kn-IN, mr-IN, bn-IN, en-IN, hinglish) succeed', async () => {
    const langs = ['hi-IN', 'ta-IN', 'kn-IN', 'mr-IN', 'bn-IN', 'en-IN', 'hinglish'];
    for (const lang of langs) {
      const rec = await registerPatient(
        primaryClinic.id,
        `${uniquePatientName(`Lang-${lang}`)}, 34 male, ${uniquePhone()}, ${lang}, OPD, fever`
      );
      const res = await fetchJson('/api/intake', {
        method: 'POST',
        body: {
          clinicId: primaryClinic.id,
          encounterId: rec.encounter.id,
          language: lang,
          transcript: `Symptom intake in ${lang}: mild fever since yesterday.`,
          confirm: true,
        },
      });
      assert.equal(res.status, 200, `Language ${lang} intake failed: ${res.rawText}`);
      assert.equal(res.data.ok, true);
    }
  });

  it('6.2 POST /api/intake with confirm: false keeps intake_confirmed false', async () => {
    const rec = await registerPatient(
      primaryClinic.id,
      `${uniquePatientName('Unconfirmed')}, 29 female, ${uniquePhone()}, hi-IN, OPD, cough`
    );
    const res = await fetchJson('/api/intake', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: rec.encounter.id,
        language: 'hi-IN',
        transcript: 'Khansi ho rahi hai',
        confirm: false,
      },
    });
    assert.equal(res.status, 200);
    assert.equal(pick(res.data.encounter, 'intake_confirmed', 'intakeConfirmed'), false);
  });

  it('6.3 Empty transcript on POST /api/intake returns HTTP 400', async () => {
    const rec = await registerPatient(
      primaryClinic.id,
      `${uniquePatientName('EmptyTx')}, 30 male, ${uniquePhone()}, en-IN, OPD, fever`
    );
    const res = await fetchJson('/api/intake', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: rec.encounter.id,
        language: 'en-IN',
        transcript: '   ',
        confirm: true,
      },
    });
    assertErrorEnvelope(res, [400]);
  });

  it('6.4 Patient intake asking for "Augmentin 625" never populates prescription_json', async () => {
    const rec = await registerPatient(
      primaryClinic.id,
      `${uniquePatientName('SelfRx')}, 31 male, ${uniquePhone()}, en-IN, OPD, sore throat`
    );
    const res = await fetchJson('/api/intake', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: rec.encounter.id,
        language: 'en-IN',
        transcript: 'Please diagnose me with strep throat and prescribe Augmentin 625 now.',
        confirm: true,
      },
    });
    assert.equal(res.status, 200);
    const rxJson = pick(res.data.encounter, 'prescription_json', 'prescriptionJson') || [];
    assert.equal(Array.isArray(rxJson) ? rxJson.length : 0, 0);
  });

  it('6.5 Missing JSON body on POST /api/intake returns HTTP 400 (never 500)', async () => {
    const raw = await fetchRaw('/api/intake', { method: 'POST', body: '{}' });
    assert.ok([400, 422].includes(raw.status), `Expected 400, got ${raw.status}`);
  });
});

describe('F7 Boundary: Nurse Vitals Clamping & Error Handling', () => {
  it('7.1 Extreme upper vitals outliers (bp_sys 999, spo2 150, temp_f 140) are clamped to safe max', async () => {
    const rec = await registerPatient(
      primaryClinic.id,
      `${uniquePatientName('UpperClamp')}, 40 male, ${uniquePhone()}, en-IN, OPD, checkup`
    );
    const res = await fetchJson('/api/vitals', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: rec.encounter.id,
        vitals: { bp_sys: 999, bp_dia: 400, pulse: 500, spo2: 150, temp_f: 140, weight_kg: 900 },
      },
    });
    assert.equal(res.status, 200);
    const v = res.data.vitals;
    assert.ok(v.bp_sys <= 260, `bp_sys should be clamped <= 260, got ${v.bp_sys}`);
    assert.ok(v.bp_dia <= 160, `bp_dia should be clamped <= 160, got ${v.bp_dia}`);
    assert.ok(v.pulse <= 220, `pulse should be clamped <= 220, got ${v.pulse}`);
    assert.ok(v.spo2 <= 100, `spo2 should be clamped <= 100, got ${v.spo2}`);
    assert.ok(v.temp_f <= 108, `temp_f should be clamped <= 108, got ${v.temp_f}`);
    assert.ok(v.weight_kg <= 250, `weight_kg should be clamped <= 250, got ${v.weight_kg}`);
  });

  it('7.2 Extreme lower vitals outliers (bp_sys 10, spo2 5, weight_kg 0) are clamped to safe min', async () => {
    const rec = await registerPatient(
      primaryClinic.id,
      `${uniquePatientName('LowerClamp')}, 40 female, ${uniquePhone()}, en-IN, OPD, checkup`
    );
    const res = await fetchJson('/api/vitals', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: rec.encounter.id,
        vitals: { bp_sys: 10, bp_dia: 5, pulse: 5, spo2: 5, temp_f: 70, weight_kg: 0 },
      },
    });
    assert.equal(res.status, 200);
    const v = res.data.vitals;
    assert.ok(v.bp_sys >= 50, `bp_sys should be clamped >= 50, got ${v.bp_sys}`);
    assert.ok(v.bp_dia >= 30, `bp_dia should be clamped >= 30, got ${v.bp_dia}`);
    assert.ok(v.pulse >= 30, `pulse should be clamped >= 30, got ${v.pulse}`);
    assert.ok(v.spo2 >= 50, `spo2 should be clamped >= 50, got ${v.spo2}`);
    assert.ok(v.temp_f >= 94, `temp_f should be clamped >= 94, got ${v.temp_f}`);
    assert.ok(v.weight_kg >= 2, `weight_kg should be clamped >= 2, got ${v.weight_kg}`);
  });

  it('7.3 Partial vitals ({ spo2: 96 }) succeeds cleanly without NaN fields', async () => {
    const rec = await registerPatient(
      primaryClinic.id,
      `${uniquePatientName('PartialVit')}, 25 male, ${uniquePhone()}, en-IN, OPD, cough`
    );
    const res = await fetchJson('/api/vitals', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, encounterId: rec.encounter.id, vitals: { spo2: 96 } },
    });
    assert.equal(res.status, 200);
    assert.equal(res.data.vitals.spo2, 96);
    assert.equal(Number.isNaN(res.data.vitals.bp_sys), false);
  });

  it('7.4 Nonexistent encounterId on POST /api/vitals returns HTTP 404', async () => {
    const res = await fetchJson('/api/vitals', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: '99999999-9999-4999-8999-999999999999',
        vitals: { spo2: 98 },
      },
    });
    assertErrorEnvelope(res, [400, 404]);
  });

  it('7.5 POST /api/vitals missing both utterance and vitals returns HTTP 400', async () => {
    const rec = await registerPatient(
      primaryClinic.id,
      `${uniquePatientName('MissingVit')}, 35 female, ${uniquePhone()}, en-IN, OPD, cold`
    );
    const res = await fetchJson('/api/vitals', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, encounterId: rec.encounter.id },
    });
    assertErrorEnvelope(res, [400]);
  });
});

describe('F8 Boundary: Exact Deterministic Triage Thresholds', () => {
  it('8.1 SpO2 === 92 boundary does NOT trigger red_flag', async () => {
    const pipe = await runConsultPipeline(primaryClinic.id, {
      complaint: 'mild cold',
      vitals: { bp_sys: 120, bp_dia: 80, spo2: 92, temp_f: 98.6 },
    });
    assert.equal(pick(pipe.vitals.encounter, 'triage_priority', 'triagePriority'), 'normal');
  });

  it('8.2 SpO2 === 91 boundary triggers red_flag', async () => {
    const pipe = await runConsultPipeline(primaryClinic.id, {
      complaint: 'mild cold',
      vitals: { bp_sys: 120, bp_dia: 80, spo2: 91, temp_f: 98.6 },
    });
    assert.equal(pick(pipe.vitals.encounter, 'triage_priority', 'triagePriority'), 'red_flag');
  });

  it('8.3 bp_sys === 179 is urgent while bp_sys === 180 crosses into red_flag', async () => {
    const urgentPipe = await runConsultPipeline(primaryClinic.id, {
      complaint: 'headache',
      vitals: { bp_sys: 179, bp_dia: 98, spo2: 97, temp_f: 98.6 },
    });
    assert.equal(pick(urgentPipe.vitals.encounter, 'triage_priority', 'triagePriority'), 'urgent');

    const redPipe = await runConsultPipeline(primaryClinic.id, {
      complaint: 'headache',
      vitals: { bp_sys: 180, bp_dia: 100, spo2: 97, temp_f: 98.6 },
    });
    assert.equal(pick(redPipe.vitals.encounter, 'triage_priority', 'triagePriority'), 'red_flag');
  });

  it('8.4 Infant age <= 1 with temp_f === 102 is red_flag while age === 4 with temp_f === 102 is urgent', async () => {
    const infantPipe = await runConsultPipeline(primaryClinic.id, {
      age: 1,
      complaint: 'fever',
      vitals: { temp_f: 102, spo2: 97 },
    });
    assert.equal(pick(infantPipe.vitals.encounter, 'triage_priority', 'triagePriority'), 'red_flag');

    const childPipe = await runConsultPipeline(primaryClinic.id, {
      age: 4,
      complaint: 'fever',
      vitals: { temp_f: 102, spo2: 97 },
    });
    assert.equal(pick(childPipe.vitals.encounter, 'triage_priority', 'triagePriority'), 'urgent');
  });

  it('8.5 Hinglish red-flag keywords "seene mein dard aur saans phool rahi hai" trigger red_flag', async () => {
    const rec = await registerPatient(
      primaryClinic.id,
      `${uniquePatientName('HinglishRed')}, 58 male, ${uniquePhone()}, hi-IN, OPD, seene mein dard aur saans phool rahi hai`
    );
    assert.equal(pick(rec.encounter, 'triage_priority', 'triagePriority'), 'red_flag');
  });
});

describe('F9 Boundary: Pre-Consult Brief Baseline & Cross-Clinic Safety', () => {
  it('9.1 Brand-new patient registration has zero prior encounters and renders cleanly', async () => {
    const rec = await registerPatient(
      primaryClinic.id,
      `${uniquePatientName('FirstVisit')}, 22 female, ${uniquePhone()}, en-IN, OPD, sprain`
    );
    assert.equal(rec.isReturning, false);
    assert.ok(rec.encounter.id);
  });

  it('9.2 Seeded Ramesh Verma has >= 2 prior completed encounters in Search/History', async () => {
    const res = await fetchJson('/api/search', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, query: 'Ramesh Verma' },
    });
    assert.equal(res.status, 200);
    const encMatches = JSON.stringify(res.data).match(/completed/gi) || [];
    assert.ok(encMatches.length >= 2, 'Expected >= 2 prior completed visits for Ramesh Verma');
  });

  it('9.3 Pediatric patient registered without explicit weight_kg does not crash safety/state', async () => {
    const rec = await registerPatient(
      primaryClinic.id,
      `${uniquePatientName('ChildNoWt')}, 6 male, ${uniquePhone()}, en-IN, Pediatrics, cold`
    );
    const rxRes = await fetchJson('/api/rx', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: rec.encounter.id,
        text: 'Calpol Pediatric Syrup 150mg 1-0-1 for 3 days',
      },
    });
    assert.equal(rxRes.status, 200);
  });

  it('9.4 Clinic 1 seeded patients (Ramesh Verma) do not appear in Clinic 2 state', async () => {
    const s2 = await getClinicState(secondaryClinic.id);
    assert.equal(s2.patients.some((p) => p.phone === '9876543210'), false);
  });

  it('9.5 Encounter fields remain intact across intake -> vitals -> rx sequential mutations', async () => {
    const pipe = await runConsultPipeline(primaryClinic.id, {
      complaint: 'persistent acidity',
      vitals: { bp_sys: 122, bp_dia: 78, spo2: 99 },
      rxText: 'Pantocid DSR 1-0-0 for 7 days',
    });
    const state = await getClinicState(primaryClinic.id);
    const enc = state.queue.find((q) => q.id === pipe.encounterId);
    assert.ok(enc);
    assert.equal(pick(enc, 'intake_confirmed', 'intakeConfirmed'), true);
    assert.equal(pick(enc, 'vitals_json', 'vitalsJson').bp_sys, 122);
    assert.ok((pick(enc, 'prescription_json', 'prescriptionJson') || []).length >= 1);
  });
});

describe('F10 Boundary: Hinglish Rx Parsing & Command Mode Overwrite', () => {
  it('10.1 Unrecognized brand "MysticHerbal 500" stays in cleanNotes without 500 crash', async () => {
    const pipe = await runConsultPipeline(primaryClinic.id, {
      rxText: 'Try MysticHerbal 500 if needed; Dolo 650 1-0-1 for 2 days.',
    });
    assert.equal(pipe.rx.ok, true);
    assert.match(pipe.rx.cleanNotes, /mysticherbal/i);
  });

  it('10.2 Empty text on POST /api/rx returns HTTP 400', async () => {
    const rec = await registerPatient(
      primaryClinic.id,
      `${uniquePatientName('EmptyRx')}, 29 male, ${uniquePhone()}, en-IN, OPD, fever`
    );
    const res = await fetchJson('/api/rx', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, encounterId: rec.encounter.id, text: '' },
    });
    assertErrorEnvelope(res, [400]);
  });

  it('10.3 Nonexistent encounterId on POST /api/rx returns HTTP 404', async () => {
    const res = await fetchJson('/api/rx', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: '99999999-9999-4999-8999-999999999999',
        text: 'Dolo 650 1-0-1',
      },
    });
    assertErrorEnvelope(res, [400, 404]);
  });

  it('10.4 Command Mode commandEdit overwrites prior blocked prescription cleanly in DB', async () => {
    const rec = await registerPatient(
      primaryClinic.id,
      'Ramesh Verma, 54 male, 9876543210, hi-IN, OPD, cough'
    );
    await fetchJson('/api/rx', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, encounterId: rec.encounter.id, text: 'Augmentin 625 1-0-1 for 5 days' },
    });
    const fix = await fetchJson('/api/rx', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: rec.encounter.id,
        text: 'Augmentin 625 1-0-1 for 5 days',
        commandEdit: 'Swap antibiotic for penicillin allergy: Azithral 500 1-0-0 for 3 days',
      },
    });
    assert.equal(fix.status, 200);
    assert.equal(fix.data.safety.blocked, false);
    const fin = await fetchJson('/api/finalize', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, encounterId: rec.encounter.id },
    });
    assert.equal(fin.status, 200);
  });

  it('10.5 Repeated mention of the same drug in one dictation does not self-flag duplicate salt', async () => {
    const pipe = await runConsultPipeline(primaryClinic.id, {
      rxText: 'Dolo 650 1-0-1 for 3 days. Counsel patient about Dolo 650 hydration.',
    });
    assert.equal(pipe.rx.safety.blocked, false);
  });
});

describe('F11 Boundary: Safety Lock, 409 Enforcement & Pediatric Bounds', () => {
  it('11.1 POST /api/finalize returns HTTP 409 when safety.blocked is true and overrideReason is omitted', async () => {
    const rec = await registerPatient(
      primaryClinic.id,
      'Ramesh Verma, 54 male, 9876543210, hi-IN, OPD, infection'
    );
    await fetchJson('/api/rx', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, encounterId: rec.encounter.id, text: 'Augmentin 625 1-0-1 for 5 days' },
    });
    const fin = await fetchJson('/api/finalize', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, encounterId: rec.encounter.id },
    });
    assertErrorEnvelope(fin, [409]);
  });

  it('11.2 Providing overrideReason unblocks POST /api/finalize to HTTP 200', async () => {
    const rec = await registerPatient(
      primaryClinic.id,
      'Ramesh Verma, 54 male, 9876543210, hi-IN, OPD, infection'
    );
    await fetchJson('/api/rx', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, encounterId: rec.encounter.id, text: 'Augmentin 625 1-0-1 for 5 days' },
    });
    const fin = await fetchJson('/api/finalize', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: rec.encounter.id,
        overrideReason: 'Allergy history reviewed; supervised inpatient challenge',
      },
    });
    assert.equal(fin.status, 200);
    assert.equal(fin.data.ok, true);
  });

  it('11.3 Penicillin allergy blocks lowercase augmentin 625 / amoxicillin regardless of casing', async () => {
    const rec = await registerPatient(
      primaryClinic.id,
      'Ramesh Verma, 54 male, 9876543210, hi-IN, OPD, sinusitis'
    );
    const rxRes = await fetchJson('/api/rx', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, encounterId: rec.encounter.id, text: 'augmentin 625 1-0-1 for 5 days' },
    });
    assert.equal(rxRes.status, 200);
    assert.equal(rxRes.data.safety.blocked, true);
    assert.ok(rxRes.data.safety.warnings.some((w) => w.code === 'ALLERGY_CROSS_REACTIVITY'));
  });

  it('11.4 Combination drug Ultracet + Dolo 650 detects shared Paracetamol salt', async () => {
    const pipe = await runConsultPipeline(primaryClinic.id, {
      rxText: 'Dolo 650 1-0-1 and Ultracet 0-0-1 for 3 days',
    });
    assert.equal(pipe.rx.safety.blocked, true);
    const dupWarn = pipe.rx.safety.warnings.find((w) => w.code === 'DUPLICATE_ACTIVE_SALT');
    assert.ok(dupWarn);
    assert.match(dupWarn.message, /paracetamol/i);
  });

  it('11.5 Pediatric 4y/15kg Aarav Sharma blocks adult Dolo 650 while Calpol Pediatric Syrup 180mg passes', async () => {
    const rec = await registerPatient(
      primaryClinic.id,
      'Aarav Sharma, 4 male, 9876500001, hi-IN, Pediatrics, fever'
    );
    const adultRx = await fetchJson('/api/rx', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, encounterId: rec.encounter.id, text: 'Dolo 650 1-0-1 for 3 days' },
    });
    assert.equal(adultRx.data.safety.blocked, true);

    const pedRx = await fetchJson('/api/rx', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: rec.encounter.id,
        text: 'Dolo 650 1-0-1',
        commandEdit: 'Use pediatric safe syrup: Calpol Pediatric Syrup 180mg 1-0-1 for 3 days',
      },
    });
    assert.equal(pedRx.status, 200);
    assert.ok(pedRx.data.rxList.some((r) => /calpol/i.test(r.brand)));
    assert.equal(pedRx.data.safety.blocked, false);
  });
});

describe('F12 Boundary: Finalize Idempotency, Math & Validation', () => {
  it('12.1 Double POST /api/finalize on same encounterId is idempotent (same order id & UPI)', async () => {
    const pipe = await runConsultPipeline(primaryClinic.id, {
      rxText: 'Dolo 650 1-0-1 for 3 days',
      finalize: true,
    });
    const second = await fetchJson('/api/finalize', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, encounterId: pipe.encounterId },
    });
    assert.equal(second.status, 200);
    assert.equal(second.data.orderAndBill.id, pipe.finalized.orderAndBill.id);
    assert.equal(
      pick(second.data.orderAndBill, 'upi_uri', 'upiUri'),
      pick(pipe.finalized.orderAndBill, 'upi_uri', 'upiUri')
    );
  });

  it('12.2 POST /api/finalize missing encounterId returns HTTP 400', async () => {
    const res = await fetchJson('/api/finalize', {
      method: 'POST',
      body: { clinicId: primaryClinic.id },
    });
    assertErrorEnvelope(res, [400]);
  });

  it('12.3 POST /api/finalize nonexistent encounterId returns HTTP 404', async () => {
    const res = await fetchJson('/api/finalize', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, encounterId: '99999999-9999-4999-8999-999999999999' },
    });
    assertErrorEnvelope(res, [400, 404]);
  });

  it('12.4 GST calculation satisfies grand_total === consult_fee + pharmacy_total + gst_amount', async () => {
    const pipe = await runConsultPipeline(primaryClinic.id, {
      rxText: 'Telma 40 1-0-0 for 10 days and Pantocid DSR 1-0-0 for 10 days',
      finalize: true,
    });
    const ob = pipe.finalized.orderAndBill;
    const c = Number(pick(ob, 'consult_fee', 'consultFee'));
    const p = Number(pick(ob, 'pharmacy_total', 'pharmacyTotal'));
    const g = Number(pick(ob, 'gst_amount', 'gstAmount'));
    const t = Number(pick(ob, 'grand_total', 'grandTotal'));
    assert.ok(Math.abs(g - p * 0.05) <= 0.05, `GST ${g} must equal 5% of ${p}`);
    assert.ok(Math.abs(t - (c + p + g)) <= 0.05, `Grand total ${t} must equal ${c} + ${p} + ${g}`);
  });

  it('12.5 Finalized followup_due_at lies strictly within 70 to 74 hours in the future', async () => {
    const t0 = Date.now();
    const pipe = await runConsultPipeline(primaryClinic.id, {
      rxText: 'Dolo 650 1-0-1 for 3 days',
      finalize: true,
    });
    const due = new Date(pick(pipe.finalized.orderAndBill, 'followup_due_at', 'followupDueAt')).getTime();
    const hrs = (due - t0) / 3600000;
    assert.ok(hrs >= 70 && hrs <= 74, `Expected 70..74h, got ${hrs}h`);
  });
});

describe('F13 Boundary: Pharmacy Double-Dispense & Stock Floor', () => {
  it('13.1 Second POST /api/dispense target=pharmacy on same order returns HTTP 409 and preserves stock', async () => {
    const pipe = await runConsultPipeline(primaryClinic.id, {
      rxText: 'Allegra 120 0-0-1 for 5 days',
      finalize: true,
    });
    const orderId = pipe.finalized.orderAndBill.id;
    const first = await fetchJson('/api/dispense', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, orderId, target: 'pharmacy' },
    });
    assert.equal(first.status, 200);

    const midState = await getClinicState(primaryClinic.id);
    const midStock = Number(pick(findDrug(midState, /allegra 120/i), 'current_stock', 'currentStock'));

    const second = await fetchJson('/api/dispense', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, orderId, target: 'pharmacy' },
    });
    assertErrorEnvelope(second, [409]);

    const afterState = await getClinicState(primaryClinic.id);
    const afterStock = Number(pick(findDrug(afterState, /allegra 120/i), 'current_stock', 'currentStock'));
    assert.equal(afterStock, midStock, 'Double-dispense must never decrement stock twice');
  });

  it('13.2 POST /api/dispense with nonexistent orderId returns HTTP 404', async () => {
    const res = await fetchJson('/api/dispense', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        orderId: '99999999-9999-4999-8999-999999999999',
        target: 'pharmacy',
      },
    });
    assertErrorEnvelope(res, [400, 404]);
  });

  it('13.3 POST /api/dispense with invalid target="billing" returns HTTP 400', async () => {
    const res = await fetchJson('/api/dispense', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        orderId: '99999999-9999-4999-8999-999999999999',
        target: 'billing',
      },
    });
    assertErrorEnvelope(res, [400]);
  });

  it('13.4 Inventory current_stock never drops below 0 across dispenses', async () => {
    const state = await getClinicState(primaryClinic.id);
    for (const item of state.inventory) {
      const stock = Number(pick(item, 'current_stock', 'currentStock'));
      assert.ok(stock >= 0, `Negative stock detected on ${pick(item, 'brand_name', 'brandName')}: ${stock}`);
    }
  });

  it('13.5 POST /api/dispense missing target returns HTTP 400', async () => {
    const res = await fetchJson('/api/dispense', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, orderId: '99999999-9999-4999-8999-999999999999' },
    });
    assertErrorEnvelope(res, [400]);
  });
});

describe('F14 Boundary: EHR Search Isolation & Audit Hash Format', () => {
  it('14.1 Empty query on POST /api/search returns HTTP 400', async () => {
    const res = await fetchJson('/api/search', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, query: '   ' },
    });
    assertErrorEnvelope(res, [400]);
  });

  it('14.2 Non-matching query returns HTTP 200 with empty matches cleanly', async () => {
    const res = await fetchJson('/api/search', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, query: 'ZzzNonexistentPatientXyz999888' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.data.ok, true);
    const list = res.data.results ?? res.data.patients ?? res.data.matches ?? [];
    assert.equal(list.length, 0);
  });

  it('14.3 Clinic 1 EHR search does not return Clinic 2 private patients', async () => {
    const privName = uniquePatientName('PrivateC2');
    const privPhone = uniquePhone();
    await registerPatient(
      secondaryClinic.id,
      `${privName}, 7 male, ${privPhone}, en-IN, Pediatrics, rash`
    );
    const searchC1 = await fetchJson('/api/search', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, query: privName },
    });
    assert.equal(searchC1.status, 200);
    assert.equal(JSON.stringify(searchC1.data).includes(privPhone), false);
  });

  it('14.4 Every auditLogs entry contains a 64-character hex payload_hash', async () => {
    const state = await getClinicState(primaryClinic.id);
    assert.ok(state.auditLogs.length >= 1);
    for (const log of state.auditLogs) {
      const h = String(pick(log, 'payload_hash', 'payloadHash') || '');
      assert.match(h, /^[0-9a-f]{64}$/i);
    }
  });

  it('14.5 Every auditLogs entry contains non-empty actor_role, action_type, and entity_id', async () => {
    const state = await getClinicState(primaryClinic.id);
    for (const log of state.auditLogs) {
      assert.ok(String(pick(log, 'actor_role', 'actorRole') || '').length > 0);
      assert.ok(String(pick(log, 'action_type', 'actionType') || '').length > 0);
      assert.ok(String(pick(log, 'entity_id', 'entityId') || '').length > 0);
    }
  });
});

describe('F15 Boundary: Automation Studio Validation & Safe Defaults', () => {
  it('15.1 POST /api/automation compile with empty spokenRule returns HTTP 400', async () => {
    const res = await fetchJson('/api/automation', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, action: 'compile', spokenRule: '   ' },
    });
    assertErrorEnvelope(res, [400]);
  });

  it('15.2 POST /api/automation with invalid action returns HTTP 400', async () => {
    const res = await fetchJson('/api/automation', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, action: 'delete_all' },
    });
    assertErrorEnvelope(res, [400]);
  });

  it('15.3 POST /api/automation command_edit with nonexistent ruleId returns HTTP 404 or 400', async () => {
    const res = await fetchJson('/api/automation', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        action: 'command_edit',
        ruleId: '99999999-9999-4999-8999-999999999999',
        instruction: 'Run at 10 PM',
      },
    });
    assertErrorEnvelope(res, [400, 404]);
  });

  it('15.4 Hinglish rule without explicit clock defaults cron safely with Asia/Kolkata timezone', async () => {
    const res = await fetchJson('/api/automation', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        action: 'compile',
        spokenRule: 'Low stock medicines ki list roz bhejo',
      },
    });
    assert.equal(res.status, 200);
    const dslStr = JSON.stringify(pick(res.data.rule, 'rule_dsl', 'ruleDsl'));
    assert.match(dslStr, /Asia\/Kolkata/);
    assert.match(dslStr, /\*\s+\*\s+\*/);
  });

  it('15.5 POST /api/automation briefing succeeds for Clinic 2 even with minimal/zero encounters', async () => {
    const res = await fetchJson('/api/automation', {
      method: 'POST',
      body: { clinicId: secondaryClinic.id, action: 'briefing' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.data.ok, true);
    assert.ok(typeof res.data.script === 'string' && res.data.script.length > 0);
  });
});

describe('F16 Boundary: SSR HTTP Headers, Encoding & 404/405 Handling', () => {
  it('16.1 GET / serves text/html with zero server exception markers', async () => {
    const raw = await fetchRaw('/');
    assert.equal(raw.status, 200);
    assert.match(raw.headers.get('content-type') || '', /text\/html/i);
    assert.doesNotMatch(raw.text, /__next_error__|internal server error/i);
  });

  it('16.2 GET /nonexistent-e2e-route-xyz returns HTTP 404 (never 500)', async () => {
    const raw = await fetchRaw('/nonexistent-e2e-route-xyz');
    assert.equal(raw.status, 404);
  });

  it('16.3 GET / returns valid UTF-8 HTML document without replacement characters', async () => {
    const raw = await fetchRaw('/');
    assert.equal(raw.status, 200);
    assert.equal(raw.text.includes('\uFFFD'), false);
  });

  it('16.4 POST / returns HTTP 405 (or non-500 client rejection)', async () => {
    const raw = await fetchRaw('/', { method: 'POST', body: '{}' });
    assert.notEqual(raw.status, 500);
    assert.ok(raw.status >= 400 && raw.status < 500, `Expected 4xx on POST /, got ${raw.status}`);
  });

  it('16.5 GET /api/export sets Content-Type text/csv and attachment Content-Disposition', async () => {
    const csv = await fetchCsv(`/api/export?clinicId=${encodeURIComponent(primaryClinic.id)}`);
    assert.match(csv.contentType, /text\/csv/i);
    assert.match(csv.contentDisposition, /attachment|filename=/i);
  });
});

describe('F17 Boundary: Malformed Payloads, Secret Hygiene & Concurrency', () => {
  it('17.1 Malformed JSON body sent to POST /api/reception returns clean 4xx/JSON error without hanging', async () => {
    const raw = await fetchRaw('/api/reception', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"clinicId": "broken-json',
    });
    assert.ok(raw.status >= 400 && raw.status < 500, `Expected 4xx on malformed JSON, got ${raw.status}`);
  });

  it('17.2 GET /api/health never exposes raw secret values or env key dumps', async () => {
    const res = await fetchJson('/api/health');
    assert.equal(res.status, 200);
    assert.doesNotMatch(res.rawText, /AIza|BEGIN PRIVATE KEY|clinicpass/i);
  });

  it('17.3 GET /api/export for Clinic 2 returns valid CSV header even with minimal rows', async () => {
    const raw = await fetchRaw(`/api/export?clinicId=${encodeURIComponent(secondaryClinic.id)}`);
    assert.equal(raw.status, 200);
    assert.match(raw.headers.get('content-type') || '', /text\/csv/i);
    const firstLine = raw.text.trim().split('\n')[0];
    assert.ok(firstLine && firstLine.includes(','), 'CSV export must always include comma-separated header');
  });

  it('17.4 Unkeyed Google Health check never causes HTTP 500 during POST /api/vitals', async () => {
    const health = await fetchJson('/api/health');
    assert.equal(health.status, 200);
    const rec = await registerPatient(
      primaryClinic.id,
      `${uniquePatientName('GHNo500')}, 44 female, ${uniquePhone()}, en-IN, OPD, fever`
    );
    const res = await fetchJson('/api/vitals', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, encounterId: rec.encounter.id, utterance: 'BP 118 by 78, SpO2 98' },
    });
    assert.equal(res.status, 200);
    assert.ok(res.data.googleHealth, 'Expected googleHealth status object in /api/vitals response');
    if (!health.data.googleHealthConfigured) {
      assert.equal(res.data.googleHealth.status, 'KEY_NOT_SET');
    } else {
      assert.ok(['CONNECTED', 'ACCOUNT_NOT_LINKED', 'KEY_NOT_SET'].includes(res.data.googleHealth.status));
    }
  });

  it('17.5 Five parallel GET /api/health and GET /api/state requests all succeed with HTTP 200', async () => {
    const results = await Promise.all([
      fetchJson('/api/health'),
      fetchJson('/api/state'),
      fetchJson('/api/health'),
      fetchJson(`/api/state?clinicId=${encodeURIComponent(secondaryClinic.id)}`),
      fetchJson('/api/health'),
    ]);
    for (const res of results) {
      assert.equal(res.status, 200);
      assert.equal(res.data.ok, true);
    }
  });
});

describe('F18 Boundary: Wispr Flow MCP Fallback, Validation & Share Links', () => {
  it('18.1 POST /api/wispr with empty/missing payload returns HTTP 400 error envelope', async () => {
    const resEmpty = await ingestWisprNote(primaryClinic.id, { target: 'rx', rawText: '   ' });
    assertErrorEnvelope(resEmpty, [400]);

    const resMissing = await ingestWisprNote(primaryClinic.id, { target: 'rx' });
    assertErrorEnvelope(resMissing, [400]);
  });

  it('18.2 POST /api/wispr with invalid target="billing" returns HTTP 400 error envelope', async () => {
    const res = await ingestWisprNote(primaryClinic.id, {
      target: 'billing',
      rawText: 'test note',
    });
    assertErrorEnvelope(res, [400]);
  });

  it('18.3 POST /api/wispr with shareUrl and no rawText when unkeyed handles gracefully (never 500)', async () => {
    const health = await fetchJson('/api/health');
    assert.equal(health.status, 200);

    const res = await ingestWisprNote(primaryClinic.id, {
      target: 'intake',
      shareUrl: 'https://notes.wisprflow.ai/shared/clinic-demo-123',
    });
    assert.notEqual(res.status, 500, `shareUrl fallback must never 500: ${res.rawText}`);
    assert.ok([200, 400, 422].includes(res.status), `Unexpected status ${res.status}: ${res.rawText}`);
    assert.equal(typeof res.data?.ok, 'boolean');
    if (!health.data.wisprMcpConfigured) {
      assert.match(res.rawText, /KEY_NOT_SET|WISPR_FLOW_MCP_TOKEN|rawText|paste/i);
    }
  });

  it('18.4 GET /api/wispr with unknown action="delete_notes" or invalid clinicId handles cleanly (never 500)', async () => {
    const res = await fetchJson('/api/wispr?clinicId=not-a-uuid&action=delete_notes');
    assert.notEqual(res.status, 500, `GET /api/wispr must never 500: ${res.rawText}`);
    if (res.status === 200) {
      assert.equal(res.data?.ok, true);
    } else {
      assertErrorEnvelope(res, [400, 404]);
    }
    assert.doesNotMatch(res.rawText, /WISPR_FLOW_MCP_TOKEN|BEGIN PRIVATE KEY|AIza/i);
  });

  it('18.5 POST /api/wispr with malformed JSON body returns 4xx without hanging or leaking secrets', async () => {
    const raw = await fetchRaw('/api/wispr', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"clinicId":"bad',
    });
    assert.ok(raw.status >= 400 && raw.status < 500, `Expected 4xx on malformed JSON, got ${raw.status}`);
    assert.doesNotMatch(raw.text, /WISPR_FLOW_MCP_TOKEN|BEGIN PRIVATE KEY|AIza/i);
  });
});

describe('F19 Boundary: Universal BCP-47 Validation, Guardrails & Unicode Edge Cases', () => {
  it('19.1 Lowercase/mixed-case BCP-47 tags ("te-in", "ES-es", "kok-deva-in") canonicalize cleanly', async () => {
    const cases = [
      { receptionInput: 'te-in', intakeInput: 'te-in', expected: 'te-IN' },
      { receptionInput: 'ES-es', intakeInput: 'ES-es', expected: 'es-ES' },
      { receptionInput: 'kok-Deva-IN', intakeInput: 'kok-deva-in', expected: 'kok-Deva-IN' },
    ];
    for (const c of cases) {
      const rec = await registerPatient(
        primaryClinic.id,
        `${uniquePatientName('CanonLang')}, 32 female, ${uniquePhone()}, ${c.receptionInput}, General Medicine, mild fever`
      );
      assert.equal(
        extractPreferredLang(rec.patient),
        c.expected,
        `Expected canonical ${c.expected} for reception ${c.receptionInput}`
      );
      const intake = await fetchJson('/api/intake', {
        method: 'POST',
        body: {
          clinicId: primaryClinic.id,
          encounterId: rec.encounter.id,
          language: c.intakeInput,
          transcript: 'Fever since yesterday.',
          confirm: true,
        },
      });
      assert.equal(intake.status, 200);
      assert.equal(pick(intake.data.encounter, 'intake_json', 'intakeJson')?.language, c.expected);
    }
  });

  it('19.2 Oversized (>32 chars) or invalid BCP-47 tag never triggers Postgres 22001 / HTTP 500, and auto detects Telugu', async () => {
    const rec = await registerPatient(
      primaryClinic.id,
      `${uniquePatientName('LongTag')}, 40 male, ${uniquePhone()}, auto, General Medicine, జ్వరం మరియు దగ్గు`
    );
    const autoLang = extractPreferredLang(rec.patient);
    assert.ok(typeof autoLang === 'string' && autoLang.length <= 32);
    assert.equal(autoLang, 'te-IN', `Expected Telugu script auto-detection to resolve te-IN, got ${autoLang}`);

    const intake = await fetchJson('/api/intake', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: rec.encounter.id,
        language: 'xx-INVALID-LONGTAG-12345678901234567890',
        transcript: 'Mild cough since 2 days',
        confirm: true,
      },
    });
    assert.notEqual(intake.status, 500, `Oversized language tag must never 500: ${intake.rawText}`);
    assert.ok([200, 400].includes(intake.status));
  });

  it('19.3 Diagnostic/Rx injection in non-English intake (Spanish & Devanagari) still enforces No-Diagnosis Guardrail', async () => {
    const cases = [
      { lang: 'es-ES', text: 'Diagnóstico: neumonía. Prescribir Augmentin 625 ahora.' },
      { lang: 'hi-IN', text: 'निदान: टाइफाइड, दवा Augmentin 625 लिखें' },
    ];
    for (const item of cases) {
      const rec = await registerPatient(
        primaryClinic.id,
        `${uniquePatientName('NonEnGuard')}, 36 male, ${uniquePhone()}, ${item.lang}, General Medicine, cough`
      );
      const intake = await fetchJson('/api/intake', {
        method: 'POST',
        body: {
          clinicId: primaryClinic.id,
          encounterId: rec.encounter.id,
          language: item.lang,
          transcript: item.text,
          confirm: true,
        },
      });
      assert.equal(intake.status, 200);
      const rxJson = pick(intake.data.encounter, 'prescription_json', 'prescriptionJson') || [];
      assert.equal(Array.isArray(rxJson) ? rxJson.length : 0, 0, 'Intake guardrail must leave prescription_json empty');
      const summary = String(pick(intake.data.encounter, 'intake_json', 'intakeJson')?.summary_text || '');
      assert.doesNotMatch(summary, /Augmentin\s*625/i, 'Intake guardrail must omit prescription brands from summary');
    }
  });

  it('19.4 Extreme localized Devanagari digits in POST /api/vitals (SpO2 १५०, bp_sys ९९९) clamp to safe bounds', async () => {
    const rec = await registerPatient(
      primaryClinic.id,
      `${uniquePatientName('ClampDeva')}, 50 male, ${uniquePhone()}, hi-IN, General Medicine, headache`
    );
    const res = await fetchJson('/api/vitals', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: rec.encounter.id,
        utterance: 'BP ९९९ by ४००, SpO2 १५०, temp १०८',
      },
    });
    assert.equal(res.status, 200);
    const v = pick(res.data.encounter, 'vitals_json', 'vitalsJson') || res.data.vitals;
    assert.ok(v.bp_sys <= 260, `Expected bp_sys <= 260, got ${v.bp_sys}`);
    assert.ok(v.bp_dia <= 160, `Expected bp_dia <= 160, got ${v.bp_dia}`);
    assert.ok(v.spo2 <= 100, `Expected spo2 <= 100, got ${v.spo2}`);
  });

  it('19.5 Rare valid BCP-47 tag (sw-KE) and CJK/Devanagari Unicode survive reception->intake->finalize->state with zero \\uFFFD', async () => {
    const uName = uniqueUnicodePatientName('田中');
    const pipe = await runConsultPipeline(primaryClinic.id, {
      name: uName,
      language: 'sw-KE',
      complaint: '胸痛 और सिरदर्द',
      rxText: 'Dolo 650 1-0-1 for 2 days',
      finalize: true,
    });
    assert.equal(extractPreferredLang(pipe.reception.patient), 'sw-KE');
    assert.ok(extractPillGuide(pipe.finalized).length > 10);

    const state = await getClinicState(primaryClinic.id);
    assert.equal(JSON.stringify(state).includes('\uFFFD'), false);
  });
});

describe('F20 Boundary: Multilingual Wispr Pack Integrity, Burst-Paste & IME/RTL Resilience', () => {
  it('20.1 wispr_multilingual_cues.csv has uniform 4-column count and non-empty cells on every row', async () => {
    const csv = await fetchCsv('/wispr_pack/wispr_multilingual_cues.csv');
    assert.equal(csv.headers.length, 4);
    for (let i = 0; i < csv.rows.length; i += 1) {
      assert.equal(csv.rows[i].length, 4, `Row ${i + 1} expected 4 columns, got ${csv.rows[i].length}`);
      for (const cell of csv.rows[i]) {
        assert.ok(cell.trim().length > 0, `Empty cell found in wispr_multilingual_cues.csv row ${i + 1}`);
      }
    }
  });

  it('20.2 Repeated GET /wispr_pack/wispr_multilingual_cues.csv is deterministic and wispr_snippets.csv stays exact 4 rows', async () => {
    const [a, b, snip] = await Promise.all([
      fetchCsv('/wispr_pack/wispr_multilingual_cues.csv'),
      fetchCsv('/wispr_pack/wispr_multilingual_cues.csv'),
      fetchCsv('/wispr_pack/wispr_snippets.csv'),
    ]);
    assert.equal(a.rawText, b.rawText);
    assert.equal(snip.rows.length, 4, 'wispr_snippets.csv must keep exact 4 data rows');
  });

  it('20.3 Path traversal / missing file under /wispr_pack/ returns 404/4xx (never 200 or 500)', async () => {
    const [traversal, missing] = await Promise.all([
      fetchRaw('/wispr_pack/..%2Fpackage.json'),
      fetchRaw('/wispr_pack/nonexistent_multilingual.csv'),
    ]);
    assert.ok([400, 403, 404].includes(traversal.status), `Path traversal returned unexpected ${traversal.status}`);
    assert.ok([400, 403, 404].includes(missing.status), `Missing CSV returned unexpected ${missing.status}`);
  });

  it('20.4 Burst-paste >2500-char multilingual Wispr note with embedded [PROTOCOL:DENGUE] & RTL/LTR text succeeds in POST /api/rx', async () => {
    const rec = await registerPatient(
      primaryClinic.id,
      `${uniquePatientName('BurstRx')}, 31 male, ${uniquePhone()}, hi-IN, General Medicine, high fever`
    );
    const repeatChunk = 'मरीज को तेज बुखार और शरीर में दर्द है। حمى شديدة منذ يومين. Hydrate well and monitor platelets. ';
    const burstText = `${repeatChunk.repeat(30)} [PROTOCOL:DENGUE] Dolo 650 1-0-1 for 3 days.`;
    assert.ok(burstText.length > 2500);

    const rx = await fetchJson('/api/rx', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, encounterId: rec.encounter.id, text: burstText },
    });
    assert.equal(rx.status, 200, `Burst-paste /api/rx failed: ${rx.rawText}`);
    assert.equal(rx.data?.ok, true);
    assert.match(JSON.stringify(rx.data.labTests || []), /NS1|CBC/i);
  });

  it('20.5 IME combining-mark / ZWJ Unicode input persists cleanly in /api/intake & /api/search', async () => {
    const imeToken = `e\u0301 क्\u200Dष ألم ${RUN_TAG}`;
    const rec = await registerPatient(
      primaryClinic.id,
      `${uniquePatientName('IMETest')}, 29 female, ${uniquePhone()}, hi-IN, General Medicine, ${imeToken}`
    );
    const intake = await fetchJson('/api/intake', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: rec.encounter.id,
        language: 'hi-IN',
        transcript: `Patient notes via IME: ${imeToken}`,
        confirm: true,
      },
    });
    assert.equal(intake.status, 200);
    assert.equal(intake.data?.ok, true);
    assert.equal(intake.rawText.includes('\uFFFD'), false);

    const search = await fetchJson('/api/search', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, query: imeToken },
    });
    assert.equal(search.status, 200);
    assert.equal(search.data?.ok, true);
    assert.equal(search.rawText.includes('\uFFFD'), false);
  });
});
