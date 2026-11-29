import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CLINIC_ID,
  RUN_TAG,
  assertAuditChainShape,
  assertHealthFlags,
  assertQueueSorted,
  discoverClinics,
  extractPillGuide,
  extractPreferredLang,
  fetchCsv,
  fetchJson,
  fetchRaw,
  findDrug,
  getClinicState,
  getWisprStatus,
  ingestWisprNote,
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

describe('F1 Multi-Tenant Clinic Switcher & Seat Meter', () => {
  it('1.1 GET /api/state returns >= 2 clinics with activeClinic defaulting to CareClinic', async () => {
    const state = await getClinicState();
    assert.ok(state.clinics.length >= 2);
    assert.equal(state.activeClinic.id, DEFAULT_CLINIC_ID);
    assert.match(state.activeClinic.name, /careclinic/i);
  });

  it('1.2 GET /api/state?clinicId=<secondary> switches activeClinic to solo clinic', async () => {
    const state = await getClinicState(secondaryClinic.id);
    assert.equal(state.activeClinic.id, secondaryClinic.id);
    assert.equal(pick(state.activeClinic, 'plan_tier', 'planTier'), 'solo');
  });

  it('1.3 Clinics expose finite non-negative active_seats and monthly_voice_intakes', async () => {
    const state = await getClinicState(primaryClinic.id);
    const seats = Number(pick(state.activeClinic, 'active_seats', 'activeSeats'));
    const intakes = Number(pick(state.activeClinic, 'monthly_voice_intakes', 'monthlyVoiceIntakes'));
    assert.ok(Number.isFinite(seats) && seats >= 1, `Expected seats >= 1, got ${seats}`);
    assert.ok(Number.isFinite(intakes) && intakes >= 0, `Expected intakes >= 0, got ${intakes}`);
  });

  it('1.4 Clinic 1 and Clinic 2 maintain independent inventory and distinct UPI IDs', async () => {
    const s1 = await getClinicState(primaryClinic.id);
    const s2 = await getClinicState(secondaryClinic.id);
    const upi1 = pick(s1.activeClinic, 'upi_id', 'upiId');
    const upi2 = pick(s2.activeClinic, 'upi_id', 'upiId');
    assert.ok(upi1 && upi2 && upi1 !== upi2, `Expected distinct UPI IDs, got ${upi1} vs ${upi2}`);
    assert.ok(Array.isArray(s1.inventory) && s1.inventory.length >= 5);
    assert.ok(Array.isArray(s2.inventory));
  });

  it('1.5 Patient registered in Clinic 2 appears in Clinic 2 queue and not Clinic 1 queue', async () => {
    const name = uniquePatientName('Clinic2Iso');
    const phone = uniquePhone();
    const rec = await registerPatient(
      secondaryClinic.id,
      `${name}, 6 female, ${phone}, en-IN, Pediatrics, seasonal cough`
    );
    const s2 = await getClinicState(secondaryClinic.id);
    const s1 = await getClinicState(primaryClinic.id);
    assert.ok(s2.queue.some((q) => q.id === rec.encounter.id), 'Encounter must appear in Clinic 2 queue');
    assert.equal(
      s1.queue.some((q) => q.id === rec.encounter.id),
      false,
      'Clinic 2 encounter must NOT leak into Clinic 1 queue'
    );
  });
});

describe('F2 Wispr Flow Indian Drug Dictionary & Snippets CSV', () => {
  it('2.1 GET /wispr_pack/wispr_dictionary.csv returns HTTP 200 CSV with Indian pharma brands', async () => {
    const csv = await fetchCsv('/wispr_pack/wispr_dictionary.csv');
    for (const brand of ['Augmentin 625', 'Azithral 500', 'Dolo 650', 'Telma 40']) {
      assert.ok(csv.rawText.includes(brand), `Dictionary CSV missing brand "${brand}"`);
    }
  });

  it('2.2 wispr_dictionary.csv contains generic salts and clinical diagnostic terms', async () => {
    const csv = await fetchCsv('/wispr_pack/wispr_dictionary.csv');
    for (const term of ['Paracetamol', 'Metformin', 'HbA1c', 'SpO2']) {
      assert.ok(csv.rawText.includes(term), `Dictionary CSV missing clinical term "${term}"`);
    }
  });

  it('2.3 GET /wispr_pack/wispr_snippets.csv returns HTTP 200 CSV with valid rows', async () => {
    const csv = await fetchCsv('/wispr_pack/wispr_snippets.csv');
    assert.ok(csv.headers.length >= 2, 'Snippets CSV must have >= 2 columns');
    assert.ok(csv.rows.length >= 4, 'Snippets CSV must have >= 4 snippet rows');
  });

  it('2.4 wispr_snippets.csv includes [PROTOCOL:DENGUE] and [PROTOCOL:DIABETES]', async () => {
    const csv = await fetchCsv('/wispr_pack/wispr_snippets.csv');
    assert.ok(csv.rawText.includes('[PROTOCOL:DENGUE]'), 'Snippets CSV missing [PROTOCOL:DENGUE]');
    assert.ok(csv.rawText.includes('[PROTOCOL:DIABETES]'), 'Snippets CSV missing [PROTOCOL:DIABETES]');
  });

  it('2.5 wispr_snippets.csv includes [ACTION:FINALIZE] and [ACTION:DISPENSE]', async () => {
    const csv = await fetchCsv('/wispr_pack/wispr_snippets.csv');
    assert.ok(csv.rawText.includes('[ACTION:FINALIZE]'), 'Snippets CSV missing [ACTION:FINALIZE]');
    assert.ok(csv.rawText.includes('[ACTION:DISPENSE]'), 'Snippets CSV missing [ACTION:DISPENSE]');
  });
});

describe('F3 Voice Omni-Bar & Action/Protocol Token Interception', () => {
  it('3.1 [PROTOCOL:DENGUE] expands dengue protocol Rx and labs via POST /api/rx', async () => {
    const { encounterId } = await runConsultPipeline(primaryClinic.id, {
      rxText: '[PROTOCOL:DENGUE]',
    });
    const state = await getClinicState(primaryClinic.id);
    const enc = state.queue.find((q) => q.id === encounterId);
    assert.ok(enc, 'Encounter should remain accessible in queue before finalize');
    const labs = pick(enc, 'lab_tests_json', 'labTestsJson') || [];
    assert.ok(
      labs.some((l) => /ns1|cbc/i.test(String(l))),
      `Expected NS1 Antigen or CBC in labs, got ${JSON.stringify(labs)}`
    );
  });

  it('3.2 [PROTOCOL:DIABETES] expands diabetes protocol Rx and HbA1c lab via POST /api/rx', async () => {
    const res = await runConsultPipeline(primaryClinic.id, {
      rxText: '[PROTOCOL:DIABETES]',
    });
    assert.ok(
      res.rx.labTests.some((l) => /hba1c/i.test(String(l))),
      `Expected HbA1c in labTests, got ${JSON.stringify(res.rx.labTests)}`
    );
    assert.ok(
      res.rx.rxList.some((r) => /glycomet|metformin/i.test(`${r.brand} ${r.salt}`)),
      `Expected Glycomet/Metformin in rxList, got ${JSON.stringify(res.rx.rxList)}`
    );
  });

  it('3.3 Finalize action flow completes consultation atomically via POST /api/finalize', async () => {
    const pipe = await runConsultPipeline(primaryClinic.id, {
      rxText: 'Dolo 650 1-0-1 for 3 days',
      finalize: true,
    });
    assert.equal(pipe.finalized.encounter.status, 'completed');
    assert.ok(pipe.finalized.orderAndBill?.id);
  });

  it('3.4 Dispense action flow fulfills pharmacy order via POST /api/dispense', async () => {
    const pipe = await runConsultPipeline(primaryClinic.id, {
      rxText: 'Telma 40 1-0-0 for 15 days',
      finalize: true,
    });
    const orderId = pipe.finalized.orderAndBill.id;
    const dispRes = await fetchJson('/api/dispense', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, orderId, target: 'pharmacy' },
    });
    assert.equal(dispRes.status, 200);
    assert.equal(dispRes.data.ok, true);
    assert.equal(pick(dispRes.data.orderAndBill, 'pharmacy_status', 'pharmacyStatus'), 'dispensed');
  });

  it('3.5 Mixed prose with [PROTOCOL:DENGUE] preserves clinical notes and strips raw bracket token', async () => {
    const pipe = await runConsultPipeline(primaryClinic.id, {
      rxText: 'High grade fever for 3 days with retro-orbital ache. [PROTOCOL:DENGUE] Advise hydration.',
    });
    assert.match(pipe.rx.cleanNotes, /retro-orbital ache/i);
    assert.equal(pipe.rx.cleanNotes.includes('[PROTOCOL:DENGUE]'), false, 'Token should be stripped from cleanNotes');
  });
});

