/**
 * Grounded Reception Voice Intake Extractor (English + Roman Hindi/Hinglish + Devanagari).
 *
 * Guarantees:
 * - Extracts patient_name, age + age_unit, explicitly stated gender, phone,
 *   explicitly stated preferred_language, and reason_for_visit (preserving duration & negation).
 * - Retains exact supporting `evidence` phrase from the transcript for every filled field.
 * - Leaves missing values empty (`null`) — never invents default age, gender, or language.
 * - Flags ambiguous values and incomplete phone numbers.
 * - Distinguishes the patient from a parent, spouse, or other accompanying speaker.
 * - Speaking Hinglish does NOT establish preferred_language.
 * - A name does NOT establish gender.
 * - Symptoms do NOT establish a diagnosis.
 * - Supports follow-up spoken corrections ("Age 32 ki jagah 34 kar do") that patch ONLY
 *   the targeted field while preserving all other confirmed fields and manual edits.
 */

export type AgeUnit = "years" | "months" | "weeks" | "days";
export type ExplicitGender = "Male" | "Female" | "Other";

export interface ExtractedField<T> {
  value: T | null;
  evidence: string | null;
  ambiguous?: boolean;
  flag?: string | null;
}

export interface ReceptionDraftFields {
  patient_name: ExtractedField<string>;
  age: ExtractedField<number>;
  age_unit: ExtractedField<AgeUnit>;
  gender: ExtractedField<ExplicitGender>;
  phone: ExtractedField<string>;
  preferred_language: ExtractedField<string>;
  reason_for_visit: ExtractedField<string>;
}

export interface ReceptionIntakeDraft {
  transcript: string;
  fields: ReceptionDraftFields;
  warnings: string[];
  /** Explicit non-diagnostic clinical safety guarantee */
  no_diagnosis_inferred: true;
}

export type ReceptionFieldKey = keyof ReceptionDraftFields;

// ---------------------------------------------------------------------------
// Devanagari digit & number word normalization helpers
// ---------------------------------------------------------------------------

const DEVANAGARI_DIGITS: Record<string, string> = {
  "०": "0",
  "१": "1",
  "२": "2",
  "३": "3",
  "४": "4",
  "५": "5",
  "६": "6",
  "७": "7",
  "८": "8",
  "९": "9",
};

function normalizeDevanagariDigits(text: string): string {
  return text.replace(/[०-९]/g, (ch) => DEVANAGARI_DIGITS[ch] ?? ch);
}

const SINGLE_DIGIT_WORDS: Record<string, string> = {
  // English
  zero: "0",
  oh: "0",
  o: "0",
  one: "1",
  two: "2",
  three: "3",
  four: "4",
  five: "5",
  six: "6",
  seven: "7",
  eight: "8",
  nine: "9",
  // Roman Hindi
  shunya: "0",
  sunya: "0",
  sifar: "0",
  ek: "1",
  do: "2",
  teen: "3",
  tin: "3",
  char: "4",
  chaar: "4",
  panch: "5",
  paanch: "5",
  chhah: "6",
  chhe: "6",
  che: "6",
  saat: "7",
  sat: "7",
  aath: "8",
  ath: "8",
  nau: "9",
  no: "9",
  // Devanagari Hindi
  शून्य: "0",
  सिफर: "0",
  एक: "1",
  दो: "2",
  तीन: "3",
  चार: "4",
  पांच: "5",
  पाँच: "5",
  छह: "6",
  छे: "6",
  सात: "7",
  आठ: "8",
  नौ: "9",
};

const NUMBER_WORDS_TO_INT: Record<string, number> = {
  // English 0..90
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
  hundred: 100,
  // Roman Hindi 1..90
  ek: 1,
  do: 2,
  teen: 3,
  char: 4,
  chaar: 4,
  panch: 5,
  paanch: 5,
  chhah: 6,
  chhe: 6,
  saat: 7,
  aath: 8,
  nau: 9,
  das: 10,
  gyarah: 11,
  barah: 12,
  terah: 13,
  chaudah: 14,
  pandrah: 15,
  solah: 16,
  satrah: 17,
  atharah: 18,
  unnis: 19,
  bees: 20,
  ikkis: 21,
  bais: 22,
  teis: 23,
  chaubis: 24,
  pachis: 25,
  pachchis: 25,
  chhabbis: 26,
  sattais: 27,
  atthais: 28,
  untis: 29,
  tees: 30,
  ikattis: 31,
  battis: 32,
  taintis: 33,
  chautis: 34,
  chauntis: 34,
  paintis: 35,
  chhattis: 36,
  saintis: 37,
  adtis: 38,
  untalis: 39,
  chalis: 40,
  iktalis: 41,
  bayalis: 42,
  taintalis: 43,
  chauwalis: 44,
  paintalis: 45,
  chhiyalis: 46,
  saintalis: 47,
  adtalis: 48,
  unchas: 49,
  pachas: 50,
  ikyavan: 51,
  bavan: 52,
  tirpan: 53,
  chauvan: 54,
  pachpan: 55,
  chhappan: 56,
  sattavan: 57,
  atthavan: 58,
  unsath: 59,
  saath: 60,
  sath: 60,
  iksath: 61,
  basath: 62,
  tirsath: 63,
  chausath: 64,
  painsath: 65,
  chhiyasath: 66,
  sadsath: 67,
  adsath: 68,
  unhattar: 69,
  sattar: 70,
  ikhattar: 71,
  bahattar: 72,
  tihattar: 73,
  chauhattar: 74,
  pachhattar: 75,
  chhihattar: 76,
  sathattar: 77,
  athhattar: 78,
  unyasi: 79,
  assi: 80,
  nabbe: 90,
  sau: 100,
  // Devanagari Hindi common numbers
  एक: 1,
  दो: 2,
  तीन: 3,
  चार: 4,
  पांच: 5,
  पाँच: 5,
  छह: 6,
  छे: 6,
  सात: 7,
  आठ: 8,
  नौ: 9,
  दस: 10,
  ग्यारह: 11,
  बारह: 12,
  पंद्रह: 15,
  अठारह: 18,
  बीस: 20,
  पच्चीस: 25,
  तीस: 30,
  बत्तीस: 32,
  चौंतीस: 34,
  पैंतीस: 35,
  चालीस: 40,
  पैंतालीस: 45,
  पचास: 50,
  साठ: 60,
  पैंसठ: 65,
  सत्तर: 70,
  अस्सी: 80,
  नब्बे: 90,
};

