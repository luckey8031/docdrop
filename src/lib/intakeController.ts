import { evaluateTriage } from "./engines.ts";

export interface IntakeQuestionDef {
  key:
    | "main_concern"
    | "onset"
    | "course"
    | "associated_symptoms"
    | "actions_taken"
    | "background"
    | "earlier_records";
  label: string;
  prompt: string;
}

export const VERSIONED_INTAKE_QUESTIONS_V1: ReadonlyArray<IntakeQuestionDef> = [
  {
    key: "main_concern",
    label: "Main Concern",
    prompt: "What would you like the doctor to help you with today?",
  },
  {
    key: "onset",
    label: "Onset & Circumstances",
    prompt: "When did it start, and what was happening around the time it started?",
  },
  {
    key: "course",
    label: "Course & Impact",
    prompt: "Has it changed since then, or stopped you from doing normal activities?",
  },
  {
    key: "associated_symptoms",
    label: "Associated Symptoms",
    prompt: "Are you noticing any other symptoms like fever, swelling, dizziness, or breathing trouble?",
  },
  {
    key: "actions_taken",
    label: "Actions Already Taken",
    prompt: "Have you tried any medicines or home remedies for this? Did it help?",
  },
  {
    key: "background",
    label: "Medicines & Allergies",
    prompt: "What medicines do you take regularly, and do you have any medicine allergies?",
  },
  {
    key: "earlier_records",
    label: "Earlier Reports",
    prompt: "Do you have any earlier lab reports or prescriptions the doctor should see?",
  },
];

export interface ExtractedTurnDetails {
  primaryConcern: string | null;
  laterality: "left" | "right" | "bilateral" | null;
  correctedFromLaterality: "left" | "right" | null;
  onset: string | null;
  circumstance: string | null;
  medicinesTried: string[];
  deniedFindings: string[];
  allergyMention: string | null;
  severity: string | null;
  urgentFlag: boolean;
  urgentReasons: string[];
}

export function extractTurnDetails(
  rawText: string,
  questionKey: string
): ExtractedTurnDetails {
  const text = rawText.trim();
  const lower = text.toLowerCase();

  // Detect self-corrections like "Actually left ankle, right nahi" or "not right, left"
  let laterality: "left" | "right" | "bilateral" | null = null;
  let correctedFromLaterality: "left" | "right" | null = null;
  const deniedFindings: string[] = [];

  const leftCorrection =
    /\bright\b(?:\s+\w+)?\s+(?:nahi|nahin|not|no)\b|(?:actually|sorry|nahi|not|no)\s+(?:the\s+)?left\b|\bleft\b[^.?!]{0,40}\bright\s+(?:nahi|nahin|not|no)\b/i.test(
      text
    );
  const rightCorrection =
    !leftCorrection &&
    /\bleft\b(?:\s+\w+)?\s+(?:nahi|nahin|not|no)\b|(?:actually|sorry|nahi|not|no)\s+(?:the\s+)?right\b|\bright\b[^.?!]{0,40}\bleft\s+(?:nahi|nahin|not|no)\b/i.test(
      text
    );

  if (leftCorrection) {
    laterality = "left";
    if (/\bright\b/i.test(text)) {
      correctedFromLaterality = "right";
      deniedFindings.push("right side (patient self-corrected to left)");
    }
  } else if (rightCorrection) {
    laterality = "right";
    if (/\bleft\b/i.test(text)) {
      correctedFromLaterality = "left";
      deniedFindings.push("left side (patient self-corrected to right)");
    }
  } else if (/\bboth\b|\bbilateral\b/i.test(text)) {
    laterality = "bilateral";
  } else if (/\bleft\b/i.test(text)) {
    laterality = "left";
  } else if (/\bright\b/i.test(text)) {
    laterality = "right";
  }

  // Onset extraction
  let onset: string | null = null;
  if (/\b(?:kal\s+se|yesterday)\b/i.test(text)) {
    onset = "since yesterday";
  } else if (/\b(?:aaj\s+subah|subah\s+se|this\s+morning|since\s+morning)\b/i.test(text)) {
    onset = "since this morning";
  } else {
    const daysMatch = text.match(/(\d+)\s*(?:din|day|days|hafta|week|weeks|ghante|hour|hours)/i);
    if (daysMatch) {
      onset = `for ${daysMatch[0]}`;
    }
  }

  // Circumstance extraction (patient-attributed)
  let circumstance: string | null = null;
  if (/(?:stairs|seedhi|siidhi).{0,35}(?:mud|twist|slip|fall|gir)/i.test(text)) {
    circumstance = "patient reports twisting/slipping while using stairs";
  } else if (/(?:twist|mud\s+gaya|sprain|fell|gir\s+gaya)/i.test(text)) {
    circumstance = "patient reports a twist or fall";
  }

  // Primary concern summary (never a diagnosis!)
  let primaryConcern: string | null = null;
  if (questionKey === "main_concern" || /\b(ankle|dard|pain|bukhar|fever|khansi|cough|chest|seene|breath|saans|headache|sir dard)\b/i.test(text)) {
    if (/\bankle\b/i.test(text) && /\b(?:dard|pain|swelling|sujan)\b/i.test(text)) {
      primaryConcern = `${laterality ? `${laterality} ` : ""}ankle pain${onset ? ` ${onset}` : ""}`;
    } else {
      primaryConcern = text.slice(0, 140);
    }
  }

  // Negated symptoms
  if (/\bno\s+fever\b|\bbukhar\s+nahi\b/i.test(lower)) {
    deniedFindings.push("fever denied");
  }
  if (/\bno\s+allerg(?:y|ies)\b|\ballergy\s+nahi\b/i.test(lower)) {
    deniedFindings.push("no known allergies reported");
  }

  // Allergy mention
  let allergyMention: string | null = null;
  if (questionKey === "background" || /\ballerg/i.test(lower)) {
    if (/\bno\s+allerg|\ballergy\s+nahi|\bnone\b/i.test(lower)) {
      allergyMention = "None reported by patient";
    } else if (/\bpenicillin|sulfa|aspirin|nsaid|amoxicillin\b/i.test(lower)) {
      const m = text.match(/\b(penicillin|sulfa|aspirin|nsaid|amoxicillin)\b/i);
      if (m) allergyMention = m[1];
    }
  }

  // Severity (leave null/unknown unless explicitly stated)
  let severity: string | null = null;
  const sevMatch = text.match(/\b(\d{1,2}\s*\/\s*10|mild|moderate|severe|tez|halka)\b/i);
  if (sevMatch) {
    severity = sevMatch[1];
  }

  // Medicines tried
  const medicinesTried: string[] = [];
  for (const med of ["Dolo", "Paracetamol", "Crocin", "Ibuprofen", "Combiflam", "Metformin", "Azithral", "Augmentin", "Calpol"]) {
    if (new RegExp(`\\b${med}\\b`, "i").test(text)) {
      medicinesTried.push(med);
    }
  }

  // Deterministic urgent escalation check
  const triage = evaluateTriage(text, {}, {}, 30);
  const urgentFlag = triage.priority === "red_flag";

  return {
    primaryConcern,
    laterality,
    correctedFromLaterality,
    onset,
    circumstance,
    medicinesTried,
    deniedFindings,
    allergyMention,
    severity,
    urgentFlag,
    urgentReasons: triage.reasons,
  };
}