describe('F4 10-Sec Voice Reception & Returning Patient Match', () => {
  it('4.1 New patient Hinglish utterance creates patient, queued encounter, and token_number', async () => {
    const name = uniquePatientName('NewWalkIn');
    const phone = uniquePhone();
    const data = await registerPatient(
      primaryClinic.id,
      `${name}, 29 female, ${phone}, hi-IN, General Medicine, mild sore throat`
    );
    assert.equal(data.isReturning, false);
    assert.equal(data.patient.phone, phone);
    assert.equal(data.encounter.status, 'queued');
    assert.ok(Number(pick(data.encounter, 'token_number', 'tokenNumber')) >= 1);
  });

  it('4.2 Returning Ramesh Verma (9876543210) matches isReturning: true with Penicillin allergy', async () => {
    const data = await registerPatient(
      primaryClinic.id,
      'Ramesh Verma, 54 male, 9876543210, Hindi, General Medicine, follow up cough'
    );
    assert.equal(data.isReturning, true);
    assert.match(pick(data.patient, 'full_name', 'fullName'), /ramesh verma/i);
    const allergies = data.patient.allergies || [];
    assert.ok(allergies.some((a) => /penicillin/i.test(String(a))), `Expected Penicillin allergy, got ${JSON.stringify(allergies)}`);
  });

  it('4.3 Returning Ramesh Verma hydrates longitudinalSummary and Metformin history', async () => {
    const data = await registerPatient(
      primaryClinic.id,
      'Ramesh Verma, 54 male, 9876543210, hi-IN, General Medicine, checkup'
    );
    const meds = JSON.stringify(pick(data.patient, 'regular_meds', 'regularMeds') || []);
    const summary = JSON.stringify(data.longitudinalSummary || '');
    assert.ok(
      /metformin/i.test(meds) || /metformin|diabetes/i.test(summary),
      `Expected Metformin/Diabetes longitudinal context, got meds=${meds}, summary=${summary}`
    );
  });

  it('4.4 Returning Aarav Sharma (9876500001) returns age 4, weight 15 kg, and vaccination notes', async () => {
    const data = await registerPatient(
      primaryClinic.id,
      'Aarav Sharma, 4 male, 9876500001, hi-IN, Pediatrics, mild fever'
    );
    assert.equal(data.isReturning, true);
    assert.equal(Number(data.patient.age), 4);
    assert.equal(Number(pick(data.patient, 'weight_kg', 'weightKg')), 15);
    assert.match(String(pick(data.patient, 'vaccination_notes', 'vaccinationNotes') || ''), /dtp/i);
  });

  it('4.5 POST /api/reception appends ENCOUNTER_REGISTERED audit log', async () => {
    const name = uniquePatientName('AuditRec');
    const phone = uniquePhone();
    const data = await registerPatient(primaryClinic.id, `${name}, 41 male, ${phone}, en-IN, OPD, back pain`);
    const state = await getClinicState(primaryClinic.id);
    const found = state.auditLogs.find(
      (l) =>
        pick(l, 'action_type', 'actionType') === 'ENCOUNTER_REGISTERED' &&
        pick(l, 'entity_id', 'entityId') === data.encounter.id
    );
    assert.ok(found, 'Expected ENCOUNTER_REGISTERED audit entry for created encounter');
  });
});

describe('F5 Dual-Channel Trigger (Token QR & 2-Min Senior Callback)', () => {
  it('5.1 Default reception registration sets channel to qr_web', async () => {
    const data = await registerPatient(
      primaryClinic.id,
      `${uniquePatientName('QRUser')}, 33 female, ${uniquePhone()}, en-IN, OPD, headache`
    );
    assert.equal(data.encounter.channel, 'qr_web');
  });

  it('5.2 Reception registration with channel senior_callback persists senior_callback', async () => {
    const data = await registerPatient(
      primaryClinic.id,
      `${uniquePatientName('SeniorUser')}, 72 male, ${uniquePhone()}, hi-IN, OPD, knee pain`,
      { channel: 'senior_callback' }
    );
    assert.equal(data.encounter.channel, 'senior_callback');
  });

  it('5.3 GET /intake/<encounterId> renders HTTP 200 mobile intake HTML', async () => {
    const data = await registerPatient(
      primaryClinic.id,
      `${uniquePatientName('MobileQR')}, 27 female, ${uniquePhone()}, hi-IN, OPD, sore throat`
    );
    const raw = await fetchRaw(`/intake/${data.encounter.id}`);
    assert.equal(raw.status, 200);
    assert.match(raw.headers.get('content-type') || '', /text\/html/i);
    assert.doesNotMatch(raw.text, /__next_error__|application error/i);
  });

  it('5.4 Newly registered encounter appears on Live Queue Board in GET /api/state', async () => {
    const data = await registerPatient(
      primaryClinic.id,
      `${uniquePatientName('QueueBoard')}, 45 male, ${uniquePhone()}, en-IN, OPD, fatigue`
    );
    const state = await getClinicState(primaryClinic.id);
    const item = state.queue.find((q) => q.id === data.encounter.id);
    assert.ok(item, 'New encounter should appear on Live Queue Board');
  });

  it('5.5 Sequential registrations increment daily token_number monotonically', async () => {
    const r1 = await registerPatient(
      primaryClinic.id,
      `${uniquePatientName('Seq1')}, 30 male, ${uniquePhone()}, en-IN, OPD, cough`
    );
    const r2 = await registerPatient(
      primaryClinic.id,
      `${uniquePatientName('Seq2')}, 31 female, ${uniquePhone()}, en-IN, OPD, cold`
    );
    const t1 = Number(pick(r1.encounter, 'token_number', 'tokenNumber'));
    const t2 = Number(pick(r2.encounter, 'token_number', 'tokenNumber'));
    assert.ok(t2 > t1, `Expected monotonic token increase (${t2} > ${t1})`);
  });
});

describe('F6 7-Language Voice Intake, Longitudinal Context & No-Diagnosis Guardrail', () => {
  it('6.1 hi-IN intake with confirm: true sets intake_confirmed: true and updates status', async () => {
    const rec = await registerPatient(
      primaryClinic.id,
      `${uniquePatientName('HindiIntake')}, 40 male, ${uniquePhone()}, hi-IN, OPD, fever`
    );
    const res = await fetchJson('/api/intake', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: rec.encounter.id,
        language: 'hi-IN',
        transcript: 'Kal shaam se bukhar aur thakan hai, koi dawai abhi nahi li.',
        confirm: true,
      },
    });
    assert.equal(res.status, 200);
    assert.equal(res.data.ok, true);
    assert.equal(pick(res.data.encounter, 'intake_confirmed', 'intakeConfirmed'), true);
    assert.equal(res.data.encounter.status, 'intake_confirmed');
  });

  it('6.2 ta-IN Tamil intake persists language and transcript inside intake_json', async () => {
    const rec = await registerPatient(
      primaryClinic.id,
      `${uniquePatientName('TamilIntake')}, 35 female, ${uniquePhone()}, ta-IN, OPD, headache`
    );
    const transcript = 'Netru irundhu thalai vali matrum lesana kaichal ulladhu.';
    const res = await fetchJson('/api/intake', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: rec.encounter.id,
        language: 'ta-IN',
        transcript,
        confirm: true,
      },
    });
    assert.equal(res.status, 200);
    const intakeJson = pick(res.data.encounter, 'intake_json', 'intakeJson');
    assert.ok(intakeJson && JSON.stringify(intakeJson).includes('ta-IN'));
    assert.ok(JSON.stringify(intakeJson).includes('thalai vali'));
  });

  it('6.3 Returning Ramesh Verma intake preserves Metformin longitudinal adherence context', async () => {
    const rec = await registerPatient(
      primaryClinic.id,
      'Ramesh Verma, 54 male, 9876543210, hi-IN, OPD, routine check'
    );
    const res = await fetchJson('/api/intake', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: rec.encounter.id,
        language: 'hi-IN',
        transcript: 'Haan Metformin roz subah le raha hoon, aaj thoda chakkar aa raha hai.',
        confirm: true,
      },
    });
    assert.equal(res.status, 200);
    assert.match(JSON.stringify(res.data.encounter), /metformin/i);
  });

  it('6.4 Intake enforces No-Diagnosis Guardrail (zero prescription_json generated)', async () => {
    const rec = await registerPatient(
      primaryClinic.id,
      `${uniquePatientName('Guardrail')}, 28 male, ${uniquePhone()}, en-IN, OPD, cough`
    );
    const res = await fetchJson('/api/intake', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: rec.encounter.id,
        language: 'en-IN',
        transcript: 'Dry cough since 3 days, no fever.',
        confirm: true,
      },
    });
    assert.equal(res.status, 200);
    const rxJson = pick(res.data.encounter, 'prescription_json', 'prescriptionJson') || [];
    assert.equal(Array.isArray(rxJson) ? rxJson.length : 0, 0, 'Intake must never write prescription_json');
    if (res.data.guardrail) {
      assert.match(String(res.data.guardrail), /no.?diagnosis|context/i);
    }
  });

  it('6.5 POST /api/intake appends INTAKE_CONFIRMED audit log', async () => {
    const rec = await registerPatient(
      primaryClinic.id,
      `${uniquePatientName('IntakeAudit')}, 36 female, ${uniquePhone()}, mr-IN, OPD, sore throat`
    );
    await fetchJson('/api/intake', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: rec.encounter.id,
        language: 'mr-IN',
        transcript: 'Ghashat dukhat aahe don diwasapasun.',
        confirm: true,
      },
    });
    const state = await getClinicState(primaryClinic.id);
    const log = state.auditLogs.find(
      (l) =>
        pick(l, 'action_type', 'actionType') === 'INTAKE_CONFIRMED' &&
        pick(l, 'entity_id', 'entityId') === rec.encounter.id
    );
    assert.ok(log, 'Expected INTAKE_CONFIRMED audit log');
  });
});

