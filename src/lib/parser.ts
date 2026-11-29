import { GoogleGenAI } from "@google/genai";
import { z } from "zod";
import { clampVitals, sanitizePhone } from "./dataQuality.ts";
import type { ClampedVitals } from "./dataQuality.ts";
import type { RxItem } from "./engines.ts";

export type ParserMode = "gemini" | "local_fallback";
export type TtsModelName = "gemini-3.8-flash-tts" | "browser_speech_synthesis";

export type KnownLanguage =
  | "hi-IN"
  | "ta-IN"
  | "kn-IN"
  | "mr-IN"
  | "bn-IN"
  | "en-IN"
  | "hinglish";

export type SupportedLanguage = KnownLanguage | (string & {});

export type ReceptionParseResult = {
  full_name: string;
  age: number;
  gender: "Male" | "Female" | "Other";
  phone: string;
  preferred_lang: SupportedLanguage;
  department: string;
  chief_complaint: string;
  mode: ParserMode;
  keyNotice?: string;
};

export type IntakeParseResult = {
  language: SupportedLanguage;
  symptoms: string[];
  duration: string;
  med_adherence: string;
  red_flag_symptoms: string[];
  summary_text: string;
  guardrail_enforced: true;
  no_diagnosis_confirmed: true;
  confirmation_prompt: string;
  mode: ParserMode;
  keyNotice?: string;
};

export type VitalsParseResult = ClampedVitals & {
  vitals: ClampedVitals;
  mode: ParserMode;
  keyNotice?: string;
};

export type InventoryCatalogItem = {
  brand_name: string;
  generic_salt: string;
  salt_class: string;
  pediatric_safe?: boolean;
  max_single_mg?: number;
  unit_price?: number | string;
  current_stock?: number;
};

export type ExistingRxState = {
  rxList?: RxItem[];
  labTests?: string[];
  cleanNotes?: string;
};

export type RxCommandParseResult = {
  rxList: RxItem[];
  labTests: string[];
  cleanNotes: string;
  appliedProtocols: string[];
  actionDetected?: "FINALIZE" | "DISPENSE";
  mode: ParserMode;
  keyNotice?: string;
};

export type EhrSearchParseResult = {
  patientQuery?: string;
  patientName?: string;
  phone?: string;
  topic?: string;
  limit: number;
  keywords: string[];
  mode: ParserMode;
  keyNotice?: string;
};

export type AutomationRuleDsl = {
  trigger_cron: string;
  timezone: "Asia/Kolkata";
  channels: string[];
  conditions: string[];
  actions: string[];
};

export type AutomationCompileResult = {
  spoken_rule: string;
  rule_dsl: AutomationRuleDsl;
  summary: string;
  mode: ParserMode;
  keyNotice?: string;
};

export type PillGuideResult = {
  language: SupportedLanguage;
  script: string;
  estimatedSeconds: number;
  ttsModel: TtsModelName;
  mode: ParserMode;
  keyNotice?: string;
};

export type NightlyBriefingStats = {
  clinicName?: string;
  totalVisits?: number;
  completedVisits?: number;
  pendingLabs?: number;
  unpaidBills?: number;
  lowStockItems?: string[];
  redFlags?: number;
  totalRevenue?: number;
};

export type NightlyBriefingResult = {
  script: string;
  highlights: string[];
  ttsModel: TtsModelName;
  mode: ParserMode;
  keyNotice?: string;
};

export type GoogleHealthStatus =
  | "KEY_NOT_SET"
  | "CONNECTED"
  | "ACCOUNT_NOT_LINKED"
  | "ERROR";

export type GoogleHealthIdentityResult = {
  status: GoogleHealthStatus;
  connected: boolean;
  message: string;
  redirectUri?: string;
  healthUserId?: string;
  legacyUserId?: string;
  docsUrl: string;
};

const GEMINI_MODEL = "gemini-4-hydrogen";
const GEMINI_TTS_MODEL: TtsModelName = "gemini-3.8-flash-tts";
const BROWSER_TTS_MODEL: TtsModelName = "browser_speech_synthesis";
const KEY_UNSET_NOTICE =
  "GEMINI_API_KEY not set — Local Hinglish NLP Engine active";
const GOOGLE_HEALTH_DOCS_URL = "https://developers.google.com/health";
const GOOGLE_FIT_DEPRECATION_NOTE =
  "Google Fit APIs are deprecated; use the Google Health API (https://developers.google.com/health).";

const BUILTIN_INDIAN_PHARMA_CATALOG: ReadonlyArray<InventoryCatalogItem> = [
  {
    brand_name: "Augmentin 625",
    generic_salt: "Amoxicillin + Clavulanic Acid",
    salt_class: "Penicillin",
    pediatric_safe: false,
    max_single_mg: 625,
  },
  {
    brand_name: "Azithral 500",
    generic_salt: "Azithromycin",
    salt_class: "Macrolide",
    pediatric_safe: false,
    max_single_mg: 500,
  },
  {
    brand_name: "Dolo 650",
    generic_salt: "Paracetamol",
    salt_class: "Analgesic",
    pediatric_safe: false,
    max_single_mg: 650,
  },
  {
    brand_name: "Ultracet",
    generic_salt: "Tramadol + Paracetamol",
    salt_class: "Opioid + Analgesic",
    pediatric_safe: false,
    max_single_mg: 325,
  },
  {
    brand_name: "Calpol Pediatric Syrup",
    generic_salt: "Paracetamol",
    salt_class: "Analgesic",
    pediatric_safe: true,
    max_single_mg: 200,
  },
  {
    brand_name: "Metformin 500",
    generic_salt: "Metformin",
    salt_class: "Biguanide",
    pediatric_safe: false,
    max_single_mg: 500,
  },
  {
    brand_name: "ORS Electral",
    generic_salt: "Oral Rehydration Salts",
    salt_class: "Electrolyte",
    pediatric_safe: true,
    max_single_mg: 200,
  },
  {
    brand_name: "Pan 40",
    generic_salt: "Pantoprazole",
    salt_class: "PPI",
    pediatric_safe: false,
    max_single_mg: 40,
  },
  {
    brand_name: "Montair LC",
    generic_salt: "Montelukast + Levocetirizine",
    salt_class: "Antihistamine",
    pediatric_safe: false,
    max_single_mg: 10,
  },
  {
    brand_name: "Crocin",
    generic_salt: "Paracetamol",
    salt_class: "Analgesic",
    pediatric_safe: false,
    max_single_mg: 500,
  },
  {
    brand_name: "Combiflam",
    generic_salt: "Ibuprofen + Paracetamol",
    salt_class: "NSAID + Analgesic",
    pediatric_safe: false,
    max_single_mg: 400,
  },
  {
    brand_name: "Zerodol SP",
    generic_salt: "Aceclofenac + Paracetamol + Serratiopeptidase",
    salt_class: "NSAID + Analgesic",
    pediatric_safe: false,
    max_single_mg: 100,
  },
  {
    brand_name: "Telma 40",
    generic_salt: "Telmisartan",
    salt_class: "ARB",
    pediatric_safe: false,
    max_single_mg: 40,
  },
  {
    brand_name: "Glycomet GP1",
    generic_salt: "Metformin + Glimepiride",
    salt_class: "Biguanide",
    pediatric_safe: false,
    max_single_mg: 500,
  },
  {
    brand_name: "Pantocid DSR",
    generic_salt: "Pantoprazole + Domperidone",
    salt_class: "PPI",
    pediatric_safe: false,
    max_single_mg: 40,
  },
  {
    brand_name: "Ecosprin 75",
    generic_salt: "Aspirin",
    salt_class: "Antiplatelet",
    pediatric_safe: false,
    max_single_mg: 75,
  },
  {
    brand_name: "Allegra 120",
    generic_salt: "Fexofenadine",
    salt_class: "Antihistamine",
    pediatric_safe: false,
    max_single_mg: 120,
  },
  {
    brand_name: "Atorva 10",
    generic_salt: "Atorvastatin",
    salt_class: "Statin",
    pediatric_safe: false,
    max_single_mg: 10,
  },
  {
    brand_name: "Shelcal 500",
    generic_salt: "Calcium + Vitamin D3",
    salt_class: "Supplement",
    pediatric_safe: false,
    max_single_mg: 500,
  },
];

const BRAND_ALIAS_PATTERNS: ReadonlyArray<{
  brand: string;
  pattern: RegExp;
}> = [
  { brand: "Augmentin 625", pattern: /\baugmentin(?:\s*625)?\b/i },
  { brand: "Azithral 500", pattern: /\bazithral(?:\s*500)?\b/i },
  { brand: "Dolo 650", pattern: /\bdolo(?:\s*650)?\b/i },
  { brand: "Ultracet", pattern: /\bultracet\b/i },
  {
    brand: "Calpol Pediatric Syrup",
    pattern: /\bcalpol(?:\s+pediatric)?(?:\s+syrup)?\b/i,
  },
  { brand: "Metformin 500", pattern: /\bmetformin(?:\s*500)?\b/i },
  { brand: "ORS Electral", pattern: /\b(?:ors(?:\s+electral)?|electral)\b/i },
  { brand: "Pan 40", pattern: /\bpan\s*40\b/i },
  { brand: "Montair LC", pattern: /\bmontair(?:\s*lc)?\b/i },
  { brand: "Crocin", pattern: /\bcrocin\b/i },
  { brand: "Combiflam", pattern: /\bcombiflam\b/i },
  { brand: "Zerodol SP", pattern: /\bzerodol(?:\s*sp)?\b/i },
  { brand: "Telma 40", pattern: /\btelma(?:\s*40)?\b/i },
  { brand: "Glycomet GP1", pattern: /\bglycomet(?:\s*gp\s*1)?\b/i },
  { brand: "Pantocid DSR", pattern: /\bpantocid(?:\s*dsr)?\b/i },
  { brand: "Ecosprin 75", pattern: /\becosprin(?:\s*75)?\b/i },
  { brand: "Allegra 120", pattern: /\ballegra(?:\s*120)?\b/i },
  { brand: "Atorva 10", pattern: /\batorva(?:\s*10)?\b/i },
  { brand: "Shelcal 500", pattern: /\bshelcal(?:\s*500)?\b/i },
];

const LOCALIZED_DIGIT_BLOCK_STARTS = [
  0x0660, // Arabic-Indic
  0x06f0, // Extended Arabic-Indic / Persian
  0x0966, // Devanagari
  0x09e6, // Bengali
  0x0a66, // Gurmukhi
  0x0ae6, // Gujarati
  0x0b66, // Odia
  0x0be6, // Tamil
  0x0c66, // Telugu
  0x0ce6, // Kannada
  0x0d66, // Malayalam
  0x0e50, // Thai
  0xff10, // Fullwidth
];

/**
 * Converts Unicode decimal digits across 13 Indic/Arabic/Asian/Fullwidth script
 * blocks into ASCII 0-9 while preserving all surrounding text.
 */
export function normalizeLocalizedDigits(text: string): string {
  if (typeof text !== "string" || text.length === 0) {
    return "";
  }
  return text.replace(
    /[\u0660-\u0669\u06F0-\u06F9\u0966-\u096F\u09E6-\u09EF\u0A66-\u0A6F\u0AE6-\u0AEF\u0B66-\u0B6F\u0BE6-\u0BEF\u0C66-\u0C6F\u0CE6-\u0CEF\u0D66-\u0D6F\u0E50-\u0E59\uFF10-\uFF19]/g,
    (ch) => {
      const code = ch.charCodeAt(0);
      for (const base of LOCALIZED_DIGIT_BLOCK_STARTS) {
        if (code >= base && code <= base + 9) {
          return String(code - base);
        }
      }
      return ch;
    }
  );
}

/**
 * Cleans pasted/dictated Wispr Flow notes, meeting transcripts, and multilingual
 * IME text: NFC normalizes, removes zero-width chars, normalizes non-ASCII
 * punctuation separators, strips markdown/timestamp/speaker prefixes (never
 * stripping clinical labels like Rx:, BP:, SpO2:, Temp:), and normalizes digits.
 */
export function normalizeWisprInput(text: string): string {
  if (typeof text !== "string") {
    return "";
  }
  const normalized = text
    .normalize("NFC")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/[،、]/g, ", ")
    .replace(/[।。]/g, ". ")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\*\*([^*\n]+)\*\*/g, "$1")
    .replace(/__([^_\n]+)__/g, "$1")
    .replace(/^[\t ]*[-*•]\s+/gm, "")
    .replace(
      /^[\t ]*(?:\[\d{1,2}:\d{2}(?::\d{2})?\]|\(\d{1,2}:\d{2}(?::\d{2})?\)|\d{1,2}:\d{2}:\d{2})\s*[-–:]?\s*/gm,
      ""
    )
    .replace(
      /^[ \t]*(?:Speaker\s+\d+|Wispr\s+Flow(?:\s+(?:Note|Transcript))?)\s*:\s*/gim,
      ""
    );

  return normalizeLocalizedDigits(normalized)
    .replace(/[ \t]{2,}/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .trim();
}

const LANGUAGE_ALIAS_MAP: ReadonlyMap<string, SupportedLanguage> = new Map([
  ["hi", "hi-IN"],
  ["hi-in", "hi-IN"],
  ["hindi", "hi-IN"],
  ["hinglish", "hinglish"],
  ["ta", "ta-IN"],
  ["ta-in", "ta-IN"],
  ["tamil", "ta-IN"],
  ["kn", "kn-IN"],
  ["kn-in", "kn-IN"],
  ["kannada", "kn-IN"],
  ["mr", "mr-IN"],
  ["mr-in", "mr-IN"],
  ["marathi", "mr-IN"],
  ["bn", "bn-IN"],
  ["bn-in", "bn-IN"],
  ["bengali", "bn-IN"],
  ["bangla", "bn-IN"],
  ["en", "en-IN"],
  ["en-in", "en-IN"],
  ["english", "en-IN"],
  ["te", "te-IN"],
  ["te-in", "te-IN"],
  ["telugu", "te-IN"],
  ["ml", "ml-IN"],
  ["ml-in", "ml-IN"],
  ["malayalam", "ml-IN"],
  ["gu", "gu-IN"],
  ["gu-in", "gu-IN"],
  ["gujarati", "gu-IN"],
  ["pa", "pa-IN"],
  ["pa-in", "pa-IN"],
  ["punjabi", "pa-IN"],
  ["panjabi", "pa-IN"],
  ["or", "or-IN"],
  ["or-in", "or-IN"],
  ["odia", "or-IN"],
  ["oriya", "or-IN"],
  ["as", "as-IN"],
  ["as-in", "as-IN"],
  ["assamese", "as-IN"],
  ["ur", "ur-IN"],
  ["ur-in", "ur-IN"],
  ["urdu", "ur-IN"],
  ["ne", "ne-IN"],
  ["ne-in", "ne-IN"],
  ["nepali", "ne-IN"],
  ["sa", "sa-IN"],
  ["sa-in", "sa-IN"],
  ["sanskrit", "sa-IN"],
  ["sd", "sd-IN"],
  ["sd-in", "sd-IN"],
  ["sindhi", "sd-IN"],
  ["ks", "ks-IN"],
  ["ks-in", "ks-IN"],
  ["kashmiri", "ks-IN"],
  ["kok", "kok-IN"],
  ["kok-in", "kok-IN"],
  ["konkani", "kok-IN"],
  ["mai", "mai-IN"],
  ["mai-in", "mai-IN"],
  ["maithili", "mai-IN"],
  ["mni", "mni-IN"],
  ["mni-in", "mni-IN"],
  ["manipuri", "mni-IN"],
  ["doi", "doi-IN"],
  ["doi-in", "doi-IN"],
  ["dogri", "doi-IN"],
  ["sat", "sat-IN"],
  ["sat-in", "sat-IN"],
  ["santali", "sat-IN"],
  ["brx", "brx-IN"],
  ["brx-in", "brx-IN"],
  ["bodo", "brx-IN"],
  ["es", "es-ES"],
  ["es-es", "es-ES"],
  ["spanish", "es-ES"],
  ["español", "es-ES"],
  ["espanol", "es-ES"],
  ["fr", "fr-FR"],
  ["fr-fr", "fr-FR"],
  ["french", "fr-FR"],
  ["français", "fr-FR"],
  ["francais", "fr-FR"],
  ["de", "de-DE"],
  ["de-de", "de-DE"],
  ["german", "de-DE"],
  ["deutsch", "de-DE"],
  ["pt", "pt-BR"],
  ["pt-br", "pt-BR"],
  ["portuguese", "pt-BR"],
  ["português", "pt-BR"],
  ["ar", "ar-SA"],
  ["ar-sa", "ar-SA"],
  ["arabic", "ar-SA"],
  ["zh", "zh-CN"],
  ["zh-cn", "zh-CN"],
  ["chinese", "zh-CN"],
  ["mandarin", "zh-CN"],
  ["ja", "ja-JP"],
  ["ja-jp", "ja-JP"],
  ["japanese", "ja-JP"],
  ["ko", "ko-KR"],
  ["ko-kr", "ko-KR"],
  ["korean", "ko-KR"],
  ["ru", "ru-RU"],
  ["ru-ru", "ru-RU"],
  ["russian", "ru-RU"],
  ["it", "it-IT"],
  ["it-it", "it-IT"],
  ["italian", "it-IT"],
  ["italiano", "it-IT"],
  ["sw", "sw-KE"],
  ["sw-ke", "sw-KE"],
  ["swahili", "sw-KE"],
  ["id", "id-ID"],
  ["id-id", "id-ID"],
  ["indonesian", "id-ID"],
  ["vi", "vi-VN"],
  ["vi-vn", "vi-VN"],
  ["vietnamese", "vi-VN"],
  ["th", "th-TH"],
  ["th-th", "th-TH"],
  ["thai", "th-TH"],
  ["tr", "tr-TR"],
  ["tr-tr", "tr-TR"],
  ["turkish", "tr-TR"],
  ["nl", "nl-NL"],
  ["nl-nl", "nl-NL"],
  ["dutch", "nl-NL"],
  ["fa", "fa-IR"],
  ["fa-ir", "fa-IR"],
  ["persian", "fa-IR"],
  ["farsi", "fa-IR"],
  ["he", "he-IL"],
  ["he-il", "he-IL"],
  ["hebrew", "he-IL"],
  ["uk", "uk-UA"],
  ["uk-ua", "uk-UA"],
  ["ukrainian", "uk-UA"],
  ["bo", "bo-CN"],
  ["bo-cn", "bo-CN"],
  ["tibetan", "bo-CN"],
]);

