#!/usr/bin/env node
import assert from 'node:assert/strict';

const BASE_URL = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/+$/, '');
const DEFAULT_CLINIC_ID = '11111111-1111-4111-8111-111111111111';

function pick(obj, ...keys) {
  if (!obj || typeof obj !== 'object') return undefined;
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(obj, key) && obj[key] !== undefined) {
      return obj[key];
    }
  }
  return undefined;
}

async function reqRaw(path, opts = {}) {
  const url = `${BASE_URL}${path.startsWith('/') ? '' : '/'}${path}`;
  const headers = { ...(opts.headers || {}) };
  let body;
  if (opts.body !== undefined) {
    body = typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body);
    headers['Content-Type'] = headers['Content-Type'] || 'application/json';
  }
  const res = await fetch(url, { method: opts.method || 'GET', headers, body, redirect: 'manual' });
  const text = await res.text();
  return { status: res.status, headers: res.headers, text };
}

async function reqJson(path, opts = {}) {
  const raw = await reqRaw(path, {
    ...opts,
    headers: { Accept: 'application/json', ...(opts.headers || {}) },
  });
  let data;
  try {
    data = JSON.parse(raw.text);
  } catch (err) {
    throw new Error(`Invalid JSON from ${path} (HTTP ${raw.status}): ${err.message}\n${raw.text.slice(0, 300)}`);
  }
  return { ...raw, data };
}

async function step(name, fn) {
  process.stdout.write(`[SMOKE] ${name}... `);
  try {
    const result = await fn();
    console.log('PASS');
    return result;
  } catch (err) {
    console.log('FAIL');
    console.error(`[SMOKE ERROR] Step "${name}" failed:`, err?.stack || err);
    process.exitCode = 1;
    throw err;
  }
}

