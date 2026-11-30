/**
 * WP5: Grounded Clinical-Context Extractor.
 * Invisible backend step turning intake_turns + report highlights + vitals
 * into a strictly Zod-validated, quote-grounded one-screen health status.
 *
 * Safety & Grounding Invariants:
 * - Every field/flag MUST cite a source turnId and a quote that is a normalized
 *   substring of that turn's raw_text. Unsupported fields are dropped -> "Not answered".
 * - Deterministic triage sets the floor for `statusLevel` ("Urgent" can NEVER be lowered).
 * - Never diagnoses, never recommends treatment, never guesses unknown facts.
 */

import { z } from "zod";
import { evaluateTriage } from "./engines.ts";
import { buildDoctorBrief, type IntakeTurnRow } from "./intakeController.ts";
import { runLocalStructuredLlm } from "./llm.ts";

export const PROMPT_VERSION = "clinical-context-v1.0";

export const groundedFieldSchema = z.object({
  value: z.string(),
  turnId: z.string(),
  evidenceQuote: z.string(),
});

export const clinicalContextSchema = z.object({
  chiefComplaint: groundedFieldSchema.nullable(),
  onset: groundedFieldSchema.nullable(),
  duration: groundedFieldSchema.nullable(),
  severity: groundedFieldSchema.nullable(),
  location: groundedFieldSchema.nullable(),
  associatedSymptoms: z.array(groundedFieldSchema),
  pertinentNegatives: z.array(groundedFieldSchema),
  medications: z.array(groundedFieldSchema),
  allergies: z.array(groundedFieldSchema),
  chronicConditions: z.array(groundedFieldSchema),
  reportHighlights: z.array(z.string()),
  flags: z.array(
    z.object({
      type: z.enum(["red_flag", "needs_attention", "correction"]),
      label: z.string(),
      evidenceQuote: z.string(),
      turnId: z.string(),
    })
  ),
  healthStatusLine: z.string(),
  statusLevel: z.enum(["Routine", "Needs attention", "Urgent"]),
  modelName: z.string(),
  promptVersion: z.string(),
});

export type ClinicalContextSummary = z.infer<typeof clinicalContextSchema>;

function normalizeForQuoteMatch(s: string): string {
  return s.toLowerCase().replace(/\s+/g, " ").trim();
}

export function isQuoteGrounded(
  turnMap: Map<string, IntakeTurnRow>,
  turnId: string,
  quote: string
): boolean {
  const turn = turnMap.get(turnId);
  if (!turn || !quote.trim()) return false;
  return normalizeForQuoteMatch(turn.raw_text).includes(
    normalizeForQuoteMatch(quote)
  );
}

/**
 * Validate and prune any field or flag whose quote is not an exact normalized
 * substring of its cited source turn.
 */
export function enforceGrounding(
  candidate: ClinicalContextSummary,
  turns: IntakeTurnRow[],
  deterministicLevel: "Routine" | "Needs attention" | "Urgent"
): ClinicalContextSummary {
  const turnMap = new Map(turns.map((t) => [t.id, t]));
  const checkField = (f: z.infer<typeof groundedFieldSchema> | null) =>
    f && isQuoteGrounded(turnMap, f.turnId, f.evidenceQuote) ? f : null;

  const groundedFlags = candidate.flags.filter((fl) =>
    isQuoteGrounded(turnMap, fl.turnId, fl.evidenceQuote)
  );

  // Deterministic triage floor: model can NEVER lower Urgent -> Routine/Needs attention
  let finalLevel = deterministicLevel;
  if (
    deterministicLevel === "Routine" &&
    (candidate.statusLevel === "Needs attention" ||
      groundedFlags.some((f) => f.type === "needs_attention"))
  ) {
    finalLevel = "Needs attention";
  }

  return {
    ...candidate,
    chiefComplaint: checkField(candidate.chiefComplaint),
    onset: checkField(candidate.onset),
    duration: checkField(candidate.duration),
    severity: checkField(candidate.severity),
    location: checkField(candidate.location),
    associatedSymptoms: candidate.associatedSymptoms.filter((x) =>
      isQuoteGrounded(turnMap, x.turnId, x.evidenceQuote)
    ),
    pertinentNegatives: candidate.pertinentNegatives.filter((x) =>
      isQuoteGrounded(turnMap, x.turnId, x.evidenceQuote)
    ),
    medications: candidate.medications.filter((x) =>
      isQuoteGrounded(turnMap, x.turnId, x.evidenceQuote)
    ),
    allergies: candidate.allergies.filter((x) =>
      isQuoteGrounded(turnMap, x.turnId, x.evidenceQuote)
    ),
    chronicConditions: candidate.chronicConditions.filter((x) =>
      isQuoteGrounded(turnMap, x.turnId, x.evidenceQuote)
    ),
    flags: groundedFlags,
    statusLevel: finalLevel,
  };
}