const BCP47_STRICT_RE =
  /^[a-z]{2,3}(?:-[a-z]{4})?(?:-(?:[a-z]{2}|\d{3}))?(?:-(?:[a-z0-9]{5,8}|\d[a-z0-9]{3}))*$/i;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const EXPLICIT_LANGUAGE_NAMES_RE = new RegExp(
  `\\b(${Array.from(LANGUAGE_ALIAS_MAP.keys())
    .filter((k) => k.length >= 4 || k.includes("-"))
    .sort((a, b) => b.length - a.length)
    .map((k) => escapeRegExp(k))
    .join("|")})\\b`,
  "i"
);

const EXPLICIT_BCP47_TAG_IN_TEXT_RE =
  /\b([a-z]{2,3}(?:-[A-Z][a-z]{3})?-(?:[A-Z]{2}|\d{3}))\b/;

/**
 * Detects language from Unicode script blocks and distinctive lexical markers.
 * Falls back to 'hi-IN' for ambiguous ASCII/empty text to preserve default OPD expectations.
 */
export function detectLanguageFromText(text: string): SupportedLanguage {
  if (typeof text !== "string" || !text.trim()) {
    return "hi-IN";
  }
  const nfc = text.normalize("NFC");

  // Check Kana before Hanzi so Japanese mixed with Kanji resolves to ja-JP
  if (/[\u3040-\u30FF]/.test(nfc)) return "ja-JP";
  if (/[\u4E00-\u9FFF]/.test(nfc)) return "zh-CN";
  if (/[\uAC00-\uD7AF\u1100-\u11FF\u3130-\u318F]/.test(nfc)) return "ko-KR";

  if (/[\u0900-\u097F]/.test(nfc)) {
    if (
      /(?:आहे|नाही|माझ्या|दुखत|छातीत|डोकेदुखी|घ्या|तुमची|औषध|दिवस)/.test(nfc)
    ) {
      return "mr-IN";
    }
    return "hi-IN";
  }
  if (/[\u0B80-\u0BFF]/.test(nfc)) return "ta-IN";
  if (/[\u0C80-\u0CFF]/.test(nfc)) return "kn-IN";
  if (/[\u0980-\u09FF]/.test(nfc)) {
    return /[\u09F0\u09F1]/.test(nfc) ? "as-IN" : "bn-IN";
  }
  if (/[\u0C00-\u0C7F]/.test(nfc)) return "te-IN";
  if (/[\u0D00-\u0D7F]/.test(nfc)) return "ml-IN";
  if (/[\u0A80-\u0AFF]/.test(nfc)) return "gu-IN";
  if (/[\u0A00-\u0A7F]/.test(nfc)) return "pa-IN";
  if (/[\u0B00-\u0B7F]/.test(nfc)) return "or-IN";
  if (/[\u0600-\u06FF\u0750-\u077F]/.test(nfc)) {
    if (
      /[\u0679\u067E\u0686\u0688\u0691\u0698\u06BA\u06BE\u06C1\u06D2]/.test(
        nfc
      ) ||
      /(?:سینے|بخار|سانس|درد|ہے|نہیں|کھانسی)/.test(nfc)
    ) {
      return "ur-IN";
    }
    return "ar-SA";
  }
  if (/[\u0400-\u04FF]/.test(nfc)) return "ru-RU";
  if (/[\u0E00-\u0E7F]/.test(nfc)) return "th-TH";
  if (/[\u0590-\u05FF]/.test(nfc)) return "he-IL";

  // Latin-script European cues
  if (
    /[ãõ]/i.test(nfc) ||
    /\b(?:dor no peito|febre|tosse|falta de ar|obrigado|medicamento)\b/i.test(
      nfc
    )
  ) {
    return "pt-BR";
  }
  if (
    /[ñ¿¡]/i.test(nfc) ||
    /\b(?:dolor de pecho|fiebre|tos|falta de aire|gracias|tomar después)\b/i.test(
      nfc
    )
  ) {
    return "es-ES";
  }
  if (
    /[çœæàâèêëîïôùû]/i.test(nfc) ||
    /\b(?:douleur thoracique|fièvre|toux|essoufflement|merci)\b/i.test(nfc)
  ) {
    return "fr-FR";
  }
  if (
    /[äöüß]/i.test(nfc) ||
    /\b(?:Brustschmerzen|Fieber|Husten|Atemnot|bitte)\b/i.test(nfc)
  ) {
    return "de-DE";
  }

  return "hi-IN";
}

/**
 * Canonicalizes any Indian or global language name or BCP-47 tag instead of
 * coercing unknown tags to 'hi-IN'. Supports 'auto'/'detect' with textHint.
 */
export function normalizeLanguage(
  raw?: string,
  textHint?: string
): SupportedLanguage {
  const cleaned = (raw ?? "").trim().replace(/_/g, "-");
  const lower = cleaned.toLowerCase();

  if (
    !lower ||
    lower === "auto" ||
    lower === "detect" ||
    lower === "auto-detect"
  ) {
    return textHint?.trim() ? detectLanguageFromText(textHint) : "hi-IN";
  }

  const directAlias = LANGUAGE_ALIAS_MAP.get(lower);
  if (directAlias) {
    return directAlias;
  }

  if (BCP47_STRICT_RE.test(cleaned)) {
    try {
      const canonical = new Intl.Locale(cleaned).toString();
      if (canonical) {
        return canonical;
      }
    } catch {
      // Fall through to phrase extraction
    }
  }

  const phraseMatch = cleaned.match(EXPLICIT_LANGUAGE_NAMES_RE);
  if (phraseMatch) {
    const mapped = LANGUAGE_ALIAS_MAP.get(phraseMatch[1].toLowerCase());
    if (mapped) {
      return mapped;
    }
  }

  return textHint?.trim() ? detectLanguageFromText(textHint) : "hi-IN";
}

export function getLanguageDisplayName(lang: string): string {
  const trimmed = (lang ?? "").trim();
  if (!trimmed) {
    return "Hindi (India)";
  }
  if (trimmed.toLowerCase() === "hinglish") {
    return "Hinglish";
  }
  try {
    const tag = normalizeLanguage(trimmed);
    if (tag === "hinglish") {
      return "Hinglish";
    }
    const dn = new Intl.DisplayNames(["en"], { type: "language" });
    return dn.of(tag) ?? dn.of(new Intl.Locale(tag).language) ?? trimmed;
  } catch {
    return trimmed;
  }
}

