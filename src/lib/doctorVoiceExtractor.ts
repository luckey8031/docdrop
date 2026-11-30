/**
 * Grounded Doctor Consultation & Order Voice Extractor (English + Hinglish + Devanagari).
 *
 * - Extracts findings, assessment, tests, follow-up, and medications ONLY when spoken.
 * - For each medicine, extracts name, strength, dose, route, frequency, and duration where stated.
 * - Strictly distinguishes medication `history` vs `proposed` treatment vs actual `order`.
 * - Understands Hinglish phrasing ("din mein do baar" -> frequency, "do goli" -> dose, "do din" -> duration).
 * - Flags unclear or missing details on orders for review.
 * - Requires explicit doctor confirmation (`confirmed_for_pharmacy: true`) before orders go to pharmacy.
 */

import { detectSpeakerStyle } from "./patientVoiceExtractor.ts";

export type DoctorMedCategory = "history" | "proposed" | "order";

export interface DoctorMedicationDraft {
  name: string;
  strength: string | null;
  dose: string | null;
  route: string | null;
  frequency: string | null;
  duration: string | null;
  category: DoctorMedCategory;
  missing_details: string[];
  evidence: string;
}

export interface DoctorVoiceDraft {
  transcript: string;
  findings: { value: string | null; evidence: string | null };
  assessment: { value: string | null; evidence: string | null };
  tests: Array<{ name: string; evidence: string }>;
  follow_up: { value: string | null; evidence: string | null };
  medications: DoctorMedicationDraft[];
  confirmed_for_pharmacy: boolean;
  warnings: string[];
  follow_up_question: string | null;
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

const SPOKEN_NUM: Record<string, string> = {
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
  saat: "7",
  seven: "7",
  सात: "7",
  das: "10",
  ten: "10",
  दस: "10",
};

function normDigits(s: string): string {
  return s.replace(/[०-९]/g, (c) => DEVANAGARI_DIGITS[c] ?? c);
}

const MED_NAME_CATALOG = [
  "Augmentin",
  "Azithral",
  "Azithromycin",
  "Amoxicillin",
  "Dolo",
  "Paracetamol",
  "Crocin",
  "Calpol",
  "Metformin",
  "Telma",
  "Telmisartan",
  "Pan-D",
  "Pan",
  "Pantoprazole",
  "Montair LC",
  "Montair",
  "Combiflam",
  "Ibuprofen",
  "Zerodol SP",
  "Zerodol",
  "Ultracet",
  "Cetirizine",
  "ORS Electral",
  "ORS",
  "Ecosprin",
  "Aspirin",
  "Atorvastatin",
  "Levocetirizine",
  "Ondansetron",
  "Domperidone",
];

const MED_NAME_RE = new RegExp(
  `\\b(${MED_NAME_CATALOG.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})\\b`,
  "i"
);

const TEST_CATALOG: Array<{ name: string; re: RegExp }> = [
  { name: "CBC", re: /\b(?:cbc|complete\s+blood\s+count)\b/i },
  { name: "Dengue NS1", re: /\b(?:dengue\s*ns1|ns1\s+antigen)\b/i },
  { name: "HbA1c", re: /\bhba1c\b/i },
  { name: "Fasting Blood Sugar (FBS)", re: /\b(?:fbs|fasting\s+blood\s+sugar)\b/i },
  { name: "ECG", re: /\becg\b/i },
  { name: "Chest X-ray", re: /\b(?:chest\s+x-?ray|cxr)\b/i },
  { name: "X-ray", re: /\bx-?ray\b/i },
  { name: "Urine Routine", re: /\b(?:urine\s+routine|urine\s+r\/m)\b/i },
  { name: "Thyroid Profile (TSH)", re: /\b(?:thyroid\s+profile|tsh)\b/i },
  { name: "Lipid Profile", re: /\blipid\s+profile\b/i },
  { name: "LFT", re: /\b(?:lft|liver\s+function)\b/i },
  { name: "KFT", re: /\b(?:kft|rft|kidney\s+function)\b/i },
  { name: "CRP", re: /\bcrp\b/i },
];

function classifyMedCategory(clause: string): DoctorMedCategory {
  // 1. Medication history cues
  if (
    /\b(?:already\s+(?:taking|on)|currently\s+(?:taking|on)|patient\s+(?:took|takes|is\s+on|was\s+taking)|history\s+of\s+taking|regular(?:ly)?\s+le\s+raha|pehle\s+se\s+le|subah\s+li\s+thi|took\s+at\s+home)\b|पहले\s+से\s+ले/iu.test(
      clause
    )
  ) {
    return "history";
  }
  // 2. Proposed / conditional treatment cues
  if (
    /\b(?:consider|might\s+(?:start|need)|may\s+(?:start|need|add)|we\s+can\s+(?:try|consider)|if\s+(?:fever|pain|symptoms?)\s+(?:persists?|continues?)|agar\s+[^.,;]+toh|de\s+sakte\s+hain|soch\s+sakte)\b|दे\s+सकते\s+हैं/iu.test(
      clause
    )
  ) {
    return "proposed";
  }
  // 3. Explicit order cues (or default when framed as Rx / Tab / prescribe / start / give)
  return "order";
}

function extractFrequency(clause: string): string | null {
  const c = normDigits(clause).toLowerCase();
  if (/\b(?:din\s+mein\s+do\s+baar|din\s+me\s+do\s+baar|twice\s+(?:a\s+)?day|twice\s+daily|2\s+times\s+(?:a\s+)?day|subah\s+shaam|bd|bid)\b|दिन\s+में\s+दो\s+बार|सुबह\s+शाम/iu.test(c)) {
    return "twice daily (BD)";
  }
  if (/\b(?:din\s+mein\s+teen\s+baar|din\s+me\s+teen\s+baar|thrice\s+(?:a\s+)?day|three\s+times\s+(?:a\s+)?day|tds|tid)\b|दिन\s+में\s+तीन\s+बार/iu.test(c)) {
    return "three times daily (TDS)";
  }
  if (/\b(?:din\s+mein\s+ek\s+baar|din\s+me\s+ek\s+baar|once\s+(?:a\s+)?day|once\s+daily|roz\s+ek\s+baar|od|qd)\b|दिन\s+में\s+एक\s+बार/iu.test(c)) {
    return "once daily (OD)";
  }
  if (/\b(?:at\s+bedtime|raat\s+ko\s+sone\s+se\s+pehle|raat\s+ko|hs|qhs)\b|रात\s+को/iu.test(c)) {
    return "at bedtime (HS)";
  }
  if (/\b(?:as\s+needed|when\s+required|zaroorat\s+padne\s+par|sos|prn)\b|जरूरत\s+पड़ने\s+पर/iu.test(c)) {
    return "as needed (SOS)";
  }
  if (/\bevery\s+(\d+)\s*hours?\b/i.test(c)) {
    const m = c.match(/\bevery\s+(\d+)\s*hours?\b/i);
    return m ? `every ${m[1]} hours` : null;
  }
  return null;
}

function extractDose(clause: string): string | null {
  const c = normDigits(clause);
  // Hinglish: "do goli", "ek goli", "दो गोली", "1 tablet", "5 ml", "2 capsules"
  const m = c.match(
    /\b(\d+(?:\.\d+)?|ek|do|teen|char|chaar|half|aadhi|one|two|three|एक|दो|तीन|आधी)\s+(goli|goliyan|tablets?|tabs?|capsules?|caps?|ml|tsp|teaspoons?|puffs?|drops?|गोली|गोलियाँ)\b/iu
  );
  if (m) {
    const num = SPOKEN_NUM[m[1].toLowerCase()] ?? m[1].toLowerCase();
    const rawUnit = m[2].toLowerCase();
    const unit = /^(?:goli|goliyan|गोली|गोलियाँ|tab|tabs|tablet|tablets)$/.test(rawUnit)
      ? num === "1"
        ? "tablet"
        : "tablets"
      : /^(?:cap|caps|capsule|capsules)$/.test(rawUnit)
      ? num === "1"
        ? "capsule"
        : "capsules"
      : rawUnit;
    return `${num} ${unit}`;
  }
  return null;
}

function extractRoute(clause: string): string | null {
  const c = clause.toLowerCase();
  if (/\b(?:oral|orally|by\s+mouth|po|muh\s+se)\b/i.test(c)) return "oral";
  if (/\b(?:iv|intravenous)\b/i.test(c)) return "IV";
  if (/\b(?:im|intramuscular)\b/i.test(c)) return "IM";
  if (/\b(?:topical|apply\s+locally|ointment|cream|gel|lagana)\b/i.test(c)) return "topical";
  if (/\b(?:inhale|inhaler|nebuli[sz]ation)\b/i.test(c)) return "inhaled";
  if (/\b(?:eye\s+drops?|ear\s+drops?|nasal\s+spray)\b/i.test(c)) return "drops/spray";
  if (/\b(?:tab|tablet|cap|capsule|syp|syrup|goli)\b|गोली/iu.test(c)) return "oral";
  return null;
}

function extractMedDuration(clause: string): string | null {
  const c = normDigits(clause);
  // Handle inline correction: "3 din nahi 5 din"
  const corr = c.match(
    /(?:\d+|ek|do|teen|char|panch|saat|one|two|three|five|seven)\s+(?:din|days?|hafte|weeks?)\s+(?:nahi|not|ki\s+jagah)\s+(\d+|ek|do|teen|char|panch|saat|one|two|three|five|seven)\s+(din|days?|hafte|weeks?|दिन|हफ्ते)/iu
  );
  if (corr) {
    const num = SPOKEN_NUM[corr[1].toLowerCase()] ?? corr[1];
    const unit = /^(?:hafte|week|weeks|हफ्ते)$/i.test(corr[2]) ? "weeks" : "days";
    return `${num} ${unit}`;
  }

  const m = c.match(
    /\b(?:for\s+)?(\d+|ek|do|teen|char|chaar|panch|paanch|saat|das|one|two|three|four|five|seven|ten|एक|दो|तीन|चार|पांच|सात|दस)\s+(days?|din|दिन|weeks?|hafte|हफ्ते|months?|mahine|महीने)(?:\s+ke\s+liye|\s+tak|\s+के\s+लिए)?\b/iu
  );
  if (m) {
    // Make sure this isn't "din mein do baar"
    const afterIdx = (m.index ?? 0) + m[0].length;
    const after = c.slice(afterIdx, afterIdx + 12).toLowerCase();
    if (/^\s*(?:mein|me|में)\b/.test(after)) return null;
    const num = SPOKEN_NUM[m[1].toLowerCase()] ?? m[1];
    const u = m[2].toLowerCase();
    const unit = /^(?:din|दिन|day|days)$/.test(u)
      ? "days"
      : /^(?:hafte|हफ्ते|week|weeks)$/.test(u)
      ? "weeks"
      : "months";
    return `${num} ${unit}`;
  }
  return null;
}

function extractStrength(clause: string, medName: string): string | null {
  const c = normDigits(clause);
  const explicitMg = c.match(/\b(\d{1,4}(?:\.\d+)?\s*(?:mg|mcg|g|ml|%))\b/i);
  if (explicitMg) return explicitMg[1].replace(/\s+/g, " ").trim();
  // Common Indian shorthand: "Dolo 650", "Augmentin 625", "Metformin 500", "Telma 40", "Pan 40"
  const escaped = medName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const shorthand = c.match(new RegExp(`\\b${escaped}\\s+(\\d{2,4})\\b`, "i"));
  if (shorthand) return `${shorthand[1]} mg`;
  return null;
}

export function extractDoctorVoiceDraft(transcript: string): DoctorVoiceDraft {
  const clean = transcript.trim();
  const warnings: string[] = [];

  if (!clean) {
    return {
      transcript: "",
      findings: { value: null, evidence: null },
      assessment: { value: null, evidence: null },
      tests: [],
      follow_up: { value: null, evidence: null },
      medications: [],
      confirmed_for_pharmacy: false,
      warnings: ["Transcript is empty."],
      follow_up_question: "Please dictate clinical findings, assessment, or orders.",
    };
  }

  let findings: { value: string | null; evidence: string | null } = {
    value: null,
    evidence: null,
  };
  let assessment: { value: string | null; evidence: string | null } = {
    value: null,
    evidence: null,
  };
  let follow_up: { value: string | null; evidence: string | null } = {
    value: null,
    evidence: null,
  };
  const tests: Array<{ name: string; evidence: string }> = [];
  const medications: DoctorMedicationDraft[] = [];

  const clauses = clean
    .split(/[.!;\n]+/)
    .map((c) => c.trim())
    .filter(Boolean);

  // Findings extraction
  for (const clause of clauses) {
    const fm = clause.match(
      /(?:on\s+exam(?:ination)?|findings?|exam(?:ination)?|vitals?)\s*(?:is|are|:)?\s*(.+)/i
    );
    if (fm) {
      findings = { value: fm[1].trim(), evidence: clause };
      break;
    }
    if (
      /\b(?:throat\s+congested|lungs?\s+clear|chest\s+clear|tenderness|swelling|wheeze|crepitations|bp\s+\d+\/\d+|spo2\s+\d+|temp(?:erature)?\s+\d+|gala\s+laal)\b/i.test(
        clause
      ) &&
      !findings.value
    ) {
      findings = { value: clause, evidence: clause };
    }
  }

  // Assessment extraction
  for (const clause of clauses) {
    const am = clause.match(
      /(?:assessment|impression|working\s+diagnosis|diagnosis|provisional\s+diagnosis)\s*(?:is|:)?\s*(.+)/i
    );
    if (am) {
      assessment = { value: am[1].trim(), evidence: clause };
      break;
    }
  }

  // Follow-up extraction
  for (const clause of clauses) {
    if (
      /\b(?:follow[\s-]?up|review\s+(?:in|after)|come\s+back\s+(?:in|after)|revisit|phir\s+dikhana|baad\s+dikhana|dobara\s+dikhana)\b|बाद\s+दिखाना/iu.test(
        clause
      )
    ) {
      follow_up = { value: clause, evidence: clause };
      break;
    }
  }

  // Tests extraction
  const seenTests = new Set<string>();
  for (const clause of clauses) {
    for (const t of TEST_CATALOG) {
      if (t.re.test(clause) && !seenTests.has(t.name)) {
        seenTests.add(t.name);
        tests.push({ name: t.name, evidence: clause });
      }
    }
  }

  // Medications extraction (split by clauses and "and/aur" only when another med name appears)
  for (const clause of clauses) {
    const subClauses = clause.split(/,\s*(?=(?:start|prescribe|give|tab|cap|syp|consider|already|taking|rx)\b)/i);
    for (const sub of subClauses) {
      const m = sub.match(MED_NAME_RE);
      if (!m) continue;
      const name = m[1].trim();
      const category = classifyMedCategory(sub);
      const strength = extractStrength(sub, name);
      const dose = extractDose(sub);
      const route = extractRoute(sub);
      const frequency = extractFrequency(sub);
      const duration = extractMedDuration(sub);

      const missing_details: string[] = [];
      if (category === "order") {
        if (!dose && !strength) missing_details.push("dose/strength");
        if (!frequency) missing_details.push("frequency");
        if (!duration) missing_details.push("duration");
        if (missing_details.length > 0) {
          warnings.push(
            `Order "${name}" is missing ${missing_details.join(", ")} — review before confirming for pharmacy.`
          );
        }
      }

      medications.push({
        name,
        strength,
        dose,
        route,
        frequency,
        duration,
        category,
        missing_details,
        evidence: sub.trim(),
      });
    }
  }

  const style = detectSpeakerStyle(clean);
  let follow_up_question: string | null = null;
  const incompleteOrder = medications.find(
    (m) => m.category === "order" && m.missing_details.length > 0
  );
  if (incompleteOrder) {
    follow_up_question =
      style === "hi-devanagari"
        ? `${incompleteOrder.name} की ${incompleteOrder.missing_details.join(", ")} स्पष्ट करें।`
        : style === "hinglish"
        ? `${incompleteOrder.name} ka ${incompleteOrder.missing_details.join(", ")} batayein?`
        : `Please confirm ${incompleteOrder.missing_details.join(", ")} for ${incompleteOrder.name}.`;
  }

  return {
    transcript: clean,
    findings,
    assessment,
    tests,
    follow_up,
    medications,
    confirmed_for_pharmacy: false,
    warnings,
    follow_up_question,
  };
}

/**
 * Apply a follow-up voice correction to an active Doctor draft, preserving unrelated fields.
 */
export function applyDoctorVoiceCorrection(
  current: DoctorVoiceDraft,
  correctionTranscript: string
): DoctorVoiceDraft {
  const clean = correctionTranscript.trim();
  if (!clean) return current;
  const patch = extractDoctorVoiceDraft(clean);

  // If correction updates duration/frequency/dose on the last order without repeating med name
  let nextMeds = [...current.medications];
  if (patch.medications.length > 0) {
    for (const pm of patch.medications) {
      const idx = nextMeds.findIndex(
        (m) => m.name.toLowerCase() === pm.name.toLowerCase()
      );
      if (idx >= 0) {
        const merged: DoctorMedicationDraft = {
          ...nextMeds[idx],
          strength: pm.strength ?? nextMeds[idx].strength,
          dose: pm.dose ?? nextMeds[idx].dose,
          route: pm.route ?? nextMeds[idx].route,
          frequency: pm.frequency ?? nextMeds[idx].frequency,
          duration: pm.duration ?? nextMeds[idx].duration,
          evidence: `${nextMeds[idx].evidence} [Correction: ${pm.evidence}]`,
        };
        merged.missing_details =
          merged.category === "order"
            ? [
                ...(!merged.dose && !merged.strength ? ["dose/strength"] : []),
                ...(!merged.frequency ? ["frequency"] : []),
                ...(!merged.duration ? ["duration"] : []),
              ]
            : [];
        nextMeds[idx] = merged;
      } else {
        nextMeds.push(pm);
      }
    }
  } else if (nextMeds.length > 0) {
    // Check standalone frequency / duration / dose correction targeting last order
    const freq = extractFrequency(clean);
    const dur = extractMedDuration(clean);
    const dose = extractDose(clean);
    if (freq || dur || dose) {
      const lastOrderIdx = [...nextMeds]
        .reverse()
        .findIndex((m) => m.category === "order");
      const targetIdx =
        lastOrderIdx >= 0 ? nextMeds.length - 1 - lastOrderIdx : nextMeds.length - 1;
      const target = nextMeds[targetIdx];
      const merged: DoctorMedicationDraft = {
        ...target,
        frequency: freq ?? target.frequency,
        duration: dur ?? target.duration,
        dose: dose ?? target.dose,
        evidence: `${target.evidence} [Correction: ${clean}]`,
      };
      merged.missing_details =
        merged.category === "order"
          ? [
              ...(!merged.dose && !merged.strength ? ["dose/strength"] : []),
              ...(!merged.frequency ? ["frequency"] : []),
              ...(!merged.duration ? ["duration"] : []),
            ]
          : [];
      nextMeds[targetIdx] = merged;
    }
  }

  const nextWarnings: string[] = [];
  for (const m of nextMeds) {
    if (m.category === "order" && m.missing_details.length > 0) {
      nextWarnings.push(
        `Order "${m.name}" is missing ${m.missing_details.join(", ")} — review before confirming for pharmacy.`
      );
    }
  }

  return {
    transcript: current.transcript
      ? `${current.transcript}\n[Correction] ${clean}`
      : clean,
    findings: patch.findings.value ? patch.findings : current.findings,
    assessment: patch.assessment.value ? patch.assessment : current.assessment,
    tests:
      patch.tests.length > 0
        ? [
            ...current.tests,
            ...patch.tests.filter(
              (t) => !current.tests.some((ct) => ct.name === t.name)
            ),
          ]
        : current.tests,
    follow_up: patch.follow_up.value ? patch.follow_up : current.follow_up,
    medications: nextMeds,
    confirmed_for_pharmacy: false,
    warnings: nextWarnings,
    follow_up_question: nextWarnings.length > 0 ? patch.follow_up_question : null,
  };
}
