/**
 * Deterministic Medicine Precautions Dictionary (Phase 6).
 * Maps Indian pharma brands & generic salts to patient-safe precautions
 * (food timing, things to avoid, common side effects).
 */

export interface MedicinePrecaution {
  brandName: string;
  timing: string;
  avoid: string;
  sideEffects: string;
}

const PRECAUTION_RULES: Array<{
  match: RegExp;
  timing: string;
  avoid: string;
  sideEffects: string;
}> = [
  {
    match: /dolo|calpol|paracetamol|crocin/i,
    timing: "Take after food with water. Keep at least 6 hours between doses.",
    avoid: "Avoid combining with other paracetamol/fever medicines or alcohol.",
    sideEffects: "Generally well tolerated; stop if rash or yellowing of eyes occurs.",
  },
  {
    match: /azithral|azithromycin/i,
    timing: "Take once daily at the same time; complete the full 3–5 day course.",
    avoid: "Avoid antacids containing aluminium/magnesium within 2 hours.",
    sideEffects: "Mild stomach upset or loose stools may occur.",
  },
  {
    match: /augmentin|amoxicillin|clavulanate/i,
    timing: "Take at the start of a meal to reduce stomach upset.",
    avoid: "Do NOT take if allergic to Penicillin; complete full prescribed course.",
    sideEffects: "Mild nausea or diarrhea; seek care immediately for hives or swelling.",
  },
  {
    match: /pan\s*40|pantoprazole|omez|omeprazole/i,
    timing: "Take 30 minutes before breakfast on an empty stomach.",
    avoid: "Avoid skipping doses during steroid or painkiller courses.",
    sideEffects: "Mild headache or dry mouth occasionally.",
  },
  {
    match: /ultracet|tramadol/i,
    timing: "Take after food only when needed for severe pain.",
    avoid: "Do not drive, operate machinery, or take alcohol; contains paracetamol.",
    sideEffects: "Drowsiness, dizziness, or constipation.",
  },
  {
    match: /metformin|glycomet/i,
    timing: "Take with or immediately after meals.",
    avoid: "Avoid skipping meals or excess alcohol.",
    sideEffects: "Mild gastric fullness initially; report severe weakness.",
  },
];

export function getMedicinePrecaution(
  brandName: string,
  genericSalt = ""
): MedicinePrecaution {
  const combined = `${brandName} ${genericSalt}`;
  const found = PRECAUTION_RULES.find((r) => r.match.test(combined));
  if (found) {
    return {
      brandName,
      timing: found.timing,
      avoid: found.avoid,
      sideEffects: found.sideEffects,
    };
  }
  return {
    brandName,
    timing: "Take exactly as directed by your doctor.",
    avoid: "Do not exceed the prescribed dose or stop antibiotics early.",
    sideEffects: "Contact the clinic if you notice rash, breathing trouble, or severe discomfort.",
  };
}