export interface IntakeTurnRow {
  id: string;
  turn_number: number;
  question_key: string;
  question_text: string;
  raw_text: string;
  transcript_lang: string;
  response_lang: string;
  engine_status: string;
  extracted_json: ExtractedTurnDetails;
  supersedes_turn_id: string | null;
  corrected_by_role: string;
  urgent_flag: boolean;
  created_at: string;
}

export interface DoctorBriefSummary {
  statedConcern: string | null;
  concernSourceTurnId: string | null;
  onset: string | null;
  circumstance: string | null;
  severity: string;
  allergiesStatus: string;
  medicinesTried: string[];
  deniedFindings: string[];
  corrections: Array<{
    turnId: string;
    supersedesTurnId: string | null;
    summary: string;
    rawText: string;
  }>;
  missingQuestions: string[];
  urgentAlerts: string[];
  completenessPercent: number;
}

export function buildDoctorBrief(turns: IntakeTurnRow[]): DoctorBriefSummary {
  // Determine active (non-superseded) turns
  const supersededIds = new Set<string>();
  for (const t of turns) {
    if (t.supersedes_turn_id) supersededIds.add(t.supersedes_turn_id);
  }
  const activeTurns = turns.filter((t) => !supersededIds.has(t.id));

  let statedConcern: string | null = null;
  let concernSourceTurnId: string | null = null;
  let onset: string | null = null;
  let circumstance: string | null = null;
  let severity = "Unknown (not yet answered)";
  let allergiesStatus = "Allergy answer missing";
  const medicinesTried = new Set<string>();
  const deniedFindings = new Set<string>();
  const urgentAlerts = new Set<string>();
  const corrections: DoctorBriefSummary["corrections"] = [];
  const answeredKeys = new Set<string>();

  for (const t of activeTurns) {
    answeredKeys.add(t.question_key);
    const ext = t.extracted_json || ({} as ExtractedTurnDetails);

    if (ext.primaryConcern) {
      statedConcern = ext.primaryConcern;
      concernSourceTurnId = t.id;
    }
    if (ext.onset) onset = ext.onset;
    if (ext.circumstance) circumstance = ext.circumstance;
    if (ext.severity) severity = ext.severity;
    if (ext.allergyMention) allergiesStatus = ext.allergyMention;
    for (const m of ext.medicinesTried || []) medicinesTried.add(m);
    for (const d of ext.deniedFindings || []) deniedFindings.add(d);
    if (t.urgent_flag || ext.urgentFlag) {
      for (const r of ext.urgentReasons || ["Urgent symptom reported"]) {
        urgentAlerts.add(r);
      }
    }

    if (t.supersedes_turn_id) {
      corrections.push({
        turnId: t.id,
        supersedesTurnId: t.supersedes_turn_id,
        summary: `Updated answer for ${t.question_key}`,
        rawText: t.raw_text,
      });
    } else if (ext.correctedFromLaterality && ext.laterality) {
      corrections.push({
        turnId: t.id,
        supersedesTurnId: null,
        summary: `Self-corrected from ${ext.correctedFromLaterality} to ${ext.laterality} in Turn #${t.turn_number}`,
        rawText: t.raw_text,
      });
    }
  }

  const missingQuestions = VERSIONED_INTAKE_QUESTIONS_V1.filter(
    (q) => !answeredKeys.has(q.key)
  ).map((q) => q.label);

  const completenessPercent = Math.round(
    (answeredKeys.size / VERSIONED_INTAKE_QUESTIONS_V1.length) * 100
  );

  return {
    statedConcern,
    concernSourceTurnId,
    onset,
    circumstance,
    severity,
    allergiesStatus,
    medicinesTried: Array.from(medicinesTried),
    deniedFindings: Array.from(deniedFindings),
    corrections,
    missingQuestions,
    urgentAlerts: Array.from(urgentAlerts),
    completenessPercent,
  };
}