describe('F7 Nurse Voice Vitals & Optional Google Health API v4', () => {
  it('7.1 Spoken vitals utterance parses BP, temp, pulse, SpO2, weight into vitals_json', async () => {
    const rec = await registerPatient(
      primaryClinic.id,
      `${uniquePatientName('SpokenVitals')}, 44 male, ${uniquePhone()}, en-IN, OPD, weakness`
    );
    const res = await fetchJson('/api/vitals', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: rec.encounter.id,
        utterance: 'BP 120 by 80, temp 98.6, pulse 76, SpO2 99, weight 68 kg',
      },
    });
    assert.equal(res.status, 200);
    assert.equal(res.data.ok, true);
    const v = res.data.vitals || pick(res.data.encounter, 'vitals_json', 'vitalsJson');
    assert.equal(v.bp_sys, 120);
    assert.equal(v.bp_dia, 80);
    assert.equal(v.spo2, 99);
    assert.equal(v.pulse, 76);
    assert.equal(v.weight_kg, 68);
  });

  it('7.2 Structured vitals object updates encounter status to vitals_done', async () => {
    const rec = await registerPatient(
      primaryClinic.id,
      `${uniquePatientName('StructVitals')}, 39 female, ${uniquePhone()}, en-IN, OPD, body ache`
    );
    const res = await fetchJson('/api/vitals', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: rec.encounter.id,
        vitals: { bp_sys: 118, bp_dia: 78, pulse: 74, spo2: 98, temp_f: 98.4, weight_kg: 59 },
      },
    });
    assert.equal(res.status, 200);
    assert.equal(res.data.encounter.status, 'vitals_done');
  });

  it('7.3 Unkeyed Google Health API v4 check returns KEY_NOT_SET and cites developers.google.com/health', async () => {
    const health = await fetchJson('/api/health');
    assert.equal(health.status, 200);
    const rec = await registerPatient(
      primaryClinic.id,
      `${uniquePatientName('HealthV4')}, 50 male, ${uniquePhone()}, en-IN, OPD, checkup`
    );
    const res = await fetchJson('/api/vitals', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: rec.encounter.id,
        vitals: { bp_sys: 122, bp_dia: 82, spo2: 98 },
      },
    });
    assert.equal(res.status, 200);
    assert.ok(res.data.googleHealth, 'Expected googleHealth status object in /api/vitals response');
    if (!health.data.googleHealthConfigured) {
      assert.equal(res.data.googleHealth.status, 'KEY_NOT_SET');
    } else {
      assert.ok(['CONNECTED', 'ACCOUNT_NOT_LINKED', 'KEY_NOT_SET'].includes(res.data.googleHealth.status));
    }
    assert.match(String(res.data.googleHealth.docsUrl || ''), /developers\.google\.com\/health/);
  });

  it('7.4 Vitals update persists and is visible in GET /api/state queue item', async () => {
    const rec = await registerPatient(
      primaryClinic.id,
      `${uniquePatientName('PersistVitals')}, 32 male, ${uniquePhone()}, en-IN, OPD, cough`
    );
    await fetchJson('/api/vitals', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: rec.encounter.id,
        vitals: { bp_sys: 124, bp_dia: 80, pulse: 82, spo2: 97 },
      },
    });
    const state = await getClinicState(primaryClinic.id);
    const enc = state.queue.find((q) => q.id === rec.encounter.id);
    assert.ok(enc);
    const v = pick(enc, 'vitals_json', 'vitalsJson');
    assert.equal(v.bp_sys, 124);
    assert.equal(v.spo2, 97);
  });

  it('7.5 POST /api/vitals appends VITALS_RECORDED audit log', async () => {
    const rec = await registerPatient(
      primaryClinic.id,
      `${uniquePatientName('VitalsAudit')}, 47 female, ${uniquePhone()}, en-IN, OPD, fatigue`
    );
    await fetchJson('/api/vitals', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: rec.encounter.id,
        vitals: { bp_sys: 120, bp_dia: 80, spo2: 99 },
      },
    });
    const state = await getClinicState(primaryClinic.id);
    const log = state.auditLogs.find(
      (l) =>
        pick(l, 'action_type', 'actionType') === 'VITALS_RECORDED' &&
        pick(l, 'entity_id', 'entityId') === rec.encounter.id
    );
    assert.ok(log, 'Expected VITALS_RECORDED audit log');
  });
});

describe('F8 Deterministic evaluateTriage Red-Flag Priority Classifier', () => {
  it('8.1 Routine mild cough with normal vitals classifies as normal', async () => {
    const pipe = await runConsultPipeline(primaryClinic.id, {
      complaint: 'mild dry cough since 2 days',
      vitals: { bp_sys: 118, bp_dia: 76, pulse: 74, spo2: 98, temp_f: 98.4 },
    });
    assert.equal(pick(pipe.vitals.encounter, 'triage_priority', 'triagePriority'), 'normal');
  });

  it('8.2 Elevated BP 155/94 classifies as urgent', async () => {
    const pipe = await runConsultPipeline(primaryClinic.id, {
      complaint: 'headache since morning',
      vitals: { bp_sys: 155, bp_dia: 94, pulse: 84, spo2: 97, temp_f: 98.6 },
    });
    assert.equal(pick(pipe.vitals.encounter, 'triage_priority', 'triagePriority'), 'urgent');
  });

  it('8.3 Complaint with chest tightness immediately classifies as red_flag', async () => {
    const rec = await registerPatient(
      primaryClinic.id,
      `${uniquePatientName('ChestRed')}, 56 male, ${uniquePhone()}, en-IN, Cardiology, chest tightness since 1 hour`
    );
    assert.equal(pick(rec.encounter, 'triage_priority', 'triagePriority'), 'red_flag');
  });

  it('8.4 SpO2 90 (< 92) escalates an initially normal encounter to red_flag', async () => {
    const rec = await registerPatient(
      primaryClinic.id,
      `${uniquePatientName('HypoxiaRed')}, 60 female, ${uniquePhone()}, en-IN, OPD, mild cough`
    );
    assert.equal(pick(rec.encounter, 'triage_priority', 'triagePriority'), 'normal');
    const vit = await fetchJson('/api/vitals', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: rec.encounter.id,
        vitals: { bp_sys: 126, bp_dia: 82, pulse: 96, spo2: 90, temp_f: 98.8 },
      },
    });
    assert.equal(vit.status, 200);
    assert.equal(pick(vit.data.encounter, 'triage_priority', 'triagePriority'), 'red_flag');
  });

  it('8.5 GET /api/state queue sorts red_flag encounters before urgent and normal', async () => {
    await runConsultPipeline(primaryClinic.id, {
      complaint: 'routine skin rash',
      vitals: { bp_sys: 118, bp_dia: 76, spo2: 99, temp_f: 98.4 },
    });
    await runConsultPipeline(primaryClinic.id, {
      complaint: 'high fever',
      vitals: { bp_sys: 152, bp_dia: 90, spo2: 97, temp_f: 101.4 },
    });
    const redPipe = await runConsultPipeline(primaryClinic.id, {
      complaint: 'chest tightness and breathlessness',
      vitals: { bp_sys: 162, bp_dia: 96, spo2: 89, temp_f: 99.0 },
    });
    const state = await getClinicState(primaryClinic.id);
    assertQueueSorted(state.queue);
    const firstNonRedIdx = state.queue.findIndex(
      (q) => pick(q, 'triage_priority', 'triagePriority') !== 'red_flag'
    );
    const redIdx = state.queue.findIndex((q) => q.id === redPipe.encounterId);
    assert.ok(redIdx >= 0, 'Red flag encounter must be in queue');
    if (firstNonRedIdx !== -1) {
      assert.ok(redIdx < firstNonRedIdx, 'Red flag encounter must appear before any non-red_flag encounter');
    }
  });
});

