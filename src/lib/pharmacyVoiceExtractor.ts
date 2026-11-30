/**
 * Grounded Pharmacy Voice Dispensing Extractor (English + Hinglish + Devanagari).
 *
 * - Evaluates spoken input strictly against the selected patient's CONFIRMED prescription items.
 * - Extracts matching prescription item, quantity, unit, and supply status (full | partial | unavailable).
 * - Preserves "one strip" / "ek patta" as `1 strip` unless the item's `pack_size` is known.
 * - Understands "do goli" as `2 tablets`, spoken corrections ("5 nahi 10"), and Hinglish/Devanagari.
 * - If two or more prescription items could match, flags ambiguity and asks one short
 *   disambiguating question in the speaker's language.
 * - Requires explicit pharmacy confirmation before applying the change once.
 */

import { detectSpeakerStyle } from "./patientVoiceExtractor.ts";

export interface ConfirmedRxLineInput {
  id: string;
  brand_name: string;
  generic_salt?: string | null;
  unit: string;
  quantity_prescribed: number;
  quantity_dispensed: number;
  /** Optional known pack size (e.g., 10 tablets per strip). Undefined/null means unknown! */
  pack_size?: number | null;
}

export type PharmacySupplyStatus = "full" | "partial" | "unavailable";

export interface PharmacyDispenseDraft {
  transcript: string;
  matched_item: {
    id: string;
    brand_name: string;
    evidence: string;
  } | null;
  ambiguous_matches: Array<{ id: string; brand_name: string }>;
  quantity: { value: number | null; evidence: string | null };
  unit: { value: string | null; evidence: string | null };
  /** Only populated when speaker said "strip" AND `pack_size` is explicitly known on the item */
  resolved_pack_units: number | null;
  supply_status: { value: PharmacySupplyStatus | null; evidence: string | null };
  follow_up_question: string | null;
  warnings: string[];
  confirmed: boolean;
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

const SPOKEN_QTY: Record<string, number> = {
  ek: 1,
  one: 1,
  एक: 1,
  do: 2,
  two: 2,
  दो: 2,
  teen: 3,
  three: 3,
  तीन: 3,
  char: 4,
  chaar: 4,
  four: 4,
  चार: 4,
  panch: 5,
  paanch: 5,
  five: 5,
  पांच: 5,
  पाँच: 5,
  chhah: 6,
  chhe: 6,
  six: 6,
  छह: 6,
  saat: 7,
  seven: 7,
  सात: 7,
  aath: 8,
  eight: 8,
  आठ: 8,
  nau: 9,
  nine: 9,
  नौ: 9,
  das: 10,
  ten: 10,
  दस: 10,
  pandrah: 15,
  fifteen: 15,
  bees: 20,
  twenty: 20,
};

function normDigits(s: string): string {
  return s.replace(/[०-९]/g, (c) => DEVANAGARI_DIGITS[c] ?? c);
}

function normalizeUnit(raw: string): string {
  const u = raw.toLowerCase().trim();
  if (/^(?:strip|strips|patta|patte|पत्ता|पत्ते)$/.test(u)) return "strip";
  if (/^(?:goli|goliyan|tab|tabs|tablet|tablets|गोली|गोलियाँ)$/.test(u))
    return "tablets";
  if (/^(?:cap|caps|capsule|capsules)$/.test(u)) return "capsules";
  if (/^(?:bottle|bottles|syp|syrup|sheeshi)$/.test(u)) return "bottle";
  if (/^(?:pack|packs|packet|packets|sachet|sachets)$/.test(u)) return "pack";
  return u;
}

function matchRxItems(
  transcript: string,
  confirmedItems: ConfirmedRxLineInput[]
): Array<{ item: ConfirmedRxLineInput; evidence: string; score: number }> {
  const lower = transcript.toLowerCase();
  const matches: Array<{ item: ConfirmedRxLineInput; evidence: string; score: number }> = [];

  for (const item of confirmedItems) {
    const brandLower = item.brand_name.toLowerCase();
    const saltLower = (item.generic_salt || "").toLowerCase();

    // 1. Exact full brand match (highest score)
    if (lower.includes(brandLower)) {
      matches.push({ item, evidence: item.brand_name, score: 3 });
      continue;
    }

    // 2. First meaningful brand token match (e.g. "Dolo", "Augmentin", "Calpol", "Pan")
    const brandTokens = brandLower
      .split(/[\s-]+/)
      .filter((t) => t.length >= 3 && !/^\d+$/.test(t));
    const matchedBrandToken = brandTokens.find((tok) =>
      new RegExp(`\\b${tok.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(lower)
    );
    if (matchedBrandToken) {
      matches.push({ item, evidence: matchedBrandToken, score: 2 });
      continue;
    }

    // 3. Generic salt match (e.g. "paracetamol" could match BOTH Dolo 650 and Calpol!)
    if (saltLower) {
      const saltTokens = saltLower
        .split(/[\s+/,-]+/)
        .filter((t) => t.length >= 4);
      const matchedSalt = saltTokens.find((tok) =>
        new RegExp(`\\b${tok.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(lower)
      );
      if (matchedSalt) {
        matches.push({ item, evidence: matchedSalt, score: 1 });
        continue;
      }
    }
  }

  if (matches.length === 0) return [];
  const maxScore = Math.max(...matches.map((m) => m.score));
  return matches.filter((m) => m.score === maxScore);
}

function extractQuantityAndUnit(transcript: string): {
  quantity: number | null;
  unit: string | null;
  evidence: string | null;
} {
  const norm = normDigits(transcript);

  // Spoken quantity correction first: "5 nahi 10 tablets" / "do ki jagah teen goli"
  const corr = norm.match(
    /(?:\d+|ek|do|teen|char|chaar|panch|paanch|chhe|saat|aath|das|one|two|three|four|five|ten)\s+(?:nahi|ki\s+jagah|not|नहीं)\s+(\d+|ek|do|teen|char|chaar|panch|paanch|chhe|saat|aath|das|one|two|three|four|five|ten)\s*(strips?|patta|patte|पत्ता|पत्ते|goli|goliyan|गोली|गोलियाँ|tablets?|tabs?|capsules?|caps?|bottles?|packs?|sachets?)?/iu
  );
  if (corr) {
    const qty = /^\d+$/.test(corr[1])
      ? Number(corr[1])
      : SPOKEN_QTY[corr[1].toLowerCase()] ?? null;
    const unit = corr[2] ? normalizeUnit(corr[2]) : null;
    if (qty !== null) {
      return { quantity: qty, unit, evidence: corr[0].trim() };
    }
  }

  // Standard quantity + unit: "one strip", "ek patta", "do goli", "दो गोली", "6 tablets", "2 bottles"
  const qtyUnitRe =
    /\b(\d+|ek|do|teen|char|chaar|panch|paanch|chhah|chhe|saat|aath|nau|das|pandrah|bees|one|two|three|four|five|six|seven|eight|nine|ten|fifteen|twenty|एक|दो|तीन|चार|पांच|पाँच|छह|सात|आठ|नौ|दस)\s+(strips?|patta|patte|पत्ता|पत्ते|goli|goliyan|गोली|गोलियाँ|tablets?|tabs?|capsules?|caps?|bottles?|packs?|sachets?)\b/iu;
  const m = norm.match(qtyUnitRe);
  if (m) {
    const qty = /^\d+$/.test(m[1])
      ? Number(m[1])
      : SPOKEN_QTY[m[1].toLowerCase()] ?? null;
    const unit = normalizeUnit(m[2]);
    if (qty !== null) {
      return { quantity: qty, unit, evidence: m[0].trim() };
    }
  }

  // Bare number with dispensing cue: "dispense 4", "only 4 given", "sirf 4 de rahe hain"
  const bare = norm.match(
    /(?:dispens(?:e|ed|ing)|give|given|giving|only|sirf|filled|fill|सिर्फ|दिए)\s+(\d+|ek|do|teen|char|chaar|panch|paanch|saat|aath|das|one|two|three|four|five|ten)\b/iu
  );
  if (bare) {
    const qty = /^\d+$/.test(bare[1])
      ? Number(bare[1])
      : SPOKEN_QTY[bare[1].toLowerCase()] ?? null;
    if (qty !== null) {
      return { quantity: qty, unit: null, evidence: bare[0].trim() };
    }
  }

  return { quantity: null, unit: null, evidence: null };
}

function extractSupplyStatus(
  transcript: string,
  qty: number | null,
  matchedItem: ConfirmedRxLineInput | null,
  unit: string | null
): { value: PharmacySupplyStatus | null; evidence: string | null } {
  const unavail = transcript.match(
    /(?:\b(?:out\s+of\s+stock|not\s+available|unavailable|stock\s+mein\s+nahi|nahi\s+hai|khatam\s+ho\s+gayi|khatam\s+hai)\b|स्टॉक\s+में\s+नहीं|उपलब्ध\s+नहीं)/iu
  );
  if (unavail) {
    return { value: "unavailable", evidence: unavail[0].trim() };
  }

  const partialExplicit = transcript.match(
    /(?:\b(?:partial(?:ly)?|only\s+\d+|sirf\s+\w+|aadha|less\s+than|rest\s+pending|baaki\s+baad)\b|सिर्फ|आधा)/iu
  );
  if (partialExplicit) {
    return { value: "partial", evidence: partialExplicit[0].trim() };
  }

  const fullExplicit = transcript.match(
    /(?:\b(?:full(?:y)?|complete(?:d)?|poora|pura|sab\s+de\s+diya|all\s+dispensed|dispensed\s+full)\b|पूरा\s+दे\s+दिया)/iu
  );
  if (fullExplicit) {
    return { value: "full", evidence: fullExplicit[0].trim() };
  }

  // Infer full vs partial when quantity is comparable to remaining prescribed quantity
  if (matchedItem && qty !== null && unit !== "strip") {
    const remaining = Math.max(
      0,
      matchedItem.quantity_prescribed - matchedItem.quantity_dispensed
    );
    if (remaining > 0) {
      if (qty >= remaining) {
        return { value: "full", evidence: `${qty} of ${remaining} remaining` };
      }
      if (qty > 0 && qty < remaining) {
        return { value: "partial", evidence: `${qty} of ${remaining} remaining` };
      }
    }
  }

  return { value: null, evidence: null };
}

export function extractPharmacyVoiceDraft(
  transcript: string,
  confirmedItems: ConfirmedRxLineInput[]
): PharmacyDispenseDraft {
  const clean = transcript.trim();
  const warnings: string[] = [];
  const style = detectSpeakerStyle(clean);

  if (!clean) {
    return {
      transcript: "",
      matched_item: null,
      ambiguous_matches: [],
      quantity: { value: null, evidence: null },
      unit: { value: null, evidence: null },
      resolved_pack_units: null,
      supply_status: { value: null, evidence: null },
      follow_up_question: "Which prescribed medicine are you dispensing?",
      warnings: ["Transcript is empty."],
      confirmed: false,
    };
  }

  const matches = matchRxItems(clean, confirmedItems);
  let matched_item: PharmacyDispenseDraft["matched_item"] = null;
  let matchedLine: ConfirmedRxLineInput | null = null;
  const ambiguous_matches: Array<{ id: string; brand_name: string }> = [];
  let follow_up_question: string | null = null;

  if (matches.length === 1) {
    matchedLine = matches[0].item;
    matched_item = {
      id: matchedLine.id,
      brand_name: matchedLine.brand_name,
      evidence: matches[0].evidence,
    };
  } else if (matches.length > 1) {
    for (const m of matches) {
      ambiguous_matches.push({ id: m.item.id, brand_name: m.item.brand_name });
    }
    const names = ambiguous_matches.map((a) => a.brand_name);
    const listStr =
      names.length === 2
        ? style === "en"
          ? `${names[0]} or ${names[1]}`
          : `${names[0]} ya ${names[1]}`
        : names.join(", ");
    follow_up_question =
      style === "hi-devanagari"
        ? `कौन सी दवाई देनी है: ${listStr}?`
        : style === "hinglish"
        ? `Kaunsi dawai: ${listStr}?`
        : `Which prescribed item did you mean: ${listStr}?`;
    warnings.push(
      `Multiple prescribed items matched (${names.join(", ")}); select or speak the exact medicine.`
    );
  } else {
    follow_up_question =
      style === "hi-devanagari"
        ? "यह दवाई इस प्रिस्क्रिप्शन में नहीं मिली। कृपया सही दवाई का नाम बोलें।"
        : style === "hinglish"
        ? "Yeh dawai is confirmed Rx mein nahi mili — kaunsa item dispense karna hai?"
        : "No confirmed prescription item matched. Which item are you dispensing?";
    warnings.push("No confirmed prescription item matched the transcript.");
  }

  const { quantity, unit, evidence: qtyEvidence } = extractQuantityAndUnit(clean);
  const supply_status = extractSupplyStatus(clean, quantity, matchedLine, unit);

  // Keep "one strip" as `1 strip` unless `pack_size` is explicitly known on the item
  let resolved_pack_units: number | null = null;
  if (unit === "strip" && quantity !== null && matchedLine?.pack_size) {
    resolved_pack_units = quantity * matchedLine.pack_size;
  } else if (unit === "strip" && quantity !== null) {
    warnings.push(
      `Kept as "${quantity} strip" because pack size is not configured on this item.`
    );
  }

  return {
    transcript: clean,
    matched_item,
    ambiguous_matches,
    quantity: { value: quantity, evidence: qtyEvidence },
    unit: { value: unit, evidence: qtyEvidence },
    resolved_pack_units,
    supply_status,
    follow_up_question,
    warnings,
    confirmed: false,
  };
}
