import crypto from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { clampVitals, normalizeSalt } from "./dataQuality.ts";

export type TriagePriority = "normal" | "urgent" | "red_flag";

export type RxItem = {
  brand: string;
  salt: string;
  salt_class: string;
  pediatric_safe?: boolean;
  max_single_mg?: number;
  freq: string;
  days: number;
  dose_mg?: number;
  instructions?: string;
};

export type SafetyWarning = {
  severity: "blocker" | "warning";
  code:
    | "ALLERGY_CROSS_REACTIVITY"
    | "DUPLICATE_ACTIVE_SALT"
    | "PEDIATRIC_DOSING_BOUND";
  message: string;
  drugs?: string[];
};

export type AuditLogRow = {
  id?: number | string;
  clinic_id: string;
  actor_role: string;
  action_type: string;
  entity_id: string;
  prev_hash: string;
  payload_hash: string;
  metadata: unknown;
  created_at?: string | Date;
};

export interface AuditQueryClient {
  query(
    sql: string,
    params?: unknown[]
  ): Promise<{ rows: Record<string, unknown>[] }>;
}

export const GENESIS_PREV_HASH = "GENESIS_0000000000000000";

const RED_FLAG_TEXT_RULES: ReadonlyArray<{ pattern: RegExp; reason: string }> = [
  {
    pattern:
      /(?:\b(?:chest pain|chest tightness|seene mein dard|seene mein|seene me|chhati mein)\b|सीने में दर्द|सीने में जकड़न|सीने में भारीपन|छाती में दर्द|छातीत दुखणे|छातीत दुखत|छातीत जडपणा|நெஞ்சு வலி|நெஞ்சு இறுக்கம்|மார்பு வலி|ಎದೆ ನೋವು|ಎದೆ ಬಿಗಿತ|বুকে ব্যথা|বুকে চাপ|বুকুত বিষ|ఛాతీ నొప్పి|ఛాతీలో నొప్పి|നെഞ്ചു വേദന|നെഞ്ചുവേദന|છાતીમાં દુખાવો|ਛਾਤੀ ਵਿੱਚ ਦਰਦ|ਸੀਨੇ ਵਿੱਚ ਦਰਦ|ଛାତିରେ ଯନ୍ତ୍ରଣା|سینے میں درد|سینے میں جکڑن|ألم في الصدر|ألم الصدر|ضيق في الصدر|dolor de pecho|dolor en el pecho|opresión en el pecho|douleur thoracique|douleur à la poitrine|dor no peito|dor torácica|Brustschmerzen|dolore al petto|胸痛|胸闷|胸の痛み|胸が苦しい|가슴 통증|흉통|боль в груди)/iu,
    reason: "Red-flag symptom: acute chest pain or chest tightness",
  },
  {
    pattern:
      /(?:\b(?:radiation|radiating)\b|बाएं हाथ में दर्द|हाथ में फैल|कंधे में दर्द|جبڑے میں درد|تنتشر|irradiating|irradiando|irradiant|ausstrahlend|左腕に放散|放射痛)/iu,
    reason: "Red-flag symptom: pain radiation",
  },
  {
    pattern:
      /(?:\b(?:sweating|paseena)\b|पसीना|घाम|வியர்வை|ಬೆವರು|ঘাম|చెమట|വിയർപ്പ്|પરસેવો|ਪਸੀਨਾ|پسینہ|تعرق|sudoración|transpiration|Schwitzen|suor|出汗|発汗|식은땀)/iu,
    reason: "Red-flag symptom: acute diaphoresis / sweating",
  },
  {
    pattern:
      /(?:\b(?:breathless|breathlessness|shortness of breath|saans phoolna|saans phool)\b|सांस फूलना|सांस लेने में तकलीफ|सांस की तकलीफ|श्वास लागणे|दम लागणे|மூச்சு திணறல்|மூச்சுத் திணறல்|ಉಸಿರಾಟದ ತೊಂದರೆ|শ্বাসকষ্ট|శ్వాస ఆడకపోవడం|శ్వాస తీసుకోవడంలో ఇబ్బంది|ശ്വാസംമുട്ടൽ|શ્વાસ લેવામાં તકલીફ|ਸਾਹ ਫੁੱਲਣਾ|سانس پھولنا|ضيق في التنفس|ضيق التنفس|dificultad para respirar|falta de aire|essoufflement|falta de ar|Atemnot|呼吸困难|息切れ|호흡곤란|одышка)/iu,
    reason: "Red-flag symptom: acute breathlessness / respiratory distress",
  },
  {
    pattern:
      /(?:\b(?:unconscious|behosh|seizure|fits)\b|बेहोश|बेहोशी|मूर्च्छा|दौरा|दौरे|झटके|बेशुद्ध|मूर्छित|மயக்கம்|வலிப்பு|ಪ್ರಜ್ಞೆ ತಪ್ಪಿದ|ಮೂರ್ಛೆ|অজ্ঞান|খিঁচুনি|స్పృహ కోల్పోవడం|మూర్ఛ|ബോധക്ഷയം|അപസ്മാരം|બેભાન|ખેંચ|ਬੇਹੋਸ਼|ਦੌਰਾ|بے ہوش|دورہ|فقدان الوعي|نوبة|inconsciente|convulsión|convulsiones|évanouissement|desmaio|bewusstlos|Krampfanfall|失去意识|抽搐|意識不明|けいれん|의식 소실|발작)/iu,
    reason: "Red-flag symptom: unconsciousness or seizure",
  },
];