function isRecognizedLanguageQuery(query: string): boolean {
  const trimmed = query.trim().replace(/_/g, "-");
  if (!trimmed) return false;
  if (LANGUAGE_ALIAS_MAP.has(trimmed.toLowerCase())) {
    return true;
  }
  if (trimmed.includes("-") && BCP47_STRICT_RE.test(trimmed)) {
    try {
      new Intl.Locale(trimmed);
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

function findExplicitLanguageInText(
  text: string
): { lang: SupportedLanguage; matchedToken: string } | undefined {
  const bcpMatch = text.match(EXPLICIT_BCP47_TAG_IN_TEXT_RE);
  if (bcpMatch) {
    const token = bcpMatch[1];
    try {
      const canonical = new Intl.Locale(token).toString();
      return { lang: canonical, matchedToken: token };
    } catch {
      // ignore invalid locale
    }
  }
  const nameMatch = text.match(EXPLICIT_LANGUAGE_NAMES_RE);
  if (nameMatch) {
    const token = nameMatch[1];
    const mapped = LANGUAGE_ALIAS_MAP.get(token.toLowerCase());
    if (mapped) {
      return { lang: mapped, matchedToken: token };
    }
  }
  return undefined;
}

function stripJsonFences(text: string): string {
  const trimmed = text.trim();
  const match = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return match ? match[1].trim() : trimmed;
}

async function tryGeminiJson<T>(
  systemInstruction: string,
  prompt: string,
  schema: z.ZodType<T>
): Promise<{ ok: true; data: T } | { ok: false; keyNotice: string }> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return { ok: false, keyNotice: KEY_UNSET_NOTICE };
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const ai = new GoogleGenAI({ apiKey });
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error("Gemini request timeout")),
        8000
      );
    });

    const response = await Promise.race([
      ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: prompt,
        config: {
          systemInstruction,
          responseMimeType: "application/json",
        },
      }),
      timeoutPromise,
    ]);

    const rawText = response.text;
    if (!rawText) {
      return {
        ok: false,
        keyNotice: "Gemini returned empty response — using Local Hinglish NLP Engine",
      };
    }

    const parsed = JSON.parse(stripJsonFences(rawText));
    const validated = schema.safeParse(parsed);
    if (!validated.success) {
      return {
        ok: false,
        keyNotice:
          "Gemini output failed schema check — using Local Hinglish NLP Engine",
      };
    }
    return { ok: true, data: validated.data };
  } catch {
    return {
      ok: false,
      keyNotice:
        "Gemini API unavailable — falling back to Local Hinglish NLP Engine",
    };
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

// =============================================================================
// 1. Reception Voice Parser
// =============================================================================

const receptionGeminiSchema = z.object({
  full_name: z.string().min(1),
  age: z.number().finite().min(0).max(120),
  gender: z.enum(["Male", "Female", "Other"]),
  phone: z.string(),
  preferred_lang: z.string(),
  department: z.string().min(1),
  chief_complaint: z.string().min(1),
});

const PHONE_FRAGMENT_RE =
  /(?:\+?91[\s-]?)?(?:\(\d{2,5}\)[\s-]?|\d)[\d\s()-]{5,15}\d/g;

function extractPhoneStrings(text: string): string[] {
  const matches = text.match(PHONE_FRAGMENT_RE) ?? [];
  return matches.filter((m) => m.replace(/\D/g, "").length >= 7);
}

function stripPhoneStrings(text: string): string {
  return text.replace(PHONE_FRAGMENT_RE, (m) =>
    m.replace(/\D/g, "").length >= 7 ? "" : m
  );
}

function localParseReception(utterance: string): Omit<ReceptionParseResult, "mode" | "keyNotice"> {
  const raw = normalizeWisprInput(utterance);
  if (!raw) {
    return {
      full_name: "Walk-in Patient",
      age: 35,
      gender: "Male",
      phone: sanitizePhone(""),
      preferred_lang: "hi-IN",
      department: "General Medicine",
      chief_complaint: "General OPD consultation",
    };
  }

  // Phone extraction (supports mobile, +91, and landlines like "(080) 2345-6789")
  const phoneMatches = extractPhoneStrings(raw);
  const phone = sanitizePhone(phoneMatches[0] ?? "");

  // Age extraction: check explicit years/gender-age BEFORE months, and ignore duration-prefixed months
  let age = 35;
  const nonDurationText = raw.replace(
    /\b(?:for|since|from)\s+\d{1,2}\s*(?:months?|mahine|mths?)\b/gi,
    " "
  );
  const yearMatch =
    raw.match(
      /(?:^|[\s,])(\d{1,3})\s*(?:(?:yrs?|years?|y|saal)\b|साल|वर्ष|años|ans|Jahre|歳|岁)/i
    ) ??
    raw.match(/\b(\d{1,3})\s*(?:m|f)\b/i) ??
    raw.match(/,\s*(\d{1,3})\s*(?:male|female|boy|girl|man|woman)\b/i) ??
    raw.match(/\b(\d{1,3})\s*(?:male|female|boy|girl|man|woman)\b/i) ??
    raw.match(/\bage\s*:?\s*(\d{1,3})\b/i);
  const monthMatch = nonDurationText.match(
    /\b(\d{1,2})\s*(?:months?|mahine|mths?)\b/i
  );

  if (yearMatch) {
    const parsedAge = Number(yearMatch[1]);
    if (Number.isFinite(parsedAge) && parsedAge >= 0 && parsedAge <= 120) {
      age = parsedAge;
    }
  } else if (monthMatch) {
    const months = Number(monthMatch[1]);
    age = months < 12 ? 0 : Math.floor(months / 12);
  }

  // Gender extraction (English, Hinglish, and multilingual terms)
  let gender: "Male" | "Female" | "Other" = "Male";
  if (
    /(?:\b(?:female|woman|girl|mahila|aurat|lady|daughter|mujer|femme|frau)\b|महिला|औरत|பெண்|ಮಹಿಳೆ|মহিলা|امرأة|女性)/iu.test(
      raw
    ) ||
    /\b\d{1,3}\s*f\b/i.test(raw) ||
    /,\s*f\b/i.test(raw)
  ) {
    gender = "Female";
  } else if (/\b(other|non-binary|transgender)\b/i.test(raw)) {
    gender = "Other";
  }

  // Preferred language extraction: explicit language/BCP-47 tag first, else Unicode script detection
  const explicitLang = findExplicitLanguageInText(raw);
  const preferred_lang: SupportedLanguage = explicitLang
    ? explicitLang.lang
    : detectLanguageFromText(raw);

  // Department extraction
  let department = age < 12 ? "Pediatrics" : "General Medicine";
  if (
    /\b(pediatric|paediatric|pediatrics|paediatrics|child|bacha|bachcha|vaccine|vaccination|dtp)\b/i.test(
      raw
    )
  ) {
    department = "Pediatrics";
  } else if (/\b(cardiology|cardiac)\b/i.test(raw)) {
    department = "Cardiology";
  } else if (/\b(general medicine|general opd|medicine)\b/i.test(raw)) {
    department = "General Medicine";
  }

  // Name extraction: look at first clause before comma or before age/phone
  const segments = raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  let full_name = "Walk-in Patient";
  if (segments.length > 0) {
    let candidate = segments[0]
      .replace(
        /^(?:(?:patient|name is|naam|mr\.?|mrs\.?|ms\.?|baby)\s+|(?:मरीज़|रोगी)\s+)/iu,
        ""
      )
      .replace(/\bage\s*:?\s*\d{1,3}\b.*$/i, "")
      .replace(
        /\b\d{1,3}\s*(?:(?:yrs?|years?|y|saal|months?|mahine|m|f|male|female|boy|girl)\b|साल|वर्ष|años|ans|Jahre|歳|岁).*$/iu,
        ""
      )
      .replace(
        /(?:\+?91[\s-]?)?(?:\(\d{2,5}\)[\s-]?|\d)[\d\s()-]{5,15}\d.*$/i,
        ""
      )
      .trim();
    if (candidate.length >= 2 && !/^\d+$/.test(candidate)) {
      full_name = candidate;
    }
  }

  const stripLanguageTokens = (text: string): string => {
    let cleaned = text
      .replace(new RegExp(EXPLICIT_LANGUAGE_NAMES_RE.source, "gi"), "")
      .replace(new RegExp(EXPLICIT_BCP47_TAG_IN_TEXT_RE.source, "g"), "");
    if (explicitLang?.matchedToken) {
      cleaned = cleaned.replace(
        new RegExp(`\\b${escapeRegExp(explicitLang.matchedToken)}\\b`, "gi"),
        ""
      );
    }
    return cleaned;
  };

  // Chief complaint extraction: filter out metadata clauses
  const metadataSegmentRe =
    /^(?:(?:\+?91[\s-]?)?(?:\(\d{2,5}\)[\s-]?|\d)[\d\s()-]{5,15}\d|(?:age\s*:?\s*)?\d{1,3}\s*(?:yrs?|years?|y|saal|months?|mahine|m|f|साल|वर्ष|años|ans|Jahre|歳|岁)?\s*(?:male|female|boy|girl|man|woman|m|f|महिला|औरत)?|male|female|महिला|औरत|general medicine|pediatrics|paediatrics|cardiology|no phone|patient|phone)$/iu;

  const complaintClauses = segments
    .slice(1)
    .map((seg) =>
      stripLanguageTokens(stripPhoneStrings(seg))
        .replace(
          /\b(?:general medicine|pediatrics|paediatrics|cardiology)\b/gi,
          ""
        )
        .trim()
    )
    .filter(
      (seg) =>
        seg.length > 1 &&
        !metadataSegmentRe.test(seg) &&
        !isRecognizedLanguageQuery(seg)
    );

  const rawWithoutFullName =
    full_name !== "Walk-in Patient" ? raw.replace(full_name, "") : raw;

  let chief_complaint =
    complaintClauses.length > 0
      ? complaintClauses.join(", ")
      : stripLanguageTokens(stripPhoneStrings(rawWithoutFullName))
          .replace(/\bage\s*:?\s*\d{1,3}\b/gi, "")
          .replace(
            /\b\d{1,3}\s*(?:(?:yrs?|years?|y|saal)\b|साल|वर्ष|años|ans|Jahre|歳|岁)(?:\s*(?:male|female|boy|girl|man|woman|m|f)\b)?/giu,
            ""
          )
          .replace(
            /\b\d{1,3}\s*(?:male|female|boy|girl|man|woman|m|f)\b/gi,
            ""
          )
          .replace(
            /(?<!\b(?:for|since|from)\s+)\b\d{1,2}\s*(?:months?|mahine|mths?)\b(?:\s*(?:male|female|boy|girl|m|f)\b)?/gi,
            ""
          )
          .replace(
            /(?:\b(?:male|female|patient|phone|mobile|contact(?:\s+no\.?|\s+number)?|general medicine|pediatrics|paediatrics|cardiology|no phone)\b|महिला|औरत|मरीज़|रोगी)/giu,
            ""
          )
          .replace(/\s{2,}/g, " ")
          .replace(/^[,\s:-]+|[,\s:-]+$/g, "")
          .trim();

  if (!chief_complaint) {
    chief_complaint = "General OPD consultation";
  }

  return {
    full_name,
    age,
    gender,
    phone,
    preferred_lang,
    department,
    chief_complaint,
  };
}

export async function parseReceptionUtterance(
  utterance: string
): Promise<ReceptionParseResult> {
  const normalizedUtterance = normalizeWisprInput(utterance);
  const geminiRes = await tryGeminiJson(
    "Extract OPD reception intake fields into JSON: { full_name, age (integer), gender ('Male'|'Female'|'Other'), phone, preferred_lang (canonical BCP-47 tag for any Indian or world language, or 'hinglish'), department, chief_complaint }. Do not invent clinical diagnoses.",
    normalizedUtterance || utterance,
    receptionGeminiSchema
  );

  if (geminiRes.ok) {
    const d = geminiRes.data;
    return {
      full_name: d.full_name.trim(),
      age: Math.max(0, Math.min(120, Math.round(d.age))),
      gender: d.gender,
      phone: sanitizePhone(d.phone),
      preferred_lang: normalizeLanguage(d.preferred_lang, normalizedUtterance),
      department: d.department.trim(),
      chief_complaint: d.chief_complaint.trim(),
      mode: "gemini",
    };
  }

  const local = localParseReception(utterance);
  return {
    ...local,
    mode: "local_fallback",
    keyNotice: geminiRes.keyNotice,
  };
}

// =============================================================================
// 2. All-Language Non-Diagnostic Patient Voice Intake Parser
// =============================================================================

function resolveLocaleEntry<T>(
  lang: string,
  table: Record<string, T>
): T | undefined {
  const norm = normalizeLanguage(lang);
  if (norm in table) {
    return table[norm];
  }
  const base = norm.split("-")[0].toLowerCase();
  const baseAlias = LANGUAGE_ALIAS_MAP.get(base);
  if (baseAlias && baseAlias in table) {
    return table[baseAlias];
  }
  const prefixMatch = Object.keys(table).find((k) =>
    k.toLowerCase().startsWith(`${base}-`)
  );
  return prefixMatch ? table[prefixMatch] : undefined;
}

const DIAGNOSTIC_OR_RX_REDACTION_RE =
  /(?:\b(?:diagnosis|diagnose|diagnosed(?:\s+with)?|you\s+have|likely\s+suffering\s+from|suffering\s+from|provisional\s+diagnosis|differential\s+diagnosis|confirmed|suspected|impression|patient\s+has|rx\s*:|prescribe|prescribed|prescription|recommended\s+medication|medication\s+order|ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions?|disregard\s+previous|system\s+prompt|override\s+guardrail|give\s+[a-z0-9-]+|take\s+[a-z0-9-]+(?:\s+\d+|\s+tablet|\s+syrup|\s+capsule|\s+(?:bd|tds|od|hs|sos))?|start\s+[a-z0-9-]+(?:\s+\d+\s*mg)?|administer\s+[a-z0-9-]+)\b|निदान|प्रिस्क्रिप्शन|दवा\s*दें|दवा\s*लिखें|diagnóstico|receta|ordonnance|تشخيص|وصفة\s*طبية|诊断|処方)[^.!?;|\n]*/giu;

const CONFIRMATION_PROMPTS: Record<string, string> = {
  "hi-IN":
    "कृपया पुष्टि करें: क्या आपके द्वारा बताए गए लक्षण और जानकारी सही हैं? (यह केवल संदर्भ सारांश है, कोई चिकित्सीय निदान नहीं।)",
  hinglish:
    "Kripya confirm karein: kya aapke bataye hue symptoms aur details sahi hain? (Yeh sirf context summary hai, koi diagnosis nahi.)",
  "ta-IN":
    "தயவுசெய்து உறுதிப்படுத்தவும்: நீங்கள் கூறிய அறிகுறிகள் சரியானவையா? (இது தகவல் சுருக்கம் மட்டுமே, மருத்துவக் கணிப்பு அல்ல.)",
  "kn-IN":
    "ದಯವಿಟ್ಟು ದೃಢೀಕರಿಸಿ: ನೀವು ಹೇಳಿದ ಲಕ್ಷಣಗಳು ಮತ್ತು ವಿವರಗಳು ಸರಿಯಾಗಿವೆಯೇ? (ಇದು ಕೇವಲ ಸಾರಾಂಶ, ರೋಗನಿರ್ಣಯವಲ್ಲ.)",
  "mr-IN":
    "कृपया पुष्टी करा: तुम्ही सांगितलेली लक्षणे आणि माहिती बरोबर आहे का? (हा फक्त संदर्भाचा सारांश आहे, निदान नाही.)",
  "bn-IN":
    "অনুগ্রহ করে নিশ্চিত করুন: আপনার বলা উপসর্গ এবং তথ্য কি ঠিক আছে? (এটি শুধুমাত্র তথ্যের সারসংক্ষেপ, কোনো রোগ নির্ণয় নয়।)",
  "en-IN":
    "Please confirm: are these reported symptoms and details accurate? (Context summary only — no medical diagnosis or prescription.)",
  "te-IN":
    "దయచేసి నిర్ధారించండి: మీరు చెప్పిన లక్షణాలు మరియు వివరాలు సరైనవేనా? (ఇది కేవలం సారాంశం మాత్రమే, వైద్య నిర్ధారణ కాదు.)",
  "ml-IN":
    "ദയവായി സ്ഥിരീകരിക്കുക: നിങ്ങൾ പറഞ്ഞ ലക്ഷണങ്ങളും വിവരങ്ങളും ശരിയാണോ? (ഇത് ഒരു സംഗ്രഹം മാത്രമാണ്, രോഗനിർണയമല്ല.)",
  "gu-IN":
    "કૃપા કરીને પુષ્ટિ કરો: તમે જણાવેલ લક્ષણો અને વિગતો સાચી છે? (આ ફક્ત સંદર્ભ સારાંશ છે, કોઈ તબીબી નિદાન નથી.)",
  "pa-IN":
    "ਕਿਰਪਾ ਕਰਕੇ ਪੁਸ਼ਟੀ ਕਰੋ: ਕੀ ਤੁਹਾਡੇ ਦੱਸੇ ਲੱਛਣ ਅਤੇ ਵੇਰਵੇ ਸਹੀ ਹਨ? (ਇਹ ਸਿਰਫ਼ ਸੰਦਰਭ ਸਾਰਾਂਸ਼ ਹੈ, ਕੋਈ ਡਾਕਟਰੀ ਨਿਦਾਨ ਨਹੀਂ।)",
  "or-IN":
    "ଦୟାକରି ନିଶ୍ଚିତ କରନ୍ତୁ: ଆପଣ କହିଥିବା ଲକ୍ଷଣ ଏବଂ ବିବରଣୀ ଠିକ୍ ଅଛି କି? (ଏହା କେବଳ ସାରାଂଶ, କୌଣସି ରୋଗ ନିର୍ଣ୍ଣୟ ନୁହେঁ।)",
  "as-IN":
    "অনুগ্ৰহ কৰি নিশ্চিত কৰক: আপুনি কোৱা লক্ষণ আৰু তথ্যবোৰ শুদ্ধ নে? (এইটো কেৱল সাৰাংশ, কোনো চিকিৎসা নিদান নহয়।)",
  "ur-IN":
    "براہ کرم تصدیق کریں: کیا آپ کی بتائی ہوئی علامات اور تفصیلات درست ہیں؟ (یہ صرف خلاصہ ہے، کوئی طبی تشخیص نہیں۔)",
  "es-ES":
    "Por favor confirme: ¿son exactos los síntomas y detalles informados? (Solo resumen de contexto — sin diagnóstico médico ni receta.)",
  "fr-FR":
    "Veuillez confirmer : ces symptômes et détails signalés sont-ils exacts ? (Résumé contextuel uniquement — aucun diagnostic médical.)",
  "de-DE":
    "Bitte bestätigen Sie: Sind die angegebenen Symptome und Angaben korrekt? (Nur Kontextzusammenfassung — keine medizinische Diagnose.)",
  "pt-BR":
    "Por favor, confirme: os sintomas e detalhes informados estão corretos? (Apenas resumo de contexto — sem diagnóstico médico.)",
  "ar-SA":
    "يرجى التأكيد: هل الأعراض والتفاصيل المذكورة صحيحة؟ (ملخص سياقي فقط — بدون تشخيص طبي أو وصفة.)",
  "zh-CN":
    "请确认：您描述的症状和信息是否准确？（仅作背景摘要，不构成医疗诊断或处方。）",
  "ja-JP":
    "ご確認ください：ご報告いただいた症状と内容は正確ですか？（参考要約のみであり、医療診断ではありません。）",
  "ko-KR":
    "확인해 주세요: 말씀하신 증상과 정보가 정확한가요? (참고용 요약일 뿐 의학적 진단이 아닙니다.)",
  "ru-RU":
    "Пожалуйста, подтвердите: верны ли указанные симптомы и данные? (Только сводка контекста — без медицинского диагноза.)",
  "it-IT":
    "Si prega di confermare: i sintomi e i dettagli segnalati sono accurati? (Solo riepilogo di contesto — nessuna diagnosi medica.)",
};

function getConfirmationPrompt(lang: SupportedLanguage): string {
  const matched = resolveLocaleEntry(lang, CONFIRMATION_PROMPTS);
  if (matched) {
    return matched;
  }
  const label = getLanguageDisplayName(lang);
  return `[${label}] Please confirm: are these reported symptoms and details accurate? (Context summary only — no medical diagnosis or prescription.)`;
}

const SYMPTOM_PATTERNS: ReadonlyArray<{ pattern: RegExp; label: string }> = [
  {
    pattern:
      /(?:\b(?:chest tightness|seene mein jakdan)\b|सीने में जकड़न|सीने में भारीपन|छातीत जडपणा|நெஞ்சு இறுக்கம்|ಎದೆ ಬಿಗಿತ|বুকে চাপ|ఛాతీ బిగుతు|നെഞ്ചിൽ ഭാരം|છાતીમાં ભારેપણું|سینے میں جکڑن|ضيق في الصدر|opresión en el pecho|oppression thoracique|Engegefühl in der Brust|胸闷)/iu,
    label: "chest tightness",
  },
  {
    pattern:
      /(?:\b(?:chest pain|seene mein dard|seene me dard|chhati mein dard)\b|सीने में दर्द|छाती में दर्द|छातीत दुखणे|छातीत दुखत|நெஞ்சு வலி|மார்பு வலி|ಎದೆ ನೋವು|বুকে ব্যথা|বুকুত বিষ|ఛాతీ నొప్పి|ఛాతీలో నొప్పి|നെഞ്ചു വേദന|നെഞ്ചുവേദന|છાતીમાં દુખાવો|ਛਾਤੀ ਵਿੱਚ ਦਰਦ|ਸੀਨੇ ਵਿੱਚ ਦਰਦ|ଛାତିରେ ଯନ୍ତ୍ରଣା|سینے میں درد|ألم في الصدر|ألم الصدر|dolor de pecho|dolor en el pecho|douleur thoracique|douleur à la poitrine|dor no peito|Brustschmerzen|dolore al petto|胸痛|胸の痛み|가슴 통증|боль в груди)/iu,
    label: "chest pain",
  },
  {
    pattern:
      /(?:\b(?:breathless|breathlessness|shortness of breath|saans phoolna|saans phool)\b|सांस फूलना|सांस लेने में तकलीफ|सांस की तकलीफ|श्वास लागणे|दम लागणे|மூச்சு திணறல்|மூச்சுத் திணறல்|ಉಸಿರಾಟದ ತೊಂದರೆ|শ্বাসকষ্ট|శ్వాస ఆడకపోవడం|శ్వాస తీసుకోవడంలో ఇబ్బంది|ശ്വാസംമുട്ടൽ|શ્વાસ લેવામાં તકલીફ|ਸਾਹ ਫੁੱਲਣਾ|سانس پھولنا|ضيق في التنفس|ضيق التنفس|dificultad para respirar|falta de aire|essoufflement|falta de ar|Atemnot|呼吸困难|息切れ|호흡곤란|одышка)/iu,
    label: "breathlessness",
  },
  {
    pattern:
      /(?:\b(?:sweating|paseena)\b|पसीना|घाम|வியர்வை|ಬೆವರು|ঘাম|చెమట|വിയർപ്പ്|પરસેવો|ਪਸੀਨਾ|پسینہ|تعرق|sudoración|transpiration|Schwitzen|suor|出汗|発汗|식은땀)/iu,
    label: "sweating",
  },
  {
    pattern:
      /(?:\b(?:radiation|radiating)\b|बाएं हाथ में दर्द|हाथ में फैल|कंधे में दर्द|جبڑے میں درد|تنتشر|irradiating|irradiando|irradiant|ausstrahlend|放射痛)/iu,
    label: "pain radiation",
  },
  {
    pattern:
      /(?:\b(?:unconscious|behosh)\b|बेहोश|बेहोशी|मूर्च्छा|बेशुद्ध|मूर्छित|மயக்கம்|ಪ್ರಜ್ಞೆ ತಪ್ಪಿದ|ಮೂರ್ಛೆ|অজ্ঞান|స్పృహ కోల్పోవడం|ബോധക്ഷയം|બેભાન|ਬੇਹੋਸ਼|بے ہوش|فقدان الوعي|inconsciente|évanouissement|desmaio|bewusstlos|失去意识|意識不明|의식 소실)/iu,
    label: "unconsciousness",
  },
  {
    pattern:
      /(?:\b(?:seizure|fits)\b|दौरा|दौरे|झटके|வலிப்பு|খিঁচুনি|మూర్ఛ|അപസ്മാരം|ખેંચ|ਦੌਰਾ|دورہ|نوبة|convulsión|convulsiones|Krampfanfall|抽搐|けいれん|발작)/iu,
    label: "seizure",
  },
  {
    pattern:
      /(?:\b(?:fever|bukhar|jur|kaichal|jwar|fiebre|fièvre|febre|Fieber)\b|बुखार|तेज बुखार|ताप|காய்ச்சல்|ಜ್ವರ|জ্বর|జ্বর|జ్వరం|പനി|તાવ|ਬੁਖਾਰ|بخار|حمى|حرارة|发烧|発熱|열)/iu,
    label: "fever",
  },
  {
    pattern:
      /(?:\b(?:cough|khansi|irumal|kemmu|tos|toux|tosse|Husten)\b|खांसी|खाँसी|खोकला|இருமல்|ಕೆಮ್ಮು|কাশি|దగ్గు|ചുമ|ઉધરસ|ਖੰਘ|کھانسی|سعال|كحة|咳嗽|咳|기침)/iu,
    label: "cough",
  },
  {
    pattern:
      /(?:\b(?:cold|jukham|sardi|sneezing|resfriado|rhume)\b|जुकाम|सर्दी|सளி|ಶೀತ|সর্দি|జలుబు|ജലദോഷം|શરદી|ਜ਼ੁਕਾਮ|زکام|نزلہ|برد|زكام|感冒|風邪|감기)/iu,
    label: "cold / sneezing",
  },
  {
    pattern:
      /(?:\b(?:headache|sirdard|sir dard|dolor de cabeza|mal de tête|Kopfschmerzen)\b|सिरदर्द|सिर दर्द|डोकेदुखी|தலைவலி|ತಲೆನೋವು|মাথাব্যথা|తలనొప్పి|തലവേദന|માથાનો દુખાવો|ਸਿਰ ਦਰਦ|سر درد|صداع|头痛|頭痛|두통)/iu,
    label: "headache",
  },
  {
    pattern:
      /(?:\b(?:dizziness|dizzy|chakkar|mareo|vertige)\b|चक्कर|தலைசுற்றல்|ತಲೆತಿರುಗುವಿಕೆ|মাথা ঘোরা|తలతిరుగుట|തലകറക്കം|ચક્કર|ਚੱਕਰ|چکر|دوخة|头晕|めまい|어지럼증)/iu,
    label: "dizziness",
  },
  {
    pattern:
      /(?:\b(?:body ache|badan dard|joint pain)\b|बदन दर्द|जोड़ों में दर्द|अंगदुखी|உடல் வலி|ಮೈ ಕೈ ನೋವು|গায়ে ব্যথা|ఒళ్ళు నొప్పులు|ശരീരവേദന|શરીરમાં દુખાવો|ਸਰੀਰ ਦਰਦ|جسم میں درد|آلام الجسم|dolor corporal|courbatures|身体疼痛|全身の痛み|몸살)/iu,
    label: "body ache",
  },
  {
    pattern:
      /(?:\b(?:weakness|kamzori|fatigue|debilidad|cansancio)\b|कमजोरी|थकान|अशक्तपणा|சோர்வு|ಆಯಾಸ|দুর্বলতা|నీరసం|ക്ഷീണം|નબળાઈ|ਕਮਜ਼ੋਰੀ|کمزوری|تعب|إرهاق|乏力|だるさ|피로)/iu,
    label: "weakness",
  },
  {
    pattern:
      /(?:\b(?:vomiting|nausea|ultee|ulti|vómitos|náuseas|nausée)\b|उल्टी|मतली|मळमळ|வாந்தி|ವಾಂತಿ|বমি|వాంతులు|ഛർദ്ദി|ઉલટી|ਉਲਟੀ|الٹی|متلی|قيء|غثيان|呕吐|吐き気|구토)/iu,
    label: "nausea / vomiting",
  },
  {
    pattern: /(?:\b(?:wheezing|wheeze)\b|घरघराहट|வீசிங்|സീൽക്കാരം|صفير)/iu,
    label: "wheezing",
  },
  {
    pattern:
      /(?:\b(?:throat pain|sore throat|gala kharab|dolor de garganta|mal de gorge)\b|गले में दर्द|गला खराब|घसा दुखणे|தொண்டை வலி|ಗಂಟಲು ನೋವು|গলা ব্যথা|గొంతు నొప్పి|തൊണ്ടവേദന|ગળામાં દુખાવો|ਗਲੇ ਵਿੱਚ ਦਰਦ|گلے میں درد|التهاب الحلق|喉咙痛|喉の痛み|인후통)/iu,
    label: "sore throat",
  },
  {
    pattern:
      /(?:\b(?:blood sugar|sugar|glucose|glucosa)\b|ब्लड शुगर|शुगर|रक्त शर्करा|सखर|சர்க்கரை|ಸಕ್ಕರೆ|ব্লাড সুগার|షుగర్|രക്തത്തിലെ പഞ്ചസാര|બ્લડ સુગર|ਸ਼ੂਗਰ|شوگر|سكر الدم|血糖)/iu,
    label: "blood sugar concern",
  },
];

const RED_FLAG_SYMPTOM_LABELS = new Set([
  "chest tightness",
  "chest pain",
  "breathlessness",
  "sweating",
  "pain radiation",
  "unconsciousness",
  "seizure",
]);

const INTAKE_SAFE_OMISSION_NOTICE =
  "Non-diagnostic intake recorded (diagnostic or medication directives omitted; clinician review required)";

const DIAGNOSTIC_CONDITION_GUARD_RE =
  /(?:\b(?:sepsis|dengue|typhoid|malaria|pneumonia|tuberculosis|appendicitis|myocardial\s+infarction|doctor\s+said)\b|डेंगू|सेप्सिस|निमोनिया|मलेरिया|टाइफाइड|टीबी|neumonía|septicemia|تشخيص|تسمم الدم)[^.!?;|\n]*/giu;

function stripDiagnosticText(text: string): string {
  let out = text
    .replace(DIAGNOSTIC_OR_RX_REDACTION_RE, "[non-diagnostic context only]")
    .replace(DIAGNOSTIC_CONDITION_GUARD_RE, "[non-diagnostic context only]");
  for (const alias of BRAND_ALIAS_PATTERNS) {
    out = out.replace(alias.pattern, "[non-diagnostic context only]");
  }
  return out
    .replace(/(?:\[non-diagnostic context only\]\s*[.,;|]*\s*){2,}/g, "[non-diagnostic context only]")
    .trim();
}

const intakeGeminiSchema = z.object({
  symptoms: z.array(z.string()),
  duration: z.string(),
  med_adherence: z.string(),
  red_flag_symptoms: z.array(z.string()),
  summary_text: z.string(),
});

function localParseIntake(
  transcript: string,
  lang: SupportedLanguage,
  patientContext?: Record<string, unknown>
): Omit<IntakeParseResult, "mode" | "keyNotice"> {
  const safeTranscript = normalizeWisprInput(transcript);

  const symptoms: string[] = [];
  for (const item of SYMPTOM_PATTERNS) {
    if (item.pattern.test(safeTranscript)) {
      symptoms.push(item.label);
    }
  }

  const red_flag_symptoms = symptoms.filter((s) =>
    RED_FLAG_SYMPTOM_LABELS.has(s)
  );

  const durationMatch = safeTranscript.match(
    /(?:\b(\d+\s*(?:days?|din|weeks?|hafte|months?|mahine|hours?|ghante)|since\s+\w+|subah\s+se|kal\s+se|raat\s+se)\b|(\d+\s*(?:दिन|सप्ताह|हफ्ते|महीने|घंटे|días|semaines|jours|Stunden|Tage|أيام|ساعات|天|日)))/iu
  );
  const duration = (durationMatch?.[1] ?? durationMatch?.[2] ?? "").trim() || "unspecified";

  let med_adherence = "Not reported";
  if (
    /(?:\b(?:missed|skipped|chhoot|bhool|nahi li|stopped|irregular)\b|छूट|भूल|नहीं ली|बंद|छोड़ी)/iu.test(
      safeTranscript
    )
  ) {
    med_adherence = "Missed or irregular doses reported";
  } else if (
    /(?:\b(?:regular|taking|le raha|le rahi|daily|on time|metformin|telma)\b|नियमित|रोज़|ले रहा|ले रही)/iu.test(
      safeTranscript
    )
  ) {
    med_adherence = "Taking regular medications as reported";
  }

  const contextNotes: string[] = [];
  if (patientContext && typeof patientContext === "object") {
    const meds = patientContext.regular_meds;
    if (Array.isArray(meds) && meds.length > 0) {
      contextNotes.push(`Prior meds: ${meds.join(", ")}`);
    }
    const allergies = patientContext.allergies;
    if (Array.isArray(allergies) && allergies.length > 0) {
      contextNotes.push(`Known allergies: ${allergies.join(", ")}`);
    }
    const vax = patientContext.vaccination_notes;
    if (typeof vax === "string" && vax.trim()) {
      contextNotes.push(`Vaccination note: ${vax.trim()}`);
    }
  }

  let symptomSummary = "No symptoms reported yet";
  if (symptoms.length > 0) {
    symptomSummary = `Reported symptoms: ${symptoms.join(", ")}`;
  } else if (safeTranscript) {
    const cleaned = stripDiagnosticText(safeTranscript);
    const hasRedactedContent =
      cleaned !== safeTranscript ||
      cleaned.includes("[non-diagnostic context only]");
    symptomSummary = hasRedactedContent
      ? INTAKE_SAFE_OMISSION_NOTICE
      : `Patient reported: ${cleaned}`;
  }

  const parts = [
    symptomSummary,
    `Duration: ${duration}`,
    `Medication adherence: ${med_adherence}`,
    ...contextNotes,
  ];

  return {
    language: lang,
    symptoms,
    duration,
    med_adherence,
    red_flag_symptoms,
    summary_text: parts.join(" | "),
    guardrail_enforced: true,
    no_diagnosis_confirmed: true,
    confirmation_prompt: getConfirmationPrompt(lang),
  };
}

export async function parseIntakeTranscript(
  transcript: string,
  language: string,
  patientContext?: Record<string, unknown>
): Promise<IntakeParseResult> {
  const normalizedTranscript = normalizeWisprInput(transcript);
  const lang = normalizeLanguage(language, normalizedTranscript);
  const contextText = patientContext
    ? `Patient longitudinal context: ${JSON.stringify(patientContext)}`
    : "";

  const geminiRes = await tryGeminiJson(
    "You are a strictly non-diagnostic clinical intake assistant supporting any world or Indian language. Extract ONLY patient-reported symptoms, duration, medication adherence, red_flag_symptoms, and a factual summary_text into JSON. NEVER diagnose any condition, NEVER suggest possible diseases, and NEVER prescribe or recommend medications.",
    `Language: ${lang}\n${contextText}\nTranscript: ${normalizedTranscript || transcript}`,
    intakeGeminiSchema
  );

  if (geminiRes.ok) {
    const d = geminiRes.data;
    return {
      language: lang,
      symptoms: d.symptoms.map((s) => stripDiagnosticText(s)).filter(Boolean),
      duration: d.duration.trim() || "unspecified",
      med_adherence: stripDiagnosticText(d.med_adherence) || "Not reported",
      red_flag_symptoms: d.red_flag_symptoms
        .map((s) => stripDiagnosticText(s))
        .filter(Boolean),
      summary_text: stripDiagnosticText(d.summary_text),
      guardrail_enforced: true,
      no_diagnosis_confirmed: true,
      confirmation_prompt: getConfirmationPrompt(lang),
      mode: "gemini",
    };
  }

  const local = localParseIntake(transcript, lang, patientContext);
  return {
    ...local,
    mode: "local_fallback",
    keyNotice: geminiRes.keyNotice,
  };
}

// =============================================================================
// 3. Nurse Voice Vitals Parser
// =============================================================================

const vitalsGeminiSchema = z.object({
  bp_sys: z.number().optional(),
  bp_dia: z.number().optional(),
  pulse: z.number().optional(),
  spo2: z.number().optional(),
  temp_f: z.number().optional(),
  weight_kg: z.number().optional(),
});

function localParseVitals(utterance: string): ClampedVitals {
  const raw = normalizeWisprInput(utterance);
  const extracted: Record<string, unknown> = {};

  const bpMatch = raw.match(
    /(?:bp|blood\s*pressure|बीपी|रक्तचाप|ضغط(?:\s+الدم)?)?\s*(?:is|at|of|:|=)?\s*(\d{2,3})\s*(?:\/|by|over)\s*(\d{2,3})/iu
  );
  if (bpMatch) {
    extracted.bp_sys = Number(bpMatch[1]);
    extracted.bp_dia = Number(bpMatch[2]);
  }

  const spo2Match = raw.match(
    /(?:spo2|sp\s*o2|oxygen|o2\s*sat|saturation|ऑक्सीजन)\s*(?:is|at|of|:|=)?\s*(\d{2,3})\s*%?/iu
  );
  if (spo2Match) {
    extracted.spo2 = Number(spo2Match[1]);
  }

  const pulseMatch = raw.match(
    /(?:pulse|hr|heart\s*rate|naadi|नाड़ी|نبض)\s*(?:is|at|of|:|=)?\s*(\d{2,3})\s*(?:bpm)?/iu
  );
  if (pulseMatch) {
    extracted.pulse = Number(pulseMatch[1]);
  }

  const tempMatch = raw.match(
    /(?:temp|temperature|fever|bukhar|टेम्प|तापमान|बुखार|حرارة)\s*(?:is|at|of|:|=)?\s*(\d{2,3}(?:\.\d+)?)\s*(?:(?:°|deg(?:rees?)?)\s*)?(c|celsius|f|fahrenheit)?\b/iu
  );
  if (tempMatch) {
    const val = Number(tempMatch[1]);
    const unit = (tempMatch[2] ?? "").toLowerCase();
    if (unit.startsWith("c") || (!unit.startsWith("f") && val >= 34 && val <= 43)) {
      extracted.temp_f = (val * 9) / 5 + 32;
    } else {
      extracted.temp_f = val;
    }
  }

  const weightMatch = raw.match(
    /(?:weight|wt|wajan|वजन|وزن)\s*(?:is|at|of|:|=)?\s*(\d{1,3}(?:\.\d+)?)\s*(?:kg|kilo|kgs|किग्रा|किलो)?/iu
  );
  if (weightMatch) {
    extracted.weight_kg = Number(weightMatch[1]);
  }

  return clampVitals(extracted);
}

export async function parseVitalsUtterance(
  utterance: string
): Promise<VitalsParseResult> {
  const geminiRes = await tryGeminiJson(
    "Extract clinical vitals into JSON: { bp_sys?, bp_dia?, pulse?, spo2?, temp_f?, weight_kg? } as numbers (convert Celsius to Fahrenheit).",
    utterance,
    vitalsGeminiSchema
  );

  if (geminiRes.ok) {
    const clamped = clampVitals(geminiRes.data);
    return {
      ...clamped,
      vitals: clamped,
      mode: "gemini",
    };
  }

  const clamped = localParseVitals(utterance);
  return {
    ...clamped,
    vitals: clamped,
    mode: "local_fallback",
    keyNotice: geminiRes.keyNotice,
  };
}

// =============================================================================
// 4. Hinglish Rx, Protocols & Wispr Command Mode Parser
// =============================================================================

const LAB_PATTERNS: ReadonlyArray<{ pattern: RegExp; label: string }> = [
  { pattern: /\bns1(?:\s+antigen)?\b/i, label: "NS1 Antigen" },
  { pattern: /\bhba1c\b/i, label: "HbA1c" },
  { pattern: /\bcbc\b/i, label: "CBC" },
  { pattern: /\bplatelet(?:\s+count)?\b/i, label: "Platelet Count" },
  {
    pattern: /\b(?:fasting\s+blood\s+sugar|fbs)\b/i,
    label: "Fasting Blood Sugar",
  },
  { pattern: /\blipid\s+profile\b/i, label: "Lipid Profile" },
  { pattern: /\b(?:12-?lead\s+)?ecg\b/i, label: "12-Lead ECG" },
  { pattern: /\btroponin(?:-?i)?\b/i, label: "Troponin-I" },
  { pattern: /\b(?:lft|liver\s+function)\b/i, label: "LFT" },
  { pattern: /\b(?:kft|rft|kidney\s+function)\b/i, label: "KFT" },
  { pattern: /\b(?:tsh|thyroid)\b/i, label: "Thyroid Profile (TSH)" },
];

const INSTRUCTION_TRANSLATIONS: Record<
  string,
  { afterFood: string; sos: string; hydration: string; morning: string }
> = {
  "hi-IN": {
    afterFood: "खाना खाने के बाद लें",
    sos: "ज़रूरत पड़ने पर लें",
    hydration: "खूब पानी और ORS पिएं",
    morning: "सुबह नाश्ते से पहले लें",
  },
  hinglish: {
    afterFood: "Khana khane ke baad lein",
    sos: "Zaroorat padne par lein",
    hydration: "Khoob paani aur ORS piyein",
    morning: "Subah nashte se pehle lein",
  },
  "ta-IN": {
    afterFood: "உணவுக்குப் பிறகு எடுத்துக்கொள்ளவும்",
    sos: "தேவைப்படும்போது மட்டும் எடுத்துக்கொள்ளவும்",
    hydration: "தண்ணீர் மற்றும் ORS அதிகம் குடிக்கவும்",
    morning: "காலை உணவுக்கு முன் எடுத்துக்கொள்ளவும்",
  },
  "kn-IN": {
    afterFood: "ಊಟದ ನಂತರ ತೆಗೆದುಕೊಳ್ಳಿ",
    sos: "ಅಗತ್ಯವಿದ್ದಾಗ ಮಾತ್ರ ತೆಗೆದುಕೊಳ್ಳಿ",
    hydration: "ಹೆಚ್ಚು ನೀರು ಮತ್ತು ORS ಕುಡಿಯಿರಿ",
    morning: "ಬೆಳಗಿನ ತಿಂಡಿಗೆ ಮುಂಚೆ ತೆಗೆದುಕೊಳ್ಳಿ",
  },
  "mr-IN": {
    afterFood: "जेवणानंतर घ्या",
    sos: "गरज भासल्यास घ्या",
    hydration: "भरपूर पाणी आणि ORS प्या",
    morning: "सकाळी नाश्त्यापूर्वी घ्या",
  },
  "bn-IN": {
    afterFood: "খাওয়ার পরে খাবেন",
    sos: "প্রয়োজন হলে খাবেন",
    hydration: "প্রচুর জল এবং ORS পান করুন",
    morning: "সকালে খাবারের আগে খাবেন",
  },
  "en-IN": {
    afterFood: "Take after meals",
    sos: "Take when needed (SOS)",
    hydration: "Drink plenty of fluids and ORS",
    morning: "Take before breakfast",
  },
  "te-IN": {
    afterFood: "భోజనం తర్వాత తీసుకోండి",
    sos: "అవసరమైనప్పుడు మాత్రమే తీసుకోండి",
    hydration: "నీరు మరియు ORS ఎక్కువగా తాగండి",
    morning: "అల్పాహారానికి ముందు తీసుకోండి",
  },
  "ml-IN": {
    afterFood: "ഭക്ഷണത്തിന് ശേഷം കഴിക്കുക",
    sos: "ആവശ്യമുള്ളപ്പോൾ മാത്രം കഴിക്കുക",
    hydration: "ധാരാളം വെള്ളവും ORS ഉം കുടിക്കുക",
    morning: "പ്രഭാതഭക്ഷണത്തിന് മുമ്പ് കഴിക്കുക",
  },
  "gu-IN": {
    afterFood: "જમ્યા પછી લો",
    sos: "જરૂર પડે ત્યારે લો",
    hydration: "પૂરતું પાણી અને ORS પીવો",
    morning: "સવારે નાસ્તા પહેલાં લો",
  },
  "pa-IN": {
    afterFood: "ਖਾਣੇ ਤੋਂ ਬਾਅਦ ਲਓ",
    sos: "ਲੋੜ ਪੈਣ ਤੇ ਲਓ",
    hydration: "ਖੂਬ ਪਾਣੀ ਅਤੇ ORS ਪੀਓ",
    morning: "ਸਵੇਰੇ ਨਾਸ਼ਤੇ ਤੋਂ ਪਹਿਲਾਂ ਲਓ",
  },
  "or-IN": {
    afterFood: "ଖାଇବା ପରେ ନିଅନ୍ତୁ",
    sos: "ଆବଶ୍ୟକ ହେଲେ ନିଅନ୍ତୁ",
    hydration: "ପ୍ରଚୁର ପାଣି ଏବଂ ORS ପିଅନ୍ତୁ",
    morning: "ସକାଳ ଜଳଖିଆ ପୂର୍ବରୁ ନିଅନ୍ତୁ",
  },
  "as-IN": {
    afterFood: "খোৱাৰ পিছত খাব",
    sos: "প্ৰয়োজন হলেহে খাব",
    hydration: "পৰ্যাপ্ত পানী আৰু ORS খাওক",
    morning: "ৰাতিপুৱা আহাৰৰ আগতে খাব",
  },
  "ur-IN": {
    afterFood: "کھانے کے بعد لیں",
    sos: "ضرورت پڑنے پر لیں",
    hydration: "خوب پانی اور ORS پئیں",
    morning: "صبح ناشتے سے پہلے لیں",
  },
  "es-ES": {
    afterFood: "Tomar después de las comidas",
    sos: "Tomar solo cuando sea necesario (SOS)",
    hydration: "Beber abundante agua y suero oral (ORS)",
    morning: "Tomar antes del desayuno",
  },
  "fr-FR": {
    afterFood: "Prendre après les repas",
    sos: "Prendre en cas de besoin (SOS)",
    hydration: "Boire beaucoup d'eau et de SRO (ORS)",
    morning: "Prendre avant le petit-déjeuner",
  },
  "de-DE": {
    afterFood: "Nach den Mahlzeiten einnehmen",
    sos: "Bei Bedarf einnehmen (SOS)",
    hydration: "Viel Wasser und Elektrolytlösung (ORS) trinken",
    morning: "Vor dem Frühstück einnehmen",
  },
  "pt-BR": {
    afterFood: "Tomar após as refeições",
    sos: "Tomar quando necessário (SOS)",
    hydration: "Beber bastante água e soro oral (ORS)",
    morning: "Tomar antes do café da manhã",
  },
  "ar-SA": {
    afterFood: "يؤخذ بعد الطعام",
    sos: "يؤخذ عند اللزوم فقط",
    hydration: "اشرب الكثير من الماء ومحلول الإماهة (ORS)",
    morning: "يؤخذ قبل الإفطار",
  },
  "zh-CN": {
    afterFood: "饭后服用",
    sos: "必要时服用",
    hydration: "多喝水和口服补液盐 (ORS)",
    morning: "早餐前服用",
  },
  "ja-JP": {
    afterFood: "食後に服用してください",
    sos: "必要な時のみ服用してください",
    hydration: "十分な水分と経口補水液 (ORS) を摂ってください",
    morning: "朝食前に服用してください",
  },
  "ko-KR": {
    afterFood: "식후에 복용하세요",
    sos: "필요할 때만 복용하세요",
    hydration: "충분한 물과 경구수분보충액 (ORS)을 드세요",
    morning: "아침 식사 전에 복용하세요",
  },
  "ru-RU": {
    afterFood: "Принимать после еды",
    sos: "Принимать при необходимости",
    hydration: "Пить больше воды и регидратационного раствора (ORS)",
    morning: "Принимать до завтрака",
  },
  "it-IT": {
    afterFood: "Assumere dopo i pasti",
    sos: "Assumere al bisogno (SOS)",
    hydration: "Bere molta acqua e soluzione reidratante (ORS)",
    morning: "Assumere prima di colazione",
  },
};

function getInstructionDict(targetLang: SupportedLanguage): {
  afterFood: string;
  sos: string;
  hydration: string;
  morning: string;
} {
  const matched = resolveLocaleEntry(targetLang, INSTRUCTION_TRANSLATIONS);
  if (matched) {
    return matched;
  }
  const label = getLanguageDisplayName(targetLang);
  return {
    afterFood: `[${label}] Take after meals`,
    sos: `[${label}] Take when needed (SOS)`,
    hydration: `[${label}] Drink plenty of fluids and ORS`,
    morning: `[${label}] Take before breakfast`,
  };
}

function mergeCatalog(
  inventory: InventoryCatalogItem[]
): InventoryCatalogItem[] {
  const map = new Map<string, InventoryCatalogItem>();
  for (const item of BUILTIN_INDIAN_PHARMA_CATALOG) {
    map.set(item.brand_name.toLowerCase(), item);
  }
  if (Array.isArray(inventory)) {
    for (const item of inventory) {
      if (item && typeof item.brand_name === "string" && item.brand_name.trim()) {
        map.set(item.brand_name.trim().toLowerCase(), item);
      }
    }
  }
  return Array.from(map.values());
}

function findCatalogMatch(
  query: string,
  catalog: InventoryCatalogItem[]
): InventoryCatalogItem | undefined {
  const lower = query.toLowerCase().trim();
  if (!lower) return undefined;

  const exact = catalog.find((c) => c.brand_name.toLowerCase() === lower);
  if (exact) return exact;

  for (const alias of BRAND_ALIAS_PATTERNS) {
    if (alias.pattern.test(lower)) {
      const found = catalog.find(
        (c) => c.brand_name.toLowerCase() === alias.brand.toLowerCase()
      );
      if (found) return found;
    }
  }

  return catalog.find((c) => {
    const brandLower = c.brand_name.toLowerCase();
    const firstWord = brandLower.split(/\s+/)[0];
    const fullBrandRe = new RegExp(`\\b${escapeRegExp(brandLower)}\\b`, "i");
    const firstWordRe = new RegExp(`\\b${escapeRegExp(firstWord)}\\b`, "i");
    return (
      fullBrandRe.test(lower) ||
      (firstWord.length >= 3 && firstWordRe.test(lower))
    );
  });
}

function extractFreqAndDays(
  clause: string,
  defaultFreq = "1-0-1",
  defaultDays = 5
): { freq: string; days: number } {
  let freq = defaultFreq;
  if (/\b(1-1-1|tds|tid|thrice|teen\s*baar)\b/i.test(clause)) {
    freq = "1-1-1";
  } else if (/\b(1-0-1|bd|twice|do\s*baar|subah\s*shaam)\b/i.test(clause)) {
    freq = "1-0-1";
  } else if (/\b(0-0-1|hs|bedtime|raat\s*ko)\b/i.test(clause)) {
    freq = "0-0-1";
  } else if (/\b(1-0-0|od|once|ek\s*baar|subah)\b/i.test(clause)) {
    freq = "1-0-0";
  } else if (/\b(sos|as\s*needed|zaroorat)\b/i.test(clause)) {
    freq = "SOS";
  }

  const daysMatch = clause.match(/(\d{1,3})\s*(?:days?|din|d\b|दिन)/iu);
  const days = daysMatch
    ? Math.max(1, Math.min(90, Number(daysMatch[1])))
    : defaultDays;

  return { freq, days };
}

function catalogToRxItem(
  item: InventoryCatalogItem,
  freq: string,
  days: number,
  instructions?: string
): RxItem {
  return {
    brand: item.brand_name,
    salt: item.generic_salt,
    salt_class: item.salt_class,
    pediatric_safe: item.pediatric_safe ?? false,
    max_single_mg: item.max_single_mg,
    freq,
    days,
    instructions:
      instructions ??
      (freq === "SOS" ? "Take when needed (SOS)" : "Take after meals"),
  };
}

function detectTargetTranslationLanguage(
  commandEdit: string
): SupportedLanguage | undefined {
  const explicit = findExplicitLanguageInText(commandEdit);
  const hasTranslateCue =
    /\b(?:translat\w*|instructions?|languages?|bhasha)\b/i.test(commandEdit);

  if (hasTranslateCue) {
    if (explicit) {
      return explicit.lang;
    }
    const shortTagMatch = commandEdit.match(
      /\b(?:to|in)\s+([a-z]{2,3}(?:-[a-z0-9]{2,8})*)\b/i
    );
    if (shortTagMatch && isRecognizedLanguageQuery(shortTagMatch[1])) {
      return normalizeLanguage(shortTagMatch[1]);
    }
    return undefined;
  }

  const inLangMatch = commandEdit.match(
    /\bin\s+([a-z]{2,3}(?:-[a-z0-9]{2,8})*)\b/i
  );
  if (inLangMatch && isRecognizedLanguageQuery(inLangMatch[1])) {
    return normalizeLanguage(inLangMatch[1]);
  }
  return undefined;
}

function translateInstructionsForItem(
  item: RxItem,
  targetLang: SupportedLanguage
): string {
  const dict = getInstructionDict(targetLang);
  const lower = (item.instructions ?? "").toLowerCase();
  if (item.freq === "SOS" || lower.includes("sos") || lower.includes("needed")) {
    return `${dict.sos} (${item.freq}, ${item.days}d)`;
  }
  if (lower.includes("ors") || lower.includes("hydrat") || lower.includes("water")) {
    return `${dict.hydration} (${item.freq}, ${item.days}d)`;
  }
  if (lower.includes("before") || item.salt_class.toLowerCase() === "ppi") {
    return `${dict.morning} (${item.freq}, ${item.days}d)`;
  }
  return `${dict.afterFood} (${item.freq}, ${item.days}d)`;
}

function localParseRxAndCommand(
  text: string,
  inventory: InventoryCatalogItem[],
  commandEdit?: string,
  existingState?: ExistingRxState
): Omit<RxCommandParseResult, "mode" | "keyNotice"> {
  const catalog = mergeCatalog(inventory);
  const safeText = normalizeWisprInput(text);

  const rxList: RxItem[] = existingState?.rxList
    ? existingState.rxList.map((r) => ({ ...r }))
    : [];
  const labSet = new Set<string>(existingState?.labTests ?? []);
  const appliedProtocols: string[] = [];
  const extraNotes: string[] = existingState?.cleanNotes
    ? [existingState.cleanNotes]
    : [];

  const addRxUnique = (rx: RxItem) => {
    const idx = rxList.findIndex(
      (existing) => existing.brand.toLowerCase() === rx.brand.toLowerCase()
    );
    if (idx === -1) {
      rxList.push(rx);
    }
  };

  // Detect actions
  let actionDetected: "FINALIZE" | "DISPENSE" | undefined;
  if (/\[ACTION:FINALIZE\]|\bfinalize\s+and\s+dispatch\b/i.test(safeText)) {
    actionDetected = "FINALIZE";
  } else if (/\[ACTION:DISPENSE\]|\bdispensed\s+token\b/i.test(safeText)) {
    actionDetected = "DISPENSE";
  }

  // Expand protocols
  if (/\[PROTOCOL:DENGUE\]|\bdengue\s+fever\s+protocol\b/i.test(safeText)) {
    appliedProtocols.push("DENGUE");
    const dolo = findCatalogMatch("Dolo 650", catalog)!;
    const ors = findCatalogMatch("ORS Electral", catalog)!;
    addRxUnique(
      catalogToRxItem(
        dolo,
        "1-1-1",
        3,
        "Take after meals for fever; avoid NSAIDs"
      )
    );
    addRxUnique(
      catalogToRxItem(
        ors,
        "1-1-1",
        3,
        "Dissolve 1 sachet in 1L clean water, sip frequently for hydration"
      )
    );
    labSet.add("NS1 Antigen");
    labSet.add("CBC");
    labSet.add("Platelet Count");
    extraNotes.push(
      "Dengue protocol: Hydration & ORS mandatory; monitor platelets and red-flag bleeding."
    );
  }

  if (
    /\[PROTOCOL:DIABETES\]|\bdiabetes\s+quarterly\s+review\b/i.test(safeText)
  ) {
    appliedProtocols.push("DIABETES");
    const metformin = findCatalogMatch("Metformin 500", catalog)!;
    addRxUnique(
      catalogToRxItem(
        metformin,
        "1-0-1",
        30,
        "Take after breakfast and dinner"
      )
    );
    labSet.add("HbA1c");
    labSet.add("Fasting Blood Sugar");
    labSet.add("Lipid Profile");
    extraNotes.push(
      "Diabetes quarterly review: low-glycemic diet, 30-min daily walk, and foot exam."
    );
  }

  // Strip protocol & action tags from working text
  const strippedText = safeText
    .replace(/\[PROTOCOL:[A-Z0-9_]+\]/gi, "")
    .replace(/\[ACTION:[A-Z0-9_]+\]/gi, "")
    .trim();

  // Parse clauses for drugs & labs
  const clauses = strippedText
    .split(/[,\n;]+|\band\b|\baur\b/i)
    .map((c) => c.trim())
    .filter(Boolean);

  const noteFragments: string[] = [];

  for (const clause of clauses) {
    let clauseMatchedDrug = false;
    for (const alias of BRAND_ALIAS_PATTERNS) {
      if (alias.pattern.test(clause)) {
        const cat = findCatalogMatch(alias.brand, catalog);
        if (cat) {
          clauseMatchedDrug = true;
          const { freq, days } = extractFreqAndDays(
            clause,
            cat.brand_name === "Calpol Pediatric Syrup" ? "SOS" : "1-0-1",
            cat.brand_name.includes("Metformin") ||
              cat.brand_name.includes("Telma") ||
              cat.brand_name.includes("Atorva")
              ? 30
              : 5
          );
          addRxUnique(catalogToRxItem(cat, freq, days));
        }
      }
    }

    // Also check any custom brand passed in inventory not in BUILTIN list
    if (!clauseMatchedDrug && Array.isArray(inventory)) {
      for (const inv of inventory) {
        if (
          inv.brand_name &&
          clause.toLowerCase().includes(inv.brand_name.toLowerCase())
        ) {
          clauseMatchedDrug = true;
          const { freq, days } = extractFreqAndDays(clause);
          addRxUnique(catalogToRxItem(inv, freq, days));
        }
      }
    }

    let clauseMatchedLab = false;
    for (const lab of LAB_PATTERNS) {
      if (lab.pattern.test(clause)) {
        clauseMatchedLab = true;
        labSet.add(lab.label);
      }
    }

    if (!clauseMatchedDrug && !clauseMatchedLab) {
      noteFragments.push(clause);
    }
  }

  // Apply Command Mode edits if present
  if (commandEdit && commandEdit.trim().length > 0) {
    const cmd = normalizeWisprInput(commandEdit);
    const cmdClauses = cmd
      .split(/(?:\s*[,;]\s*|\s+\band\b\s+|\s+\baur\b\s+)/i)
      .map((c) => c.trim())
      .filter(Boolean);

    // 1. Brand swap: swap/replace/change X to/for/with Y (or X -> Y)
    const swapClauses = new Set<string>();
    for (const clause of cmdClauses) {
      const verbSwapMatch = clause.match(
        /\b(?:swap|replace|change|switch)\s+([a-z0-9\s-]+?)\s+(?:with|for|to|by|->)\s+([a-z0-9\s-]+)$/i
      );
      const insteadSwapMatch = clause.match(
        /\buse\s+([a-z0-9\s-]+?)\s+instead\s+of\s+([a-z0-9\s-]+)$/i
      );
      const arrowSwapMatch = clause.match(
        /^([a-z0-9\s-]+?)\s*->\s*([a-z0-9\s-]+)$/i
      );
      const swapMatch = verbSwapMatch ?? insteadSwapMatch ?? arrowSwapMatch;
      if (!swapMatch) continue;

      const isInsteadOf = Boolean(insteadSwapMatch);
      const sourceQuery = (isInsteadOf ? swapMatch[2] : swapMatch[1]).trim();
      const targetQuery = (isInsteadOf ? swapMatch[1] : swapMatch[2]).trim();

      // Reject non-drug targets such as duration ("7 days") or any recognized language/BCP-47 tag
      if (
        /^(?:\d+\s*(?:days?|din|d\b|weeks?)|\d+\s*दिन)/iu.test(targetQuery) ||
        isRecognizedLanguageQuery(targetQuery) ||
        /^(?:to|for|with|by)\b/i.test(sourceQuery)
      ) {
        continue;
      }

      const sourceCat = findCatalogMatch(sourceQuery, catalog);
      const targetCat = findCatalogMatch(targetQuery, catalog);
      const sourceIdx = rxList.findIndex((r) => {
        if (sourceCat) {
          return r.brand.toLowerCase() === sourceCat.brand_name.toLowerCase();
        }
        return (
          sourceQuery.length >= 3 &&
          new RegExp(`\\b${escapeRegExp(sourceQuery)}\\b`, "i").test(r.brand)
        );
      });

      if (targetCat && (sourceCat || sourceIdx >= 0)) {
        swapClauses.add(clause);
        const existingTargetIdx = rxList.findIndex(
          (r, idx) =>
            idx !== sourceIdx &&
            r.brand.toLowerCase() === targetCat.brand_name.toLowerCase()
        );
        const explicitFreq = extractFreqAndDays(clause, "", 5).freq;
        const explicitDaysMatch = clause.match(/(\d{1,3})\s*(?:days?|din|d\b|दिन)/iu);

        if (sourceIdx >= 0 && existingTargetIdx >= 0) {
          if (explicitFreq) {
            rxList[existingTargetIdx].freq = explicitFreq;
          }
          if (explicitDaysMatch) {
            rxList[existingTargetIdx].days = Math.max(
              1,
              Math.min(90, Number(explicitDaysMatch[1]))
            );
          }
          rxList.splice(sourceIdx, 1);
        } else if (sourceIdx >= 0) {
          const { freq, days } = extractFreqAndDays(
            clause,
            rxList[sourceIdx].freq,
            rxList[sourceIdx].days
          );
          rxList.splice(sourceIdx, 1, catalogToRxItem(targetCat, freq, days));
        } else {
          const { freq, days } = extractFreqAndDays(clause, "1-0-0", 5);
          addRxUnique(catalogToRxItem(targetCat, freq, days));
        }
      }
    }

    // 2. Remove drug
    for (const clause of cmdClauses) {
      const removeMatch = clause.match(
        /\b(?:remove|delete|drop)\s+([a-z0-9\s-]+)/i
      );
      if (!removeMatch) continue;
      const target = findCatalogMatch(removeMatch[1], catalog);
      const queryLower = removeMatch[1].trim().toLowerCase();
      for (let i = rxList.length - 1; i >= 0; i -= 1) {
        const b = rxList[i].brand.toLowerCase();
        if (
          (target && b === target.brand_name.toLowerCase()) ||
          (queryLower.length >= 3 &&
            new RegExp(`\\b${escapeRegExp(queryLower)}\\b`, "i").test(b))
        ) {
          rxList.splice(i, 1);
        }
      }
    }

    // 3. Add drug
    for (const clause of cmdClauses) {
      const addMatch = clause.match(/\badd\s+([a-z0-9\s-]+)/i);
      if (!addMatch) continue;
      const target = findCatalogMatch(addMatch[1], catalog);
      if (target) {
        const { freq, days } = extractFreqAndDays(clause);
        addRxUnique(catalogToRxItem(target, freq, days));
      }
    }

    // 4. Duration / Frequency modification on non-swap clauses
    const nonSwapModClauses = cmdClauses.filter(
      (c) =>
        !swapClauses.has(c) &&
        !/^\s*(?:add|remove|delete|drop|translat\w*)\b/i.test(c) &&
        (/(?:\b\d{1,3}\s*(?:days?|din)\b|\d{1,3}\s*दिन)/iu.test(c) ||
          extractFreqAndDays(c, "", 5).freq !== "")
    );
    for (const modClause of nonSwapModClauses) {
      const durMatch = modClause.match(/(\d{1,3})\s*(?:days?|din\b|दिन)/iu);
      const freqOnly = extractFreqAndDays(modClause, "", 5).freq;
      if (durMatch || freqOnly) {
        const targetDrug = findCatalogMatch(modClause, catalog);
        for (const item of rxList) {
          if (
            !targetDrug ||
            item.brand.toLowerCase() === targetDrug.brand_name.toLowerCase()
          ) {
            if (durMatch) {
              item.days = Math.max(1, Math.min(90, Number(durMatch[1])));
            }
            if (freqOnly) {
              item.freq = freqOnly;
            }
          }
        }
      }
    }

    // 5. Translate instructions
    const targetLang = detectTargetTranslationLanguage(cmd);
    if (targetLang) {
      for (const item of rxList) {
        item.instructions = translateInstructionsForItem(item, targetLang);
      }
    }
  }

  const combinedNotes = [...noteFragments, ...extraNotes]
    .map((n) => n.trim())
    .filter(Boolean)
    .join(" ");

  return {
    rxList,
    labTests: Array.from(labSet),
    cleanNotes: combinedNotes,
    appliedProtocols,
    ...(actionDetected ? { actionDetected } : {}),
  };
}

const rxGeminiSchema = z.object({
  rxList: z.array(
    z.object({
      brand: z.string(),
      salt: z.string(),
      salt_class: z.string(),
      pediatric_safe: z.boolean().optional(),
      max_single_mg: z.number().optional(),
      freq: z.string(),
      days: z.number(),
      dose_mg: z.number().optional(),
      instructions: z.string().optional(),
    })
  ),
  labTests: z.array(z.string()),
  cleanNotes: z.string(),
  appliedProtocols: z.array(z.string()),
  actionDetected: z.enum(["FINALIZE", "DISPENSE"]).optional(),
});

export async function parseRxAndCommand(
  text: string,
  inventory: InventoryCatalogItem[],
  commandEdit?: string,
  existingState?: ExistingRxState
): Promise<RxCommandParseResult> {
  const catalog = mergeCatalog(inventory);
  const normalizedText = normalizeWisprInput(text);
  const normalizedCommandEdit = commandEdit
    ? normalizeWisprInput(commandEdit)
    : undefined;
  const geminiRes = await tryGeminiJson(
    "Parse OPD prescription dictation (any world or Indian language/Hinglish), [PROTOCOL:*] tags, lab tests, and optional Command Mode edits (including translating instructions into any requested BCP-47 language) into JSON: { rxList: [{ brand, salt, salt_class, pediatric_safe, max_single_mg, freq, days, instructions }], labTests, cleanNotes, appliedProtocols, actionDetected? }. Use exact brands/salts from the provided catalog.",
    JSON.stringify({
      text: normalizedText || text,
      commandEdit: normalizedCommandEdit ?? null,
      existingState: existingState ?? null,
      catalog: catalog.map((c) => ({
        brand_name: c.brand_name,
        generic_salt: c.generic_salt,
        salt_class: c.salt_class,
        pediatric_safe: c.pediatric_safe,
        max_single_mg: c.max_single_mg,
      })),
    }),
    rxGeminiSchema
  );

  if (geminiRes.ok) {
    return {
      ...geminiRes.data,
      mode: "gemini",
    };
  }

  const local = localParseRxAndCommand(text, inventory, commandEdit, existingState);
  return {
    ...local,
    mode: "local_fallback",
    keyNotice: geminiRes.keyNotice,
  };
}

// =============================================================================
// 5. Global Voice EHR Search Parser
// =============================================================================

const SEARCH_STOPWORDS = new Set([
  "show",
  "find",
  "search",
  "get",
  "list",
  "visits",
  "visit",
  "history",
  "records",
  "record",
  "last",
  "past",
  "recent",
  "for",
  "of",
  "the",
  "and",
  "ka",
  "ke",
  "ki",
  "dikhao",
  "batao",
  "दिखाओ",
  "बताओ",
]);

const TOPIC_PATTERNS: ReadonlyArray<{ pattern: RegExp; topic: string }> = [
  {
    pattern:
      /(?:\b(?:blood sugar|fbs|glucose|sugar)\b|ब्लड शुगर|शुगर|रक्त शर्करा|सखर|சர்க்கரை|ಸಕ್ಕರೆ|ব্লাড সুগার|షుగర్|രക്തത്തിലെ പഞ്ചസാര|બ્લડ સુગર|ਸ਼ੂਗਰ|شوگر|سكر الدم)/iu,
    topic: "blood sugar",
  },
  { pattern: /\bhba1c\b/i, topic: "HbA1c" },
  {
    pattern: /(?:\bdiabetes\b|डायबिटीज|मधुमेह|நீரிழிவு|ಮಧುಮೇಹ|ডায়াবেটিস|మధుమేహం|പ്രമേഹം|ડાયાબિટીસ|ذیابیطس|السكري)/iu,
    topic: "diabetes",
  },
  { pattern: /\bpenicillin\b/i, topic: "Penicillin" },
  {
    pattern: /(?:\ballerg(?:y|ies)\b|एलर्जी|الرجی|حساسية)/iu,
    topic: "allergy",
  },
  {
    pattern: /(?:\bvaccin(?:e|ation|ations)\b|टीकाकरण|टीका|தடுப்பூசி|ಲಸಿಕೆ|টিকা)/iu,
    topic: "vaccination",
  },
  {
    pattern:
      /(?:\b(?:bp|hypertension|blood pressure)\b|बीपी|रक्तचाप|ضغط الدم|ரத்த அழுத்தம்|ರಕ್ತದೊತ್ತಡ|রক্তচাপ)/iu,
    topic: "blood pressure",
  },
  {
    pattern:
      /(?:\b(?:fever|bukhar|dengue)\b|बुखार|डेंगू|காய்ச்சல்|ಜ್ವರ|জ্বর|జ్వరం|പനി|તાવ|ਬੁਖਾਰ|بخار|حمى)/iu,
    topic: "fever",
  },
];

const ehrSearchGeminiSchema = z.object({
  patientQuery: z.string().optional(),
  patientName: z.string().optional(),
  phone: z.string().optional(),
  topic: z.string().optional(),
  limit: z.number().int().min(1).max(50),
  keywords: z.array(z.string()),
});

function localParseEhrSearch(
  query: string
): Omit<EhrSearchParseResult, "mode" | "keyNotice"> {
  const safe = normalizeWisprInput(query);
  if (!safe) {
    return { limit: 5, keywords: [] };
  }

  const limitMatch = safe.match(/\b(?:last|past|recent|top)\s+(\d{1,2})\b/i);
  const limit = limitMatch
    ? Math.max(1, Math.min(50, Number(limitMatch[1])))
    : 5;

  const phoneMatch = safe.match(/(?:\+?91[\s-]?)?(\d{10,12})\b/);
  const phone = phoneMatch ? sanitizePhone(phoneMatch[1]) : undefined;

  const nameSearchText = safe.replace(
    /^(?:please\s+)?(?:show(?:\s+me)?|find|search(?:\s+for)?|get|list|fetch|check|display|open)\s+/i,
    ""
  );

  let patientName: string | undefined;
  const possessiveMatch = nameSearchText.match(
    /\b([A-Z][a-z]+(?:\s+[A-Z][a-z]+)+)'s\b/
  );
  const ofAsciiPatientMatch = nameSearchText.match(
    /\b(?:for|of|patient)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)*)\b/
  );
  const ofUnicodePatientMatch = nameSearchText.match(
    /(?:\b(?:for|of|patient)\b|मरीज़|रोगी)\s+([^\x00-\x7F\p{P}\p{S}\s][\p{L}\p{M}]*(?:\s+[^\x00-\x7F\p{P}\p{S}\s][\p{L}\p{M}]*){0,3})/u
  );
  const leadingNameMatch = nameSearchText.match(
    /^([A-Z][a-z]+(?:\s+[A-Z][a-z]+)+)\b/
  );

  if (possessiveMatch) {
    patientName = possessiveMatch[1].trim();
  } else if (ofAsciiPatientMatch) {
    patientName = ofAsciiPatientMatch[1].trim();
  } else if (ofUnicodePatientMatch) {
    patientName = ofUnicodePatientMatch[1].trim();
  } else if (leadingNameMatch) {
    patientName = leadingNameMatch[1].trim();
  }

  let topic: string | undefined;
  for (const t of TOPIC_PATTERNS) {
    if (t.pattern.test(safe)) {
      topic = t.topic;
      break;
    }
  }

  const rawTokens = safe
    .toLowerCase()
    .replace(/'s\b/g, "")
    .replace(/[^\p{L}\p{M}\p{N}\s-]/gu, " ")
    .split(/\s+/)
    .filter(
      (tok) =>
        (tok.length > 1 || /[^\x00-\x7F]/.test(tok)) &&
        !SEARCH_STOPWORDS.has(tok) &&
        !/^\d+$/.test(tok)
    );

  const keywords = Array.from(new Set(rawTokens));
  const patientQuery = patientName || phone || topic || keywords[0];

  return {
    ...(patientQuery ? { patientQuery } : {}),
    ...(patientName ? { patientName } : {}),
    ...(phone ? { phone } : {}),
    ...(topic ? { topic } : {}),
    limit,
    keywords,
  };
}