describe('F9 10-Second Pre-Consult Brief & Longitudinal Diff', () => {
  it('9.1 Ramesh Verma registration exposes prior completed history for longitudinal brief', async () => {
    const rec = await registerPatient(
      primaryClinic.id,
      'Ramesh Verma, 54 male, 9876543210, hi-IN, General Medicine, checkup'
    );
    assert.equal(rec.isReturning, true);
    assert.ok(rec.longitudinalSummary, 'Expected longitudinalSummary for returning patient');
  });

  it('9.2 Seeded Ramesh Verma prior visits include baseline BP 132/84 and SpO2 98', async () => {
    const searchRes = await fetchJson('/api/search', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, query: 'Ramesh Verma' },
    });
    assert.equal(searchRes.status, 200);
    const raw = JSON.stringify(searchRes.data);
    assert.ok(/132/.test(raw) && /84/.test(raw), 'Expected prior baseline BP 132/84 in Ramesh Verma history');
    assert.ok(/98/.test(raw), 'Expected prior baseline SpO2 98 in Ramesh Verma history');
  });

  it('9.3 Ramesh Verma state record exposes Penicillin allergy and Metformin regular meds', async () => {
    const state = await getClinicState(primaryClinic.id);
    const ramesh = state.patients.find((p) => p.phone === '9876543210');
    assert.ok(ramesh, 'Seeded Ramesh Verma must exist in Clinic 1 patients');
    assert.ok(JSON.stringify(ramesh.allergies).includes('Penicillin'));
    assert.ok(/metformin/i.test(JSON.stringify(pick(ramesh, 'regular_meds', 'regularMeds'))));
  });

  it('9.4 Aarav Sharma state record exposes DTP Booster vaccination notes', async () => {
    const state = await getClinicState(primaryClinic.id);
    const aarav = state.patients.find((p) => p.phone === '9876500001');
    assert.ok(aarav, 'Seeded Aarav Sharma must exist in Clinic 1 patients');
    assert.match(String(pick(aarav, 'vaccination_notes', 'vaccinationNotes') || ''), /dtp booster/i);
  });

  it('9.5 Recording new vitals on Ramesh Verma updates current encounter alongside prior history', async () => {
    const rec = await registerPatient(
      primaryClinic.id,
      'Ramesh Verma, 54 male, 9876543210, hi-IN, General Medicine, follow up'
    );
    const vit = await fetchJson('/api/vitals', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: rec.encounter.id,
        vitals: { bp_sys: 148, bp_dia: 92, spo2: 96, pulse: 86 },
      },
    });
    assert.equal(vit.status, 200);
    const state = await getClinicState(primaryClinic.id);
    const cur = state.queue.find((q) => q.id === rec.encounter.id);
    assert.equal(pick(cur, 'vitals_json', 'vitalsJson').bp_sys, 148);
  });
});

describe('F10 Hinglish Rx Dictation, Protocol Snippets & Command Mode', () => {
  it('10.1 Dictating "Dolo 650 1-0-1 for 3 days" parses rxList with Paracetamol', async () => {
    const pipe = await runConsultPipeline(primaryClinic.id, {
      rxText: 'Dolo 650 1-0-1 for 3 days',
    });
    assert.ok(pipe.rx.rxList.length >= 1);
    const dolo = pipe.rx.rxList.find((r) => /dolo/i.test(r.brand));
    assert.ok(dolo, 'Expected Dolo 650 in rxList');
    assert.match(dolo.salt, /paracetamol/i);
  });

  it('10.2 Dictating [PROTOCOL:DENGUE] populates dengue labs and fever Rx', async () => {
    const pipe = await runConsultPipeline(primaryClinic.id, {
      rxText: '[PROTOCOL:DENGUE]',
    });
    assert.ok(pipe.rx.labTests.some((t) => /ns1/i.test(String(t))));
    assert.ok(pipe.rx.rxList.some((r) => /dolo|paracetamol/i.test(`${r.brand} ${r.salt}`)));
  });

  it('10.3 Dictating [PROTOCOL:DIABETES] populates HbA1c lab and diabetes Rx', async () => {
    const pipe = await runConsultPipeline(primaryClinic.id, {
      rxText: '[PROTOCOL:DIABETES]',
    });
    assert.ok(pipe.rx.labTests.some((t) => /hba1c/i.test(String(t))));
    assert.ok(pipe.rx.rxList.some((r) => /glycomet|metformin/i.test(`${r.brand} ${r.salt}`)));
  });

  it('10.4 Command Mode commandEdit swaps Augmentin 625 to Azithral 500 cleanly', async () => {
    const rec = await registerPatient(
      primaryClinic.id,
      'Ramesh Verma, 54 male, 9876543210, hi-IN, General Medicine, throat infection'
    );
    const blockedRes = await fetchJson('/api/rx', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: rec.encounter.id,
        text: 'Augmentin 625 1-0-1 for 5 days',
      },
    });
    assert.equal(blockedRes.data.safety.blocked, true);

    const swappedRes = await fetchJson('/api/rx', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: rec.encounter.id,
        text: 'Augmentin 625 1-0-1 for 5 days',
        commandEdit: 'Swap antibiotic for penicillin allergy: Azithral 500 1-0-0 for 3 days',
      },
    });
    assert.equal(swappedRes.status, 200);
    assert.equal(swappedRes.data.safety.blocked, false);
    assert.ok(swappedRes.data.rxList.some((r) => /azithral/i.test(r.brand)));
  });

  it('10.5 POST /api/rx persists clinical_notes, prescription_json, and lab_tests_json in state', async () => {
    const pipe = await runConsultPipeline(primaryClinic.id, {
      rxText: 'Viral URI. Pantocid DSR 1-0-0 for 5 days. Order CBC.',
    });
    const state = await getClinicState(primaryClinic.id);
    const enc = state.queue.find((q) => q.id === pipe.encounterId);
    assert.ok(enc);
    assert.match(String(pick(enc, 'clinical_notes', 'clinicalNotes') || ''), /viral uri/i);
    assert.ok((pick(enc, 'prescription_json', 'prescriptionJson') || []).length >= 1);
    assert.ok((pick(enc, 'lab_tests_json', 'labTestsJson') || []).some((l) => /cbc/i.test(String(l))));
  });
});

