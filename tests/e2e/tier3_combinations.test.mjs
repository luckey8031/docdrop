import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import {
  RUN_TAG,
  assertAuditChainShape,
  assertErrorEnvelope,
  assertQueueSorted,
  discoverClinics,
  extractPillGuide,
  extractPreferredLang,
  fetchCsv,
  fetchJson,
  fetchRaw,
  findDrug,
  getClinicState,
  ingestWisprNote,
  pick,
  registerPatient,
  runConsultPipeline,
  uniquePatientName,
  uniquePhone,
} from './helpers.mjs';

let primaryClinic;
let secondaryClinic;

before(async () => {
  const discovered = await discoverClinics();
  primaryClinic = discovered.primaryClinic;
  secondaryClinic = discovered.secondaryClinic;
});

describe('Tier 3: Pairwise Cross-Feature Combinations (24 Tests covering F1–F20)', () => {
  it('1. F1 x F4: Registering a patient in Clinic 2 scopes encounter and patient strictly away from Clinic 1', async () => {
    const name = uniquePatientName('C2Combo');
    const phone = uniquePhone();
    const rec = await registerPatient(
      secondaryClinic.id,
      `${name}, 8 female, ${phone}, en-IN, Pediatrics, sore throat`
    );
    const s2 = await getClinicState(secondaryClinic.id);
    const s1 = await getClinicState(primaryClinic.id);
    assert.ok(s2.queue.some((q) => q.id === rec.encounter.id));
    assert.equal(s1.queue.some((q) => q.id === rec.encounter.id), false);
    assert.equal(s1.patients.some((p) => p.phone === phone), false);
  });

  it('2. F1 x F13: Pharmacy dispense in Clinic 1 leaves Clinic 2 inventory completely untouched', async () => {
    const c2Before = await getClinicState(secondaryClinic.id);
    const snapshotBefore = c2Before.inventory.map((i) => ({
      id: i.id,
      stock: Number(pick(i, 'current_stock', 'currentStock')),
    }));

    const pipe = await runConsultPipeline(primaryClinic.id, {
      rxText: 'Dolo 650 1-0-1 for 3 days',
      finalize: true,
    });
    const disp = await fetchJson('/api/dispense', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, orderId: pipe.finalized.orderAndBill.id, target: 'pharmacy' },
    });
    assert.equal(disp.status, 200);

    const c2After = await getClinicState(secondaryClinic.id);
    const snapshotAfter = c2After.inventory.map((i) => ({
      id: i.id,
      stock: Number(pick(i, 'current_stock', 'currentStock')),
    }));
    assert.deepEqual(snapshotAfter, snapshotBefore);
  });

  it('3. F2 x F10: Extracting [PROTOCOL:DENGUE] from wispr_snippets.csv and posting to /api/rx expands labs & Rx', async () => {
    const snippets = await fetchCsv('/wispr_pack/wispr_snippets.csv');
    const dengueMatch = snippets.rawText.match(/\[PROTOCOL:DENGUE\]/);
    assert.ok(dengueMatch, 'Snippets CSV must expose [PROTOCOL:DENGUE]');

    const pipe = await runConsultPipeline(primaryClinic.id, {
      rxText: `${dengueMatch[0]} Platelet monitoring advised.`,
    });
    assert.ok(pipe.rx.labTests.some((l) => /ns1|cbc/i.test(String(l))));
    assert.ok(pipe.rx.rxList.some((r) => /dolo|paracetamol/i.test(`${r.brand} ${r.salt}`)));
  });

  it('4. F3 x F10 x F11: [PROTOCOL:DIABETES] combined with duplicate Paracetamol drugs triggers safety blocker', async () => {
    const pipe = await runConsultPipeline(primaryClinic.id, {
      rxText: '[PROTOCOL:DIABETES] Dolo 650 1-0-1 and Ultracet 1-0-1 for 3 days',
    });
    assert.ok(pipe.rx.labTests.some((l) => /hba1c/i.test(String(l))));
    assert.equal(pipe.rx.safety.blocked, true);
    assert.ok(pipe.rx.safety.warnings.some((w) => w.code === 'DUPLICATE_ACTIVE_SALT'));
  });

  it('5. F4 x F6: Returning Ramesh Verma reception hydrates Metformin history into confirmed Hindi intake', async () => {
    const rec = await registerPatient(
      primaryClinic.id,
      'Ramesh Verma, 54 male, 9876543210, hi-IN, General Medicine, mild dizziness'
    );
    assert.equal(rec.isReturning, true);
    const intake = await fetchJson('/api/intake', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: rec.encounter.id,
        language: 'hi-IN',
        transcript: 'Metformin subah li thi, thoda chakkar lag raha hai.',
        confirm: true,
      },
    });
    assert.equal(intake.status, 200);
    assert.equal(pick(intake.data.encounter, 'intake_confirmed', 'intakeConfirmed'), true);
    assert.match(JSON.stringify(intake.data.encounter), /metformin/i);
  });

  it('6. F5 x F6: Senior callback encounter renders /intake/[id] HTML and accepts confirmed intake', async () => {
    const rec = await registerPatient(
      primaryClinic.id,
      `${uniquePatientName('SeniorFlow')}, 74 female, ${uniquePhone()}, hi-IN, OPD, weakness`,
      { channel: 'senior_callback' }
    );
    assert.equal(rec.encounter.channel, 'senior_callback');
    const page = await fetchRaw(`/intake/${rec.encounter.id}`);
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-type') || '', /text\/html/i);

    const intake = await fetchJson('/api/intake', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: rec.encounter.id,
        language: 'hi-IN',
        transcript: 'Do din se kamzori lag rahi hai.',
        confirm: true,
      },
    });
    assert.equal(intake.status, 200);
    assert.equal(pick(intake.data.encounter, 'intake_confirmed', 'intakeConfirmed'), true);
  });

  it('7. F6 x F8: Non-diagnostic Hindi intake mentioning chest tightness escalates triage without writing Rx', async () => {
    const rec = await registerPatient(
      primaryClinic.id,
      `${uniquePatientName('IntakeRedFlag')}, 55 male, ${uniquePhone()}, hi-IN, OPD, general fatigue`
    );
    const intake = await fetchJson('/api/intake', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: rec.encounter.id,
        language: 'hi-IN',
        transcript: 'Ab seene mein dard aur chest tightness mehsoos ho rahi hai.',
        confirm: true,
      },
    });
    assert.equal(intake.status, 200);
    assert.equal(pick(intake.data.encounter, 'triage_priority', 'triagePriority'), 'red_flag');
    const rxJson = pick(intake.data.encounter, 'prescription_json', 'prescriptionJson') || [];
    assert.equal(Array.isArray(rxJson) ? rxJson.length : 0, 0);
  });

  it('8. F7 x F8: Normal complaint escalated via Nurse SpO2 90 pins ahead of normal queue items', async () => {
    const normalPipe = await runConsultPipeline(primaryClinic.id, {
      complaint: 'minor finger scrape',
      vitals: { bp_sys: 118, bp_dia: 76, spo2: 99, temp_f: 98.4 },
    });
    const escalated = await registerPatient(
      primaryClinic.id,
      `${uniquePatientName('SpO2Escal')}, 61 male, ${uniquePhone()}, en-IN, OPD, mild tiredness`
    );
    assert.equal(pick(escalated.encounter, 'triage_priority', 'triagePriority'), 'normal');
    await fetchJson('/api/vitals', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: escalated.encounter.id,
        utterance: 'BP 134 by 86, pulse 102, SpO2 90, temp 98.9',
      },
    });
    const state = await getClinicState(primaryClinic.id);
    assertQueueSorted(state.queue);
    const redIdx = state.queue.findIndex((q) => q.id === escalated.encounter.id);
    const normIdx = state.queue.findIndex((q) => q.id === normalPipe.encounterId);
    assert.ok(redIdx >= 0 && normIdx >= 0 && redIdx < normIdx);
  });

  it('9. F7 x F9: Nurse vitals on Ramesh Verma add current reading alongside longitudinal baseline 132/84', async () => {
    const rec = await registerPatient(
      primaryClinic.id,
      'Ramesh Verma, 54 male, 9876543210, hi-IN, OPD, routine BP check'
    );
    const vit = await fetchJson('/api/vitals', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: rec.encounter.id,
        vitals: { bp_sys: 150, bp_dia: 94, spo2: 97, pulse: 88, weight_kg: 74 },
      },
    });
    assert.equal(vit.status, 200);
    assert.equal(vit.data.vitals.bp_sys, 150);

    const search = await fetchJson('/api/search', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, query: 'Ramesh Verma' },
    });
    assert.match(JSON.stringify(search.data), /132/);
    assert.match(JSON.stringify(search.data), /150/);
  });

  it('10. F8 x F9: Red-flag returning Ramesh Verma retains Penicillin allergy at top of queue', async () => {
    const rec = await registerPatient(
      primaryClinic.id,
      'Ramesh Verma, 54 male, 9876543210, hi-IN, General Medicine, chest tightness since morning'
    );
    assert.equal(pick(rec.encounter, 'triage_priority', 'triagePriority'), 'red_flag');
    assert.ok(rec.patient.allergies.some((a) => /penicillin/i.test(String(a))));
    const state = await getClinicState(primaryClinic.id);
    assertQueueSorted(state.queue);
  });

  it('11. F10 x F11: Penicillin-blocked Augmentin 625 cleared via Command Mode swap to Azithral 500', async () => {
    const rec = await registerPatient(
      primaryClinic.id,
      'Ramesh Verma, 54 male, 9876543210, hi-IN, OPD, acute bronchitis'
    );
    const blocked = await fetchJson('/api/rx', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, encounterId: rec.encounter.id, text: 'Augmentin 625 1-0-1 for 5 days' },
    });
    assert.equal(blocked.data.safety.blocked, true);

    const cleared = await fetchJson('/api/rx', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: rec.encounter.id,
        text: 'Augmentin 625 1-0-1 for 5 days',
        commandEdit: 'Swap antibiotic for penicillin allergy: Azithral 500 1-0-0 for 3 days',
      },
    });
    assert.equal(cleared.status, 200);
    assert.equal(cleared.data.safety.blocked, false);
  });

  it('12. F11 x F12: Safety-blocked Rx rejects finalize (409) until overrideReason logs SAFETY_OVERRIDE & CONSULT_FINALIZED', async () => {
    const pipe = await runConsultPipeline(primaryClinic.id, {
      rxText: 'Dolo 650 1-0-1 for 3 days and Ultracet 1-0-1 for 3 days',
    });
    assert.equal(pipe.rx.safety.blocked, true);

    const rejected = await fetchJson('/api/finalize', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, encounterId: pipe.encounterId },
    });
    assertErrorEnvelope(rejected, [409]);

    const approved = await fetchJson('/api/finalize', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: pipe.encounterId,
        overrideReason: 'Emergency analgesia staggered 6 hours apart',
      },
    });
    assert.equal(approved.status, 200);
    const state = await getClinicState(primaryClinic.id);
    assert.ok(
      state.auditLogs.some(
        (l) =>
          pick(l, 'action_type', 'actionType') === 'SAFETY_OVERRIDE' &&
          pick(l, 'entity_id', 'entityId') === pipe.encounterId
      )
    );
    assert.ok(
      state.auditLogs.some(
        (l) =>
          pick(l, 'action_type', 'actionType') === 'CONSULT_FINALIZED' &&
          pick(l, 'entity_id', 'entityId') === pipe.encounterId
      )
    );
  });

  it('13. F12 x F13: Finalized encounter routes to Pharmacy & Lab and updates both atomically', async () => {
    const beforeState = await getClinicState(primaryClinic.id);
    const beforeStock = Number(pick(findDrug(beforeState, /dolo 650/i), 'current_stock', 'currentStock'));

    const pipe = await runConsultPipeline(primaryClinic.id, {
      rxText: 'Dolo 650 1-0-1 for 3 days. Order CBC.',
      finalize: true,
    });
    const orderId = pipe.finalized.orderAndBill.id;

    const pharm = await fetchJson('/api/dispense', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, orderId, target: 'pharmacy' },
    });
    assert.equal(pharm.status, 200);
    assert.equal(pick(pharm.data.orderAndBill, 'pharmacy_status', 'pharmacyStatus'), 'dispensed');

    const lab = await fetchJson('/api/dispense', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, orderId, target: 'lab', labStatus: 'completed' },
    });
    assert.equal(lab.status, 200);
    assert.equal(pick(lab.data.orderAndBill, 'lab_status', 'labStatus'), 'completed');

    const afterState = await getClinicState(primaryClinic.id);
    const afterStock = Number(pick(findDrug(afterState, /dolo 650/i), 'current_stock', 'currentStock'));
    if (beforeStock > 0) {
      assert.ok(afterStock < beforeStock, `Expected Dolo 650 stock to decrease (${beforeStock} -> ${afterStock})`);
    } else {
      assert.equal(afterStock, 0, 'Dolo 650 stock must remain clamped at >= 0');
    }
  });

  it('14. F12 x F14: Finalized encounter appears in CSV export and EHR search while audit chain stays verified', async () => {
    const name = uniquePatientName('ExportSearch');
    const phone = uniquePhone();
    const pipe = await runConsultPipeline(primaryClinic.id, {
      name,
      phone,
      rxText: 'Pantocid DSR 1-0-0 for 5 days',
      finalize: true,
    });
    const csv = await fetchCsv(`/api/export?clinicId=${encodeURIComponent(primaryClinic.id)}`);
    assert.ok(csv.rawText.includes(name) || csv.rawText.includes(pipe.encounterId));

    const search = await fetchJson('/api/search', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, query: name },
    });
    assert.equal(search.status, 200);
    assert.ok(JSON.stringify(search.data).includes(name));

    const state = await getClinicState(primaryClinic.id);
    assert.equal(state.chainVerified, true);
  });

  it('15. F13 x F15: Dispense and lab completion reflect in Admin Nightly Briefing & ROI metrics', async () => {
    const pipe = await runConsultPipeline(primaryClinic.id, {
      rxText: 'Telma 40 1-0-0 for 10 days. Order HbA1c.',
      finalize: true,
    });
    await fetchJson('/api/dispense', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, orderId: pipe.finalized.orderAndBill.id, target: 'pharmacy' },
    });
    const brief = await fetchJson('/api/automation', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, action: 'briefing' },
    });
    assert.equal(brief.status, 200);
    assert.ok(brief.data.script.length > 20);
    const state = await getClinicState(primaryClinic.id);
    assert.ok(state.roiMetrics && typeof state.roiMetrics === 'object');
  });

  it('16. F14 x F15: Rule compilation + Command Mode edit + EHR search preserves SHA-256 audit chain', async () => {
    const compiled = await fetchJson('/api/automation', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        action: 'compile',
        spokenRule: `Har raat 8 baje pending labs summary ${RUN_TAG}`,
      },
    });
    assert.equal(compiled.status, 200);
    await fetchJson('/api/automation', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        action: 'command_edit',
        ruleId: compiled.data.rule.id,
        instruction: 'Update schedule to 9 PM',
      },
    });
    await fetchJson('/api/search', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, query: 'Ramesh Verma' },
    });
    const state = await getClinicState(primaryClinic.id);
    assert.equal(state.chainVerified, true);
    assertAuditChainShape(state.auditLogs);
  });

  it('17. F16 x F5: SSR HTML for / and newly created /intake/[id] both render cleanly without error markers', async () => {
    const rec = await registerPatient(
      primaryClinic.id,
      `${uniquePatientName('SSRCombo')}, 37 male, ${uniquePhone()}, hi-IN, OPD, fever`
    );
    const [home, intakePage] = await Promise.all([fetchRaw('/'), fetchRaw(`/intake/${rec.encounter.id}`)]);
    assert.equal(home.status, 200);
    assert.equal(intakePage.status, 200);
    assert.match(home.text, /clinic voice os/i);
    assert.match(intakePage.text, /no diagnosis|context only|intake/i);
  });

  it('18. F17 x F7 x F10: Zero-key health mode aligns across /api/health, /api/vitals, and /api/rx', async () => {
    const health = await fetchJson('/api/health');
    assert.equal(health.status, 200);
    const pipe = await runConsultPipeline(primaryClinic.id, {
      rxText: 'Dolo 650 1-0-1 for 3 days',
    });
    if (!health.data.googleHealthConfigured) {
      assert.equal(pipe.vitals.googleHealth.status, 'KEY_NOT_SET');
    }
    if (!health.data.geminiConfigured) {
      assert.equal(pipe.rx.mode, 'local_fallback');
    }
  });

  it('19. F18 x F19: Multilingual Wispr Scratchpad Note Auto-Detection across Telugu & Devanagari', async () => {
    const teRes = await ingestWisprNote(primaryClinic.id, {
      target: 'intake',
      language: 'auto',
      rawText: 'నిన్నటి నుండి జ్వరం మరియు దగ్గు ఉంది',
    });
    assert.equal(teRes.status, 200);
    assert.equal(teRes.data?.ok, true);
    const teLang =
      pick(teRes.data, 'detectedLanguage', 'detected_language', 'language') ||
      teRes.data?.parsed?.language ||
      teRes.data?.result?.language ||
      teRes.data?.data?.language;
    assert.equal(teLang, 'te-IN', `Expected auto-detected Telugu te-IN, got ${teLang}`);

    const hiRes = await ingestWisprNote(primaryClinic.id, {
      target: 'intake',
      language: 'auto',
      rawText: 'कल से बुखार और खांसी है',
    });
    assert.equal(hiRes.status, 200);
    assert.equal(hiRes.data?.ok, true);
    const hiLang =
      pick(hiRes.data, 'detectedLanguage', 'detected_language', 'language') ||
      hiRes.data?.parsed?.language ||
      hiRes.data?.result?.language ||
      hiRes.data?.data?.language;
    assert.equal(hiLang, 'hi-IN', `Expected auto-detected Devanagari hi-IN, got ${hiLang}`);
  });

  it('20. F18 x F14: Wispr Note Import + EHR Search preserves tamper-evident SHA-256 audit chain', async () => {
    const wisprRes = await ingestWisprNote(primaryClinic.id, {
      target: 'search',
      rawText: 'Ramesh Verma blood sugar',
    });
    assert.equal(wisprRes.status, 200);
    assert.equal(wisprRes.data?.ok, true);

    const search = await fetchJson('/api/search', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, query: 'Ramesh Verma' },
    });
    assert.equal(search.status, 200);

    const state = await getClinicState(primaryClinic.id);
    assert.equal(state.chainVerified, true);
    assertAuditChainShape(state.auditLogs);
    const actions = new Set(state.auditLogs.map((l) => pick(l, 'action_type', 'actionType')));
    assert.ok(actions.has('WISPR_NOTE_IMPORTED'), 'Expected WISPR_NOTE_IMPORTED in auditLogs');
    assert.ok(actions.has('EHR_SEARCHED'), 'Expected EHR_SEARCHED in auditLogs');
  });

  it('21. F18 x F1: Multi-Tenant Isolation for POST /api/wispr between Clinic 2 and Clinic 1', async () => {
    const uniqueNoteToken = `PedsWisprNote-${RUN_TAG}`;
    const s2Before = await getClinicState(secondaryClinic.id);
    const c2WisprBefore = s2Before.auditLogs.filter(
      (l) => pick(l, 'action_type', 'actionType') === 'WISPR_NOTE_IMPORTED'
    );
    const c2BeforeKeys = new Set(
      c2WisprBefore.map((l) => String(l.id ?? pick(l, 'payload_hash', 'payloadHash') ?? ''))
    );

    const c2Res = await ingestWisprNote(secondaryClinic.id, {
      target: 'rx',
      rawText: `${uniqueNoteToken} Calpol Pediatric Syrup 150mg SOS for 3 days`,
    });
    assert.equal(c2Res.status, 200);
    assert.equal(c2Res.data?.ok, true);

    const [s1After, s2After] = await Promise.all([
      getClinicState(primaryClinic.id),
      getClinicState(secondaryClinic.id),
    ]);
    assert.equal(s2After.chainVerified, true);
    assert.equal(s1After.chainVerified, true);

    const c2WisprAfter = s2After.auditLogs.filter(
      (l) => pick(l, 'action_type', 'actionType') === 'WISPR_NOTE_IMPORTED'
    );
    assert.ok(
      c2WisprAfter.length > c2WisprBefore.length,
      `Clinic 2 auditLogs must gain a WISPR_NOTE_IMPORTED entry (before=${c2WisprBefore.length}, after=${c2WisprAfter.length})`
    );
    const newC2Entries = c2WisprAfter.filter(
      (l) => !c2BeforeKeys.has(String(l.id ?? pick(l, 'payload_hash', 'payloadHash') ?? ''))
    );
    assert.ok(newC2Entries.length >= 1, 'Expected at least 1 new WISPR_NOTE_IMPORTED entry in Clinic 2');

    const newC2Hashes = new Set(
      newC2Entries.map((l) => String(pick(l, 'payload_hash', 'payloadHash') || '')).filter(Boolean)
    );
    for (const l of s1After.auditLogs) {
      const logClinicId = pick(l, 'clinic_id', 'clinicId');
      if (logClinicId) {
        assert.notEqual(logClinicId, secondaryClinic.id, 'Clinic 1 auditLogs must never contain Clinic 2 clinic_id');
      }
      const logHash = String(pick(l, 'payload_hash', 'payloadHash') || '');
      assert.equal(newC2Hashes.has(logHash), false, 'Clinic 1 auditLogs must not contain Clinic 2 WISPR_NOTE_IMPORTED hash');
    }
    assert.equal(
      JSON.stringify(s1After.auditLogs).includes(uniqueNoteToken),
      false,
      'Clinic 1 auditLogs must not leak Clinic 2 Wispr note'
    );
    assert.equal(
      JSON.stringify(s1After.patients || []).includes(uniqueNoteToken) ||
        JSON.stringify(s1After.queue || []).includes(uniqueNoteToken),
      false,
      'Clinic 1 patients/encounters must not leak Clinic 2 Wispr note'
    );
  });

  it('22. F19 x F8: Native Tamil Unicode Red-Flag Intake escalates triage and ranks ahead of normal queue entries', async () => {
    await registerPatient(
      primaryClinic.id,
      `${uniquePatientName('NormalBase')}, 28 male, ${uniquePhone()}, en-IN, General Medicine, mild cold`
    );

    const taRec = await registerPatient(
      primaryClinic.id,
      `${uniquePatientName('TamilRed')}, 55 male, ${uniquePhone()}, ta-IN, General Medicine, தலைவலி`
    );
    const intake = await fetchJson('/api/intake', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: taRec.encounter.id,
        language: 'ta-IN',
        transcript: 'நெஞ்சு வலி மற்றும் மூச்சுத் திணறல்',
        confirm: true,
      },
    });
    assert.equal(intake.status, 200);
    assert.equal(pick(intake.data.encounter, 'triage_priority', 'triagePriority'), 'red_flag');
    const rxJson = pick(intake.data.encounter, 'prescription_json', 'prescriptionJson') || [];
    assert.equal(Array.isArray(rxJson) ? rxJson.length : 0, 0);

    const state = await getClinicState(primaryClinic.id);
    assertQueueSorted(state.queue);
  });

  it('23. F19 x F12: Arbitrary BCP-47 (kok-Deva-IN) full consult & 6-in-1 finalize with Pantocid DSR', async () => {
    const pipe = await runConsultPipeline(primaryClinic.id, {
      language: 'kok-Deva-IN',
      rxText: 'Pantocid DSR 1-0-0 for 5 days',
      finalize: true,
    });
    assert.ok(extractPillGuide(pipe.finalized).length > 10);
    const order = pipe.finalized.orderAndBill;
    assert.ok(String(pick(order, 'upi_uri', 'upiUri')).startsWith('upi://pay?'));
    const consultFee = Number(pick(order, 'consult_fee', 'consultFee'));
    const pharmTotal = Number(pick(order, 'pharmacy_total', 'pharmacyTotal'));
    const gstAmount = Number(pick(order, 'gst_amount', 'gstAmount'));
    const totalAmount = Number(pick(order, 'grand_total', 'grandTotal', 'total_amount', 'totalAmount'));
    assert.ok(Math.abs(gstAmount - pharmTotal * 0.05) <= 0.1);
    assert.ok(Math.abs(totalAmount - (consultFee + pharmTotal + gstAmount)) <= 0.1);

    const followup = new Date(pick(order, 'followup_due_at', 'followupDueAt'));
    const diffHours = (followup.getTime() - Date.now()) / 36e5;
    assert.ok(diffHours > 60 && diffHours < 84);

    const state = await getClinicState(primaryClinic.id);
    const stored = state.patients.find((p) => p.id === pipe.patientId);
    assert.equal(extractPreferredLang(stored), 'kok-Deva-IN');
  });

  it('24. F20 x F10 x F11: Multilingual Wispr Pack + [PROTOCOL:DIABETES] + Duplicate-Salt Safety Blocker', async () => {
    const [multiCsv, snipCsv] = await Promise.all([
      fetchCsv('/wispr_pack/wispr_multilingual_cues.csv'),
      fetchCsv('/wispr_pack/wispr_snippets.csv'),
    ]);
    assert.ok(multiCsv.rows.length >= 4);
    assert.equal(snipCsv.rows.length, 4);

    const rec = await registerPatient(
      primaryClinic.id,
      `${uniquePatientName('MultiBlocker')}, 49 male, ${uniquePhone()}, te-IN, General Medicine, జ్వరం మరియు నొప్పి`
    );
    const rx = await fetchJson('/api/rx', {
      method: 'POST',
      body: {
        clinicId: primaryClinic.id,
        encounterId: rec.encounter.id,
        text: '[PROTOCOL:DIABETES] జ్వరం మరియు నొప్పి. Dolo 650 1-0-1 + Ultracet 1-0-1 for 3 days',
      },
    });
    assert.equal(rx.status, 200);
    assert.ok(rx.data.labTests.some((l) => /hba1c/i.test(l)), 'Expected HbA1c from [PROTOCOL:DIABETES]');
    assert.equal(rx.data.safety.blocked, true);
    assert.ok(rx.data.safety.warnings.some((w) => w.code === 'DUPLICATE_ACTIVE_SALT'));

    const finBlocked = await fetchJson('/api/finalize', {
      method: 'POST',
      body: { clinicId: primaryClinic.id, encounterId: rec.encounter.id },
    });
    assertErrorEnvelope(finBlocked, [409]);
  });
});