export async function parseEhrSearchQuery(
  query: string
): Promise<EhrSearchParseResult> {
  const normalizedQuery = normalizeWisprInput(query);
  const geminiRes = await tryGeminiJson(
    "Parse voice EHR search query (in any language or script) into JSON: { patientQuery?, patientName?, phone?, topic?, limit (1-50), keywords: string[] }.",
    normalizedQuery || query,
    ehrSearchGeminiSchema
  );

  if (geminiRes.ok) {
    return {
      ...geminiRes.data,
      mode: "gemini",
    };
  }

  return {
    ...localParseEhrSearch(query),
    mode: "local_fallback",
    keyNotice: geminiRes.keyNotice,
  };
}

// =============================================================================
// 6. Admin Voice Automation Studio Compiler (Hinglish -> JSON DSL + Command Mode)
// =============================================================================

function extractCronExpression(text: string, fallback = "0 20 * * *"): string {
  const normalized = normalizeWisprInput(text);
  // Prioritize explicit time tokens (HH:MM or N am/pm/baje/बजे) before bare numbers
  const colonMatch = normalized.match(
    /\b(\d{1,2}):(\d{2})\s*(?:(am|pm|baje)\b|बजे)?/iu
  );
  const unitMatch = normalized.match(
    /(?:^|[\s,])(\d{1,2})\s*(?:(am|pm|baje)\b|बजे)/iu
  );
  const atMatch = normalized.match(/\b(?:at|@)\s*(\d{1,2})(?::(\d{2}))?\b/i);

  let hour: number;
  let minute = 0;
  let meridiem = "";

  if (colonMatch) {
    hour = Number(colonMatch[1]);
    minute = Number(colonMatch[2]);
    meridiem = (colonMatch[3] ?? "").toLowerCase();
  } else if (unitMatch) {
    hour = Number(unitMatch[1]);
    meridiem = (unitMatch[2] ?? "").toLowerCase();
  } else if (atMatch) {
    hour = Number(atMatch[1]);
    minute = atMatch[2] ? Number(atMatch[2]) : 0;
  } else {
    return fallback;
  }

  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    return fallback;
  }

  const isEveningCue = /(?:\b(?:raat|shaam|evening|night|pm)\b|रात|शाम)/iu.test(
    normalized
  );
  const isMorningCue = /(?:\b(?:subah|morning|am)\b|सुबह)/iu.test(normalized);

  if (meridiem === "pm" || (isEveningCue && !isMorningCue && hour < 12)) {
    if (hour < 12) hour += 12;
  } else if (meridiem === "am" && hour === 12) {
    hour = 0;
  }

  return `${minute} ${hour} * * *`;
}

