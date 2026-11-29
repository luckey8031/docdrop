import assert from 'node:assert/strict';
import crypto from 'node:crypto';

export const BASE_URL = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/+$/, '');
export const DEFAULT_CLINIC_ID = '11111111-1111-4111-8111-111111111111';

export const PRIORITY_RANK = Object.freeze({
  red_flag: 0,
  urgent: 1,
  normal: 2,
});

function toAlphaTag(num) {
  let n = Math.abs(Math.floor(num));
  let out = '';
  do {
    out = String.fromCharCode(97 + (n % 26)) + out;
    n = Math.floor(n / 26);
  } while (n > 0);
  return out;
}

const randomAlpha = Array.from(crypto.randomBytes(4), (b) => String.fromCharCode(97 + (b % 26))).join('');
export const RUN_TAG = `${toAlphaTag(Date.now())}-${toAlphaTag(process.pid)}-${randomAlpha}`;

let phoneSeq = 100;
let nameSeq = 0;

const RESERVED_PHONES = new Set(['9876543210', '9876500001', '9999900000']);
const usedPhones = new Set(RESERVED_PHONES);

export function uniquePhone() {
  while (true) {
    phoneSeq += 1;
    const pidPart = String(process.pid % 100).padStart(2, '0');
    const randPart = String(crypto.randomInt(0, 100000)).padStart(5, '0');
    const seqPart = String(phoneSeq % 100).padStart(2, '0');
    const candidate = `9${pidPart}${randPart}${seqPart}`;
    if (!usedPhones.has(candidate)) {
      usedPhones.add(candidate);
      return candidate;
    }
  }
}

export function uniquePatientName(prefix = 'E2E Patient') {
  nameSeq += 1;
  return `${prefix} ${RUN_TAG}-${nameSeq}`;
}

export function pick(obj, ...keys) {
  if (!obj || typeof obj !== 'object') return undefined;
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(obj, key) && obj[key] !== undefined) {
      return obj[key];
    }
  }
  return undefined;
}

export async function fetchRaw(path, { method = 'GET', body, headers = {} } = {}) {
  const url = path.startsWith('http') ? path : `${BASE_URL}${path.startsWith('/') ? '' : '/'}${path}`;
  const reqHeaders = { ...headers };
  let payload;
  if (body !== undefined) {
    payload = typeof body === 'string' ? body : JSON.stringify(body);
    if (!reqHeaders['Content-Type'] && !reqHeaders['content-type']) {
      reqHeaders['Content-Type'] = 'application/json';
    }
  }
  const res = await fetch(url, { method, headers: reqHeaders, body: payload, redirect: 'manual' });
  const text = await res.text();
  return {
    status: res.status,
    ok: res.ok,
    headers: res.headers,
    text,
  };
}

export async function fetchJson(path, { method = 'GET', body, headers = {} } = {}) {
  const reqHeaders = {
    Accept: 'application/json',
    ...headers,
  };
  const raw = await fetchRaw(path, { method, body, headers: reqHeaders });
  let data = null;
  try {
    data = raw.text ? JSON.parse(raw.text) : null;
  } catch (err) {
    throw new Error(
      `Expected JSON from ${method} ${path} (HTTP ${raw.status}), got invalid JSON: ${err.message}\nBody snippet: ${raw.text.slice(0, 300)}`
    );
  }
  return {
    status: raw.status,
    ok: raw.ok,
    headers: raw.headers,
    data,
    rawText: raw.text,
  };
}

export function parseCsvLine(line) {
  const fields = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      fields.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  fields.push(current.trim());
  return fields;
}

export async function fetchCsv(path) {
  const raw = await fetchRaw(path, { method: 'GET', headers: { Accept: 'text/csv,text/plain,*/*' } });
  assert.equal(raw.status, 200, `Expected HTTP 200 for CSV ${path}, got ${raw.status}`);
  const ct = (raw.headers.get('content-type') || '').toLowerCase();
  assert.ok(
    ct.includes('csv') || ct.includes('text/plain') || ct.includes('application/octet-stream'),
    `Expected CSV Content-Type for ${path}, got "${ct}"`
  );
  const lines = raw.text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  assert.ok(lines.length >= 2, `Expected header + >=1 data row in CSV ${path}, got ${lines.length} lines`);
  const headers = parseCsvLine(lines[0]);
  const rows = lines.slice(1).map((line) => parseCsvLine(line));
  return { rawText: raw.text, headers, rows, lines, contentType: ct, contentDisposition: raw.headers.get('content-disposition') || '' };
}

