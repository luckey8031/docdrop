/**
 * Grounded Patient Voice Input Extractor (English + Roman Hindi/Hinglish + Devanagari).
 *
 * - Extracts symptoms, onset/duration, explicitly denied symptoms, mentioned medicines
 *   (including unknown medicine names such as "dawai ka naam yaad nahi"), and allergies.
 * - Preserves original wording verbatim for the doctor.
 * - Marks all extracted details as `source: "patient_reported"` (never diagnostic).
 * - Retains supporting `evidence` phrases and supports voice follow-up corrections.
 * - Asks one short follow-up question in the speaker's language when unclear.
 */

export interface GroundedItem {
  text: string;
  evidence: string;
}

export interface PatientMentionedMedicine {
  name: string;
  unknown: boolean;
  evidence: string;
}

export interface PatientAllergyItem {
  substance: string;
  denied: boolean;
  evidence: string;
}

export interface PatientVoiceDraft {
  source: "patient_reported";
  original_wording: string;
  symptoms: GroundedItem[];
  onset_or_duration: { value: string | null; evidence: string | null };
  denied_symptoms: GroundedItem[];
  mentioned_medicines: PatientMentionedMedicine[];
  allergies: PatientAllergyItem[];
  follow_up_question: string | null;
  warnings: string[];
}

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

const SPOKEN_NUM_MAP: Record<string, string> = {
  ek: "1",
  one: "1",
  एक: "1",
  do: "2",
  two: "2",
  दो: "2",
  teen: "3",
  three: "3",
  तीन: "3",
  char: "4",
  chaar: "4",
  four: "4",
  चार: "4",
  panch: "5",
  paanch: "5",
  five: "5",
  पांच: "5",
  पाँच: "5",
  chhah: "6",
  chhe: "6",
  six: "6",
  छह: "6",
  saat: "7",
  seven: "7",
  सात: "7",
  aath: "8",
  eight: "8",
  आठ: "8",
  das: "10",
  ten: "10",
  दस: "10",
};

function normalizeDigits(text: string): string {
  return text.replace(/[०-९]/g, (c) => DEVANAGARI_DIGITS[c] ?? c);
}

export function detectSpeakerStyle(text: string): "hi-devanagari" | "hinglish" | "en" {
  if (/[\u0900-\u097F]/.test(text)) return "hi-devanagari";
  if (
    /\b(?:hai|hain|nahi|nahin|mein|me|se|ko|ka|ki|ke|bukhar|khansi|dard|dawai|goli|din|baar|subah|raat|kal|yaad|kar\s+do|ki\s+jagah|de\s+do)\b/i.test(
      text
    )
  ) {
    return "hinglish";
  }
  return "en";
}

const SYMPTOM_CATALOG: Array<{ label: string; re: RegExp }> = [
  { label: "fever", re: /\b(?:fever|high\s+temperature|bukhar|bukhaar|taap)\b|बुखार/iu },
  { label: "cough", re: /\b(?:cough|khansi|khasi)\b|खांसी|खाँसी/iu },
  { label: "cold / runny nose", re: /\b(?:cold|runny\s+nose|zukam|jukam|sardi)\b|जुकाम|सर्दी/iu },
  { label: "sore throat", re: /\b(?:sore\s+throat|throat\s+pain|gale\s+mein\s+dard|gala\s+kharab)\b|गले\s+में\s+दर्द/iu },
  { label: "headache", re: /\b(?:headache|sir\s+dard|sar\s+dard)\b|सिरदर्द|सिर\s+में\s+दर्द/iu },
  { label: "vomiting", re: /\b(?:vomiting|vomit|ulti|ultiyan)\b|उल्टी|उल्टियाँ/iu },
  { label: "nausea", re: /\b(?:nausea|ji\s+machalna)\b|जी\s+मिचलाना/iu },
  { label: "stomach pain", re: /\b(?:stomach\s+pain|abdominal\s+pain|pet\s+dard|pet\s+mein\s+dard)\b|पेट\s+(?:में\s+)?दर्द/iu },
  { label: "loose motions / diarrhea", re: /\b(?:diarrhea|diarrhoea|loose\s+motions?|dast)\b|दस्त/iu },
  { label: "chest pain", re: /\b(?:chest\s+pain|chest\s+tightness|seene\s+mein\s+dard|seene\s+mein\s+jakdan)\b|सीने\s+में\s+(?:दर्द|जकड़न)/iu },
  { label: "breathlessness", re: /\b(?:breathlessness|shortness\s+of\s+breath|difficulty\s+breathing|saans\s+phool|saans\s+lene\s+mein\s+takleef)\b|सांस\s+(?:फूल|लेने\s+में\s+तकलीफ)/iu },
  { label: "rash", re: /\b(?:rash|rashes|daane|khujli)\b|दाने|खुजली/iu },
  { label: "body ache", re: /\b(?:body\s+ache|body\s+pain|badan\s+dard)\b|बदन\s+दर्द/iu },
  { label: "weakness", re: /\b(?:weakness|fatigue|kamzori|thakan)\b|कमजोरी|थकान/iu },
  { label: "dizziness", re: /\b(?:dizziness|dizzy|chakkar)\b|चक्कर/iu },
  { label: "joint / knee pain", re: /\b(?:joint\s+pain|knee\s+pain|ghutne\s+mein\s+dard|jodon\s+mein\s+dard)\b|घुटने\s+में\s+दर्द|जोड़ों\s+में\s+दर्द/iu },
  { label: "back pain", re: /\b(?:back\s+pain|kamar\s+dard|kamar\s+mein\s+dard)\b|कमर\s+दर्द/iu },
  { label: "ankle pain", re: /\b(?:ankle\s+pain|takhne\s+mein\s+dard)\b/iu },
];