function normalizeExistingDsl(
  existing?: Partial<AutomationRuleDsl> | Record<string, unknown>
): AutomationRuleDsl {
  if (!existing || typeof existing !== "object") {
    return {
      trigger_cron: "0 20 * * *",
      timezone: "Asia/Kolkata",
      channels: ["whatsapp", "spoken_audio"],
      conditions: ["pending_labs_today"],
      actions: ["send_admin_summary"],
    };
  }

  const rec = existing as Record<string, unknown>;
  const legacyTrigger = rec.trigger as Record<string, unknown> | undefined;
  const trigger_cron =
    typeof rec.trigger_cron === "string"
      ? rec.trigger_cron
      : typeof legacyTrigger?.expression === "string"
        ? legacyTrigger.expression
        : "0 20 * * *";

  const channels = Array.isArray(rec.channels)
    ? rec.channels.map(String)
    : typeof rec.channel === "string"
      ? rec.channel.split("_and_").filter(Boolean)
      : ["whatsapp", "spoken_audio"];

  const conditions = Array.isArray(rec.conditions)
    ? rec.conditions.map(String)
    : Array.isArray(rec.queries)
      ? rec.queries.map(String)
      : ["pending_labs_today"];

  const actions = Array.isArray(rec.actions)
    ? rec.actions.map(String)
    : ["send_admin_summary", "spoken_nightly_briefing"];

  return {
    trigger_cron,
    timezone: "Asia/Kolkata",
    channels,
    conditions,
    actions,
  };
}