describe('F11 Deterministic checkPrescriptionSafety & Override Audit', () => {
  it('11.1 Safe Rx Azithral 500 for Ramesh Verma returns safety.blocked === false', async () => {
    const rec = await registerPatient(
      primaryClinic.id,
      'Ramesh Verma, 54 male, 9876543210, hi-IN, OPD, sore throat'
    );
    const rxRes = await fetchJson('/api/rx', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: rec.encounter.id,
        text: 'Azithral 500 1-0-0 for 3 days',
      },
    });
    assert.equal(rxRes.status, 200);
    assert.equal(rxRes.data.safety.blocked, false);
  });

  it('11.2 Augmentin 625 for Penicillin-allergic Ramesh Verma triggers ALLERGY_CROSS_REACTIVITY', async () => {
    const rec = await registerPatient(
      primaryClinic.id,
      'Ramesh Verma, 54 male, 9876543210, hi-IN, OPD, fever'
    );
    const rxRes = await fetchJson('/api/rx', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: rec.encounter.id,
        text: 'Augmentin 625 1-0-1 for 5 days',
      },
    });
    assert.equal(rxRes.status, 200);
    assert.equal(rxRes.data.safety.blocked, true);
    assert.ok(rxRes.data.safety.warnings.some((w) => w.code === 'ALLERGY_CROSS_REACTIVITY'));
  });

  it('11.3 Dolo 650 + Ultracet triggers DUPLICATE_ACTIVE_SALT for Paracetamol', async () => {
    const pipe = await runConsultPipeline(primaryClinic.id, {
      rxText: 'Dolo 650 1-0-1 for 3 days and Ultracet 1-0-1 for 3 days',
    });
    assert.equal(pipe.rx.safety.blocked, true);
    assert.ok(pipe.rx.safety.warnings.some((w) => w.code === 'DUPLICATE_ACTIVE_SALT'));
  });

  it('11.4 Adult Dolo 650 for 4y/15kg Aarav Sharma triggers PEDIATRIC_DOSING_BOUND', async () => {
    const rec = await registerPatient(
      primaryClinic.id,
      'Aarav Sharma, 4 male, 9876500001, hi-IN, Pediatrics, fever'
    );
    const rxRes = await fetchJson('/api/rx', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: rec.encounter.id,
        text: 'Dolo 650 1-0-1 for 3 days',
      },
    });
    assert.equal(rxRes.status, 200);
    assert.equal(rxRes.data.safety.blocked, true);
    assert.ok(rxRes.data.safety.warnings.some((w) => w.code === 'PEDIATRIC_DOSING_BOUND'));
  });

  it('11.5 Explicit overrideReason logs SAFETY_OVERRIDE to auditLogs', async () => {
    const pipe = await runConsultPipeline(primaryClinic.id, {
      rxText: 'Dolo 650 1-0-1 for 3 days and Ultracet 0-0-1 for 2 days',
      overrideReason: 'Split dosing schedule clinically justified',
      finalize: true,
    });
    assert.equal(pipe.finalized.encounter.status, 'completed');
    const state = await getClinicState(primaryClinic.id);
    const overrideLog = state.auditLogs.find(
      (l) =>
        pick(l, 'action_type', 'actionType') === 'SAFETY_OVERRIDE' &&
        pick(l, 'entity_id', 'entityId') === pipe.encounterId
    );
    assert.ok(overrideLog, 'Expected SAFETY_OVERRIDE audit log');
  });
});

describe('F12 Idempotent 6-in-1 Finalize Pipeline', () => {
  it('12.1 POST /api/finalize marks encounter status completed', async () => {
    const pipe = await runConsultPipeline(primaryClinic.id, {
      rxText: 'Dolo 650 1-0-1 for 3 days',
      finalize: true,
    });
    assert.equal(pipe.finalized.encounter.status, 'completed');
  });

  it('12.2 Finalize creates orderAndBill with consult_fee, pharmacy_total, 5% gst_amount, grand_total', async () => {
    const pipe = await runConsultPipeline(primaryClinic.id, {
      rxText: 'Dolo 650 1-0-1 for 3 days',
      finalize: true,
    });
    const ob = pipe.finalized.orderAndBill;
    const consultFee = Number(pick(ob, 'consult_fee', 'consultFee'));
    const pharmTotal = Number(pick(ob, 'pharmacy_total', 'pharmacyTotal'));
    const gstAmount = Number(pick(ob, 'gst_amount', 'gstAmount'));
    const grandTotal = Number(pick(ob, 'grand_total', 'grandTotal'));
    assert.ok(consultFee > 0);
    assert.ok(pharmTotal > 0);
    assert.ok(Math.abs(gstAmount - Math.round(pharmTotal * 0.05 * 100) / 100) <= 0.05);
    assert.ok(Math.abs(grandTotal - (consultFee + pharmTotal + gstAmount)) <= 0.05);
  });

  it('12.3 Finalize generates dynamic upi://pay QR URI matching clinic upi_id', async () => {
    const pipe = await runConsultPipeline(primaryClinic.id, {
      rxText: 'Pantocid DSR 1-0-0 for 5 days',
      finalize: true,
    });
    const upi = String(pick(pipe.finalized.orderAndBill, 'upi_uri', 'upiUri') || '');
    assert.ok(upi.startsWith('upi://pay?'), `Expected upi://pay? URI, got "${upi}"`);
    assert.ok(upi.includes('pa=careclinic@upi') || upi.includes('pa=careclinic%40upi'));
    assert.ok(upi.includes('cu=INR'));
  });

  it('12.4 Finalize generates mother-tongue pill_guide_script and ~72h followup_due_at', async () => {
    const beforeMs = Date.now();
    const pipe = await runConsultPipeline(primaryClinic.id, {
      rxText: 'Dolo 650 1-0-1 for 3 days',
      finalize: true,
    });
    const script = String(
      pick(pipe.finalized.encounter, 'pill_guide_script', 'pillGuideScript') ||
        pipe.finalized.pillGuideScript ||
        ''
    );
    assert.ok(script.length > 15, 'Expected non-empty 30s mother-tongue pill_guide_script');
    const dueMs = new Date(pick(pipe.finalized.orderAndBill, 'followup_due_at', 'followupDueAt')).getTime();
    const diffHours = (dueMs - beforeMs) / 3600000;
    assert.ok(diffHours >= 70 && diffHours <= 74, `Expected ~72h follow-up, got ${diffHours}h`);
  });

  it('12.5 Finalize appends CONSULT_FINALIZED to auditLogs and returns auditHash', async () => {
    const pipe = await runConsultPipeline(primaryClinic.id, {
      rxText: 'Ecosprin 75 0-1-0 for 10 days',
      finalize: true,
    });
    assert.match(String(pipe.finalized.auditHash || ''), /^[0-9a-f]{64}$/i);
    const state = await getClinicState(primaryClinic.id);
    const log = state.auditLogs.find(
      (l) =>
        pick(l, 'action_type', 'actionType') === 'CONSULT_FINALIZED' &&
        pick(l, 'entity_id', 'entityId') === pipe.encounterId
    );
    assert.ok(log, 'Expected CONSULT_FINALIZED audit log');
  });
});

describe('F13 Pharmacy [ACTION:DISPENSE] Atomic Stock & Lab Updates', () => {
  it('13.1 POST /api/dispense target=pharmacy updates pharmacy_status to dispensed', async () => {
    const pipe = await runConsultPipeline(primaryClinic.id, {
      rxText: 'Dolo 650 1-0-1 for 3 days',
      finalize: true,
    });
    const res = await fetchJson('/api/dispense', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, orderId: pipe.finalized.orderAndBill.id, target: 'pharmacy' },
    });
    assert.equal(res.status, 200);
    assert.equal(pick(res.data.orderAndBill, 'pharmacy_status', 'pharmacyStatus'), 'dispensed');
  });

  it('13.2 Pharmacy dispense atomically decrements pharmacy_inventory.current_stock', async () => {
    const beforeState = await getClinicState(primaryClinic.id);
    const beforeDolo = Number(pick(findDrug(beforeState, /dolo 650/i), 'current_stock', 'currentStock'));
    const pipe = await runConsultPipeline(primaryClinic.id, {
      rxText: 'Dolo 650 1-0-1 for 3 days',
      finalize: true,
    });
    const res = await fetchJson('/api/dispense', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, orderId: pipe.finalized.orderAndBill.id, target: 'pharmacy' },
    });
    assert.equal(res.status, 200);
    const afterState = await getClinicState(primaryClinic.id);
    const afterDolo = Number(pick(findDrug(afterState, /dolo 650/i), 'current_stock', 'currentStock'));
    if (beforeDolo > 0) {
      assert.ok(afterDolo < beforeDolo, `Expected Dolo 650 stock to decrease (${beforeDolo} -> ${afterDolo})`);
    } else {
      assert.equal(afterDolo, 0, 'Dolo 650 stock must remain clamped at >= 0');
    }
  });

  it('13.3 Dispensing Azithral 500 populates lowStockAlerts when current_stock <= reorder_threshold', async () => {
    const beforeState = await getClinicState(primaryClinic.id);
    const az = findDrug(beforeState, /azithral 500/i);
    assert.ok(az, 'Seeded Azithral 500 must exist in Clinic 1 inventory');
    const beforeStock = Number(pick(az, 'current_stock', 'currentStock'));
    const threshold = Number(pick(az, 'reorder_threshold', 'reorderThreshold'));

    const pipe = await runConsultPipeline(primaryClinic.id, {
      rxText: 'Azithral 500 1-0-0 for 3 days',
      finalize: true,
    });
    const res = await fetchJson('/api/dispense', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, orderId: pipe.finalized.orderAndBill.id, target: 'pharmacy' },
    });
    assert.equal(res.status, 200);
    const afterState = await getClinicState(primaryClinic.id);
    const afterStock = Number(pick(findDrug(afterState, /azithral 500/i), 'current_stock', 'currentStock'));
    if (beforeStock > 0) {
      assert.ok(afterStock < beforeStock, `Expected Azithral stock decrement (${beforeStock} -> ${afterStock})`);
    }
    if (afterStock <= threshold) {
      assert.ok(
        Array.isArray(res.data.lowStockAlerts) &&
          res.data.lowStockAlerts.some((a) => /azithral/i.test(JSON.stringify(a))),
        `Expected Azithral 500 in lowStockAlerts when stock=${afterStock} <= ${threshold}`
      );
    }
  });

  it('13.4 POST /api/dispense target=lab updates lab_status lifecycle to completed', async () => {
    const pipe = await runConsultPipeline(primaryClinic.id, {
      rxText: '[PROTOCOL:DENGUE]',
      finalize: true,
    });
    const orderId = pipe.finalized.orderAndBill.id;
    const scRes = await fetchJson('/api/dispense', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, orderId, target: 'lab', labStatus: 'sample_collected' },
    });
    assert.equal(scRes.status, 200);
    assert.equal(pick(scRes.data.orderAndBill, 'lab_status', 'labStatus'), 'sample_collected');

    const compRes = await fetchJson('/api/dispense', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, orderId, target: 'lab', labStatus: 'completed' },
    });
    assert.equal(compRes.status, 200);
    assert.equal(pick(compRes.data.orderAndBill, 'lab_status', 'labStatus'), 'completed');
  });

  it('13.5 Pharmacy dispense and lab update append PHARMACY_DISPENSED and LAB_UPDATED audit logs', async () => {
    const pipe = await runConsultPipeline(primaryClinic.id, {
      rxText: 'Pantocid DSR 1-0-0 for 5 days. Order CBC.',
      finalize: true,
    });
    const orderId = pipe.finalized.orderAndBill.id;
    await fetchJson('/api/dispense', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, orderId, target: 'pharmacy' },
    });
    await fetchJson('/api/dispense', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, orderId, target: 'lab', labStatus: 'completed' },
    });
    const state = await getClinicState(primaryClinic.id);
    assert.ok(
      state.auditLogs.some(
        (l) =>
          pick(l, 'action_type', 'actionType') === 'PHARMACY_DISPENSED' &&
          [orderId, pipe.encounterId].includes(pick(l, 'entity_id', 'entityId'))
      )
    );
    assert.ok(
      state.auditLogs.some(
        (l) =>
          pick(l, 'action_type', 'actionType') === 'LAB_UPDATED' &&
          [orderId, pipe.encounterId].includes(pick(l, 'entity_id', 'entityId'))
      )
    );
  });
});