/**
 * 100% deterministic zero-LLM clinical priority classifier.
 */
export function evaluateTriage(
  chiefComplaint: string,
  intake: Record<string, unknown>,
  vitals: Record<string, unknown>,
  age: number
): { priority: TriagePriority; reasons: string[] } {
  const safeComplaint =
    typeof chiefComplaint === "string" ? chiefComplaint.normalize("NFC") : "";
  let intakeText = "";
  if (intake && typeof intake === "object") {
    try {
      intakeText = JSON.stringify(intake).normalize("NFC");
    } catch {
      intakeText = "";
    }
  }
  const combinedText = `${safeComplaint} ${intakeText}`.toLowerCase();
  const v = clampVitals(vitals ?? {});

  const redFlagReasons: string[] = [];

  for (const rule of RED_FLAG_TEXT_RULES) {
    if (rule.pattern.test(combinedText)) {
      redFlagReasons.push(rule.reason);
    }
  }

  if (typeof v.spo2 === "number" && v.spo2 < 92) {
    redFlagReasons.push(`Critical Hypoxia: SpO2 ${v.spo2}% (< 92%)`);
  }

  if (typeof v.bp_sys === "number" && v.bp_sys >= 180) {
    redFlagReasons.push(
      `Hypertensive Crisis: Systolic BP ${v.bp_sys} mmHg (>= 180)`
    );
  }

  if (typeof v.bp_dia === "number" && v.bp_dia >= 120) {
    redFlagReasons.push(
      `Hypertensive Crisis: Diastolic BP ${v.bp_dia} mmHg (>= 120)`
    );
  }

  if (
    typeof age === "number" &&
    Number.isFinite(age) &&
    age >= 0 &&
    age <= 1 &&
    typeof v.temp_f === "number" &&
    v.temp_f >= 102
  ) {
    redFlagReasons.push(
      `High Infant Fever: ${v.temp_f}°F in infant (age ${age} <= 1)`
    );
  }

  if (redFlagReasons.length > 0) {
    return { priority: "red_flag", reasons: redFlagReasons };
  }

  const urgentReasons: string[] = [];

  if (typeof v.bp_sys === "number" && v.bp_sys >= 150) {
    urgentReasons.push(`Elevated Systolic BP: ${v.bp_sys} mmHg (>= 150)`);
  }

  if (typeof v.temp_f === "number" && v.temp_f >= 101) {
    urgentReasons.push(`High Fever: ${v.temp_f}°F (>= 101°F)`);
  }

  if (typeof v.pulse === "number" && v.pulse >= 120) {
    urgentReasons.push(`Tachycardia: Pulse ${v.pulse} bpm (>= 120)`);
  }

  if (urgentReasons.length > 0) {
    return { priority: "urgent", reasons: urgentReasons };
  }

  return { priority: "normal", reasons: [] };
}