export async function discoverClinics() {
  const res = await fetchJson('/api/state');
  assert.equal(res.status, 200, `GET /api/state failed with HTTP ${res.status}`);
  assert.equal(res.data?.ok, true, 'GET /api/state should return ok: true');
  assert.ok(Array.isArray(res.data.clinics) && res.data.clinics.length >= 2, 'Expected >= 2 seeded clinics');

  const primaryClinic =
    res.data.clinics.find((c) => c.id === DEFAULT_CLINIC_ID) ||
    res.data.clinics.find((c) => /careclinic/i.test(c.name || '')) ||
    res.data.clinics[0];

  const secondaryClinic =
    res.data.clinics.find((c) => /city pediatric/i.test(c.name || '')) ||
    res.data.clinics.find((c) => c.id !== primaryClinic.id && pick(c, 'plan_tier', 'planTier') === 'solo') ||
    res.data.clinics.find((c) => c.id !== primaryClinic.id);

  assert.ok(primaryClinic?.id, 'Primary clinic must have an id');
  assert.ok(secondaryClinic?.id && secondaryClinic.id !== primaryClinic.id, 'Secondary clinic must exist with distinct id');

  return {
    clinics: res.data.clinics,
    primaryClinic,
    secondaryClinic,
    state: res.data,
  };
}

export async function getClinicState(clinicId) {
  const qs = clinicId ? `?clinicId=${encodeURIComponent(clinicId)}` : '';
  const res = await fetchJson(`/api/state${qs}`);
  assert.equal(res.status, 200, `GET /api/state${qs} failed with HTTP ${res.status}`);
  assert.equal(res.data?.ok, true, 'GET /api/state must return ok: true');
  return res.data;
}

export function findDrug(state, brandRegex) {
  const inventory = state?.inventory || [];
  return inventory.find((item) => {
    const name = String(pick(item, 'brand_name', 'brandName', 'brand') || '');
    return brandRegex.test(name);
  });
}

export function assertErrorEnvelope(res, allowedStatuses = [400, 404, 409]) {
  assert.ok(
    allowedStatuses.includes(res.status),
    `Expected status in [${allowedStatuses.join(', ')}], got ${res.status} with body: ${res.rawText}`
  );
  assert.equal(res.data?.ok, false, `Error response must have ok: false, got: ${res.rawText}`);
  assert.equal(typeof res.data?.error, 'string', `Error response must have string error, got: ${res.rawText}`);
  assert.ok(res.data.error.trim().length > 0, 'Error message must be non-empty');
}

export function assertQueueSorted(queue) {
  assert.ok(Array.isArray(queue), 'queue must be an array');
  for (let i = 1; i < queue.length; i += 1) {
    const prev = queue[i - 1];
    const curr = queue[i];
    const prevPriority = pick(prev, 'triage_priority', 'triagePriority') || 'normal';
    const currPriority = pick(curr, 'triage_priority', 'triagePriority') || 'normal';
    const prevRank = PRIORITY_RANK[prevPriority] ?? 99;
    const currRank = PRIORITY_RANK[currPriority] ?? 99;

    assert.ok(
      prevRank <= currRank,
      `Queue triage order violated at index ${i}: ${prevPriority} (rank ${prevRank}) appeared before ${currPriority} (rank ${currRank})`
    );

    if (prevRank === currRank) {
      const prevToken = Number(pick(prev, 'token_number', 'tokenNumber'));
      const currToken = Number(pick(curr, 'token_number', 'tokenNumber'));
      if (Number.isFinite(prevToken) && Number.isFinite(currToken)) {
        assert.ok(
          prevToken <= currToken,
          `Equal-priority token order violated at index ${i}: token ${prevToken} appeared before ${currToken}`
        );
      }
    }
  }
}