describe('F14 Global Voice EHR Search & SHA-256 Tamper-Evident Audit Chain', () => {
  it('14.1 POST /api/search for "Ramesh Verma blood sugar" returns matching longitudinal timeline', async () => {
    const res = await fetchJson('/api/search', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, query: "Show Ramesh Verma's last 3 blood sugar visits" },
    });
    assert.equal(res.status, 200);
    assert.equal(res.data.ok, true);
    assert.match(JSON.stringify(res.data), /ramesh verma/i);
  });

  it('14.2 POST /api/search appends EHR_SEARCHED to auditLogs', async () => {
    await fetchJson('/api/search', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, query: `Aarav Sharma ${RUN_TAG}` },
    });
    const state = await getClinicState(primaryClinic.id);
    assert.ok(
      state.auditLogs.some((l) => pick(l, 'action_type', 'actionType') === 'EHR_SEARCHED'),
      'Expected EHR_SEARCHED audit log'
    );
  });

  it('14.3 GET /api/state returns chainVerified === true', async () => {
    const state = await getClinicState(primaryClinic.id);
    assert.equal(state.chainVerified, true);
  });

  it('14.4 Consecutive auditLogs entries maintain valid SHA-256 prev_hash -> payload_hash linkage', async () => {
    const state = await getClinicState(primaryClinic.id);
    const ordered = assertAuditChainShape(state.auditLogs);
    assert.ok(ordered.length >= 2, 'Expected >= 2 linked audit entries');
  });

  it('14.5 GET /api/export returns HTTP 200 text/csv Daily OPD & GST Register', async () => {
    const csv = await fetchCsv(`/api/export?clinicId=${encodeURIComponent(primaryClinic.id)}`);
    assert.match(csv.rawText, /gst|grand_total|consult_fee|token/i);
  });
});

describe('F15 Admin Voice Automation Studio, ROI Scorecard & Nightly Briefing', () => {
  it('15.1 GET /api/state returns seeded automationRules and populated roiMetrics', async () => {
    const state = await getClinicState(primaryClinic.id);
    assert.ok(Array.isArray(state.automationRules) && state.automationRules.length >= 1);
    assert.ok(JSON.stringify(state.automationRules).includes('0 20 * * *'));
    assert.ok(state.roiMetrics && typeof state.roiMetrics === 'object');
  });

  it('15.2 POST /api/automation action=compile compiles Hinglish rule into JSON rule_dsl', async () => {
    const res = await fetchJson('/api/automation', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        action: 'compile',
        spokenRule: `Har subah 9 baje low stock alert bhejo ${RUN_TAG}`,
      },
    });
    assert.equal(res.status, 200);
    assert.equal(res.data.ok, true);
    assert.ok(res.data.rule?.id);
    const dsl = pick(res.data.rule, 'rule_dsl', 'ruleDsl');
    assert.ok(dsl && typeof dsl === 'object');
  });

  it('15.3 Newly compiled automation rule persists in GET /api/state automationRules', async () => {
    const tag = `PersistRule-${RUN_TAG}`;
    const res = await fetchJson('/api/automation', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        action: 'compile',
        spokenRule: `Har raat 8 baje pending bills reminder ${tag}`,
      },
    });
    assert.equal(res.status, 200);
    const state = await getClinicState(primaryClinic.id);
    assert.ok(
      state.automationRules.some((r) => r.id === res.data.rule.id),
      'Compiled rule must persist in state.automationRules'
    );
  });

  it('15.4 POST /api/automation action=command_edit updates existing rule DSL in place', async () => {
    const created = await fetchJson('/api/automation', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        action: 'compile',
        spokenRule: 'Har raat 8 baje unpaid bills summary bhejo',
      },
    });
    const edited = await fetchJson('/api/automation', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        action: 'command_edit',
        ruleId: created.data.rule.id,
        instruction: 'Change schedule to 9 PM daily',
      },
    });
    assert.equal(edited.status, 200);
    assert.equal(edited.data.rule.id, created.data.rule.id);
    assert.match(JSON.stringify(pick(edited.data.rule, 'rule_dsl', 'ruleDsl')), /21/);
  });

  it('15.5 POST /api/automation action=briefing generates spoken ops briefing script and metrics', async () => {
    const res = await fetchJson('/api/automation', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, action: 'briefing' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.data.ok, true);
    assert.equal(typeof res.data.script, 'string');
    assert.ok(res.data.script.length > 20, 'Expected substantial spoken briefing script');
    assert.ok(res.data.metrics && typeof res.data.metrics === 'object');
  });
});

describe('F16 Accessible Modern Web UI (SSR HTML & Asset Contracts)', () => {
  it('16.1 GET / returns HTTP 200 text/html immediately with zero login redirect', async () => {
    const raw = await fetchRaw('/');
    assert.equal(raw.status, 200);
    assert.equal(raw.headers.get('location'), null, 'Main page must not redirect to login');
    assert.match(raw.headers.get('content-type') || '', /text\/html/i);
  });

  it('16.2 GET / HTML includes Clinic Voice OS heading and 4 operational tab labels', async () => {
    const raw = await fetchRaw('/');
    assert.match(raw.text, /clinic voice os/i);
    assert.match(raw.text, /reception/i);
    assert.match(raw.text, /intake|nurse/i);
    assert.match(raw.text, /doctor/i);
    assert.match(raw.text, /dispatch|admin/i);
  });

  it('16.3 GET / HTML exposes guardrail/demo affordances and zero Next.js error markers', async () => {
    const raw = await fetchRaw('/');
    assert.doesNotMatch(raw.text, /__next_error__|application error: a server-side exception/i);
    assert.match(raw.text, /key not set|local hinglish|demo|guardrail/i);
  });

  it('16.4 GET /intake/<encounterId> renders HTTP 200 mobile intake page with guardrail text', async () => {
    const rec = await registerPatient(
      primaryClinic.id,
      `${uniquePatientName('SSRIntake')}, 42 female, ${uniquePhone()}, hi-IN, OPD, fever`
    );
    const raw = await fetchRaw(`/intake/${rec.encounter.id}`);
    assert.equal(raw.status, 200);
    assert.match(raw.text, /no diagnosis|context only|intake/i);
  });

  it('16.5 GET / references valid HTML structure and any linked stylesheet loads with HTTP 200', async () => {
    const raw = await fetchRaw('/');
    assert.match(raw.text, /<html[\s>]/i);
    assert.match(raw.text, /<body[\s>]/i);
    const cssMatch = raw.text.match(/href="([^"]+\.css[^"]*)"/i);
    if (cssMatch) {
      const asset = await fetchRaw(cssMatch[1]);
      assert.equal(asset.status, 200, `Linked stylesheet ${cssMatch[1]} failed with ${asset.status}`);
    }
  });
});