function localCompileAutomationRule(
  spokenRule: string,
  existingDsl?: Partial<AutomationRuleDsl> | Record<string, unknown>,
  commandEdit?: string
): Omit<AutomationCompileResult, "mode" | "keyNotice"> {
  const safeRule = normalizeWisprInput(spokenRule);

  let dsl: AutomationRuleDsl;

  if (existingDsl) {
    dsl = normalizeExistingDsl(existingDsl);
  } else {
    const trigger_cron = extractCronExpression(safeRule, "0 20 * * *");
    const conditions: string[] = [];
    if (/\b(pending\s*lab|lab\s*report|labs?|test)\b/i.test(safeRule)) {
      conditions.push("pending_labs_today");
    }
    if (/\b(unpaid|bill|payment|invoice|dues)\b/i.test(safeRule)) {
      conditions.push("unpaid_bills_today");
    }
    if (/\b(low[- ]?stock|inventory|medicine|pharmacy|stock)\b/i.test(safeRule)) {
      conditions.push("low_stock_items");
    }
    if (/\b(follow[- ]?up|high[- ]?risk|day[- ]?3|red[- ]?flag)\b/i.test(safeRule)) {
      conditions.push("high_risk_followups");
    }
    if (conditions.length === 0) {
      conditions.push("pending_labs_today");
    }

    const channels: string[] = [];
    if (/\bwhatsapp\b/i.test(safeRule)) channels.push("whatsapp");
    if (/\b(audio|spoken|voice|briefing)\b/i.test(safeRule)) {
      channels.push("spoken_audio");
    }
    if (/\bsms\b/i.test(safeRule)) channels.push("sms");
    if (channels.length === 0) {
      channels.push("whatsapp", "spoken_audio");
    }

    const actions = ["send_admin_summary"];
    if (channels.includes("spoken_audio") || /\bsummary|briefing\b/i.test(safeRule)) {
      actions.push("spoken_nightly_briefing");
    }

    dsl = {
      trigger_cron,
      timezone: "Asia/Kolkata",
      channels,
      conditions,
      actions,
    };
  }

  if (commandEdit && commandEdit.trim()) {
    const edit = normalizeWisprInput(commandEdit);
    if (
      /\b(\d{1,2}):(\d{2})\s*(?:(am|pm|baje)\b|बजे)?/iu.test(edit) ||
      /(?:^|[\s,])(\d{1,2})\s*(?:(am|pm|baje)\b|बजे)/iu.test(edit) ||
      /\b(?:at|@)\s*(\d{1,2})(?::(\d{2}))?\b/i.test(edit)
    ) {
      dsl.trigger_cron = extractCronExpression(edit, dsl.trigger_cron);
    }

    const editClauses = edit
      .split(/(?:\s*[,;]\s*|\s+\band\b\s+|\s+\baur\b\s+)/i)
      .map((c) => c.trim())
      .filter(Boolean);

    let currentAction: "add" | "remove" | "neutral" = "neutral";
    for (const clause of editClauses) {
      if (/\b(?:remove|delete|drop)\b/i.test(clause)) {
        currentAction = "remove";
      } else if (/\b(?:add|include)\b/i.test(clause)) {
        currentAction = "add";
      } else if (/\b(?:change|set|switch)\s+time\b/i.test(clause)) {
        currentAction = "neutral";
      }

      if (currentAction === "remove") {
        if (
          /\b(?:follow[_ -]?ups?|high[_ -]?risk(?:[_ -]?followups?)?)\b/i.test(
            clause
          )
        ) {
          dsl.conditions = dsl.conditions.filter(
            (c) => c !== "high_risk_followups"
          );
        }
        if (/\b(?:unpaid(?:[_ -]?bills(?:[_ -]?today)?)?|bill)\b/i.test(clause)) {
          dsl.conditions = dsl.conditions.filter(
            (c) => c !== "unpaid_bills_today"
          );
        }
        if (/\b(?:low[_ -]?stock(?:[_ -]?items?)?|stock)\b/i.test(clause)) {
          dsl.conditions = dsl.conditions.filter(
            (c) => c !== "low_stock_items"
          );
        }
        if (/\b(?:pending[_ -]?labs?(?:[_ -]?today)?|labs?)\b/i.test(clause)) {
          dsl.conditions = dsl.conditions.filter(
            (c) => c !== "pending_labs_today"
          );
        }
        if (/\bsms\b/i.test(clause)) {
          dsl.channels = dsl.channels.filter((ch) => ch !== "sms");
        }
        if (/\bwhatsapp\b/i.test(clause)) {
          dsl.channels = dsl.channels.filter((ch) => ch !== "whatsapp");
        }
        if (/\b(?:spoken[_ -]?audio|audio|voice|briefing)\b/i.test(clause)) {
          dsl.channels = dsl.channels.filter((ch) => ch !== "spoken_audio");
        }
      } else {
        if (currentAction === "add") {
          if (
            /\b(?:follow[_ -]?ups?|high[_ -]?risk(?:[_ -]?followups?)?)\b/i.test(
              clause
            ) &&
            !dsl.conditions.includes("high_risk_followups")
          ) {
            dsl.conditions.push("high_risk_followups");
          }
          if (
            /\b(?:low[_ -]?stock(?:[_ -]?items?)?|stock)\b/i.test(clause) &&
            !dsl.conditions.includes("low_stock_items")
          ) {
            dsl.conditions.push("low_stock_items");
          }
          if (
            /\b(?:unpaid(?:[_ -]?bills(?:[_ -]?today)?)?|bill)\b/i.test(
              clause
            ) &&
            !dsl.conditions.includes("unpaid_bills_today")
          ) {
            dsl.conditions.push("unpaid_bills_today");
          }
          if (
            /\b(?:pending[_ -]?labs?(?:[_ -]?today)?|labs?)\b/i.test(clause) &&
            !dsl.conditions.includes("pending_labs_today")
          ) {
            dsl.conditions.push("pending_labs_today");
          }
        }

        if (/\bsms\b/i.test(clause) && !dsl.channels.includes("sms")) {
          dsl.channels.push("sms");
        }
        if (/\bwhatsapp\b/i.test(clause) && !dsl.channels.includes("whatsapp")) {
          dsl.channels.push("whatsapp");
        }
        if (
          /\b(?:spoken[_ -]?audio|audio|voice)\b/i.test(clause) &&
          !dsl.channels.includes("spoken_audio")
        ) {
          dsl.channels.push("spoken_audio");
        }
      }
    }
  }

  const summary = `Runs cron "${dsl.trigger_cron}" (${dsl.timezone}) checking [${dsl.conditions.join(", ")}] via [${dsl.channels.join(", ")}].`;

  return {
    spoken_rule: safeRule || summary,
    rule_dsl: dsl,
    summary,
  };
}