function parseSpokenNumber(raw: string): number | null {
  const cleaned = normalizeDevanagariDigits(raw)
    .toLowerCase()
    .replace(/[-,]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) return null;
  if (/^\d+(?:\.\d+)?$/.test(cleaned)) {
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : null;
  }

  // Handle "two and a half" / "dedh" / "dhai" / "saade ..."
  if (cleaned === "dedh" || cleaned === "डेढ़") return 1.5;
  if (cleaned === "dhai" || cleaned === "ढाई") return 2.5;
  const halfMatch = cleaned.match(/^(.+?)\s+and\s+a\s+half$/);
  if (halfMatch) {
    const base = parseSpokenNumber(halfMatch[1]);
    return base !== null ? base + 0.5 : null;
  }

  const tokens = cleaned.split(" ").filter(Boolean);
  if (tokens.length === 1 && tokens[0] in NUMBER_WORDS_TO_INT) {
    return NUMBER_WORDS_TO_INT[tokens[0]];
  }
  if (
    tokens.length === 2 &&
    tokens[0] in NUMBER_WORDS_TO_INT &&
    tokens[1] in NUMBER_WORDS_TO_INT
  ) {
    const first = NUMBER_WORDS_TO_INT[tokens[0]];
    const second = NUMBER_WORDS_TO_INT[tokens[1]];
    if (first >= 20 && first % 10 === 0 && second > 0 && second < 10) {
      return first + second;
    }
  }
  return null;
}

function emptyField<T>(): ExtractedField<T> {
  return { value: null, evidence: null };
}

// ---------------------------------------------------------------------------
// 1. Phone extraction (digits + Hindi/English digit words + corrections)
// ---------------------------------------------------------------------------

function extractPhoneFromSegment(segment: string): {
  digits: string;
  evidence: string;
} | null {
  const normalized = normalizeDevanagariDigits(segment);

  // First check explicit digit sequences (with optional +91, spaces, hyphens)
  const digitMatches = Array.from(
    normalized.matchAll(/(?:\+?91[\s-]?)?(?:0[\s-]?)?(\d[\d\s-]{5,15}\d)/g)
  );
  if (digitMatches.length > 0) {
    // Prefer the LAST phone-like sequence (handles spoken corrections like "9876543210 nahi 9876543219")
    for (let i = digitMatches.length - 1; i >= 0; i -= 1) {
      const m = digitMatches[i];
      const fullMatch = m[0].trim();
      const rawDigits = fullMatch.replace(/\D/g, "");
      // Avoid mistaking 2-digit age + year for phone; phone-like sequence must have >= 6 digits
      if (rawDigits.length >= 6) {
        let stripped = rawDigits;
        if (stripped.length === 12 && stripped.startsWith("91")) {
          stripped = stripped.slice(2);
        } else if (stripped.length === 11 && stripped.startsWith("0")) {
          stripped = stripped.slice(1);
        }
        return { digits: stripped, evidence: fullMatch };
      }
    }
  }

  // Next check spoken digit words (English + Roman Hindi + Devanagari)
  // Support "double 9" / "triple 0" as well
  const tokenRegex = /[\p{L}\p{M}\d]+/gu;
  const tokens: Array<{ word: string; start: number; end: number }> = [];
  for (const m of normalized.matchAll(tokenRegex)) {
    tokens.push({
      word: m[0],
      start: m.index ?? 0,
      end: (m.index ?? 0) + m[0].length,
    });
  }

  let bestRun: { digits: string; start: number; end: number } | null = null;
  let i = 0;
  while (i < tokens.length) {
    let runDigits = "";
    const runStart = tokens[i].start;
    let runEnd = tokens[i].end;
    let j = i;

    while (j < tokens.length) {
      const w = tokens[j].word.toLowerCase();
      if (/^\d+$/.test(w)) {
        runDigits += w;
        runEnd = tokens[j].end;
        j += 1;
      } else if ((w === "double" || w === "triple") && j + 1 < tokens.length) {
        const nextW = tokens[j + 1].word.toLowerCase();
        const nextDigit = /^\d$/.test(nextW)
          ? nextW
          : SINGLE_DIGIT_WORDS[nextW];
        if (nextDigit) {
          runDigits += nextDigit.repeat(w === "double" ? 2 : 3);
          runEnd = tokens[j + 1].end;
          j += 2;
        } else {
          break;
        }
      } else if (w in SINGLE_DIGIT_WORDS) {
        // Guard: "no" is negation in English unless surrounded by other digits
        if (w === "no" && runDigits.length === 0) break;
        runDigits += SINGLE_DIGIT_WORDS[w];
        runEnd = tokens[j].end;
        j += 1;
      } else {
        break;
      }
    }

    if (runDigits.length >= 6) {
      let stripped = runDigits;
      if (stripped.length === 12 && stripped.startsWith("91")) {
        stripped = stripped.slice(2);
      } else if (stripped.length === 11 && stripped.startsWith("0")) {
        stripped = stripped.slice(1);
      }
      bestRun = { digits: stripped, start: runStart, end: runEnd };
      i = j;
    } else {
      i += 1;
    }
  }

  if (bestRun) {
    return {
      digits: bestRun.digits,
      evidence: segment.slice(bestRun.start, bestRun.end).trim(),
    };
  }

  return null;
}