export async function extractClinicalContext(params: {
  turns: IntakeTurnRow[];
  vitals?: Record<string, unknown>;
  age?: number;
  reportHighlights?: string[];
}): Promise<ClinicalContextSummary> {
  const { turns, vitals = {}, age = 35, reportHighlights = [] } = params;
  const brief = buildDoctorBrief(turns);
  const combinedText = turns.map((t) => t.raw_text).join(" ");
  const triage = evaluateTriage(combinedText, {}, vitals, age);

  const extraDyspneaRedFlag = /\bdifficulty\s+breathing\b|\btrouble\s+breathing\b/i.test(
    combinedText
  );

  const deterministicLevel: "Routine" | "Needs attention" | "Urgent" =
    triage.priority === "red_flag" || extraDyspneaRedFlag
      ? "Urgent"
      : triage.priority === "urgent" || brief.corrections.length > 0
      ? "Needs attention"
      : "Routine";

  // Build deterministic grounded baseline (always works even when LLM sidecar is offline)
  const firstTurn = turns[0];
  const concernTurn =
    turns.find((t) => t.id === brief.concernSourceTurnId) || firstTurn;

  const base: ClinicalContextSummary = {
    chiefComplaint:
      brief.statedConcern && concernTurn
        ? {
            value: brief.statedConcern,
            turnId: concernTurn.id,
            evidenceQuote: concernTurn.raw_text.slice(0, 80),
          }
        : null,
    onset:
      brief.onset && concernTurn
        ? {
            value: brief.onset,
            turnId: concernTurn.id,
            evidenceQuote: concernTurn.raw_text.slice(0, 80),
          }
        : null,
    duration: null,
    severity:
      !brief.severity.includes("Unknown") && concernTurn
        ? {
            value: brief.severity,
            turnId: concernTurn.id,
            evidenceQuote: brief.severity,
          }
        : null,
    location:
      concernTurn?.extracted_json?.laterality
        ? {
            value: concernTurn.extracted_json.laterality,
            turnId: concernTurn.id,
            evidenceQuote:
              concernTurn.extracted_json.laterality === "bilateral" &&
              /\bboth\b/i.test(concernTurn.raw_text)
                ? "both"
                : concernTurn.extracted_json.laterality,
          }
        : null,
    associatedSymptoms: [],
    pertinentNegatives: brief.deniedFindings
      .map((d) => {
        const src = turns.find((t) =>
          (t.extracted_json?.deniedFindings || []).includes(d)
        );
        return src
          ? { value: d, turnId: src.id, evidenceQuote: src.raw_text.slice(0, 60) }
          : null;
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x)),
    medications: brief.medicinesTried
      .map((m) => {
        const src = turns.find((t) =>
          t.raw_text.toLowerCase().includes(m.toLowerCase())
        );
        return src ? { value: m, turnId: src.id, evidenceQuote: m } : null;
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x)),
    allergies:
      !brief.allergiesStatus.includes("missing") &&
      turns.find((t) => t.extracted_json?.allergyMention)
        ? [
            {
              value: brief.allergiesStatus,
              turnId: turns.find((t) => t.extracted_json?.allergyMention)!.id,
              evidenceQuote: turns
                .find((t) => t.extracted_json?.allergyMention)!
                .raw_text.slice(0, 60),
            },
          ]
        : [],
    chronicConditions: [],
    reportHighlights,
    flags: [
      ...triage.reasons.map((reason) => ({
        type: "red_flag" as const,
        label: reason,
        evidenceQuote: (concernTurn?.raw_text || "").slice(0, 60),
        turnId: concernTurn?.id || "",
      })),
      ...brief.corrections.map((c) => ({
        type: "correction" as const,
        label: c.summary,
        evidenceQuote: c.rawText.slice(0, 60),
        turnId: c.turnId,
      })),
    ],
    healthStatusLine:
      deterministicLevel === "Urgent"
        ? `Urgent: ${triage.reasons[0] || brief.statedConcern || "Red-flag triage"}`
        : brief.statedConcern
        ? `${deterministicLevel}: ${brief.statedConcern}${
            brief.allergiesStatus.includes("missing") ? " • Allergy not answered" : ""
          }`
        : "Intake pending — no symptoms recorded yet",
    statusLevel: deterministicLevel,
    modelName: "deterministic-fallback",
    promptVersion: PROMPT_VERSION,
  };

  // Optional local LLM enrichment (zero egress, temperature 0, strict grounding validator)
  const llmRes = await runLocalStructuredLlm(
    "Extract only grounded clinical facts from the provided turns as JSON. Never diagnose or recommend treatment.",
    JSON.stringify({ turns: turns.map((t) => ({ id: t.id, text: t.raw_text })) })
  );

  if (llmRes.ok && llmRes.rawJson) {
    try {
      const parsed = clinicalContextSchema.safeParse({
        ...JSON.parse(llmRes.rawJson),
        modelName: llmRes.modelName,
        promptVersion: PROMPT_VERSION,
      });
      if (parsed.success) {
        return enforceGrounding(parsed.data, turns, deterministicLevel);
      }
    } catch {
      // Fall back cleanly to deterministic grounded baseline
    }
  }

  return enforceGrounding(base, turns, deterministicLevel);
}