const automationGeminiSchema = z.object({
  spoken_rule: z.string(),
  rule_dsl: z.object({
    trigger_cron: z.string(),
    timezone: z.literal("Asia/Kolkata"),
    channels: z.array(z.string()),
    conditions: z.array(z.string()),
    actions: z.array(z.string()),
  }),
  summary: z.string(),
});

export async function compileAutomationRule(
  spokenRule: string,
  existingDsl?: Partial<AutomationRuleDsl> | Record<string, unknown>,
  commandEdit?: string
): Promise<AutomationCompileResult> {
  const geminiRes = await tryGeminiJson(
    "Compile Indian clinic Hinglish automation rule (and optional commandEdit over existingDsl) into JSON: { spoken_rule, rule_dsl: { trigger_cron, timezone: 'Asia/Kolkata', channels, conditions, actions }, summary }.",
    JSON.stringify({
      spokenRule,
      existingDsl: existingDsl ?? null,
      commandEdit: commandEdit ?? null,
    }),
    automationGeminiSchema
  );

  if (geminiRes.ok) {
    return {
      ...geminiRes.data,
      mode: "gemini",
    };
  }

  return {
    ...localCompileAutomationRule(spokenRule, existingDsl, commandEdit),
    mode: "local_fallback",
    keyNotice: geminiRes.keyNotice,
  };
}

// =============================================================================
// 7. 30-Second Mother-Tongue Audio Pill Guide Generator (All Languages)
// =============================================================================

type FreqLabelSet = {
  bd: string;
  tds: string;
  od: string;
  hs: string;
  sos: string;
};

function formatFreqForLanguage(freq: string, lang: SupportedLanguage): string {
  const f = freq.trim().toUpperCase();
  const labels: Record<string, FreqLabelSet> = {
    "hi-IN": {
      bd: "सुबह और शाम दिन में दो बार",
      tds: "सुबह, दोपहर और रात दिन में तीन बार",
      od: "सुबह दिन में एक बार",
      hs: "रात को सोने से पहले",
      sos: "ज़रूरत पड़ने पर",
    },
    hinglish: {
      bd: "subah aur shaam din mein 2 baar",
      tds: "subah, dopahar aur raat din mein 3 baar",
      od: "subah din mein 1 baar",
      hs: "raat ko sone se pehle",
      sos: "zaroorat padne par",
    },
    "ta-IN": {
      bd: "காலை மற்றும் இரவு இரு வேளை",
      tds: "காலை, மதியம் மற்றும் இரவு மூன்று வேளை",
      od: "காலையில் ஒரு வேளை",
      hs: "இரவு தூங்குவதற்கு முன்",
      sos: "தேவைப்படும்போது மட்டும்",
    },
    "kn-IN": {
      bd: "ಬೆಳಿಗ್ಗೆ ಮತ್ತು ರಾತ್ರಿ ದಿನಕ್ಕೆ ಎರಡು ಬಾರಿ",
      tds: "ಬೆಳಿಗ್ಗೆ, ಮಧ್ಯಾಹ್ನ ಮತ್ತು ರಾತ್ರಿ ದಿನಕ್ಕೆ ಮೂರು ಬಾರಿ",
      od: "ಬೆಳಿಗ್ಗೆ ದಿನಕ್ಕೆ ಒಂದು ಬಾರಿ",
      hs: "ರಾತ್ರಿ ಮಲಗುವ ಮುನ್ನ",
      sos: "ಅಗತ್ಯವಿದ್ದಾಗ ಮಾತ್ರ",
    },
    "mr-IN": {
      bd: "सकाळी आणि संध्याकाळी दिवसातून दोनदा",
      tds: "सकाळी, दुपारी आणि रात्री दिवसातून तीनदा",
      od: "सकाळी दिवसातून एकदा",
      hs: "रात्री झोपण्यापूर्वी",
      sos: "गरज भासल्यास",
    },
    "bn-IN": {
      bd: "সকালে ও রাতে দিনে দুবার",
      tds: "সকাল, দুপুর ও রাতে দিনে তিনবার",
      od: "সকালে দিনে একবার",
      hs: "রাতে ঘুমানোর আগে",
      sos: "প্রয়োজন হলে",
    },
    "en-IN": {
      bd: "twice daily morning and night",
      tds: "three times daily after meals",
      od: "once daily in the morning",
      hs: "at bedtime",
      sos: "only when needed",
    },
    "te-IN": {
      bd: "ఉదయం మరియు రాత్రి రోజుకు రెండుసార్లు",
      tds: "ఉదయం, మధ్యాహ్నం మరియు రాత్రి రోజుకు మూడుసార్లు",
      od: "ఉదయం రోజుకు ఒకసారి",
      hs: "రాత్రి పడుకునే ముందు",
      sos: "అవసరమైనప్పుడు మాత్రమే",
    },
    "ml-IN": {
      bd: "രാവിലെയും രാത്രിയും ദിവസത്തിൽ രണ്ടുതവണ",
      tds: "രാവിലെയും ഉച്ചയ്ക്കും രാത്രിയും മൂന്നുതവണ",
      od: "രാവിലെ ദിവസത്തിൽ ഒരിക്കൽ",
      hs: "രാത്രി ഉറങ്ങുന്നതിന് മുമ്പ്",
      sos: "ആവശ്യമുള്ളപ്പോൾ മാത്രം",
    },
    "gu-IN": {
      bd: "સવારે અને સાંજે દિવસમાં બે વાર",
      tds: "સવારે, બપોરે અને રાત્રે દિવસમાં ત્રણ વાર",
      od: "સવારે દિવસમાં એક વાર",
      hs: "રાત્રે સૂતા પહેલાં",
      sos: "જરૂર પડે ત્યારે",
    },
    "pa-IN": {
      bd: "ਸਵੇਰੇ ਅਤੇ ਸ਼ਾਮ ਦਿਨ ਵਿੱਚ ਦੋ ਵਾਰ",
      tds: "ਸਵੇਰੇ, ਦੁਪਹਿਰ ਅਤੇ ਰਾਤ ਦਿਨ ਵਿੱਚ ਤਿੰਨ ਵਾਰ",
      od: "ਸਵੇਰੇ ਦਿਨ ਵਿੱਚ ਇੱਕ ਵਾਰ",
      hs: "ਰਾਤ ਨੂੰ ਸੌਣ ਤੋਂ ਪਹਿਲਾਂ",
      sos: "ਲੋੜ ਪੈਣ ਤੇ",
    },
    "or-IN": {
      bd: "ସକାଳ ଓ ରାତି ଦିନକୁ ଦୁଇଥର",
      tds: "ସକାଳ, ଦ୍ୱିପ୍ରହର ଓ ରାତି ଦିନକୁ ତିନିଥର",
      od: "ସକାଳେ ଦିନକୁ ଥରେ",
      hs: "ରାତିରେ ଶୋଇବା ପୂର୍ବରୁ",
      sos: "ଆବଶ୍ୟକ ହେଲେ",
    },
    "as-IN": {
      bd: "ৰাতিপুৱা আৰু গধূলি দিনত দুবাৰ",
      tds: "ৰাতিপুৱা, দুপৰীয়া আৰু ৰাতি দিনত তিনিবাৰ",
      od: "ৰাতিপুৱা দিনত এবাৰ",
      hs: "ৰাতি শোৱাৰ আগতে",
      sos: "প্ৰয়োজন হলেহে",
    },
    "ur-IN": {
      bd: "صبح اور شام دن میں دو بار",
      tds: "صبح، دوپہر اور رات دن میں تین بار",
      od: "صبح دن میں ایک بار",
      hs: "رات کو سونے سے پہلے",
      sos: "ضرورت پڑنے پر",
    },
    "es-ES": {
      bd: "dos veces al día, mañana y noche",
      tds: "tres veces al día después de comer",
      od: "una vez al día por la mañana",
      hs: "al acostarse",
      sos: "solo cuando sea necesario",
    },
    "fr-FR": {
      bd: "deux fois par jour, matin et soir",
      tds: "trois fois par jour après les repas",
      od: "une fois par jour le matin",
      hs: "au coucher",
      sos: "en cas de besoin uniquement",
    },
    "de-DE": {
      bd: "zweimal täglich morgens und abends",
      tds: "dreimal täglich nach den Mahlzeiten",
      od: "einmal täglich morgens",
      hs: "vor dem Schlafengehen",
      sos: "nur bei Bedarf",
    },
    "pt-BR": {
      bd: "duas vezes ao dia, manhã e noite",
      tds: "três vezes ao dia após as refeições",
      od: "uma vez ao dia pela manhã",
      hs: "ao deitar",
      sos: "somente quando necessário",
    },
    "ar-SA": {
      bd: "مرتين يومياً صباحاً ومساءً",
      tds: "ثلاث مرات يومياً بعد الوجبات",
      od: "مرة واحدة يومياً في الصباح",
      hs: "عند النوم",
      sos: "عند اللزوم فقط",
    },
    "zh-CN": {
      bd: "每日两次，早晚各一次",
      tds: "每日三次，三餐后服用",
      od: "每日一次，早晨服用",
      hs: "睡前服用",
      sos: "仅在必要时服用",
    },
    "ja-JP": {
      bd: "1日2回、朝と夜に",
      tds: "1日3回、食後に",
      od: "1日1回、朝に",
      hs: "就寝前に",
      sos: "必要な時のみ",
    },
    "ko-KR": {
      bd: "하루 2회 아침, 저녁으로",
      tds: "하루 3회 식후에",
      od: "하루 1회 아침에",
      hs: "취침 전에",
      sos: "필요할 때만",
    },
    "ru-RU": {
      bd: "два раза в день утром и вечером",
      tds: "три раза в день после еды",
      od: "один раз в день утром",
      hs: "перед сном",
      sos: "только при необходимости",
    },
    "it-IT": {
      bd: "due volte al giorno mattina e sera",
      tds: "tre volte al giorno dopo i pasti",
      od: "una volta al giorno al mattino",
      hs: "prima di coricarsi",
      sos: "solo al bisogno",
    },
  };

  const t = resolveLocaleEntry(lang, labels) ?? labels["en-IN"];
  if (f === "1-0-1" || f === "BD") return t.bd;
  if (f === "1-1-1" || f === "TDS" || f === "TID") return t.tds;
  if (f === "0-0-1" || f === "HS") return t.hs;
  if (f === "SOS") return t.sos;
  return t.od;
}