const KNOWN_MEDICINE_RE =
  /\b(dolo(?:\s*650)?|paracetamol|crocin|calpol|augmentin(?:\s*625)?|azithral(?:\s*500)?|azithromycin|metformin(?:\s*500)?|telma(?:\s*40)?|pan(?:\s*-?\s*d|\s*40)?|pantoprazole|montair(?:\s*lc)?|combiflam|ibuprofen|zerodol(?:\s*sp)?|ultracet|cetirizine|amoxicillin|ors|electral|aspirin|ecosprin|atorvastatin|insulin)\b/gi;

const UNKNOWN_MED_PATTERNS: RegExp[] = [
  /(?:dawai|dawa|medicine|goli|tablet)\s+(?:ka\s+)?(?:naam|name)\s+(?:yaad\s+nahi|pata\s+nahi|bhool\s+gaya|bhool\s+gayi)/iu,
  /(?:दवाई|दवा|गोली)\s+का\s+नाम\s+(?:याद\s+नहीं|पता\s+नहीं)/iu,
  /(?:don't|do\s+not|cannot|can't)\s+remember\s+(?:the\s+)?(?:medicine|medication|tablet|drug)\s*(?:name)?/iu,
  /(?:forgot|not\s+sure\s+of)\s+(?:the\s+)?(?:medicine|medication|tablet|drug)\s*name/iu,
  /(?:ek|one|koi)\s+(?:goli|dawai|tablet|medicine)\s+(?:li\s+thi|khayi\s+thi|took)[^.,;]*?(?:naam\s+yaad\s+nahi|don't\s+remember)/iu,
];

function extractDuration(text: string): { value: string | null; evidence: string | null } {
  const norm = normalizeDigits(text);

  // Spoken duration correction first: "2 din nahi 4 din se" / "3 days not 2 days"
  const corr = norm.match(
    /(?:\d+|ek|do|teen|char|chaar|panch|paanch|chhe|saat|aath|one|two|three|four|five|six|seven|एक|दो|तीन|चार|पांच)\s+(?:din|days?|hafte|weeks?|mahine|months?)\s+(?:nahi|ki\s+jagah|not|नहीं)\s+(\d+|ek|do|teen|char|chaar|panch|paanch|chhe|saat|aath|one|two|three|four|five|six|seven|एक|दो|तीन|चार|पांच)\s+(din|days?|hafte|weeks?|mahine|months?|दिन|हफ्ते|महीने)(?:\s+se|\s+से)?/iu
  );
  if (corr) {
    const n = SPOKEN_NUM_MAP[corr[1].toLowerCase()] ?? corr[1];
    const unit = normalizeDurationUnit(corr[2]);
    return { value: `${n} ${unit}`, evidence: corr[0].trim() };
  }

  // Hindi/Hinglish: "do din se", "3 din se", "दो दिन से", "ek hafte se", "kal raat se", "subah se"
  const hiDur = norm.match(
    /\b(\d+|ek|do|teen|char|chaar|panch|paanch|chhah|chhe|saat|aath|das|एक|दो|तीन|चार|पांच|पाँच|छह|सात|आठ|दस)\s+(din|दिन|hafte|hafta|हफ्ते|हफ्ता|mahine|mahina|महीने|महीना|ghante|घंटे)\s+(?:se|से)\b/iu
  );
  if (hiDur) {
    const n = SPOKEN_NUM_MAP[hiDur[1].toLowerCase()] ?? hiDur[1];
    const unit = normalizeDurationUnit(hiDur[2]);
    return { value: `${n} ${unit}`, evidence: hiDur[0].trim() };
  }

  // English: "for 3 days", "since 2 weeks", "past 4 days", "3 days ago"
  const enDur = norm.match(
    /\b(?:for|since|past|last)\s+(\d+|one|two|three|four|five|six|seven|eight|ten)\s+(days?|weeks?|months?|hours?)\b/i
  );
  if (enDur) {
    const n = SPOKEN_NUM_MAP[enDur[1].toLowerCase()] ?? enDur[1];
    const unit = normalizeDurationUnit(enDur[2]);
    return { value: `${n} ${unit}`, evidence: enDur[0].trim() };
  }

  // Relative onset: "since yesterday", "since this morning", "kal raat se", "kal se", "subah se", "कल से", "सुबह से"
  const rel = norm.match(
    /(?:\b(?:since\s+(?:yesterday(?:\s+(?:night|evening|morning))?|last\s+night|this\s+morning|today\s+morning)|kal\s+(?:raat|subah|shaam)?\s*se|subah\s+se|aaj\s+subah\s+se|parso\s+se)\b|कल\s*(?:रात|सुबह)?\s*से|सुबह\s+से|परसों\s+से)/iu
  );
  if (rel) {
    return { value: rel[0].trim(), evidence: rel[0].trim() };
  }

  return { value: null, evidence: null };
}

function normalizeDurationUnit(raw: string): string {
  const u = raw.toLowerCase();
  if (/^(?:din|दिन|day|days)$/.test(u)) return "days";
  if (/^(?:hafte|hafta|हफ्ते|हफ्ता|week|weeks)$/.test(u)) return "weeks";
  if (/^(?:mahine|mahina|महीने|महीना|month|months)$/.test(u)) return "months";
  if (/^(?:ghante|घंटे|hour|hours)$/.test(u)) return "hours";
  return raw;
}

function isNegatedInClause(clause: string, matchIndex: number, matchLen: number): boolean {
  const before = clause.slice(Math.max(0, matchIndex - 28), matchIndex).toLowerCase();
  const after = clause.slice(matchIndex + matchLen, matchIndex + matchLen + 28).toLowerCase();

  if (/\b(?:no|not|without|denies?|denied|never|nahi|nahin|bina)\s+(?:any\s+|history\s+of\s+)?$/i.test(before)) {
    return true;
  }
  if (/^\s*(?:nahi|nahin|नहीं)\b/iu.test(after)) {
    return true;
  }
  // Handle "no fever or vomiting" -> "or" after a negated symptom
  if (/\b(?:no|without)\s+[\p{L}\s]{2,25}\b(?:or|and|ya)\s*$/iu.test(before)) {
    return true;
  }
  return false;
}

export function extractPatientVoiceDraft(transcript: string): PatientVoiceDraft {
  const original = transcript.trim();
  const symptoms: GroundedItem[] = [];
  const denied_symptoms: GroundedItem[] = [];
  const mentioned_medicines: PatientMentionedMedicine[] = [];
  const allergies: PatientAllergyItem[] = [];
  const warnings: string[] = [];

  if (!original) {
    return {
      source: "patient_reported",
      original_wording: "",
      symptoms,
      onset_or_duration: { value: null, evidence: null },
      denied_symptoms,
      mentioned_medicines,
      allergies,
      follow_up_question: "What brings you in today, and since when?",
      warnings: ["Transcript is empty."],
    };
  }

  const onset_or_duration = extractDuration(original);

  // Split into clauses so negation stays scoped to its clause
  const clauses = original
    .split(/[,.;!\n]+|\b(?:lekin|par|but|aur|and)\b/iu)
    .map((c) => c.trim())
    .filter(Boolean);

  const seenSymptoms = new Set<string>();
  const seenDenied = new Set<string>();

  for (const clause of clauses) {
    for (const sym of SYMPTOM_CATALOG) {
      const m = clause.match(sym.re);
      if (m && m.index !== undefined) {
        if (isNegatedInClause(clause, m.index, m[0].length)) {
          if (!seenDenied.has(sym.label)) {
            seenDenied.add(sym.label);
            denied_symptoms.push({ text: sym.label, evidence: clause });
          }
        } else if (!seenSymptoms.has(sym.label)) {
          seenSymptoms.add(sym.label);
          symptoms.push({ text: sym.label, evidence: clause });
        }
      }
    }
  }

  // Extract unknown medicine mentions first ("dawai ka naam yaad nahi")
  for (const re of UNKNOWN_MED_PATTERNS) {
    const m = original.match(re);
    if (m) {
      mentioned_medicines.push({
        name: "Unknown medicine (name not remembered)",
        unknown: true,
        evidence: m[0].trim(),
      });
      break;
    }
  }

  // Extract named medicines mentioned by patient
  const seenMeds = new Set<string>();
  for (const m of original.matchAll(KNOWN_MEDICINE_RE)) {
    const medName = m[1].trim();
    const key = medName.toLowerCase();
    if (!seenMeds.has(key)) {
      seenMeds.add(key);
      mentioned_medicines.push({
        name: medName,
        unknown: false,
        evidence: m[0].trim(),
      });
    }
  }

  // Extract allergies (positive or explicitly denied)
  const noAllergy = original.match(
    /(?:\b(?:no\s+(?:known\s+)?(?:drug\s+)?allerg(?:y|ies)|koi\s+allergy\s+nahi)\b|कोई\s+एलर्जी\s+नहीं)/iu
  );
  if (noAllergy) {
    allergies.push({
      substance: "No known allergies",
      denied: true,
      evidence: noAllergy[0].trim(),
    });
  } else {
    const allergyMatches = Array.from(
      original.matchAll(
        /(?:allergic\s+to|allergy\s+(?:to|from|of|hai)?|एलर्जी\s+है)\s+([a-zA-Z\u0900-\u097F0-9\s-]{2,35})/giu
      )
    );
    for (const am of allergyMatches) {
      const sub = am[1]
        .replace(/\b(?:hai|hain|and|aur|lekin|but).*$/iu, "")
        .trim();
      if (sub.length >= 2) {
        allergies.push({
          substance: sub,
          denied: false,
          evidence: am[0].trim(),
        });
      }
    }
  }

  // One short follow-up question in speaker's language if key intake context is unclear
  const style = detectSpeakerStyle(original);
  let follow_up_question: string | null = null;
  if (symptoms.length === 0) {
    follow_up_question =
      style === "hi-devanagari"
        ? "आपको मुख्य रूप से क्या तकलीफ है और कब से है?"
        : style === "hinglish"
        ? "Aapko mukhya takleef kya hai aur kab se hai?"
        : "What main symptom brings you in today, and how long has it lasted?";
    warnings.push("No specific symptom was recognized in the transcript.");
  } else if (!onset_or_duration.value) {
    follow_up_question =
      style === "hi-devanagari"
        ? "यह तकलीफ कब से शुरू हुई है?"
        : style === "hinglish"
        ? "Yeh takleef kab se shuru hui hai?"
        : "When did these symptoms start?";
  }

  return {
    source: "patient_reported",
    original_wording: original,
    symptoms,
    onset_or_duration,
    denied_symptoms,
    mentioned_medicines,
    allergies,
    follow_up_question,
    warnings,
  };
}

/**
 * Apply a follow-up voice correction to an active patient draft, preserving unrelated fields.
 */
export function applyPatientVoiceCorrection(
  current: PatientVoiceDraft,
  correctionTranscript: string
): PatientVoiceDraft {
  const clean = correctionTranscript.trim();
  if (!clean) return current;
  const patch = extractPatientVoiceDraft(clean);

  const nextDuration = patch.onset_or_duration.value
    ? patch.onset_or_duration
    : current.onset_or_duration;

  // Merge new symptoms/denials without dropping untouched ones (unless newly denied)
  const deniedSet = new Set([
    ...current.denied_symptoms.map((d) => d.text),
    ...patch.denied_symptoms.map((d) => d.text),
  ]);
  const mergedSymptoms = [
    ...current.symptoms.filter((s) => !deniedSet.has(s.text)),
    ...patch.symptoms.filter(
      (s) => !current.symptoms.some((cur) => cur.text === s.text)
    ),
  ];
  const mergedDenied = [
    ...current.denied_symptoms,
    ...patch.denied_symptoms.filter(
      (d) => !current.denied_symptoms.some((cur) => cur.text === d.text)
    ),
  ];
  const mergedMeds = [
    ...current.mentioned_medicines,
    ...patch.mentioned_medicines.filter(
      (m) => !current.mentioned_medicines.some((cur) => cur.name === m.name)
    ),
  ];
  const mergedAllergies = [
    ...current.allergies,
    ...patch.allergies.filter(
      (a) => !current.allergies.some((cur) => cur.substance === a.substance)
    ),
  ];

  return {
    source: "patient_reported",
    original_wording: current.original_wording
      ? `${current.original_wording}\n[Correction] ${clean}`
      : clean,
    symptoms: mergedSymptoms,
    onset_or_duration: nextDuration,
    denied_symptoms: mergedDenied,
    mentioned_medicines: mergedMeds,
    allergies: mergedAllergies,
    follow_up_question:
      mergedSymptoms.length > 0 && nextDuration.value
        ? null
        : patch.follow_up_question,
    warnings: mergedSymptoms.length === 0 ? current.warnings : [],
  };
}