const PENICILLIN_CROSS_REACTIVE_TERMS = [
  "amoxicillin",
  "ampicillin",
  "piperacillin",
  "augmentin",
  "amoxyclav",
  "penicillin",
];

const SULFA_CROSS_REACTIVE_TERMS = [
  "sulfa",
  "sulfamethoxazole",
  "sulfonamide",
  "cotrimoxazole",
];

/**
 * 100% deterministic zero-LLM prescription safety blocker engine.
 */
export function checkPrescriptionSafety(
  rxList: RxItem[],
  allergies: string[],
  age: number,
  weightKg?: number | null
): { blocked: boolean; warnings: SafetyWarning[] } {
  const safeRxList = Array.isArray(rxList) ? rxList : [];
  const safeAllergies = Array.isArray(allergies)
    ? allergies
        .map((a) => (typeof a === "string" ? a.trim().toLowerCase() : ""))
        .filter((a) => a.length > 0)
    : [];

  const warnings: SafetyWarning[] = [];

  const hasPenicillinAllergy = safeAllergies.some((a) =>
    a.includes("penicillin")
  );
  const hasSulfaAllergy = safeAllergies.some((a) => a.includes("sulfa"));

  // 1. Allergy cross-reactivity
  for (const item of safeRxList) {
    const brandLower = (item.brand ?? "").toLowerCase();
    const saltClassLower = (item.salt_class ?? "").toLowerCase();
    const salts = normalizeSalt(item.salt ?? "");
    const combinedSaltAndBrand = `${salts.join(" ")} ${brandLower}`;

    let allergyMatched = false;

    if (hasPenicillinAllergy) {
      const isPenicillinClass =
        saltClassLower === "penicillin" ||
        saltClassLower.includes("penicillin") ||
        saltClassLower.includes("beta-lactam") ||
        saltClassLower.includes("beta lactam");
      const hasPenicillinToken = PENICILLIN_CROSS_REACTIVE_TERMS.some((term) =>
        combinedSaltAndBrand.includes(term)
      );
      if (isPenicillinClass || hasPenicillinToken) {
        allergyMatched = true;
        warnings.push({
          severity: "blocker",
          code: "ALLERGY_CROSS_REACTIVITY",
          message: `BLOCKER: ${item.brand} (${item.salt}) is contraindicated due to documented Penicillin allergy cross-reactivity. Substitute with non-beta-lactam alternative (e.g., Azithral 500).`,
          drugs: [item.brand],
        });
      }
    }

    if (!allergyMatched && hasSulfaAllergy) {
      const isSulfaClass =
        saltClassLower.includes("sulfa") ||
        saltClassLower.includes("sulfonamide");
      const hasSulfaToken = SULFA_CROSS_REACTIVE_TERMS.some((term) =>
        combinedSaltAndBrand.includes(term)
      );
      if (isSulfaClass || hasSulfaToken) {
        allergyMatched = true;
        warnings.push({
          severity: "blocker",
          code: "ALLERGY_CROSS_REACTIVITY",
          message: `BLOCKER: ${item.brand} (${item.salt}) is contraindicated due to documented Sulfa allergy.`,
          drugs: [item.brand],
        });
      }
    }

    if (!allergyMatched && safeAllergies.length > 0) {
      const directMatch = safeAllergies.find(
        (allergy) =>
          allergy.length >= 3 &&
          (salts.some((s) => s.includes(allergy) || allergy.includes(s)) ||
            brandLower.includes(allergy) ||
            saltClassLower.includes(allergy))
      );
      if (directMatch) {
        warnings.push({
          severity: "blocker",
          code: "ALLERGY_CROSS_REACTIVITY",
          message: `BLOCKER: ${item.brand} (${item.salt}) matches documented allergy (${directMatch}).`,
          drugs: [item.brand],
        });
      }
    }
  }

  // 2. Duplicate active salt across 2+ prescribed drugs
  const seenSaltToBrand = new Map<string, string>();
  const reportedDuplicateKeys = new Set<string>();

  for (const item of safeRxList) {
    const salts = normalizeSalt(item.salt ?? "");
    for (const activeSalt of salts) {
      const firstBrand = seenSaltToBrand.get(activeSalt);
      if (firstBrand !== undefined) {
        const dedupKey = `${activeSalt}::${firstBrand}::${item.brand}`;
        if (!reportedDuplicateKeys.has(dedupKey)) {
          reportedDuplicateKeys.add(dedupKey);
          warnings.push({
            severity: "blocker",
            code: "DUPLICATE_ACTIVE_SALT",
            message: `BLOCKER: Duplicate active salt "${activeSalt}" found in ${firstBrand} and ${item.brand} — risk of cumulative toxicity/overdose.`,
            drugs: [firstBrand, item.brand],
          });
        }
      } else {
        seenSaltToBrand.set(activeSalt, item.brand);
      }
    }
  }

  // 3. Pediatric dosing bound (< 12 yrs)
  if (typeof age === "number" && Number.isFinite(age) && age < 12) {
    const hasWeight =
      typeof weightKg === "number" && Number.isFinite(weightKg) && weightKg > 0;
    const maxAllowedMg = hasWeight ? Math.round(weightKg * 15 * 10) / 10 : 250;

    for (const item of safeRxList) {
      const doseMg =
        typeof item.dose_mg === "number" && Number.isFinite(item.dose_mg)
          ? item.dose_mg
          : typeof item.max_single_mg === "number" &&
              Number.isFinite(item.max_single_mg)
            ? item.max_single_mg
            : undefined;

      const unsafeFlag = item.pediatric_safe === false;
      const exceedsBound = doseMg !== undefined && doseMg > maxAllowedMg;

      if (unsafeFlag || exceedsBound) {
        const weightNote = hasWeight
          ? `${weightKg} kg child max ${maxAllowedMg} mg/dose (15 mg/kg)`
          : `pediatric cap ${maxAllowedMg} mg/dose (weight unknown)`;
        warnings.push({
          severity: "blocker",
          code: "PEDIATRIC_DOSING_BOUND",
          message: `BLOCKER: ${item.brand}${doseMg !== undefined ? ` (${doseMg} mg)` : ""} exceeds pediatric safety bound for age ${age} (${weightNote}). Use a weight-adjusted pediatric formulation such as Calpol Pediatric Syrup.`,
          drugs: [item.brand],
        });
      }
    }
  }

  const blocked = warnings.some((w) => w.severity === "blocker");
  return { blocked, warnings };
}