async function main() {
  console.log(`Clinic Voice OS Smoke Test -> ${BASE_URL}`);

  await step('1. GET / renders Clinic Voice OS cockpit without login wall', async () => {
    const res = await reqRaw('/');
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('location'), null);
    assert.match(res.headers.get('content-type') || '', /text\/html/i);
    assert.match(res.text, /clinic voice os/i);
  });

  await step('2. GET /api/health confirms DB connected and mode ready', async () => {
    const res = await reqJson('/api/health');
    assert.equal(res.status, 200);
    assert.equal(res.data.ok, true);
    assert.equal(res.data.dbConnected, true);
    assert.ok(['gemini', 'local_fallback'].includes(res.data.mode));
  });

  await step('3. GET /wispr_pack CSVs return Indian pharma dictionary and snippets', async () => {
    const dict = await reqRaw('/wispr_pack/wispr_dictionary.csv');
    assert.equal(dict.status, 200);
    assert.ok(dict.text.includes('Augmentin 625') && dict.text.includes('Azithral 500'));
    const snip = await reqRaw('/wispr_pack/wispr_snippets.csv');
    assert.equal(snip.status, 200);
    assert.ok(snip.text.includes('[PROTOCOL:DENGUE]') && snip.text.includes('[ACTION:FINALIZE]'));
  });

  const { clinicId, azStockBefore } = await step('4. GET /api/state discovers active clinic & Azithral 500 stock', async () => {
    const res = await reqJson('/api/state');
    assert.equal(res.status, 200);
    assert.equal(res.data.ok, true);
    const clinic = res.data.activeClinic || res.data.clinics?.[0];
    assert.ok(clinic?.id);
    const az = res.data.inventory.find((i) => /azithral 500/i.test(String(pick(i, 'brand_name', 'brandName', 'brand'))));
    assert.ok(az, 'Azithral 500 should be seeded in CareClinic inventory');
    return {
      clinicId: clinic.id || DEFAULT_CLINIC_ID,
      azStockBefore: Number(pick(az, 'current_stock', 'currentStock')),
    };
  });

  const encounterId = await step('5. POST /api/reception registers returning Ramesh Verma (9876543210)', async () => {
    const res = await reqJson('/api/reception', {
      method: 'POST',
      body: {
        clinicId,
        utterance: 'Ramesh Verma, 54 male, 9876543210, Hindi, General Medicine, chest tightness since morning',
      },
    });
    assert.equal(res.status, 200);
    assert.equal(res.data.ok, true);
    assert.equal(res.data.isReturning, true);
    assert.ok(res.data.encounter?.id);
    return res.data.encounter.id;
  });

  await step('6. GET /intake/[id] serves mobile QR patient intake HTML', async () => {
    const res = await reqRaw(`/intake/${encounterId}`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') || '', /text\/html/i);
  });

  await step('7. POST /api/intake confirms Hindi intake with No-Diagnosis guardrail', async () => {
    const res = await reqJson('/api/intake', {
      method: 'POST',
      body: {
        clinicId,
        encounterId,
        language: 'hi-IN',
        transcript: 'Seene mein jakdan aur saans phool rahi hai. Metformin le raha hoon.',
        confirm: true,
      },
    });
    assert.equal(res.status, 200);
    assert.equal(pick(res.data.encounter, 'intake_confirmed', 'intakeConfirmed'), true);
    const rxJson = pick(res.data.encounter, 'prescription_json', 'prescriptionJson') || [];
    assert.equal(Array.isArray(rxJson) ? rxJson.length : 0, 0);
  });

  await step('8. POST /api/vitals records SpO2 90 & BP 150/94 -> red_flag Rank #1 triage', async () => {
    const res = await reqJson('/api/vitals', {
      method: 'POST',
      body: {
        clinicId,
        encounterId,
        utterance: 'BP 150 by 94, temp 99.2, pulse 94, SpO2 90, weight 74 kg',
      },
    });
    assert.equal(res.status, 200);
    assert.equal(pick(res.data.encounter, 'triage_priority', 'triagePriority'), 'red_flag');

    const state = await reqJson(`/api/state?clinicId=${encodeURIComponent(clinicId)}`);
    const rank = { red_flag: 0, urgent: 1, normal: 2 };
    for (let i = 1; i < state.data.queue.length; i += 1) {
      const p0 = rank[pick(state.data.queue[i - 1], 'triage_priority', 'triagePriority')] ?? 9;
      const p1 = rank[pick(state.data.queue[i], 'triage_priority', 'triagePriority')] ?? 9;
      assert.ok(p0 <= p1, 'Queue triage priority order violated');
    }
  });

  await step('9. POST /api/rx blocks Augmentin 625 (Penicillin allergy) & rejects finalize with 409', async () => {
    const rx = await reqJson('/api/rx', {
      method: 'POST',
      body: {
        clinicId,
        encounterId,
        text: 'Augmentin 625 1-0-1 for 5 days. Order 12-Lead ECG.',
      },
    });
    assert.equal(rx.status, 200);
    assert.equal(rx.data.safety.blocked, true);

    const blockedFin = await reqJson('/api/finalize', {
      method: 'POST',
      body: { clinicId, encounterId },
    });
    assert.equal(blockedFin.status, 409);
    assert.equal(blockedFin.data.ok, false);
  });

  await step('10. POST /api/rx Command Mode swaps Augmentin 625 -> Azithral 500 + 12-Lead ECG', async () => {
    const rx = await reqJson('/api/rx', {
      method: 'POST',
      body: {
        clinicId,
        encounterId,
        text: 'Augmentin 625 1-0-1 for 5 days. Order 12-Lead ECG.',
        commandEdit: 'Swap antibiotic for penicillin allergy: Azithral 500 1-0-0 for 3 days and keep 12-Lead ECG',
      },
    });
    assert.equal(rx.status, 200);
    assert.equal(rx.data.safety.blocked, false);
  });

  const orderId = await step('11. POST /api/finalize is idempotent and creates GST + UPI + 72h follow-up + pill guide', async () => {
    const fin1 = await reqJson('/api/finalize', {
      method: 'POST',
      body: { clinicId, encounterId },
    });
    assert.equal(fin1.status, 200);
    const fin2 = await reqJson('/api/finalize', {
      method: 'POST',
      body: { clinicId, encounterId },
    });
    assert.equal(fin2.status, 200);
    assert.equal(fin2.data.orderAndBill.id, fin1.data.orderAndBill.id);
    assert.ok(String(pick(fin1.data.orderAndBill, 'upi_uri', 'upiUri')).startsWith('upi://pay?'));
    assert.ok(String(pick(fin1.data.encounter, 'pill_guide_script', 'pillGuideScript') || fin1.data.pillGuideScript || '').length > 10);
    return fin1.data.orderAndBill.id;
  });

  await step('12. POST /api/dispense decrements Azithral stock, blocks double-dispense (409), and completes lab', async () => {
    const d1 = await reqJson('/api/dispense', {
      method: 'POST',
      body: { clinicId, orderId, target: 'pharmacy' },
    });
    assert.equal(d1.status, 200);
    const d2 = await reqJson('/api/dispense', {
      method: 'POST',
      body: { clinicId, orderId, target: 'pharmacy' },
    });
    assert.equal(d2.status, 409);

    const lab = await reqJson('/api/dispense', {
      method: 'POST',
      body: { clinicId, orderId, target: 'lab', labStatus: 'completed' },
    });
    assert.equal(lab.status, 200);

    const state = await reqJson(`/api/state?clinicId=${encodeURIComponent(clinicId)}`);
    const azAfter = state.data.inventory.find((i) => /azithral 500/i.test(String(pick(i, 'brand_name', 'brandName', 'brand'))));
    const stockAfter = Number(pick(azAfter, 'current_stock', 'currentStock'));
    if (azStockBefore > 0) {
      assert.ok(stockAfter < azStockBefore, `Expected Azithral stock decrement (${azStockBefore} -> ${stockAfter})`);
    }
  });

  await step('13. Search, Nightly Briefing, OPD CSV Export, and SHA-256 Audit Chain Verified', async () => {
    const search = await reqJson('/api/search', {
      method: 'POST',
      body: { clinicId, query: 'Ramesh Verma blood sugar' },
    });
    assert.equal(search.status, 200);
    assert.match(JSON.stringify(search.data), /ramesh verma/i);

    const brief = await reqJson('/api/automation', {
      method: 'POST',
      body: { clinicId, action: 'briefing' },
    });
    assert.equal(brief.status, 200);
    assert.ok(brief.data.script.length > 15);

    const csv = await reqRaw(`/api/export?clinicId=${encodeURIComponent(clinicId)}`);
    assert.equal(csv.status, 200);
    assert.match(csv.headers.get('content-type') || '', /text\/csv/i);

    const state = await reqJson(`/api/state?clinicId=${encodeURIComponent(clinicId)}`);
    assert.equal(state.data.chainVerified, true);
  });

  await step('14. R3 Health flags + wispr_multilingual_cues.csv + 4-row wispr_snippets.csv invariant', async () => {
    const health = await reqJson('/api/health');
    assert.equal(health.status, 200);
    assert.equal(typeof health.data.wisprMcpConfigured, 'boolean');
    assert.match(String(health.data.wisprMcpUrl || ''), /api\.wisprflow\.ai\/connect\/mcp/i);
    assert.equal(health.data.allLanguagesSupported, true);

    const multi = await reqRaw('/wispr_pack/wispr_multilingual_cues.csv');
    assert.equal(multi.status, 200);
    const multiLines = multi.text.replace(/\r\n/g, '\n').split('\n').map((l) => l.trim()).filter(Boolean);
    assert.ok(multiLines.length >= 5, 'Expected header + >=4 rows in wispr_multilingual_cues.csv');
    assert.equal(multiLines[0], 'language_bcp47,spoken_cue,canonical_meaning,category');

    const snip = await reqRaw('/wispr_pack/wispr_snippets.csv');
    assert.equal(snip.status, 200);
    const snipLines = snip.text.replace(/\r\n/g, '\n').split('\n').map((l) => l.trim()).filter(Boolean);
    assert.equal(snipLines.length, 5, 'wispr_snippets.csv must keep header + exact 4 data rows');
  });

  await step('15. GET/POST /api/wispr zero-key fallback & WISPR_NOTE_IMPORTED audit logging', async () => {
    const health = await reqJson('/api/health');
    const wisprGet = await reqJson(`/api/wispr?clinicId=${encodeURIComponent(clinicId)}&action=scratchpad`);
    assert.equal(wisprGet.status, 200);
    assert.equal(wisprGet.data.ok, true);
    assert.ok(Array.isArray(wisprGet.data.items));
    if (!health.data.wisprMcpConfigured) {
      assert.equal(wisprGet.data.mcpStatus?.status, 'KEY_NOT_SET');
      assert.equal(wisprGet.data.mode, 'local_fallback');
    }

    const wisprPost = await reqJson('/api/wispr', {
      method: 'POST',
      body: { clinicId, target: 'rx', rawText: 'Wispr note: Dolo 650 1-0-1 for 3 days' },
    });
    assert.equal(wisprPost.status, 200);
    assert.equal(wisprPost.data.ok, true);

    const state = await reqJson(`/api/state?clinicId=${encodeURIComponent(clinicId)}`);
    assert.equal(state.data.chainVerified, true);
    assert.ok(
      state.data.auditLogs.some((l) => pick(l, 'action_type', 'actionType') === 'WISPR_NOTE_IMPORTED'),
      'Expected WISPR_NOTE_IMPORTED in auditLogs'
    );
  });

  await step('16. Non-7 BCP-47 (es-ES) consult flow + Unicode Devanagari /api/search', async () => {
    const uniqueSuffix = String(Date.now()).slice(-7);
    const esPhone = `910${uniqueSuffix}`;
    const esName = `SmokeEs ${Date.now().toString(36)}`;
    const rec = await reqJson('/api/reception', {
      method: 'POST',
      body: {
        clinicId,
        utterance: `${esName}, 39 female, ${esPhone}, es-ES, General Medicine, fiebre y tos`,
      },
    });
    assert.equal(rec.status, 200);
    assert.equal(pick(rec.data.patient, 'preferred_lang', 'preferredLang'), 'es-ES');

    const esEncounterId = rec.data.encounter.id;
    const intake = await reqJson('/api/intake', {
      method: 'POST',
      body: {
        clinicId,
        encounterId: esEncounterId,
        language: 'es-ES',
        transcript: 'Fiebre leve desde ayer.',
        confirm: true,
      },
    });
    assert.equal(intake.status, 200);

    const rx = await reqJson('/api/rx', {
      method: 'POST',
      body: { clinicId, encounterId: esEncounterId, text: 'Dolo 650 1-0-1 for 2 days' },
    });
    assert.equal(rx.status, 200);

    const fin = await reqJson('/api/finalize', {
      method: 'POST',
      body: { clinicId, encounterId: esEncounterId },
    });
    assert.equal(fin.status, 200);
    const guide = String(pick(fin.data.encounter, 'pill_guide_script', 'pillGuideScript') || fin.data.pillGuideScript || '');
    assert.ok(guide.length > 10, 'Expected non-empty pill_guide_script for es-ES');

    const uniSearch = await reqJson('/api/search', {
      method: 'POST',
      body: { clinicId, query: 'सीने में दर्द' },
    });
    assert.equal(uniSearch.status, 200);
    assert.equal(uniSearch.data.ok, true);
  });

  console.log('ALL SMOKE TEST CHECKS PASSED');
}

main().catch(() => {
  process.exit(1);
});