function extractPhone(transcript: string): {
  field: ExtractedField<string>;
  warning: string | null;
} {
  // Check for explicit last-digit correction: "last digit 8 nahi 9 hai"
  const found = extractPhoneFromSegment(transcript);
  if (!found) {
    return { field: emptyField<string>(), warning: null };
  }

  let digits = found.digits;
  let evidence = found.evidence;

  const lastDigitCorr = normalizeDevanagariDigits(transcript).match(
    /last\s+digit\s+\d\s+(?:nahi|not|ki\s+jagah)\s+(\d)/i
  );
  if (lastDigitCorr && digits.length >= 6) {
    digits = digits.slice(0, -1) + lastDigitCorr[1];
    evidence = `${evidence} (${lastDigitCorr[0]})`;
  }

  if (digits.length !== 10) {
    const flag =
      digits.length < 10
        ? `Incomplete phone number (${digits.length} digits; expected 10)`
        : `Phone number has ${digits.length} digits (expected 10)`;
    return {
      field: {
        value: digits,
        evidence,
        ambiguous: true,
        flag,
      },
      warning: flag,
    };
  }

  return {
    field: {
      value: digits,
      evidence,
      ambiguous: false,
      flag: null,
    },
    warning: null,
  };
}

// ---------------------------------------------------------------------------
// 2. Age & Age Unit extraction (with spoken corrections & ambiguity detection)
// ---------------------------------------------------------------------------

function normalizeAgeUnit(rawUnit: string): AgeUnit {
  const u = rawUnit.toLowerCase().trim();
  if (/^(?:month|months|mo|mos|mth|mths|mahina|mahine|mahino|महीना|महीने|माह)$/.test(u)) {
    return "months";
  }
  if (/^(?:week|weeks|wk|wks|hafta|hafte|हफ्ता|हफ्ते|सप्ताह)$/.test(u)) {
    return "weeks";
  }
  if (/^(?:day|days|din|दिन)$/.test(u)) {
    return "days";
  }
  return "years";
}