/**
 * Recursively sorts object keys alphabetically, honors toJSON()/Date, omits
 * undefined object properties, and maps array undefined / non-finite numbers
 * to null so JS values match Postgres JSONB roundtrips deterministically.
 */
export function canonicalizeJson(value: unknown): unknown {
  if (value === null) {
    return null;
  }

  if (typeof value === "string" || typeof value === "boolean") {
    return value;
  }

  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }

  if (
    typeof value === "undefined" ||
    typeof value === "function" ||
    typeof value === "symbol"
  ) {
    return undefined;
  }

  if (
    typeof value === "object" &&
    "toJSON" in value &&
    typeof (value as { toJSON?: unknown }).toJSON === "function"
  ) {
    return canonicalizeJson((value as { toJSON: () => unknown }).toJSON());
  }

  if (Array.isArray(value)) {
    return value.map((item) => {
      const canonical = canonicalizeJson(item);
      return canonical === undefined ? null : canonical;
    });
  }

  if (typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const sortedKeys = Object.keys(obj).sort();
    const out: Record<string, unknown> = {};
    for (const key of sortedKeys) {
      const canonical = canonicalizeJson(obj[key]);
      if (canonical !== undefined) {
        out[key] = canonical;
      }
    }
    return out;
  }

  return undefined;
}

/**
 * Computes SHA-256 hex digest using exact outer 5-key insertion order
 * { clinicId, actorRole, actionType, entityId, metadata: canonicalizeJson(metadata ?? {}) }
 * prefixed by `${prevHash}|` — matching db/init.sql genesis seed hash.
 */
