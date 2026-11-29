import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import {
  RUN_TAG,
  assertAuditChainShape,
  assertErrorEnvelope,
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

describe('Tier 4: Full Real-World Clinical E2E Journeys (12 Scenarios)', () => {
  it('Scenario 1: Ramesh Verma Red-Flag Cardiac/Respiratory Crisis & Penicillin Swap (Stages 1->5)', async () => {
    const beforeState = await getClinicState(primaryClinic.id);
    const azBefore = findDrug(beforeState, /azithral 500/i);
    assert.ok(azBefore, 'Seeded Azithral 500 must exist in Clinic 1 inventory');
    const stockBefore = Number(pick(azBefore, 'current_stock', 'currentStock'));
    const threshold = Number(pick(azBefore, 'reorder_threshold', 'reorderThreshold'));

    // 1. Returning registration
    const rec = await registerPatient(
      primaryClinic.id,
      'Ramesh Verma, 54 male, 9876543210, Hindi, General Medicine, chest tightness since morning'
    );
    assert.equal(rec.isReturning, true);
    assert.ok(rec.patient.allergies.some((a) => /penicillin/i.test(String(a))));
    assert.equal(pick(rec.encounter, 'triage_priority', 'triagePriority'), 'red_flag');

    // 2. Mobile QR intake in hi-IN
    const intake = await fetchJson('/api/intake', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: rec.encounter.id,
        language: 'hi-IN',
        transcript: 'Subah se seene mein jakdan aur saans phool rahi hai. Metformin le raha hoon.',
        confirm: true,
      },
    });
    assert.equal(intake.status, 200);
    assert.equal(pick(intake.data.encounter, 'intake_confirmed', 'intakeConfirmed'), true);

    // 3. Nurse vitals (SpO2 90, BP 150/94)
    const vitals = await fetchJson('/api/vitals', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: rec.encounter.id,
        utterance: 'BP 150 by 94, temp 99.2, pulse 94, SpO2 90, weight 74 kg',
      },
    });
    assert.equal(vitals.status, 200);
    assert.equal(pick(vitals.data.encounter, 'triage_priority', 'triagePriority'), 'red_flag');

    // 4. Queue priority invariant
    const midState = await getClinicState(primaryClinic.id);
    assertQueueSorted(midState.queue);
    const firstNonRed = midState.queue.findIndex(
      (q) => pick(q, 'triage_priority', 'triagePriority') !== 'red_flag'
    );
    const myIdx = midState.queue.findIndex((q) => q.id === rec.encounter.id);
    assert.ok(myIdx >= 0);
    if (firstNonRed !== -1) assert.ok(myIdx < firstNonRed);

    // 5. Augmentin 625 blocked by Penicillin cross-reactivity -> 409 finalize
    const unsafeRx = await fetchJson('/api/rx', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: rec.encounter.id,
        text: 'Augmentin 625 1-0-1 for 5 days. Order 12-Lead ECG.',
      },
    });
    assert.equal(unsafeRx.status, 200);
    assert.equal(unsafeRx.data.safety.blocked, true);
    assert.ok(unsafeRx.data.safety.warnings.some((w) => w.code === 'ALLERGY_CROSS_REACTIVITY'));

    const blockedFinalize = await fetchJson('/api/finalize', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, encounterId: rec.encounter.id },
    });
    assertErrorEnvelope(blockedFinalize, [409]);

    // 6. Command Mode swap to Azithral 500 + 12-Lead ECG
    const safeRx = await fetchJson('/api/rx', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: rec.encounter.id,
        text: 'Augmentin 625 1-0-1 for 5 days. Order 12-Lead ECG.',
        commandEdit: 'Swap antibiotic for penicillin allergy: Azithral 500 1-0-0 for 3 days and keep 12-Lead ECG',
      },
    });
    assert.equal(safeRx.status, 200);
    assert.equal(safeRx.data.safety.blocked, false);

    // 7. 6-in-1 Finalize
    const fin = await fetchJson('/api/finalize', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, encounterId: rec.encounter.id },
    });
    assert.equal(fin.status, 200);
    assert.equal(fin.data.encounter.status, 'completed');
    const orderId = fin.data.orderAndBill.id;
    assert.ok(String(pick(fin.data.orderAndBill, 'upi_uri', 'upiUri')).startsWith('upi://pay?'));
    assert.ok(String(pick(fin.data.encounter, 'pill_guide_script', 'pillGuideScript') || fin.data.pillGuideScript || '').length > 10);

    // 8. Pharmacy dispense & Lab complete
    const pharm = await fetchJson('/api/dispense', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, orderId, target: 'pharmacy' },
    });
    assert.equal(pharm.status, 200);
    const lab = await fetchJson('/api/dispense', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, orderId, target: 'lab', labStatus: 'completed' },
    });
    assert.equal(lab.status, 200);

    const afterState = await getClinicState(primaryClinic.id);
    const stockAfter = Number(pick(findDrug(afterState, /azithral 500/i), 'current_stock', 'currentStock'));
    if (stockBefore > 0) assert.ok(stockAfter < stockBefore);
    if (stockAfter <= threshold) {
      assert.ok(pharm.data.lowStockAlerts.some((a) => /azithral/i.test(JSON.stringify(a))));
    }

    // 9. OPD CSV export & audit chain
    const csv = await fetchCsv(`/api/export?clinicId=${encodeURIComponent(primaryClinic.id)}`);
    assert.match(csv.rawText, /ramesh verma/i);
    assert.equal(afterState.chainVerified, true);
    assertAuditChainShape(afterState.auditLogs);
  });

  it('Scenario 2: Aarav Sharma Pediatric Dosing Guardrail & Vaccination Tracking', async () => {
    const rec = await registerPatient(
      primaryClinic.id,
      'Aarav Sharma, 4 male, 9876500001, hi-IN, Pediatrics, fever and ear pain'
    );
    assert.equal(rec.isReturning, true);
    assert.equal(Number(rec.patient.age), 4);
    assert.equal(Number(pick(rec.patient, 'weight_kg', 'weightKg')), 15);
    assert.match(String(pick(rec.patient, 'vaccination_notes', 'vaccinationNotes') || ''), /dtp booster/i);

    await fetchJson('/api/intake', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: rec.encounter.id,
        language: 'hi-IN',
        transcript: 'Kal raat se halka bukhar hai aur kaan mein dard bata raha hai.',
        confirm: true,
      },
    });

    const vit = await fetchJson('/api/vitals', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: rec.encounter.id,
        vitals: { temp_f: 101.2, pulse: 104, spo2: 98, weight_kg: 15 },
      },
    });
    assert.equal(vit.status, 200);
    assert.equal(pick(vit.data.encounter, 'triage_priority', 'triagePriority'), 'urgent');

    const unsafePed = await fetchJson('/api/rx', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, encounterId: rec.encounter.id, text: 'Dolo 650 1-0-1 for 3 days' },
    });
    assert.equal(unsafePed.data.safety.blocked, true);
    assert.ok(unsafePed.data.safety.warnings.some((w) => w.code === 'PEDIATRIC_DOSING_BOUND'));

    const safePed = await fetchJson('/api/rx', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: rec.encounter.id,
        text: 'Dolo 650 1-0-1 for 3 days',
        commandEdit: 'Use pediatric safe syrup: Calpol Pediatric Syrup 180mg 1-0-1 for 3 days',
      },
    });
    assert.equal(safePed.status, 200);
    assert.equal(safePed.data.safety.blocked, false);

    const fin = await fetchJson('/api/finalize', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, encounterId: rec.encounter.id },
    });
    assert.equal(fin.status, 200);
    const state = await getClinicState(primaryClinic.id);
    assert.equal(state.chainVerified, true);
  });

  it('Scenario 3: Duplicate Active Salt Overdose (Dolo 650 + Ultracet) & Explicit Override Audit', async () => {
    const rec = await registerPatient(
      primaryClinic.id,
      `${uniquePatientName('DupSaltJourney')}, 43 male, ${uniquePhone()}, en-IN, Orthopedics, severe knee pain`
    );
    await fetchJson('/api/intake', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: rec.encounter.id,
        language: 'en-IN',
        transcript: 'Severe post-traumatic knee pain since yesterday.',
        confirm: true,
      },
    });
    await fetchJson('/api/vitals', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: rec.encounter.id,
        vitals: { bp_sys: 128, bp_dia: 82, pulse: 80, spo2: 99, temp_f: 98.4 },
      },
    });

    const rx = await fetchJson('/api/rx', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: rec.encounter.id,
        text: 'Dolo 650 1-0-1 for 3 days and Ultracet 0-0-1 for 3 days',
      },
    });
    assert.equal(rx.data.safety.blocked, true);
    assert.ok(rx.data.safety.warnings.some((w) => w.code === 'DUPLICATE_ACTIVE_SALT'));

    const blockedFin = await fetchJson('/api/finalize', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, encounterId: rec.encounter.id },
    });
    assertErrorEnvelope(blockedFin, [409]);

    const overrideFin = await fetchJson('/api/finalize', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: rec.encounter.id,
        overrideReason: 'Total daily paracetamol kept under 2g; patient counseled',
      },
    });
    assert.equal(overrideFin.status, 200);

    const state = await getClinicState(primaryClinic.id);
    assert.ok(
      state.auditLogs.some(
        (l) =>
          pick(l, 'action_type', 'actionType') === 'SAFETY_OVERRIDE' &&
          pick(l, 'entity_id', 'entityId') === rec.encounter.id
      )
    );
    assert.equal(state.chainVerified, true);
  });

  it('Scenario 4: Protocol Expansion ([PROTOCOL:DENGUE] & [PROTOCOL:DIABETES]) + Multi-Patient Queue Ordering', async () => {
    const pNorm = await registerPatient(
      primaryClinic.id,
      `${uniquePatientName('QNorm')}, 48 male, ${uniquePhone()}, en-IN, OPD, diabetes review`
    );
    const pRed = await registerPatient(
      primaryClinic.id,
      `${uniquePatientName('QRed')}, 1 female, ${uniquePhone()}, hi-IN, Pediatrics, high fever`
    );
    const pUrg = await registerPatient(
      primaryClinic.id,
      `${uniquePatientName('QUrg')}, 32 male, ${uniquePhone()}, en-IN, OPD, fever with body ache`
    );

    await fetchJson('/api/vitals', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, encounterId: pNorm.encounter.id, vitals: { bp_sys: 124, bp_dia: 80, spo2: 98, temp_f: 98.4 } },
    });
    await fetchJson('/api/vitals', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, encounterId: pRed.encounter.id, vitals: { temp_f: 103, spo2: 96 } },
    });
    await fetchJson('/api/vitals', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, encounterId: pUrg.encounter.id, vitals: { bp_sys: 155, bp_dia: 92, spo2: 97, temp_f: 100.4 } },
    });

    const state = await getClinicState(primaryClinic.id);
    assertQueueSorted(state.queue);
    const iRed = state.queue.findIndex((q) => q.id === pRed.encounter.id);
    const iUrg = state.queue.findIndex((q) => q.id === pUrg.encounter.id);
    const iNorm = state.queue.findIndex((q) => q.id === pNorm.encounter.id);
    assert.ok(iRed >= 0 && iUrg >= 0 && iNorm >= 0);
    assert.ok(iRed < iUrg && iUrg < iNorm, `Expected red(${iRed}) < urgent(${iUrg}) < normal(${iNorm})`);

    const rxNorm = await fetchJson('/api/rx', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, encounterId: pNorm.encounter.id, text: '[PROTOCOL:DIABETES]' },
    });
    assert.ok(rxNorm.data.labTests.some((l) => /hba1c/i.test(String(l))));

    const rxUrg = await fetchJson('/api/rx', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, encounterId: pUrg.encounter.id, text: '[PROTOCOL:DENGUE]' },
    });
    assert.ok(rxUrg.data.labTests.some((l) => /ns1/i.test(String(l))));

    const rxRed = await fetchJson('/api/rx', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, encounterId: pRed.encounter.id, text: 'Calpol Pediatric Syrup 120mg 1-0-1 for 3 days' },
    });
    assert.equal(rxRed.status, 200);

    for (const id of [pNorm.encounter.id, pUrg.encounter.id, pRed.encounter.id]) {
      const fin = await fetchJson('/api/finalize', {
        method: 'POST',
        body: { clinicId: primaryClinic.id, encounterId: id },
      });
      assert.equal(fin.status, 200);
    }
  });

  it('Scenario 5: Channel B Senior Callback + Tamil (ta-IN) Intake + Mobile /intake/[id]', async () => {
    const rec = await registerPatient(
      primaryClinic.id,
      `${uniquePatientName('SeniorTamil')}, 70 male, ${uniquePhone()}, ta-IN, General Medicine, blood pressure check`,
      { channel: 'senior_callback' }
    );
    assert.equal(rec.encounter.channel, 'senior_callback');

    const mobileHtml = await fetchRaw(`/intake/${rec.encounter.id}`);
    assert.equal(mobileHtml.status, 200);
    assert.match(mobileHtml.headers.get('content-type') || '', /text\/html/i);

    const intake = await fetchJson('/api/intake', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: rec.encounter.id,
        language: 'ta-IN',
        transcript: 'Kaalaiyil lesana thalai suttral irundhadhu.',
        confirm: true,
      },
    });
    assert.equal(intake.status, 200);
    assert.equal(pick(intake.data.encounter, 'intake_confirmed', 'intakeConfirmed'), true);

    await fetchJson('/api/vitals', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, encounterId: rec.encounter.id, vitals: { bp_sys: 138, bp_dia: 86, spo2: 98 } },
    });
    await fetchJson('/api/rx', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, encounterId: rec.encounter.id, text: 'Telma 40 1-0-0 for 15 days' },
    });
    const fin = await fetchJson('/api/finalize', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, encounterId: rec.encounter.id },
    });
    assert.equal(fin.status, 200);
    assert.ok(Number(pick(fin.data.orderAndBill, 'grand_total', 'grandTotal')) > 0);
    assert.ok(String(pick(fin.data.encounter, 'pill_guide_script', 'pillGuideScript') || fin.data.pillGuideScript || '').length > 10);
  });

  it('Scenario 6: Idempotent 6-in-1 Finalize & Double-Dispense Stock Protection', async () => {
    const beforeState = await getClinicState(primaryClinic.id);
    const beforeEcosprin = Number(pick(findDrug(beforeState, /ecosprin 75/i), 'current_stock', 'currentStock'));

    const rec = await registerPatient(
      primaryClinic.id,
      `${uniquePatientName('IdemFlow')}, 28 female, ${uniquePhone()}, en-IN, OPD, mild prophylaxis review`
    );
    await fetchJson('/api/rx', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, encounterId: rec.encounter.id, text: 'Ecosprin 75 0-1-0 for 5 days' },
    });

    const fin1 = await fetchJson('/api/finalize', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, encounterId: rec.encounter.id },
    });
    const fin2 = await fetchJson('/api/finalize', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, encounterId: rec.encounter.id },
    });
    assert.equal(fin1.status, 200);
    assert.equal(fin2.status, 200);
    assert.equal(fin2.data.orderAndBill.id, fin1.data.orderAndBill.id);
    assert.equal(
      pick(fin2.data.orderAndBill, 'grand_total', 'grandTotal'),
      pick(fin1.data.orderAndBill, 'grand_total', 'grandTotal')
    );

    const orderId = fin1.data.orderAndBill.id;
    const d1 = await fetchJson('/api/dispense', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, orderId, target: 'pharmacy' },
    });
    assert.equal(d1.status, 200);
    const midState = await getClinicState(primaryClinic.id);
    const midEcosprin = Number(pick(findDrug(midState, /ecosprin 75/i), 'current_stock', 'currentStock'));
    if (beforeEcosprin > 0) {
      assert.ok(midEcosprin < beforeEcosprin, `Expected Ecosprin 75 stock to decrease (${beforeEcosprin} -> ${midEcosprin})`);
    } else {
      assert.equal(midEcosprin, 0, 'Ecosprin 75 stock must remain clamped at >= 0');
    }

    const d2 = await fetchJson('/api/dispense', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, orderId, target: 'pharmacy' },
    });
    assertErrorEnvelope(d2, [409]);
    const afterState = await getClinicState(primaryClinic.id);
    const afterEcosprin = Number(pick(findDrug(afterState, /ecosprin 75/i), 'current_stock', 'currentStock'));
    assert.equal(afterEcosprin, midEcosprin);
  });

  it('Scenario 7: Multi-Tenant Clinic Isolation & RLS (CareClinic vs City Pediatric)', async () => {
    const pName = uniquePatientName('PedsClinic2');
    const pPhone = uniquePhone();
    const rec = await registerPatient(
      secondaryClinic.id,
      `${pName}, 5 female, ${pPhone}, en-IN, Pediatrics, mild cold`
    );
    await fetchJson('/api/intake', {
      method: 'POST',
      body: {
        clinicId: secondaryClinic.id,
        encounterId: rec.encounter.id,
        language: 'en-IN',
        transcript: 'Runny nose since yesterday.',
        confirm: true,
      },
    });
    await fetchJson('/api/vitals', {
      method: 'POST',
      body: { clinicId: secondaryClinic.id, encounterId: rec.encounter.id, vitals: { temp_f: 99.1, spo2: 99, weight_kg: 18 } },
    });
    await fetchJson('/api/rx', {
      method: 'POST',
      body: { clinicId: secondaryClinic.id, encounterId: rec.encounter.id, text: 'Calpol Pediatric Syrup 180mg 1-0-1 for 3 days' },
    });
    const fin = await fetchJson('/api/finalize', {
      method: 'POST',
      body: { clinicId: secondaryClinic.id, encounterId: rec.encounter.id },
    });
    assert.equal(fin.status, 200);
    const c2Upi = pick(secondaryClinic, 'upi_id', 'upiId');
    const orderUpi = String(pick(fin.data.orderAndBill, 'upi_uri', 'upiUri'));
    assert.ok(orderUpi.includes(encodeURIComponent(c2Upi)) || orderUpi.includes(c2Upi), `Expected Clinic 2 UPI ${c2Upi} in ${orderUpi}`);

    const [s1, s2, search1, search2, csv1, csv2] = await Promise.all([
      getClinicState(primaryClinic.id),
      getClinicState(secondaryClinic.id),
      fetchJson('/api/search', { method: 'POST', body: { clinicId: primaryClinic.id, query: pName } }),
      fetchJson('/api/search', { method: 'POST', body: { clinicId: secondaryClinic.id, query: pName } }),
      fetchCsv(`/api/export?clinicId=${encodeURIComponent(primaryClinic.id)}`),
      fetchCsv(`/api/export?clinicId=${encodeURIComponent(secondaryClinic.id)}`),
    ]);

    assert.ok(s2.patients.some((p) => p.phone === pPhone));
    assert.equal(s1.patients.some((p) => p.phone === pPhone), false);
    assert.ok(JSON.stringify(search2.data).includes(pName));
    assert.equal(JSON.stringify(search1.data).includes(pPhone), false);
    assert.ok(csv2.rawText.includes(pName) || csv2.rawText.includes(rec.encounter.id));
    assert.equal(csv1.rawText.includes(pName), false);
  });

  it('Scenario 8: Admin Voice Automation Studio, Command Mode Edit, Nightly Briefing & ROI', async () => {
    const compile = await fetchJson('/api/automation', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        action: 'compile',
        spokenRule: `Har raat 8 baje pending lab reports aur low stock summary bhejo ${RUN_TAG}`,
      },
    });
    assert.equal(compile.status, 200);
    const ruleId = compile.data.rule.id;

    const stateMid = await getClinicState(primaryClinic.id);
    assert.ok(stateMid.automationRules.some((r) => r.id === ruleId));

    const edit = await fetchJson('/api/automation', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        action: 'command_edit',
        ruleId,
        instruction: 'Update schedule to 9 PM daily',
      },
    });
    assert.equal(edit.status, 200);
    assert.match(JSON.stringify(pick(edit.data.rule, 'rule_dsl', 'ruleDsl')), /21/);

    const briefing = await fetchJson('/api/automation', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, action: 'briefing' },
    });
    assert.equal(briefing.status, 200);
    assert.ok(briefing.data.script.length > 20);
    assert.ok(briefing.data.metrics && typeof briefing.data.metrics === 'object');
    assert.ok(stateMid.roiMetrics && typeof stateMid.roiMetrics === 'object');
  });

  it('Scenario 9: Clean-Room Zero-Key Readiness, Wispr CSV Pack, EHR Search & Audit Chain Integrity', async () => {
    const [home, health, dictCsv, snipCsv, search] = await Promise.all([
      fetchRaw('/'),
      fetchJson('/api/health'),
      fetchCsv('/wispr_pack/wispr_dictionary.csv'),
      fetchCsv('/wispr_pack/wispr_snippets.csv'),
      fetchJson('/api/search', {
        method: 'POST',
        body: { clinicId: primaryClinic.id, query: 'Ramesh Verma blood sugar' },
      }),
    ]);

    assert.equal(home.status, 200);
    assert.doesNotMatch(home.text, /__next_error__/i);
    assert.equal(health.status, 200);
    assert.equal(health.data.ok, true);
    assert.equal(health.data.dbConnected, true);
    assert.ok(dictCsv.rawText.includes('Augmentin 625'));
    assert.ok(snipCsv.rawText.includes('[PROTOCOL:DENGUE]'));
    assert.equal(search.status, 200);
    assert.match(JSON.stringify(search.data), /ramesh verma/i);

    const state = await getClinicState(primaryClinic.id);
    assert.equal(state.chainVerified, true);
    assertAuditChainShape(state.auditLogs);
  });

  it('Scenario 10: Wispr Flow Scratchpad-to-Consult Journey in Konkani (kok-Deva-IN) with Localized Digits & Dispense (F18 x F19)', async () => {
    const health = await fetchJson('/api/health');
    assert.equal(health.status, 200);
    assertHealthFlags(health.data);

    const wisprScratch = await getWisprStatus(primaryClinic.id, 'scratchpad');
    if (!health.data.wisprMcpConfigured) {
      assert.equal(wisprScratch.mcpStatus.status, 'KEY_NOT_SET');
      assert.ok(wisprScratch.items.length >= 1);
    }

    const beforeState = await getClinicState(primaryClinic.id);
    const doloBefore = Number(pick(findDrug(beforeState, /dolo 650/i), 'current_stock', 'currentStock'));

    const pName = uniquePatientName('KonkaniWispr');
    const pPhone = uniquePhone();
    const wisprNoteText = `${pName}, 46 female, ${pPhone}, kok-Deva-IN, General Medicine, fever since 2 days`;
    const wisprImport = await ingestWisprNote(primaryClinic.id, {
      target: 'reception',
      rawText: `## Wispr Flow Scratchpad Note\n${wisprNoteText}`,
    });
    assert.equal(wisprImport.status, 200);
    assert.equal(wisprImport.data?.ok, true);

    const rec = await registerPatient(primaryClinic.id, wisprNoteText);
    assert.equal(extractPreferredLang(rec.patient), 'kok-Deva-IN');

    const intake = await fetchJson('/api/intake', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: rec.encounter.id,
        language: 'kok-Deva-IN',
        transcript: 'Patient confirms fever and mild body ache since 2 days.',
        confirm: true,
      },
    });
    assert.equal(intake.status, 200);
    assert.equal(pick(intake.data.encounter, 'intake_confirmed', 'intakeConfirmed'), true);

    const vitals = await fetchJson('/api/vitals', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: rec.encounter.id,
        utterance: 'BP १२६ by ८२, pulse ७८, SpO2 ९८, temp ९९.४',
      },
    });
    assert.equal(vitals.status, 200);
    const vj = pick(vitals.data.encounter, 'vitals_json', 'vitalsJson') || vitals.data.vitals;
    assert.equal(vj.bp_sys, 126);
    assert.equal(vj.bp_dia, 82);
    assert.equal(vj.pulse, 78);
    assert.equal(vj.spo2, 98);

    const rx = await fetchJson('/api/rx', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: rec.encounter.id,
        text: 'Dolo 650 1-0-1 for 3 days',
      },
    });
    assert.equal(rx.status, 200);
    assert.equal(rx.data.safety.blocked, false);

    const fin = await fetchJson('/api/finalize', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, encounterId: rec.encounter.id },
    });
    assert.equal(fin.status, 200);
    assert.ok(extractPillGuide(fin.data).length > 10);

    const disp = await fetchJson('/api/dispense', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, orderId: fin.data.orderAndBill.id, target: 'pharmacy' },
    });
    assert.equal(disp.status, 200);
    assert.equal(pick(disp.data.orderAndBill, 'pharmacy_status', 'pharmacyStatus'), 'dispensed');

    const afterState = await getClinicState(primaryClinic.id);
    const storedPatient = afterState.patients.find((p) => p.id === rec.patient.id);
    assert.equal(extractPreferredLang(storedPatient), 'kok-Deva-IN');
    const doloAfter = Number(pick(findDrug(afterState, /dolo 650/i), 'current_stock', 'currentStock'));
    if (doloBefore > 0) {
      assert.ok(doloAfter < doloBefore, `Expected Dolo 650 stock decrement (${doloBefore} -> ${doloAfter})`);
    } else {
      assert.equal(doloAfter, 0);
    }

    const actionTypes = new Set(afterState.auditLogs.map((l) => pick(l, 'action_type', 'actionType')));
    assert.ok(actionTypes.has('WISPR_NOTE_IMPORTED'));
    assert.ok(actionTypes.has('CONSULT_FINALIZED'));
    assert.ok(actionTypes.has('PHARMACY_DISPENSED'));
    assert.equal(afterState.chainVerified, true);
    assertAuditChainShape(afterState.auditLogs);
  });

  it('Scenario 11: Arabic RTL (ar-SA) Red-Flag Cardiac Emergency + Arabic-Indic Vitals + Unicode EHR Search (F19 x F8 x F14)', async () => {
    await registerPatient(
      primaryClinic.id,
      `${uniquePatientName('NormalBaseline')}, 29 female, ${uniquePhone()}, en-IN, General Medicine, mild sore throat`
    );

    const arName = uniqueUnicodePatientName('خالد');
    const arRec = await registerPatient(
      primaryClinic.id,
      `${arName}, 58 male, ${uniquePhone()}, ar-SA, General Medicine, ألم في الصدر وضيق في التنفس`
    );
    assert.equal(extractPreferredLang(arRec.patient), 'ar-SA');
    assert.equal(pick(arRec.encounter, 'triage_priority', 'triagePriority'), 'red_flag');

    const intakeHtml = await fetchRaw(`/intake/${arRec.encounter.id}`);
    assert.equal(intakeHtml.status, 200);
    assert.doesNotMatch(intakeHtml.text, /__next_error__/i);
    assert.equal(intakeHtml.text.includes('\uFFFD'), false);

    const intake = await fetchJson('/api/intake', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: arRec.encounter.id,
        language: 'ar-SA',
        transcript: 'ألم في الصدر وضيق في التنفس منذ الصباح',
        confirm: true,
      },
    });
    assert.equal(intake.status, 200);
    const intakeRx = pick(intake.data.encounter, 'prescription_json', 'prescriptionJson') || [];
    assert.equal(Array.isArray(intakeRx) ? intakeRx.length : 0, 0);

    const vitals = await fetchJson('/api/vitals', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: arRec.encounter.id,
        utterance: 'BP ١٧٠ by ١٠٠, pulse ١٠٨, SpO2 ٩٠',
      },
    });
    assert.equal(vitals.status, 200);
    assert.equal(pick(vitals.data.encounter, 'triage_priority', 'triagePriority'), 'red_flag');

    const midState = await getClinicState(primaryClinic.id);
    assertQueueSorted(midState.queue);

    const rx = await fetchJson('/api/rx', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: arRec.encounter.id,
        text: 'Telma 40 1-0-0 for 10 days. Order 12-Lead ECG.',
      },
    });
    assert.equal(rx.status, 200);
    assert.equal(rx.data.safety.blocked, false);

    const fin = await fetchJson('/api/finalize', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, encounterId: arRec.encounter.id },
    });
    assert.equal(fin.status, 200);
    assert.ok(extractPillGuide(fin.data).length > 10);

    const [bySymptom, byName] = await Promise.all([
      fetchJson('/api/search', {
        method: 'POST',
        body: { clinicId: primaryClinic.id, query: 'ألم في الصدر' },
      }),
      fetchJson('/api/search', {
        method: 'POST',
        body: { clinicId: primaryClinic.id, query: arName },
      }),
    ]);
    assert.equal(bySymptom.status, 200);
    assert.equal(byName.status, 200);
    assert.ok(JSON.stringify(byName.data).includes(RUN_TAG));
    assert.equal(byName.rawText.includes('\uFFFD'), false);

    const endState = await getClinicState(primaryClinic.id);
    assert.equal(endState.chainVerified, true);
  });

  it('Scenario 12: Spanish (es-ES) & Tamil (ta-IN) Multilingual Wispr Pack + Wispr Note Ingestion + Native-Script Search (F20 x F18 x F19)', async () => {
    const [multiCsv, snipCsv] = await Promise.all([
      fetchCsv('/wispr_pack/wispr_multilingual_cues.csv'),
      fetchCsv('/wispr_pack/wispr_snippets.csv'),
    ]);
    assert.ok(multiCsv.rows.length >= 4);
    assert.equal(snipCsv.rows.length, 4);

    // Spanish patient + Wispr note ingestion + [PROTOCOL:DIABETES]
    const esRec = await registerPatient(
      primaryClinic.id,
      `${uniquePatientName('CarlosEs')}, 51 male, ${uniquePhone()}, es-ES, General Medicine, control de glucosa`
    );
    assert.equal(extractPreferredLang(esRec.patient), 'es-ES');

    const wisprEs = await ingestWisprNote(primaryClinic.id, {
      target: 'rx',
      language: 'es-ES',
      rawText: '[PROTOCOL:DIABETES] Control glucémico y dieta.',
    });
    assert.equal(wisprEs.status, 200);
    assert.equal(wisprEs.data?.ok, true);

    const esRx = await fetchJson('/api/rx', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: esRec.encounter.id,
        text: '[PROTOCOL:DIABETES] Control glucémico y dieta.',
      },
    });
    assert.equal(esRx.status, 200);

    const esFin = await fetchJson('/api/finalize', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, encounterId: esRec.encounter.id },
    });
    assert.equal(esFin.status, 200);
    const esGuide = extractPillGuide(esFin.data);
    assert.ok(esGuide.length > 10);
    assert.match(esGuide, /Metformin|Glycomet/i);

    // Tamil patient + native-script red-flag escalation + Unicode search
    const taName = uniqueUnicodePatientName('அருண்');
    const taRec = await registerPatient(
      primaryClinic.id,
      `${taName}, 53 male, ${uniquePhone()}, ta-IN, General Medicine, தலைவலி`
    );
    assert.equal(extractPreferredLang(taRec.patient), 'ta-IN');

    const taIntake = await fetchJson('/api/intake', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: taRec.encounter.id,
        language: 'ta-IN',
        transcript: 'நெஞ்சு வலி',
        confirm: true,
      },
    });
    assert.equal(taIntake.status, 200);
    assert.equal(pick(taIntake.data.encounter, 'triage_priority', 'triagePriority'), 'red_flag');

    const [taByName, taByComplaint, taByIntakeSymptom] = await Promise.all([
      fetchJson('/api/search', {
        method: 'POST',
        body: { clinicId: primaryClinic.id, query: taName },
      }),
      fetchJson('/api/search', {
        method: 'POST',
        body: { clinicId: primaryClinic.id, query: 'தலைவலி' },
      }),
      fetchJson('/api/search', {
        method: 'POST',
        body: { clinicId: primaryClinic.id, query: 'நெஞ்சு வலி' },
      }),
    ]);
    assert.equal(taByName.status, 200);
    assert.equal(taByName.data?.ok, true);
    assert.equal(taByComplaint.status, 200);
    assert.equal(taByComplaint.data?.ok, true);
    assert.equal(taByIntakeSymptom.status, 200);
    assert.equal(taByIntakeSymptom.data?.ok, true);
    assert.ok(JSON.stringify(taByName.data).includes(RUN_TAG));
    assert.ok(JSON.stringify(taByComplaint.data).includes(RUN_TAG));

    const state = await getClinicState(primaryClinic.id);
    assert.equal(state.chainVerified, true);
    assertAuditChainShape(state.auditLogs);
  });
});