function extractAge(transcript: string): {
  age: ExtractedField<number>;
  unit: ExtractedField<AgeUnit>;
  warning: string | null;
} {
  const normalized = normalizeDevanagariDigits(transcript);

  // 1. Explicit correction patterns FIRST (highest priority):
  // e.g. "Age 32 ki jagah 34 kar do", "age 32 nahi 34 hai", "umar 40 ki jagah 42",
  // "actually 34 not 32", "change age from 32 to 34", "age change to 34"
  const correctionPatterns: RegExp[] = [
    /(?:age|umar|उम्र)\s+(?:\d+(?:\.\d+)?|[a-zA-Z\u0900-\u097F-]+(?:\s+[a-zA-Z\u0900-\u097F-]+)?)\s*(?:years?|yrs?|saal|साल|months?|mahine|महीने|weeks?|hafte|days?|din)?\s*(?:ki\s+jagah|nahi|nahin|नहीं|की\s+जगह|not|instead\s+of|->|to)[,\s]+(\d+(?:\.\d+)?|[a-zA-Z\u0900-\u097F-]+(?:\s+[a-zA-Z\u0900-\u097F-]+)?)\s*(years?|yrs?|y\/o|yo|saal|साल|months?|mos?|mahine|mahina|महीने|महीना|weeks?|wks?|hafte|hafta|days?|din|दिन)?/i,
    /(?:change|update)\s+(?:the\s+)?(?:age|umar)\s+(?:from\s+\S+\s+)?to\s+(\d+(?:\.\d+)?|[a-zA-Z\u0900-\u097F-]+(?:\s+[a-zA-Z\u0900-\u097F-]+)?)\s*(years?|yrs?|saal|months?|mahine|weeks?|days?)?/i,
    /(?:age|umar|उम्र)\s+(?:is\s+)?(?:not\s+)?(?:\d+|[a-z]+),?\s+(?:it(?:'s|\s+is)\s+|actually\s+)(\d+(?:\.\d+)?|[a-zA-Z-]+(?:\s+[a-zA-Z-]+)?)\s*(years?|yrs?|saal|months?|mahine|weeks?|days?)?/i,
    /(?:sorry|actually)[,\s]+(?:age\s+|umar\s+)?(?:is\s+)?(\d+(?:\.\d+)?|[a-zA-Z-]+(?:\s+[a-zA-Z-]+)?)\s*(years?|yrs?|saal|months?|mahine|weeks?|days?)?,?\s+not\s+\d+/i,
  ];

  for (const re of correctionPatterns) {
    const m = normalized.match(re);
    if (m) {
      const parsedVal = parseSpokenNumber(m[1]);
      if (parsedVal !== null && parsedVal >= 0 && parsedVal <= 120) {
        const unitVal = m[2] ? normalizeAgeUnit(m[2]) : "years";
        return {
          age: { value: parsedVal, evidence: m[0].trim(), ambiguous: false, flag: null },
          unit: { value: unitVal, evidence: m[0].trim(), ambiguous: false, flag: null },
          warning: null,
        };
      }
    }
  }

  // 2. Ambiguous age range or approximation: "30 or 35", "30-35 years", "around 40", "lagbhag 45"
  const approxMatch = normalized.match(
    /(?:around|about|approx(?:imately)?|maybe|lagbhag|करीब|लगभग)\s+(\d{1,3})\s*(?:to|or|-|ya|या)?\s*(\d{1,3})?\s*(years?|yrs?|saal|साल|months?|mahine|महीने|weeks?|days?)?/i
  );
  if (approxMatch) {
    const v1 = Number(approxMatch[1]);
    const v2 = approxMatch[2] ? Number(approxMatch[2]) : null;
    const unitVal = approxMatch[3] ? normalizeAgeUnit(approxMatch[3]) : "years";
    const flag = v2
      ? `Ambiguous age range (${v1}-${v2} ${unitVal}); confirm exact age`
      : `Approximate age stated ("${approxMatch[0].trim()}"); confirm exact age`;
    return {
      age: { value: v1, evidence: approxMatch[0].trim(), ambiguous: true, flag },
      unit: { value: unitVal, evidence: approxMatch[0].trim(), ambiguous: true, flag },
      warning: flag,
    };
  }

  const rangeMatch = normalized.match(
    /(?:age|umar|उम्र)?\s*(\d{1,3})\s*(?:or|ya|या|-)\s*(\d{1,3})\s*(years?|yrs?|saal|साल|months?|mahine|महीने)/i
  );
  if (rangeMatch) {
    const v1 = Number(rangeMatch[1]);
    const v2 = Number(rangeMatch[2]);
    const unitVal = normalizeAgeUnit(rangeMatch[3]);
    const flag = `Ambiguous age range (${v1} or ${v2} ${unitVal}); confirm exact age`;
    return {
      age: { value: v1, evidence: rangeMatch[0].trim(), ambiguous: true, flag },
      unit: { value: unitVal, evidence: rangeMatch[0].trim(), ambiguous: true, flag },
      warning: flag,
    };
  }

  // 3. Explicit age with unit or shorthand (34F, 34/M, 6 months old, 18 mahine ka, 34 saal, thirty four years old)
  // Avoid matching symptom duration ("3 days se fever", "for 2 weeks", "2 din se")
  const explicitAgePatterns: RegExp[] = [
    // Shorthand: "34F", "34/M", "34 M"
    /\b(\d{1,3})\s*\/?\s*(?:M|F|male|female)\b/i,
    // "age 34", "age is 34", "age: 34 years", "umar 34 saal", "उम्र 34 साल", "age thirty four"
    /(?:age|umar|उम्र)\s*(?:is|hai|है|:)?\s*(\d+(?:\.\d+)?|(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[\s-](?:one|two|three|four|five|six|seven|eight|nine))?|[a-zA-Z\u0900-\u097F]+)\s*(years?|yrs?|y\/o|yo|saal|साल|months?|mos?|mahine|mahina|महीने|महीना|weeks?|wks?|hafte|hafta|हफ्ते|days?|din|दिन)?/i,
    // "6 months old", "2 years old", "18 mahine ka/ki/ke", "34 saal ka/ki/ke", "6 महीने का/की", "34 साल का/की"
    /\b(\d+(?:\.\d+)?|(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[\s-](?:one|two|three|four|five|six|seven|eight|nine))?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|ek|do|teen|char|chaar|panch|paanch|chhah|chhe|saat|aath|nau|das|gyarah|barah|pandrah|atharah|bees|pachis|pachchis|tees|battis|chautis|chauntis|paintis|chalis|pachas|saath|sattar|dedh|dhai|एक|दो|तीन|चार|पांच|पाँच|छह|सात|आठ|नौ|दस|बारह|पंद्रह|अठारह|बीस|पच्चीस|तीस|बत्तीस|चौंतीस|पैंतीस|चालीस|पचास|साठ|सत्तर|डेढ़|ढाई)\s*-?\s*(years?\s*old|yrs?\s*old|y\/o|yo|years?|yrs?|saal(?:\s+(?:ka|ki|ke))?|साल(?:\s+(?:का|की|के))?|months?\s*old|months?|mahine(?:\s+(?:ka|ki|ke))?|mahina(?:\s+(?:ka|ki|ke))?|महीने(?:\s+(?:का|की|के))?|महीना(?:\s+(?:का|की|के))?|weeks?\s*old|hafte(?:\s+(?:ka|ki|ke))?|हफ्ते(?:\s+(?:का|की|के))?|days?\s*old|din\s+(?:ka|ki|ke)|दिन\s+(?:का|की|के))/i,
  ];

  for (const re of explicitAgePatterns) {
    const matches = Array.from(normalized.matchAll(new RegExp(re.source, re.flags + "g")));
    for (const m of matches) {
      const full = m[0].trim();
      const startIdx = m.index ?? 0;
      const before = normalized.slice(Math.max(0, startIdx - 18), startIdx).toLowerCase();
      const after = normalized.slice(startIdx + full.length, startIdx + full.length + 12).toLowerCase();

      // Skip duration expressions like "for 3 days", "since 2 weeks", "3 din se", "2 mahine se"
      if (/\b(?:for|since|past|last|pichle|पिछले)\s*$/.test(before)) continue;
      if (/^\s*(?:se|से|ago|back)\b/.test(after)) continue;

      const parsedVal = parseSpokenNumber(m[1]);
      if (parsedVal === null || parsedVal < 0 || parsedVal > 120) continue;

      const rawUnitToken = (m[2] || "").replace(/\s+(?:old|ka|ki|ke|का|की|के)$/i, "").trim();
      const unitVal = rawUnitToken ? normalizeAgeUnit(rawUnitToken) : "years";

      return {
        age: { value: parsedVal, evidence: full, ambiguous: false, flag: null },
        unit: { value: unitVal, evidence: full, ambiguous: false, flag: null },
        warning: null,
      };
    }
  }

  return { age: emptyField<number>(), unit: emptyField<AgeUnit>(), warning: null };
}

// ---------------------------------------------------------------------------
// 3. Explicit Gender extraction (NEVER inferred from name!)
// ---------------------------------------------------------------------------

function extractGender(transcript: string): ExtractedField<ExplicitGender> {
  // Check spoken correction first: "gender male nahi female" / "not male, female"
  const corrMatch = transcript.match(
    /(?:gender|sex|लिंग)?\s*(?:male|female|other|purush|mahila|ladka|ladki)\s+(?:nahi|not|ki\s+jagah|नहीं)\s+(male|female|other|purush|mahila|ladka|ladki|पुरुष|महिला|लड़का|लड़की)\b/i
  );
  if (corrMatch) {
    const mapped = mapExplicitGenderToken(corrMatch[1]);
    if (mapped) {
      return { value: mapped, evidence: corrMatch[0].trim(), ambiguous: false, flag: null };
    }
  }

  // Explicit age+gender shorthand: "34F", "34/F", "34 M"
  const shortMatch = normalizeDevanagariDigits(transcript).match(
    /\b\d{1,3}\s*\/?\s*(M|F)\b/
  );
  if (shortMatch) {
    return {
      value: shortMatch[1] === "F" ? "Female" : "Male",
      evidence: shortMatch[0].trim(),
      ambiguous: false,
      flag: null,
    };
  }

  // Explicit gender words (English + Roman Hindi + Devanagari)
  // Note: Do NOT infer from speaker's own identity ("main uski maa bol rahi hoon")
  const explicitGenderRe =
    /(?:\b(?:gender\s*(?:is|:)?\s*)?(female|male|non-binary|transgender|other\s+gender|woman|man|girl|boy|mahila|purush|ladki|ladka)\b|(?:महिला|पुरुष|लड़की|लड़का))/iu;
  const m = transcript.match(explicitGenderRe);
  if (m) {
    const token = (m[1] || m[0]).trim();
    const mapped = mapExplicitGenderToken(token);
    if (mapped) {
      return { value: mapped, evidence: m[0].trim(), ambiguous: false, flag: null };
    }
  }

  return emptyField<ExplicitGender>();
}

function mapExplicitGenderToken(token: string): ExplicitGender | null {
  const t = token.toLowerCase().trim();
  if (/^(?:female|f|woman|girl|mahila|ladki|महिला|लड़की)$/.test(t)) {
    return "Female";
  }
  if (/^(?:male|m|man|boy|purush|ladka|पुरुष|लड़का)$/.test(t)) {
    return "Male";
  }
  if (/^(?:other|other\s+gender|non-binary|transgender)$/.test(t)) {
    return "Other";
  }
  return null;
}

// ---------------------------------------------------------------------------
// 4. Explicit Preferred Language extraction (Hinglish speech does NOT imply it!)
// ---------------------------------------------------------------------------

const EXPLICIT_LANG_MAP: Record<string, string> = {
  english: "English",
  angrezi: "English",
  अंग्रेजी: "English",
  hindi: "Hindi",
  हिंदी: "Hindi",
  हिन्दी: "Hindi",
  hinglish: "Hinglish",
  kannada: "Kannada",
  कन्नड़: "Kannada",
  tamil: "Tamil",
  तमिल: "Tamil",
  telugu: "Telugu",
  तेलुगु: "Telugu",
  marathi: "Marathi",
  मराठी: "Marathi",
  bengali: "Bengali",
  bangla: "Bengali",
  बंगाली: "Bengali",
  gujarati: "Gujarati",
  गुजराती: "Gujarati",
  malayalam: "Malayalam",
  मलयालम: "Malayalam",
  punjabi: "Punjabi",
  पंजाबी: "Punjabi",
  urdu: "Urdu",
  उर्दू: "Urdu",
};

const LANG_TOKEN_PATTERN = Object.keys(EXPLICIT_LANG_MAP).join("|");

function extractPreferredLanguage(transcript: string): ExtractedField<string> {
  // Require explicit preference framing — merely speaking Hindi/Hinglish does NOT match!
  const patterns: RegExp[] = [
    new RegExp(
      `(?:preferred\\s+language|language\\s+preference|prefers?\\s+(?:to\\s+speak\\s+)?(?:in\\s+)?|language\\s*(?:is|:)?|bhasha|भाषा)\\s*(?:is|hai|है|:)?\\s*(${LANG_TOKEN_PATTERN})`,
      "iu"
    ),
    new RegExp(
      `(${LANG_TOKEN_PATTERN})\\s+(?:preferred|mein\\s+baat|me\\s+baat|mein\\s+summary|me\\s+summary|samajhte\\s+hain|bolte\\s+hain|prefer\\s+karte|में\\s+बात|पसंद\\s+है|भाषा\\s+पसंद)`,
      "iu"
    ),
    new RegExp(
      `(?:speaks?\\s+only|sirf|only\\s+understands?)\\s+(${LANG_TOKEN_PATTERN})`,
      "iu"
    ),
  ];

  for (const re of patterns) {
    const m = transcript.match(re);
    if (m) {
      const langKey = m[1].toLowerCase().trim();
      const canonical = EXPLICIT_LANG_MAP[langKey];
      if (canonical) {
        return {
          value: canonical,
          evidence: m[0].trim(),
          ambiguous: false,
          flag: null,
        };
      }
    }
  }

  return emptyField<string>();
}

// ---------------------------------------------------------------------------
// 5. Patient Name extraction (distinguishes patient from parent/spouse/caller!)
// ---------------------------------------------------------------------------

const NAME_STOP_WORDS = new Set([
  "patient",
  "naam",
  "name",
  "is",
  "hai",
  "ka",
  "ki",
  "ke",
  "ko",
  "age",
  "umar",
  "male",
  "female",
  "other",
  "phone",
  "mobile",
  "number",
  "contact",
  "for",
  "with",
  "has",
  "have",
  "having",
  "came",
  "coming",
  "visit",
  "complaint",
  "reason",
  "fever",
  "cough",
  "pain",
  "bukhar",
  "dard",
  "khansi",
  "years",
  "months",
  "days",
  "saal",
  "mahine",
  "din",
  "prefers",
  "preferred",
  "language",
  "hindi",
  "english",
  "hinglish",
  "and",
  "aur",
  "se",
  "mein",
  "me",
  "nahi",
  "not",
  "sorry",
  "actually",
  "old",
  "का",
  "की",
  "के",
  "को",
  "है",
  "उम्र",
  "साल",
  "महीने",
  "दिन",
  "बुखार",
  "दर्द",
  "खांसी",
  "फोन",
  "नंबर",
  "और",
]);

function cleanCandidateName(raw: string): string {
  const tokens = raw
    .trim()
    .replace(/^[,.:;\-\s]+|[,.:;\-\s]+$/g, "")
    .split(/\s+/)
    .filter(Boolean);

  const kept: string[] = [];
  for (const tok of tokens) {
    const cleanTok = tok.replace(/^[,.:;]+|[,.:;]+$/g, "");
    if (!cleanTok) continue;
    if (/^\d/.test(cleanTok)) break;
    if (NAME_STOP_WORDS.has(cleanTok.toLowerCase())) break;
    kept.push(cleanTok);
    if (kept.length >= 4) break;
  }

  return kept.join(" ").trim();
}

function extractPatientName(transcript: string): ExtractedField<string> {
  // 1. Spoken name correction: "Naam Ramesh nahi Rajesh Verma hai", "Name is not Amit, it is Sumit Kumar", "Full name Lucky Sharma"
  const corrPatterns: RegExp[] = [
    /(?:patient\s+|full\s+)?(?:name|naam|नाम)\s+(?:is\s+)?[\p{L}\p{M}]+(?:\s+[\p{L}\p{M}]+)?\s+(?:nahi|nahin|ki\s+jagah|नहीं|की\s+जगह|not)\s+([\p{L}\p{M}]+(?:\s+[\p{L}\p{M}]+){0,3})/iu,
    /(?:full\s+)?(?:name|naam)\s+(?:is\s+)?not\s+[\p{L}\p{M}]+(?:\s+[\p{L}\p{M}]+)?,?\s+(?:it(?:'s|\s+is)\s+|actually\s+)?([\p{L}\p{M}]+(?:\s+[\p{L}\p{M}]+){0,3})/iu,
    /(?:change|update|set|fill)\s+(?:patient\s+|full\s+)?(?:name|naam)\s+(?:to|as|is|:)?\s*([\p{L}\p{M}]+(?:\s+[\p{L}\p{M}]+){0,3})/iu,
  ];

  for (const re of corrPatterns) {
    const m = transcript.match(re);
    if (m) {
      const cleaned = cleanCandidateName(m[1]);
      if (cleaned.length >= 2) {
        return { value: cleaned, evidence: m[0].trim(), ambiguous: false, flag: null };
      }
    }
  }

  // 2. Parent / relative / caller speaking on behalf of patient:
  // e.g. "I am Sunita, bringing my son Aarav Sharma"
  // e.g. "Main Priya bol rahi hoon, mere bete Aarav Sharma ke liye aayi hoon"
  // e.g. "Meri beti Ananya Verma ko 2 din se bukhar hai"
  // e.g. "मेरी बेटी अनन्या वर्मा को बुखार है"
  const relationPatterns: RegExp[] = [
    /(?:my|mere|meri|हमारा|मेरा|मेरी|मेरे)\s+(?:son|daughter|child|baby|kid|father|mother|husband|wife|brother|sister|beta|bete|beti|bachcha|bachche|papa|pita|mata|maa|pati|patni|बेटा|बेटे|बेटी|बच्चा|बच्चे|पिता|माता|माँ|पति|पत्नी)\s+(?:named\s+|ka\s+naam\s+|ki\s+naam\s+)?([\p{L}\p{M}]+(?:\s+[\p{L}\p{M}]+){0,3})/iu,
    /(?:bringing|here\s+for|appointment\s+for|visit\s+for|for\s+my\s+(?:son|daughter|child|father|mother|husband|wife))\s+([\p{L}\p{M}]+(?:\s+[\p{L}\p{M}]+){0,3})/iu,
  ];

  for (const re of relationPatterns) {
    const m = transcript.match(re);
    if (m) {
      const cleaned = cleanCandidateName(m[1]);
      if (cleaned.length >= 2) {
        return { value: cleaned, evidence: m[0].trim(), ambiguous: false, flag: null };
      }
    }
  }

  // 3. Explicit patient / full / self name labels (English, Hinglish, Devanagari):
  // e.g. "Full name is Lucky Sharma", "Full name Lucky Sharma", "My name is Aarav Sharma",
  //      "Mera naam Priya Nair hai", "मेरा नाम आरव शर्मा है", "Patient name Ramesh Verma", "Name: Kavita Rao"
  const explicitPatterns: RegExp[] = [
    /(?:patient(?:'s)?\s+(?:full\s+)?(?:name|naam)|patient\s+(?:ka|ki)\s+(?:poora\s+|pura\s+)?naam|patient\s+is|मरीज़\s+का\s+नाम|मरीज\s+का\s+नाम|रोगी\s+का\s+नाम)\s*(?:is|hai|है|:|-)?\s*([\p{L}\p{M}]+(?:\s+[\p{L}\p{M}]+){0,3})/iu,
    /(?:full\s+name|poora\s+naam|pura\s+naam|पूरा\s+नाम)\s*(?:is|hai|है|:|-)?\s*([\p{L}\p{M}]+(?:\s+[\p{L}\p{M}]+){0,3})/iu,
    /(?:my\s+(?:full\s+)?name|mera\s+(?:poora\s+|pura\s+)?naam|मेरा\s+(?:पूरा\s+)?नाम|his\s+name|her\s+name|unka\s+naam|uska\s+naam)\s*(?:is|hai|है|:|-)?\s*([\p{L}\p{M}]+(?:\s+[\p{L}\p{M}]+){0,3})/iu,
    /(?:^|[.,;\n]\s*)patient\s+(?!(?:ka|ki|ke|is|name|naam|full|has|have|with|came|coming|prefers?|speaks?)\b)([\p{L}\p{M}]+(?:\s+[\p{L}\p{M}]+){0,3})/iu,
    /(?:^|[.,;\n]\s*)(?:name|naam|नाम)\s*(?:is|hai|है|:|-)?\s+([\p{L}\p{M}]+(?:\s+[\p{L}\p{M}]+){0,3})/iu,
    /(?:^|[.,;\n]\s*)(?:register|add|book)\s+(?:patient\s+)?([\p{L}\p{M}]+(?:\s+[\p{L}\p{M}]+){0,3})/iu,
    /(?:^|[.,;\n]\s*)(?:(?:hello|hi|namaste)[,!\s]+)?(?:i\s+am|i'm|this\s+is|main|mein|मैं)\s+(?!calling|speaking|here|having|feeling|suffering|bringing|bol\s+rah)([\p{L}\p{M}]+(?:\s+[\p{L}\p{M}]+){0,2})/iu,
  ];

  for (const re of explicitPatterns) {
    const m = transcript.match(re);
    if (m) {
      const cleaned = cleanCandidateName(m[1]);
      if (cleaned.length >= 2) {
        return { value: cleaned, evidence: m[0].trim(), ambiguous: false, flag: null };
      }
    }
  }

  // 4. Natural leading name before comma/age/gender/phone:
  // e.g. "Ramesh Verma, 45 male, fever for 3 days..." or "Lucky Sharma 9876543210"
  // Guard: skip if sentence begins with caller intro ("I am ...", "Main ... bol rahi hoon")
  if (!/^\s*(?:i\s+am|i'm|main|mein|मैं|this\s+is|hello|hi|namaste)\b/i.test(transcript)) {
    const leading = transcript.match(
      /^\s*([\p{L}\p{M}]{2,}(?:\s+[\p{L}\p{M}]{2,}){0,3})\s*(?:,|age\b|umar\b|phone\b|mobile\b|\d{1,3}\s*(?:years?|yrs?|saal|months?|mahine|M|F|male|female)\b|\+?\d{7,12})/iu
    );
    if (leading) {
      const cleaned = cleanCandidateName(leading[1]);
      if (cleaned.length >= 2) {
        return { value: cleaned, evidence: leading[1].trim(), ambiguous: false, flag: null };
      }
    }

    // 5. Bare 1-to-3 word name-only utterance (e.g. user clicked mic and just said "Lucky Sharma")
    const trimmed = transcript.trim().replace(/[.,!?]+$/g, "").trim();
    const bareWords = trimmed.split(/\s+/).filter(Boolean);
    if (
      bareWords.length >= 1 &&
      bareWords.length <= 3 &&
      bareWords.every((w) => /^[\p{L}\p{M}]{2,}$/u.test(w)) &&
      !REASON_CLINICAL_CUE_RE.test(trimmed)
    ) {
      const cleaned = cleanCandidateName(trimmed);
      if (cleaned.length >= 2) {
        return { value: cleaned, evidence: trimmed, ambiguous: false, flag: null };
      }
    }
  }

  return emptyField<string>();
}

// ---------------------------------------------------------------------------
// 6. Reason for visit extraction (preserves symptom duration & negation; NO diagnosis!)
// ---------------------------------------------------------------------------

const REASON_CLINICAL_CUE_RE =
  /(?:\b(?:fever|bukhar|cough|khansi|khasi|cold|zukam|jukam|pain|dard|headache|sir\s+dard|stomach|pet|chest|seene|breath|saans|vomit|vomiting|ulti|nausea|diarrhea|loose\s+motion|dast|rash|itch|khujli|allergy|swelling|sujan|dizziness|chakkar|weakness|kamzori|fatigue|thakan|sugar|bp|blood\s+pressure|checkup|follow[\s-]?up|vaccination|vaccine|tika|injury|chot|fracture|burn|bleeding|khoon|throat|gala|ear|kaan|eye|aankh|back|kamar|knee|ghutna|joint|jodon|acidity|gas|constipation|kabz|sleep|neend|anxiety|infection|sore|burning|jalan)\b|बुखार|खांसी|जुकाम|दर्द|सिरदर्द|पेट|सीने|सांस|उल्टी|दस्त|खुजली|सूजन|चक्कर|कमजोरी|जांच|फॉलोअप|टीका|चोट|खून|गले|कान|आंख|कमर|घुटने|जलन)/iu;

function extractReasonForVisit(
  transcript: string,
  extractedEvidences: Array<string | null>
): ExtractedField<string> {
  // 1. Explicit reason / complaint cue
  const explicitPatterns: RegExp[] = [
    /(?:reason\s+for\s+visit|chief\s+complaint|complaint|problem|issue|symptoms?|takleef|dikkat|shikayat|समस्या|तकलीफ|शिकायत)\s*(?:is|are|hai|hain|है|:)?\s*([^.!?\n]+(?:[.!?]\s*(?:no|without|nahi|nahin|नहीं|since|from|for)[^.!?\n]+)?)/iu,
    /(?:came\s+(?:in\s+)?for|here\s+for|visiting\s+for|suffering\s+from|complaining\s+of|has|having)\s+([^.!?\n]+(?:[.!?]\s*(?:no|without|nahi|nahin|नहीं|since|from|for)[^.!?\n]+)?)/iu,
  ];

  for (const re of explicitPatterns) {
    const m = transcript.match(re);
    if (m) {
      let candidate = m[1].trim();
      // Trim trailing phone / language preference if spoken after complaint in same clause
      candidate = stripTrailingMetadata(candidate);
      if (candidate.length >= 3) {
        return {
          value: candidate,
          evidence: m[0].trim(),
          ambiguous: false,
          flag: null,
        };
      }
    }
  }

  // 2. Clause-level extraction: collect clauses containing clinical/symptom cues
  //    or duration/negation attached to symptoms, stripping demographic clauses.
  const clauses = transcript
    .split(/(?:[.|;!\n]+|,(?=\s*(?:phone|mobile|number|age|umar|gender|prefers?|language|patient|name|naam)\b))/iu)
    .map((c) => c.trim())
    .filter(Boolean);

  const keptClauses: string[] = [];
  for (const clause of clauses) {
    // Strip known demographic evidences from this clause before checking
    let residual = clause;
    for (const ev of extractedEvidences) {
      if (ev && ev.length >= 2) {
        residual = residual.replace(ev, " ");
      }
    }
    residual = stripTrailingMetadata(
      residual
        .replace(/^\s*(?:and|aur|और|ko|को|ke\s+liye|के\s+लिए|is|hai|है|,|-)+\s*/iu, "")
        .replace(/\s+/g, " ")
        .trim()
    );

    if (
      residual.length >= 3 &&
      (REASON_CLINICAL_CUE_RE.test(residual) ||
        /\b(?:no\s+\w+|without\s+\w+|\w+\s+nahi\s+hai|नहीं\s+है)\b/iu.test(residual))
    ) {
      keptClauses.push(residual);
    }
  }

  if (keptClauses.length > 0) {
    const joined = keptClauses.join("; ").trim();
    return {
      value: joined,
      evidence: joined,
      ambiguous: false,
      flag: null,
    };
  }

  return emptyField<string>();
}

function stripTrailingMetadata(text: string): string {
  return text
    .replace(
      /,?\s*(?:phone|mobile|contact|number|फोन|नंबर)\s*(?:is|hai|है|:)?\s*[\d\s+\-a-zA-Z\u0900-\u097F]*$/iu,
      ""
    )
    .replace(
      /,?\s*(?:preferred\s+language|prefers?\s+(?:hindi|english|kannada|tamil|telugu|marathi|bengali|gujarati|malayalam|punjabi|urdu)|language\s*(?:is|:)\s*\w+).*$/iu,
      ""
    )
    .replace(/[,;:\s]+$/g, "")
    .trim();
}

// ---------------------------------------------------------------------------
// Public API: Extract full draft from transcript
// ---------------------------------------------------------------------------

export function extractReceptionDraft(transcript: string): ReceptionIntakeDraft {
  const cleanTranscript = transcript.trim();
  const warnings: string[] = [];

  if (!cleanTranscript) {
    return {
      transcript: "",
      fields: {
        patient_name: emptyField<string>(),
        age: emptyField<number>(),
        age_unit: emptyField<AgeUnit>(),
        gender: emptyField<ExplicitGender>(),
        phone: emptyField<string>(),
        preferred_language: emptyField<string>(),
        reason_for_visit: emptyField<string>(),
      },
      warnings: ["Transcript is empty."],
      no_diagnosis_inferred: true,
    };
  }

  const patient_name = extractPatientName(cleanTranscript);
  const { age, unit: age_unit, warning: ageWarning } = extractAge(cleanTranscript);
  const gender = extractGender(cleanTranscript);
  const { field: phone, warning: phoneWarning } = extractPhone(cleanTranscript);
  const preferred_language = extractPreferredLanguage(cleanTranscript);

  if (ageWarning) warnings.push(ageWarning);
  if (phoneWarning) warnings.push(phoneWarning);

  const reason_for_visit = extractReasonForVisit(cleanTranscript, [
    patient_name.evidence,
    age.evidence,
    gender.evidence,
    phone.evidence,
    preferred_language.evidence,
  ]);

  return {
    transcript: cleanTranscript,
    fields: {
      patient_name,
      age,
      age_unit,
      gender,
      phone,
      preferred_language,
      reason_for_visit,
    },
    warnings,
    no_diagnosis_inferred: true,
  };
}

// ---------------------------------------------------------------------------
// Public API: Follow-up spoken correction patcher
// ---------------------------------------------------------------------------

export interface ApplyCorrectionResult {
  draft: ReceptionIntakeDraft;
  updatedFields: ReceptionFieldKey[];
}

/**
 * Apply a follow-up spoken correction (e.g. "Age 32 ki jagah 34 kar do.")
 * to an existing draft.
 *
 * Updates ONLY the field(s) explicitly extracted from the correction utterance,
 * preserving all other confirmed fields and manual edits!
 */
export function applyReceptionCorrection(
  currentDraft: ReceptionIntakeDraft,
  correctionTranscript: string,
  manualOverrides?: Partial<Record<ReceptionFieldKey, boolean>>
): ApplyCorrectionResult {
  const cleanCorrection = correctionTranscript.trim();
  if (!cleanCorrection) {
    return { draft: currentDraft, updatedFields: [] };
  }

  const patch = extractReceptionDraft(cleanCorrection);
  const nextFields: ReceptionDraftFields = { ...currentDraft.fields };
  const updatedFields: ReceptionFieldKey[] = [];

  // Handle bare numeric correction against current draft age, e.g. "32 nahi, 34"
  const bareNumCorr = normalizeDevanagariDigits(cleanCorrection).match(
    /^\s*(\d{1,3})\s*(?:nahi|nahin|ki\s+jagah|not|नहीं)[,\s]+(\d{1,3})\s*(?:kar\s+do|hai|है)?\.?\s*$/i
  );
  if (
    bareNumCorr &&
    currentDraft.fields.age.value !== null &&
    Number(bareNumCorr[1]) === currentDraft.fields.age.value
  ) {
    const newAge = Number(bareNumCorr[2]);
    if (newAge >= 0 && newAge <= 120) {
      nextFields.age = {
        value: newAge,
        evidence: cleanCorrection,
        ambiguous: false,
        flag: null,
      };
      updatedFields.push("age");
      return {
        draft: {
          transcript: currentDraft.transcript
            ? `${currentDraft.transcript}\n[Correction] ${cleanCorrection}`
            : cleanCorrection,
          fields: nextFields,
          warnings: nextFields.phone.flag ? [nextFields.phone.flag] : [],
          no_diagnosis_inferred: true,
        },
        updatedFields,
      };
    }
  }

  const keys: ReceptionFieldKey[] = [
    "patient_name",
    "age",
    "age_unit",
    "gender",
    "phone",
    "preferred_language",
    "reason_for_visit",
  ];

  // Determine which fields were actually targeted by the correction utterance
  const mentionsAge = /\b(?:age|umar|saal|years?|months?|mahine|weeks?|days?)\b|उम्र|साल|महीने/iu.test(
    cleanCorrection
  );
  const mentionsAgeUnitExplicitly = /\b(?:years?|yrs?|saal|months?|mahine|weeks?|hafte|days?|din)\b|साल|महीने|हफ्ते|दिन/iu.test(
    cleanCorrection
  );

  for (const key of keys) {
    // Only apply age_unit if the correction explicitly stated a unit (or current draft had no unit)
    if (
      key === "age_unit" &&
      !mentionsAgeUnitExplicitly &&
      currentDraft.fields.age_unit.value !== null
    ) {
      continue;
    }

    const candidate = patch.fields[key];
    if (candidate.value !== null) {
      // If user explicitly dictated a correction for this field, apply it even if previously edited,
      // unless another unrelated field was accidentally matched.
      if (key === "age" && !mentionsAge) continue;
      // Avoid overwriting patient_name on a pure age/phone correction
      if (
        key === "patient_name" &&
        !/\b(?:name|naam|patient)\b|नाम/iu.test(cleanCorrection) &&
        (patch.fields.age.value !== null ||
          patch.fields.phone.value !== null ||
          patch.fields.gender.value !== null ||
          patch.fields.preferred_language.value !== null)
      ) {
        continue;
      }

      // Apply targeted field update
      (nextFields as Record<ReceptionFieldKey, ExtractedField<unknown>>)[key] =
        candidate;
      updatedFields.push(key);
    } else if (manualOverrides?.[key]) {
      // Explicitly preserve untouched manual edits
      (nextFields as Record<ReceptionFieldKey, ExtractedField<unknown>>)[key] =
        currentDraft.fields[key];
    }
  }

  // Recompute warnings strictly from the merged fields
  const nextWarnings: string[] = [];
  if (nextFields.age.flag) nextWarnings.push(nextFields.age.flag);
  if (nextFields.phone.flag) nextWarnings.push(nextFields.phone.flag);

  return {
    draft: {
      transcript: currentDraft.transcript
        ? `${currentDraft.transcript}\n[Correction] ${cleanCorrection}`
        : cleanCorrection,
      fields: nextFields,
      warnings: nextWarnings,
      no_diagnosis_inferred: true,
    },
    updatedFields,
  };
}