export function computeAuditPayloadHash(
  prevHash: string,
  clinicId: string,
  actorRole: string,
  actionType: string,
  entityId: string,
  metadata: unknown
): string {
  const canonicalMeta = canonicalizeJson(metadata ?? {});
  const payload = JSON.stringify({
    clinicId,
    actorRole,
    actionType,
    entityId,
    metadata: canonicalMeta === undefined ? {} : canonicalMeta,
  });
  return crypto
    .createHash("sha256")
    .update(`${prevHash}|${payload}`)
    .digest("hex");
}

/**
 * Appends a tamper-evident SHA-256 chained audit row for the given clinic.
 */
export async function appendAuditChain(
  clientOrPool: Pool | PoolClient | AuditQueryClient,
  clinicId: string,
  actorRole: string,
  actionType: string,
  entityId: string,
  metadata: Record<string, unknown>
): Promise<string> {
  const executor = clientOrPool as AuditQueryClient;
  const latestRes = await executor.query(
    `SELECT payload_hash FROM audit_logs WHERE clinic_id = $1 ORDER BY id DESC LIMIT 1`,
    [clinicId]
  );

  const rawPrev = latestRes.rows[0]?.payload_hash;
  const prevHash =
    typeof rawPrev === "string" && rawPrev.length > 0
      ? rawPrev
      : GENESIS_PREV_HASH;

  const canonicalMeta = canonicalizeJson(metadata ?? {});
  const safeMeta = canonicalMeta === undefined ? {} : canonicalMeta;
  const payloadHash = computeAuditPayloadHash(
    prevHash,
    clinicId,
    actorRole,
    actionType,
    entityId,
    safeMeta
  );

  await executor.query(
    `INSERT INTO audit_logs (clinic_id, actor_role, action_type, entity_id, prev_hash, payload_hash, metadata)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
    [
      clinicId,
      actorRole,
      actionType,
      entityId,
      prevHash,
      payloadHash,
      JSON.stringify(safeMeta),
    ]
  );

  return payloadHash;
}

/**
 * Verifies an audit log chain from genesis through all rows.
 * Accepts empty arrays (returns true), ASC or DESC order (if id is present or
 * genesis sits at the tail), and stringified or parsed metadata.
 */
export function verifyAuditChain(logs: AuditLogRow[]): boolean {
  if (!Array.isArray(logs)) {
    return false;
  }
  if (logs.length === 0) {
    return true;
  }

  let ordered = [...logs];
  const allHaveId = ordered.every(
    (row) => row.id !== undefined && row.id !== null && `${row.id}`.trim() !== ""
  );

  if (allHaveId) {
    ordered.sort((a, b) => {
      const numA = Number(a.id);
      const numB = Number(b.id);
      if (Number.isFinite(numA) && Number.isFinite(numB)) {
        return numA - numB;
      }
      return String(a.id).localeCompare(String(b.id));
    });
  } else if (
    ordered.length > 1 &&
    ordered[0].prev_hash !== GENESIS_PREV_HASH &&
    ordered[ordered.length - 1].prev_hash === GENESIS_PREV_HASH
  ) {
    ordered = ordered.reverse();
  }

  if (ordered[0].prev_hash !== GENESIS_PREV_HASH) {
    return false;
  }

  for (let i = 0; i < ordered.length; i += 1) {
    const row = ordered[i];
    if (i > 0 && row.prev_hash !== ordered[i - 1].payload_hash) {
      return false;
    }

    let parsedMetadata: unknown = row.metadata;
    if (typeof parsedMetadata === "string") {
      try {
        parsedMetadata = JSON.parse(parsedMetadata);
      } catch {
        return false;
      }
    }
    if (parsedMetadata === null || parsedMetadata === undefined) {
      parsedMetadata = {};
    }

    const expectedHash = computeAuditPayloadHash(
      row.prev_hash,
      row.clinic_id,
      row.actor_role,
      row.action_type,
      row.entity_id,
      parsedMetadata
    );

    if (expectedHash !== row.payload_hash) {
      return false;
    }
  }

  return true;
}