describe('F17 Clean-Room Zero-Key Readiness & Health Checks', () => {
  it('17.1 GET /api/health returns HTTP 200 { ok: true, dbConnected: true } without keys', async () => {
    const res = await fetchJson('/api/health');
    assert.equal(res.status, 200);
    assert.equal(res.data.ok, true);
    assert.equal(res.data.dbConnected, true);
  });

  it('17.2 GET /api/health reports boolean key flags and valid mode', async () => {
    const res = await fetchJson('/api/health');
    assert.equal(typeof res.data.geminiConfigured, 'boolean');
    assert.equal(typeof res.data.googleHealthConfigured, 'boolean');
    assert.equal(typeof res.data.firebaseConfigured, 'boolean');
    assert.ok(['gemini', 'local_fallback'].includes(res.data.mode));
  });

  it('17.3 POST /api/reception returns valid mode and keyNotice when unkeyed', async () => {
    const health = await fetchJson('/api/health');
    const data = await registerPatient(
      primaryClinic.id,
      `${uniquePatientName('ZeroKeyRec')}, 26 male, ${uniquePhone()}, hi-IN, OPD, headache`
    );
    assert.ok(['gemini', 'local_fallback'].includes(data.mode));
    if (!health.data.geminiConfigured) {
      assert.equal(data.mode, 'local_fallback');
      assert.ok(typeof data.keyNotice === 'string' && data.keyNotice.length > 0);
    }
  });

  it('17.4 POST /api/rx functions seamlessly without GEMINI_API_KEY', async () => {
    const health = await fetchJson('/api/health');
    const pipe = await runConsultPipeline(primaryClinic.id, {
      rxText: 'Dolo 650 1-0-1 for 3 days',
    });
    assert.ok(['gemini', 'local_fallback'].includes(pipe.rx.mode));
    if (!health.data.geminiConfigured) {
      assert.equal(pipe.rx.mode, 'local_fallback');
    }
  });

  it('17.5 POST /api/automation briefing succeeds cleanly without external AI keys', async () => {
    const res = await fetchJson('/api/automation', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, action: 'briefing' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.data.ok, true);
    assert.ok(res.data.script.length > 10);
  });
});

describe('F18 Wispr Flow MCP & Scratchpad/Transcript Bridge', () => {
  it('18.1 GET /api/health exposes wisprMcpConfigured, wisprMcpUrl, and allLanguagesSupported alongside F17 fields', async () => {
    const res = await fetchJson('/api/health');
    assert.equal(res.status, 200);
    assertHealthFlags(res.data);
  });

  it('18.2 GET /api/wispr returns HTTP 200 status and local_fallback sample items across action=status|scratchpad|meetings|upcoming', async () => {
    const health = await fetchJson('/api/health');
    assert.equal(health.status, 200);

    for (const action of ['status', 'scratchpad', 'meetings', 'upcoming']) {
      const data = await getWisprStatus(primaryClinic.id, action);
      assert.ok(data.mcpStatus && typeof data.mcpStatus === 'object', `Missing mcpStatus for action=${action}`);
      assert.ok(Array.isArray(data.items), `Expected items array for action=${action}`);
      assert.ok(['mcp', 'local_fallback'].includes(data.mode), `Unexpected mode for action=${action}: ${data.mode}`);
      if (!health.data.wisprMcpConfigured) {
        assert.equal(data.mcpStatus.status, 'KEY_NOT_SET');
        assert.equal(data.mcpStatus.connected, false);
        assert.equal(data.mode, 'local_fallback');
        if (action !== 'status') {
          assert.ok(data.items.length >= 1, `Expected >= 1 sample item for action=${action} in local_fallback`);
        }
      }
    }
  });

  it('18.3 POST /api/wispr ingests pasted rawText across targets (reception, intake, vitals, rx, search)', async () => {
    const payloads = [
      { target: 'reception', rawText: `${uniquePatientName('WisprRec')}, 38 male, ${uniquePhone()}, hi-IN, OPD, fever since 2 days` },
      { target: 'intake', rawText: 'Bukhar aur halka khansi 2 din se hai. Regular medicines le raha hoon.', language: 'hi-IN' },
      { target: 'vitals', rawText: 'BP 128/82, pulse 78, SpO2 98, temp 99.1' },
      { target: 'rx', rawText: 'Dolo 650 1-0-1 for 3 days. Hydrate well.' },
      { target: 'search', rawText: 'Ramesh Verma blood sugar' },
    ];

    for (const payload of payloads) {
      const res = await ingestWisprNote(primaryClinic.id, payload);
      assert.equal(res.status, 200, `POST /api/wispr target=${payload.target} failed: ${res.rawText}`);
      assert.equal(res.data?.ok, true);
      assert.ok(['mcp', 'local_fallback'].includes(res.data?.mode));
      const parsed = res.data?.parsed || res.data?.result || res.data;
      assert.ok(parsed && typeof parsed === 'object', `Expected parsed result for target=${payload.target}`);
      if (payload.target === 'rx') {
        assert.match(JSON.stringify(res.data), /Dolo 650|Paracetamol/i);
      }
    }
  });

  it('18.4 POST /api/wispr target=auto auto-detects target and parses Wispr Flow markdown note', async () => {
    const res = await ingestWisprNote(primaryClinic.id, {
      target: 'auto',
      rawText: '## Wispr Flow Note\nBP 134/86, pulse 84, SpO2 97, temp 99.1',
    });
    assert.equal(res.status, 200, `POST /api/wispr auto failed: ${res.rawText}`);
    assert.equal(res.data?.ok, true);
    const resolvedTarget = pick(res.data, 'resolvedTarget', 'resolved_target', 'target');
    assert.equal(typeof resolvedTarget, 'string');
    assert.ok(resolvedTarget.length > 0);
    assert.match(JSON.stringify(res.data), /134/);
    assert.match(JSON.stringify(res.data), /97/);
  });

  it('18.5 POST /api/wispr appends WISPR_NOTE_IMPORTED to audit_logs and keeps SHA-256 chainVerified === true', async () => {
    const res = await ingestWisprNote(primaryClinic.id, {
      target: 'rx',
      rawText: 'Wispr note: Telma 40 1-0-0 for 10 days',
    });
    assert.equal(res.status, 200, `POST /api/wispr rx failed: ${res.rawText}`);
    assert.equal(res.data?.ok, true);

    const state = await getClinicState(primaryClinic.id);
    assert.equal(state.chainVerified, true);
    assertAuditChainShape(state.auditLogs);
    assert.ok(
      state.auditLogs.some((l) => pick(l, 'action_type', 'actionType') === 'WISPR_NOTE_IMPORTED'),
      'Expected WISPR_NOTE_IMPORTED entry in auditLogs'
    );
  });
});