export function assertAuditChainShape(auditLogs) {
  assert.ok(Array.isArray(auditLogs) && auditLogs.length > 0, 'Expected non-empty auditLogs');
  const ordered = [...auditLogs].sort((a, b) => {
    const idA = Number(pick(a, 'id'));
    const idB = Number(pick(b, 'id'));
    if (Number.isFinite(idA) && Number.isFinite(idB) && idA !== idB) {
      return idA - idB;
    }
    const tA = new Date(pick(a, 'created_at', 'createdAt') || 0).getTime();
    const tB = new Date(pick(b, 'created_at', 'createdAt') || 0).getTime();
    return tA - tB;
  });

  for (let i = 0; i < ordered.length; i += 1) {
    const entry = ordered[i];
    const payloadHash = String(pick(entry, 'payload_hash', 'payloadHash') || '');
    const prevHash = String(pick(entry, 'prev_hash', 'prevHash') || '');
    const actorRole = String(pick(entry, 'actor_role', 'actorRole') || '');
    const actionType = String(pick(entry, 'action_type', 'actionType') || '');
    const entityId = String(pick(entry, 'entity_id', 'entityId') || '');

    assert.match(payloadHash, /^[0-9a-f]{64}$/i, `Invalid 64-hex payload_hash on audit log ${i}: "${payloadHash}"`);
    assert.ok(actorRole.length > 0, `Audit log ${i} missing actor_role`);
    assert.ok(actionType.length > 0, `Audit log ${i} missing action_type`);
    assert.ok(entityId.length > 0, `Audit log ${i} missing entity_id`);

    if (i > 0) {
      const priorHash = String(pick(ordered[i - 1], 'payload_hash', 'payloadHash') || '');
      assert.equal(
        prevHash,
        priorHash,
        `Audit hash chain broken between entries ${i - 1} and ${i}: prev_hash=${prevHash} !== prior payload_hash=${priorHash}`
      );
    }
  }
  return ordered;
}

export async function registerPatient(clinicId, utterance, extra = {}) {
  const res = await fetchJson('/api/reception', {
    method: 'POST',
    body: { clinicId, utterance, ...extra },
  });
  assert.equal(res.status, 200, `POST /api/reception failed (${res.status}): ${res.rawText}`);
  assert.equal(res.data?.ok, true, `POST /api/reception ok !== true: ${res.rawText}`);
  assert.ok(res.data.encounter?.id, 'Reception response missing encounter.id');
  assert.ok(res.data.patient?.id, 'Reception response missing patient.id');
  return res.data;
}

export async function runConsultPipeline(clinicId, opts = {}) {
  const name = opts.name || uniquePatientName('Pipeline');
  const phone = opts.phone || uniquePhone();
  const age = opts.age ?? 34;
  const gender = opts.gender || 'Male';
  const lang = opts.language || 'hi-IN';
  const complaint = opts.complaint || 'mild fever and body ache since 2 days';
  const utterance = opts.utterance || `${name}, ${age} ${gender.toLowerCase()}, ${phone}, ${lang}, General Medicine, ${complaint}`;

  const reception = await registerPatient(clinicId, utterance, opts.receptionExtra || {});
  const encounterId = reception.encounter.id;

  let intake = null;
  if (opts.intakeTranscript !== false) {
    const intakeRes = await fetchJson('/api/intake', {
      method: 'POST',
      body: {
        clinicId,
        encounterId,
        language: lang,
        transcript: opts.intakeTranscript || `Patient confirms ${complaint}, no other issues`,
        confirm: opts.confirmIntake ?? true,
      },
    });
    assert.equal(intakeRes.status, 200, `POST /api/intake failed: ${intakeRes.rawText}`);
    intake = intakeRes.data;
  }

  let vitals = null;
  if (opts.vitals !== false) {
    const vitalsRes = await fetchJson('/api/vitals', {
      method: 'POST',
      body: {
        clinicId,
        encounterId,
        ...(typeof opts.vitals === 'string'
          ? { utterance: opts.vitals }
          : { vitals: opts.vitals || { bp_sys: 120, bp_dia: 80, pulse: 78, spo2: 98, temp_f: 98.8, weight_kg: 68 } }),
      },
    });
    assert.equal(vitalsRes.status, 200, `POST /api/vitals failed: ${vitalsRes.rawText}`);
    vitals = vitalsRes.data;
  }

  let rx = null;
  if (opts.rxText) {
    const rxRes = await fetchJson('/api/rx', {
      method: 'POST',
      body: {
        clinicId,
        encounterId,
        text: opts.rxText,
        ...(opts.commandEdit ? { commandEdit: opts.commandEdit } : {}),
        ...(opts.overrideReason ? { overrideReason: opts.overrideReason } : {}),
      },
    });
    assert.equal(rxRes.status, 200, `POST /api/rx failed: ${rxRes.rawText}`);
    rx = rxRes.data;
  }

  let finalized = null;
  if (opts.finalize) {
    const finRes = await fetchJson('/api/finalize', {
      method: 'POST',
      body: {
        clinicId,
        encounterId,
        ...(opts.overrideReason ? { overrideReason: opts.overrideReason } : {}),
      },
    });
    assert.equal(finRes.status, 200, `POST /api/finalize failed: ${finRes.rawText}`);
    finalized = finRes.data;
  }

  return {
    reception,
    encounterId,
    patientId: reception.patient.id,
    intake,
    vitals,
    rx,
    finalized,
  };
}