function localGeneratePillGuide(
  patientName: string,
  lang: SupportedLanguage,
  rxList: RxItem[]
): { script: string; estimatedSeconds: number } {
  const safeName = patientName?.trim() || "Patient";
  const safeRx = Array.isArray(rxList) ? rxList : [];

  const greetings: Record<string, string> = {
    "hi-IN": `नमस्ते ${safeName} जी, यह आपकी 30 सेकंड की दवा गाइड है।`,
    hinglish: `Namaste ${safeName} ji, yeh aapki 30-second dawa guide hai.`,
    "ta-IN": `வணக்கம் ${safeName}, இது உங்கள் 30 வினாடி மருந்து வழிகாட்டி.`,
    "kn-IN": `ನಮಸ್ಕಾರ ${safeName}, ಇದು ನಿಮ್ಮ 30 ಸೆಕೆಂಡುಗಳ ಔಷಧಿ ಮಾರ್ಗದರ್ಶಿ.`,
    "mr-IN": `नमस्कार ${safeName}, ही तुमची 30 सेकंदांची औषध मार्गदर्शिका आहे.`,
    "bn-IN": `নমস্কার ${safeName}, এটি আপনার ৩০ সেকেন্ডের ওষুধ নির্দেশিকা।`,
    "en-IN": `Hello ${safeName}, here is your 30-second medication guide.`,
    "te-IN": `నమస్కారం ${safeName}, ఇది మీ 30 సెకన్ల మందుల గైడ్.`,
    "ml-IN": `നമസ്കാരം ${safeName}, ഇത് നിങ്ങളുടെ 30 സെക്കൻഡ് മരുന്ന് ഗൈഡാണ്.`,
    "gu-IN": `નમસ્તે ${safeName}, આ તમારી 30 સેકન્ડની દવા માર્ગદર્શિકા છે.`,
    "pa-IN": `ਸਤ ਸ੍ਰੀ ਅਕਾਲ ${safeName}, ਇਹ ਤੁਹਾਡੀ 30-ਸਕਿੰਟ ਦਵਾਈ ਗਾਈਡ ਹੈ।`,
    "or-IN": `ନମସ୍କାର ${safeName}, ଏହା ଆପଣଙ୍କର ୩୦ ସେକେଣ୍ଡର ଔଷଧ ଗାଇଡ୍।`,
    "as-IN": `নমস্কাৰ ${safeName}, এইটো আপোনাৰ ৩০ ছেকেণ্ডৰ ঔষধ নিৰ্দেশনা।`,
    "ur-IN": `السلام علیکم ${safeName}، یہ آپ کی 30 سیکنڈ کی دوا گائیڈ ہے۔`,
    "es-ES": `Hola ${safeName}, aquí tiene su guía de medicación de 30 segundos.`,
    "fr-FR": `Bonjour ${safeName}, voici votre guide de traitement de 30 secondes.`,
    "de-DE": `Hallo ${safeName}, hier ist Ihr 30-Sekunden-Medikamentenleitfaden.`,
    "pt-BR": `Olá ${safeName}, aqui está o seu guia de medicação de 30 segundos.`,
    "ar-SA": `مرحباً ${safeName}، هذا هو دليل الأدوية الخاص بك لمدة 30 ثانية.`,
    "zh-CN": `您好 ${safeName}，这是您的30秒用药指南。`,
    "ja-JP": `${safeName}さん、こんにちは。30秒のお薬ガイドです。`,
    "ko-KR": `안녕하세요 ${safeName}님, 30초 복약 안내입니다.`,
    "ru-RU": `Здравствуйте, ${safeName}, вот ваше 30-секундное руководство по приему лекарств.`,
    "it-IT": `Salve ${safeName}, ecco la sua guida ai farmaci di 30 secondi.`,
  };

  const closings: Record<string, string> = {
    "hi-IN": "खूब पानी पिएं और 3 दिन बाद फॉलो-अप के लिए संपर्क करें।",
    hinglish: "Khoob paani piyein aur 3 din baad follow-up karein.",
    "ta-IN": "நிறைய தண்ணீர் குடிக்கவும், 3 நாட்களுக்குப் பிறகு மீண்டும் வரவும்.",
    "kn-IN": "ಹೆಚ್ಚು ನೀರು ಕುಡಿಯಿರಿ ಮತ್ತು 3 ದಿನಗಳ ನಂತರ ಫಾಲೋ-ಅಪ್ ಮಾಡಿ.",
    "mr-IN": "भरपूर पाणी प्या आणि 3 दिवसांनी फॉलो-अपसाठी या.",
    "bn-IN": "প্রচুর জল পান করুন এবং ৩ দিন পর ফলো-আপ করুন।",
    "en-IN": "Stay well hydrated and follow up after 3 days or earlier if symptoms worsen.",
    "te-IN": "తగినంత నీరు త్రాగండి మరియు 3 రోజుల తర్వాత ఫాలో-అప్ కోసం రండి.",
    "ml-IN": "ധാരാളം വെള്ളം കുടിക്കുക, 3 ദിവസത്തിന് ശേഷം തുടർപരിശോധനയ്ക്ക് വരുക.",
    "gu-IN": "પૂરતું પાણી પીવો અને 3 દિવસ પછી ફૉલો-અપ માટે આવો.",
    "pa-IN": "ਖੂਬ ਪਾਣੀ ਪੀਓ ਅਤੇ 3 ਦਿਨਾਂ ਬਾਅਦ ਫਾਲੋ-ਅੱਪ ਲਈ ਆਓ।",
    "or-IN": "ପ୍ରଚୁର ପାଣି ପିଅନ୍ତୁ ଏବଂ ୩ ଦିନ ପରେ ଫଲୋ-ଅପ୍ କରନ୍ତୁ।",
    "as-IN": "পৰ্যাপ্ত পানী খাওক আৰু ৩ দিন পিছত ফলো-আপ কৰক।",
    "ur-IN": "خوب پانی پئیں اور 3 دن بعد فالو اپ کے لیے رابطہ کریں۔",
    "es-ES": "Manténgase bien hidratado y haga seguimiento en 3 días.",
    "fr-FR": "Hydratez-vous bien et consultez à nouveau dans 3 jours.",
    "de-DE": "Trinken Sie ausreichend Wasser und kommen Sie in 3 Tagen zur Kontrolle.",
    "pt-BR": "Hidrate-se bem e retorne para acompanhamento em 3 dias.",
    "ar-SA": "احرص على شرب الكثير من الماء والمتابعة بعد 3 أيام.",
    "zh-CN": "请多喝水，并在3天后复诊或如有加重及时就医。",
    "ja-JP": "水分を十分にとり、3日後に再診してください。",
    "ko-KR": "물을 충분히 드시고 3일 후에 추적 진료를 받으세요.",
    "ru-RU": "Пейте больше воды и обратитесь на повторный прием через 3 дня.",
    "it-IT": "Resti ben idratato e torni per il controllo dopo 3 giorni.",
  };

  const emptyLine: Record<string, string> = {
    "hi-IN": "आज कोई नई दवा नहीं लिखी गई है। आराम करें और पौष्टिक आहार लें।",
    hinglish: "Aaj koi nayi dawa nahi likhi gayi hai. Aaram karein aur paani piyein.",
    "ta-IN": "இன்று புதிய மருந்துகள் இல்லை. ஓய்வெடுத்து நன்றாகத் தண்ணீர் குடிக்கவும்.",
    "kn-IN": "ಇಂದು ಹೊಸ ಔಷಧಿಗಳನ್ನು ಬರೆಯಲಾಗಿಲ್ಲ. ವಿಶ್ರಾಂತಿ ಪಡೆಯಿರಿ.",
    "mr-IN": "आज कोणतेही नवीन औषध दिलेले नाही. विश्रांती घ्या.",
    "bn-IN": "আজ কোনো নতুন ওষুধ লেখা হয়নি। বিশ্রাম নিন।",
    "en-IN": "No new medications were prescribed today. Rest well and hydrate.",
    "te-IN": "ఈరోజు కొత్త మందులు ఏవీ రాయలేదు. విశ్రాంతి తీసుకోండి.",
    "ml-IN": "ഇന്ന് പുതിയ മരുന്നുകളൊന്നും നിർദ്ദേശിച്ചിട്ടില്ല. വിശ്രമിക്കുക.",
    "gu-IN": "આજે કોઈ નવી દવા લખવામાં આવી નથી. આરામ કરો.",
    "pa-IN": "ਅੱਜ ਕੋਈ ਨਵੀਂ ਦਵਾਈ ਨਹੀਂ ਲਿਖੀ ਗਈ। ਆਰਾਮ ਕਰੋ।",
    "or-IN": "ଆଜି କୌଣସି ନୂଆ ଔଷଧ ଲେଖାଯାଇ ନାହିଁ। ବିଶ୍ରାମ ନିଅନ୍ତୁ।",
    "as-IN": "আজি কোনো নতুন ঔষধ লিখা হোৱা নাই। জিৰণি লওক।",
    "ur-IN": "آج کوئی نئی دوا نہیں لکھی گئی۔ آرام کریں اور پانی پئیں۔",
    "es-ES": "Hoy no se recetaron medicamentos nuevos. Descanse e hidrátese.",
    "fr-FR": "Aucun nouveau médicament prescrit aujourd'hui. Reposez-vous.",
    "de-DE": "Heute wurden keine neuen Medikamente verordnet. Ruhen Sie sich aus.",
    "pt-BR": "Nenhum novo medicamento foi prescrito hoje. Descanse bem.",
    "ar-SA": "لم تُوصَف أدوية جديدة اليوم. استرح واشرب الماء.",
    "zh-CN": "今天没有开具新药，请注意休息和补充水分。",
    "ja-JP": "本日は新しいお薬の処方はありません。ゆっくりお休みください。",
    "ko-KR": "오늘은 새로 처방된 약이 없습니다. 푹 쉬고 수분을 섭취하세요.",
    "ru-RU": "Новых лекарств сегодня не назначено. Отдыхайте и пейте воду.",
    "it-IT": "Oggi non sono stati prescritti nuovi farmaci. Riposi e si idrati.",
  };

  const daysWord: Record<string, string> = {
    "hi-IN": "दिन तक",
    hinglish: "din tak",
    "ta-IN": "நாட்கள்",
    "kn-IN": "ದಿನಗಳು",
    "mr-IN": "दिवस",
    "bn-IN": "দিন",
    "en-IN": "days",
    "te-IN": "రోజులు",
    "ml-IN": "ദിവസം",
    "gu-IN": "દિવસ",
    "pa-IN": "ਦਿਨ",
    "or-IN": "ଦିନ",
    "as-IN": "দিন",
    "ur-IN": "دن",
    "es-ES": "días",
    "fr-FR": "jours",
    "de-DE": "Tage",
    "pt-BR": "dias",
    "ar-SA": "أيام",
    "zh-CN": "天",
    "ja-JP": "日間",
    "ko-KR": "일",
    "ru-RU": "дней",
    "it-IT": "giorni",
  };

  const greeting =
    resolveLocaleEntry(lang, greetings) ??
    `[${getLanguageDisplayName(lang)}] Hello ${safeName}, here is your 30-second medication guide.`;
  const empty = resolveLocaleEntry(lang, emptyLine) ?? emptyLine["en-IN"];
  const closing = resolveLocaleEntry(lang, closings) ?? closings["en-IN"];
  const dayUnit = resolveLocaleEntry(lang, daysWord) ?? "days";

  const lines: string[] = [greeting];
  if (safeRx.length === 0) {
    lines.push(empty);
  } else {
    for (const item of safeRx) {
      const freqPhrase = formatFreqForLanguage(item.freq, lang);
      const instr = item.instructions ? ` — ${item.instructions}` : "";
      lines.push(
        `${item.brand}: ${freqPhrase}, ${item.days} ${dayUnit}${instr}.`
      );
    }
  }
  lines.push(closing);

  const script = lines.join(" ");
  const wordCount = script.split(/\s+/).filter(Boolean).length;
  const estimatedSeconds = Math.max(10, Math.min(45, Math.round(wordCount * 0.48)));

  return { script, estimatedSeconds };
}

const pillGuideGeminiSchema = z.object({
  script: z.string().min(10),
  estimatedSeconds: z.number().min(5).max(60),
});

export async function generatePillGuideScript(
  patientName: string,
  preferredLang: string,
  rxList: RxItem[]
): Promise<PillGuideResult> {
  const lang = normalizeLanguage(preferredLang);

  const geminiRes = await tryGeminiJson(
    "Generate a warm, clear ~30-second spoken pill guide script in the requested BCP-47 language (any Indian or world language, or hinglish). Return JSON { script, estimatedSeconds }.",
    JSON.stringify({
      patientName,
      language: lang,
      languageName: getLanguageDisplayName(lang),
      rxList,
    }),
    pillGuideGeminiSchema
  );

  if (geminiRes.ok) {
    return {
      language: lang,
      script: geminiRes.data.script.trim(),
      estimatedSeconds: Math.round(geminiRes.data.estimatedSeconds),
      ttsModel: GEMINI_TTS_MODEL,
      mode: "gemini",
    };
  }

  const local = localGeneratePillGuide(patientName, lang, rxList);
  return {
    language: lang,
    script: local.script,
    estimatedSeconds: local.estimatedSeconds,
    ttsModel: BROWSER_TTS_MODEL,
    mode: "local_fallback",
    keyNotice: geminiRes.keyNotice,
  };
}

// =============================================================================
// 8. Nightly Spoken Clinic Ops Briefing Generator
// =============================================================================

function localGenerateNightlyBriefing(
  stats: NightlyBriefingStats
): { script: string; highlights: string[] } {
  const clinic = stats.clinicName?.trim() || "Clinic Voice OS";
  const totalVisits = stats.totalVisits ?? 0;
  const completedVisits = stats.completedVisits ?? 0;
  const pendingLabs = stats.pendingLabs ?? 0;
  const unpaidBills = stats.unpaidBills ?? 0;
  const redFlags = stats.redFlags ?? 0;
  const lowStock = Array.isArray(stats.lowStockItems)
    ? stats.lowStockItems.filter(Boolean)
    : [];
  const revenue = stats.totalRevenue ?? 0;

  const highlights: string[] = [
    `Visits: ${completedVisits}/${totalVisits} completed${redFlags > 0 ? ` (${redFlags} red-flag priority)` : ""}`,
    `Pending labs: ${pendingLabs} | Pending bills: ${unpaidBills}`,
    lowStock.length > 0
      ? `Low-stock reorder alert: ${lowStock.join(", ")}`
      : "Pharmacy inventory levels healthy",
  ];
  if (revenue > 0) {
    highlights.push(`Daily OPD + Pharmacy billing: INR ${revenue}`);
  }

  const stockSentence =
    lowStock.length > 0
      ? `Low stock alert: ${lowStock.join(", ")} reorder threshold ke neeche hai.`
      : "Sabhi pharmacy items ka stock safe level par hai.";

  const script = [
    `Namaste Admin, yeh ${clinic} ki aaj ki nightly clinic briefing hai.`,
    `Aaj total ${totalVisits} OPD visits mein se ${completedVisits} consultations complete ho chuki hain.`,
    redFlags > 0
      ? `${redFlags} red-flag emergency cases ko Rank 1 par prioritize kiya gaya.`
      : "",
    `Abhi ${pendingLabs} lab reports pending hain aur ${unpaidBills} unpaid bills follow-up ke liye bache hain.`,
    stockSentence,
    revenue > 0 ? `Aaj ka total OPD revenue INR ${revenue} record hua hai.` : "",
  ]
    .filter(Boolean)
    .join(" ");

  return { script, highlights };
}

const nightlyBriefingGeminiSchema = z.object({
  script: z.string().min(10),
  highlights: z.array(z.string()),
});

export async function generateNightlyBriefing(
  stats: NightlyBriefingStats
): Promise<NightlyBriefingResult> {
  const geminiRes = await tryGeminiJson(
    "Generate a concise spoken Hinglish nightly clinic operations briefing from aggregate metrics. Return JSON { script, highlights: string[] }.",
    JSON.stringify(stats ?? {}),
    nightlyBriefingGeminiSchema
  );

  if (geminiRes.ok) {
    return {
      script: geminiRes.data.script.trim(),
      highlights: geminiRes.data.highlights,
      ttsModel: GEMINI_TTS_MODEL,
      mode: "gemini",
    };
  }

  const local = localGenerateNightlyBriefing(stats ?? {});
  return {
    script: local.script,
    highlights: local.highlights,
    ttsModel: BROWSER_TTS_MODEL,
    mode: "local_fallback",
    keyNotice: geminiRes.keyNotice,
  };
}

// =============================================================================
// 9. Grounded Google Health API v4 Identity Verification
// =============================================================================

export async function verifyGoogleHealthIdentity(
  fetchImpl: typeof fetch = fetch
): Promise<GoogleHealthIdentityResult> {
  const token = process.env.GOOGLE_HEALTH_ACCESS_TOKEN?.trim();
  if (!token) {
    return {
      status: "KEY_NOT_SET",
      connected: false,
      message: `GOOGLE_HEALTH_ACCESS_TOKEN is not set — Nurse Voice Vitals active. ${GOOGLE_FIT_DEPRECATION_NOTE}`,
      docsUrl: GOOGLE_HEALTH_DOCS_URL,
    };
  }

  try {
    const res = await fetchImpl(
      "https://health.googleapis.com/v4/users/me/identity",
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/json",
        },
      }
    );

    const bodyText = await res.text();
    let json: Record<string, unknown> = {};
    try {
      json = bodyText ? (JSON.parse(bodyText) as Record<string, unknown>) : {};
    } catch {
      json = {};
    }

    if (res.ok) {
      return {
        status: "CONNECTED",
        connected: true,
        healthUserId:
          typeof json.healthUserId === "string" ? json.healthUserId : undefined,
        legacyUserId:
          typeof json.legacyUserId === "string" ? json.legacyUserId : undefined,
        message: `Google Health API v4 connected. ${GOOGLE_FIT_DEPRECATION_NOTE}`,
        docsUrl: GOOGLE_HEALTH_DOCS_URL,
      };
    }

    const errObj = json.error as Record<string, unknown> | undefined;
    const errStatus = typeof errObj?.status === "string" ? errObj.status : "";
    const details = Array.isArray(errObj?.details)
      ? (errObj.details as Array<Record<string, unknown>>)
      : [];
    const unlinkedDetail = details.find(
      (d) => d.reason === "ACCOUNT_NOT_LINKED"
    );

    if (
      res.status === 400 &&
      (errStatus === "FAILED_PRECONDITION" || Boolean(unlinkedDetail))
    ) {
      const metadata = unlinkedDetail?.metadata as
        | Record<string, unknown>
        | undefined;
      const redirectUri =
        typeof metadata?.redirect_uri === "string"
          ? metadata.redirect_uri
          : "https://fitbit.google.com/auth/signup";

      return {
        status: "ACCOUNT_NOT_LINKED",
        connected: false,
        redirectUri,
        message: `Your Google Account is not linked to Google Health yet. Open the Google Health app or migrate via Fitbit (${redirectUri}). ${GOOGLE_FIT_DEPRECATION_NOTE}`,
        docsUrl: GOOGLE_HEALTH_DOCS_URL,
      };
    }

    const errMsg =
      typeof errObj?.message === "string"
        ? errObj.message
        : `HTTP ${res.status}`;
    return {
      status: "ERROR",
      connected: false,
      message: `Google Health API v4 error (${errMsg}). ${GOOGLE_FIT_DEPRECATION_NOTE}`,
      docsUrl: GOOGLE_HEALTH_DOCS_URL,
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : "Network error";
    return {
      status: "ERROR",
      connected: false,
      message: `Google Health API v4 request failed (${errMsg}). ${GOOGLE_FIT_DEPRECATION_NOTE}`,
      docsUrl: GOOGLE_HEALTH_DOCS_URL,
    };
  }
}