describe('F19 Universal All-Language Engine (Any BCP-47, Unicode & Localized Digits)', () => {
  it('19.1 Non-7 BCP-47 tags (te-IN, es-ES, ar-SA, kok-Deva-IN >10 chars) preserve exact canonical preferred_lang', async () => {
    const langs = ['te-IN', 'es-ES', 'ar-SA', 'kok-Deva-IN'];
    for (const lang of langs) {
      const pName = uniquePatientName('BCP47');
      const pPhone = uniquePhone();
      const rec = await registerPatient(
        primaryClinic.id,
        `${pName}, 35 female, ${pPhone}, ${lang}, General Medicine, mild fever`
      );
      assert.equal(
        extractPreferredLang(rec.patient),
        lang,
        `Expected preferred_lang=${lang}, got ${extractPreferredLang(rec.patient)}`
      );

      const state = await getClinicState(primaryClinic.id);
      const stored = state.patients.find((p) => p.id === rec.patient.id || p.phone === pPhone);
      assert.ok(stored, `Expected patient ${pPhone} in GET /api/state`);
      assert.equal(extractPreferredLang(stored), lang);
    }
  });

  it('19.2 Native Unicode red-flag scripts (Devanagari, Tamil, Arabic) trigger red_flag priority triage', async () => {
    const complaints = [
      { lang: 'hi-IN', complaint: 'सीने में दर्द और सांस फूलना' },
      { lang: 'ta-IN', complaint: 'நெஞ்சு வலி' },
      { lang: 'ar-SA', complaint: 'ألم في الصدر' },
    ];

    for (const item of complaints) {
      const rec = await registerPatient(
        primaryClinic.id,
        `${uniquePatientName('UniRed')}, 52 male, ${uniquePhone()}, ${item.lang}, General Medicine, ${item.complaint}`
      );
      assert.equal(
        pick(rec.encounter, 'triage_priority', 'triagePriority'),
        'red_flag',
        `Expected red_flag for native complaint "${item.complaint}"`
      );
      const reasons = pick(rec.encounter, 'triage_reasons', 'triageReasons') || [];
      assert.ok(Array.isArray(reasons) && reasons.length > 0, 'Expected non-empty triage_reasons');
    }
  });

  it('19.3 POST /api/search matches Unicode patient names and native-script symptoms without stripping non-ASCII', async () => {
    const unicodeName = uniqueUnicodePatientName('रमेश');
    const phone = uniquePhone();
    const rec = await registerPatient(
      primaryClinic.id,
      `${unicodeName}, 48 male, ${phone}, hi-IN, General Medicine, सीने में दर्द`
    );
    assert.ok(rec.patient?.id);

    const byName = await fetchJson('/api/search', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, query: unicodeName },
    });
    assert.equal(byName.status, 200);
    assert.equal(byName.data?.ok, true);
    assert.ok(JSON.stringify(byName.data).includes(RUN_TAG), 'Unicode patient name search should match RUN_TAG patient');

    const bySymptom = await fetchJson('/api/search', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, query: 'सीने में दर्द' },
    });
    assert.equal(bySymptom.status, 200);
    assert.equal(bySymptom.data?.ok, true);
    assert.ok(JSON.stringify(bySymptom.data).includes(RUN_TAG), 'Native Devanagari symptom search should match registered patient');
  });

  it('19.4 POST /api/finalize returns non-empty pill_guide_script for arbitrary BCP-47 tags (te-IN, es-ES, ar-SA, kok-Deva-IN)', async () => {
    const langs = ['te-IN', 'es-ES', 'ar-SA', 'kok-Deva-IN'];
    for (const lang of langs) {
      const pipe = await runConsultPipeline(primaryClinic.id, {
        language: lang,
        rxText: 'Dolo 650 1-0-1 for 3 days',
        finalize: true,
      });
      assert.equal(extractPreferredLang(pipe.reception.patient), lang);
      const guide = extractPillGuide(pipe.finalized);
      assert.ok(guide.length > 15, `Expected non-empty pill_guide_script for ${lang}, got "${guide}"`);
      assert.match(guide, /Dolo 650/i);
    }
  });

  it('19.5 Localized Devanagari and Arabic-Indic digits in POST /api/vitals parse safely into numeric vitals_json', async () => {
    const r1 = await registerPatient(
      primaryClinic.id,
      `${uniquePatientName('DevaDigits')}, 36 male, ${uniquePhone()}, hi-IN, OPD, fever`
    );
    const v1 = await fetchJson('/api/vitals', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: r1.encounter.id,
        utterance: 'BP १२८ by ८४, pulse ७६, SpO2 ९८, temp ९८.६',
      },
    });
    assert.equal(v1.status, 200);
    const vj1 = pick(v1.data.encounter, 'vitals_json', 'vitalsJson') || v1.data.vitals;
    assert.equal(vj1.bp_sys, 128);
    assert.equal(vj1.bp_dia, 84);
    assert.equal(vj1.pulse, 76);
    assert.equal(vj1.spo2, 98);
    assert.equal(vj1.temp_f, 98.6);

    const r2 = await registerPatient(
      primaryClinic.id,
      `${uniquePatientName('ArabDigits')}, 58 male, ${uniquePhone()}, ar-SA, OPD, breathlessness`
    );
    const v2 = await fetchJson('/api/vitals', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: r2.encounter.id,
        utterance: 'BP ١٣٦ by ٨٨, pulse ٨٢, SpO2 ٩١',
      },
    });
    assert.equal(v2.status, 200);
    const vj2 = pick(v2.data.encounter, 'vitals_json', 'vitalsJson') || v2.data.vitals;
    assert.equal(vj2.bp_sys, 136);
    assert.equal(vj2.bp_dia, 88);
    assert.equal(vj2.pulse, 82);
    assert.equal(vj2.spo2, 91);
    assert.equal(pick(v2.data.encounter, 'triage_priority', 'triagePriority'), 'red_flag');
  });
});

describe('F20 Multilingual Wispr Flow Pack & IME/RTL Omni-Bar Surfaces', () => {
  it('20.1 GET /wispr_pack/wispr_multilingual_cues.csv returns HTTP 200 valid CSV with required 4 columns', async () => {
    const csv = await fetchCsv('/wispr_pack/wispr_multilingual_cues.csv');
    assert.deepEqual(csv.headers, ['language_bcp47', 'spoken_cue', 'canonical_meaning', 'category']);
    assert.ok(csv.rows.length >= 4, `Expected >= 4 rows in wispr_multilingual_cues.csv, got ${csv.rows.length}`);
  });

  it('20.2 wispr_multilingual_cues.csv covers multiple Indian and global languages with valid UTF-8', async () => {
    const csv = await fetchCsv('/wispr_pack/wispr_multilingual_cues.csv');
    assert.equal(csv.rawText.includes('\uFFFD'), false, 'CSV must not contain UTF-8 replacement characters');
    const langs = new Set(csv.rows.map((r) => (r[0] || '').trim()).filter(Boolean));
    assert.ok(langs.size >= 4, `Expected >= 4 distinct BCP-47 languages, got ${langs.size}`);
    const hasIndian = [...langs].some((l) => /-IN$/i.test(l) || /^(hi|ta|kn|mr|bn|te|ml|gu|pa)-/i.test(l));
    const hasGlobal = [...langs].some((l) => /^(es|fr|de|ar|ja|zh|pt|ko|ru|sw)-/i.test(l));
    assert.ok(hasIndian, 'Expected Indian BCP-47 tags in wispr_multilingual_cues.csv');
    assert.ok(hasGlobal, 'Expected global BCP-47 tags in wispr_multilingual_cues.csv');
  });

  it('20.3 GET /wispr_pack/wispr_snippets.csv remains intact with exact 4 core protocol/action rows', async () => {
    const csv = await fetchCsv('/wispr_pack/wispr_snippets.csv');
    assert.equal(csv.rows.length, 4, 'wispr_snippets.csv must keep exact 4 data rows');
    assert.ok(csv.rawText.includes('[PROTOCOL:DENGUE]'));
    assert.ok(csv.rawText.includes('[PROTOCOL:DIABETES]'));
    assert.ok(csv.rawText.includes('[ACTION:FINALIZE]'));
    assert.ok(csv.rawText.includes('[ACTION:DISPENSE]'));
  });

  it('20.4 GET / SSR HTML surfaces Wispr Flow pack/bridge and multilingual/dir="auto" support without login wall', async () => {
    const raw = await fetchRaw('/');
    assert.equal(raw.status, 200);
    assert.equal(raw.headers.get('location'), null);
    assert.doesNotMatch(raw.text, /__next_error__|application error: a server-side exception/i);
    assert.match(raw.text, /wispr/i);
    assert.match(raw.text, /wispr_multilingual_cues|wispr_dictionary|wispr_snippets|language/i);
    assert.equal(raw.text.includes('\uFFFD'), false);
  });

  it('20.5 GET /intake/<id> for non-7 RTL/multilingual encounter renders clean SSR HTML with zero error markers', async () => {
    const rec = await registerPatient(
      primaryClinic.id,
      `${uniquePatientName('RtlQR')}, 44 male, ${uniquePhone()}, ar-SA, General Medicine, fever`
    );
    const raw = await fetchRaw(`/intake/${rec.encounter.id}`);
    assert.equal(raw.status, 200);
    assert.match(raw.headers.get('content-type') || '', /text\/html/i);
    assert.doesNotMatch(raw.text, /__next_error__|application error: a server-side exception/i);
    assert.match(raw.text, /no diagnosis|context|intake/i);
    assert.equal(raw.text.includes('\uFFFD'), false);
  });
});