export function uniqueUnicodePatientName(nativePrefix, asciiFallback = 'U') {
  nameSeq += 1;
  const prefix = nativePrefix && String(nativePrefix).trim() ? String(nativePrefix).trim() : asciiFallback;
  return `${prefix} ${RUN_TAG}-${nameSeq}`;
}

export function extractPillGuide(finalizeData) {
  return String(
    pick(finalizeData?.encounter, 'pill_guide_script', 'pillGuideScript') ||
      finalizeData?.pillGuideScript ||
      ''
  );
}

export function extractPreferredLang(patient) {
  return pick(patient, 'preferred_lang', 'preferredLang');
}

export function extractIntakeLang(encounter) {
  const intakeJson = pick(encounter, 'intake_json', 'intakeJson');
  return intakeJson && typeof intakeJson === 'object' ? intakeJson.language : undefined;
}

export async function getWisprStatus(clinicId, action = 'status', query = '') {
  const params = new URLSearchParams();
  if (clinicId) params.set('clinicId', clinicId);
  if (action) params.set('action', action);
  if (query) params.set('query', query);
  const res = await fetchJson(`/api/wispr?${params.toString()}`);
  assert.equal(res.status, 200, `GET /api/wispr failed (${res.status}): ${res.rawText}`);
  assert.equal(res.data?.ok, true, `GET /api/wispr ok !== true: ${res.rawText}`);
  return res.data;
}

export async function ingestWisprNote(clinicId, payload = {}) {
  return fetchJson('/api/wispr', {
    method: 'POST',
    body: { clinicId, ...payload },
  });
}

export function assertHealthFlags(healthData) {
  assert.ok(healthData && typeof healthData === 'object', 'Health payload must be an object');
  assert.equal(healthData.ok, true, 'Health ok must be true');
  assert.equal(healthData.dbConnected, true, 'Health dbConnected must be true');
  assert.equal(typeof healthData.geminiConfigured, 'boolean', 'geminiConfigured must be boolean');
  assert.equal(typeof healthData.googleHealthConfigured, 'boolean', 'googleHealthConfigured must be boolean');
  assert.equal(typeof healthData.firebaseConfigured, 'boolean', 'firebaseConfigured must be boolean');
  assert.equal(typeof healthData.wisprMcpConfigured, 'boolean', 'wisprMcpConfigured must be boolean');
  assert.equal(typeof healthData.wisprMcpUrl, 'string', 'wisprMcpUrl must be string');
  assert.match(healthData.wisprMcpUrl, /api\.wisprflow\.ai\/connect\/mcp/i);
  assert.equal(healthData.allLanguagesSupported, true, 'allLanguagesSupported must be true');
  assert.ok(['gemini', 'local_fallback'].includes(healthData.mode), `Unexpected health mode: ${healthData.mode}`);
}
