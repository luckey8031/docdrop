import { z } from "zod";
import { withClinicContext } from "../../../../lib/db.ts";
import { readPatientSessionCookie, readStaffSession } from "../../../../lib/auth.ts";
import { appendAuditChain } from "../../../../lib/engines.ts";
import {
  VERSIONED_INTAKE_QUESTIONS_V1,
  buildDoctorBrief,
  extractTurnDetails,
  type IntakeTurnRow,
} from "../../../../lib/intakeController.ts";

export const dynamic = "force-dynamic";

const turnSchema = z.object({
  questionKey: z.enum([
    "main_concern",
    "onset",
    "course",
    "associated_symptoms",
    "actions_taken",
    "background",
    "earlier_records",
  ]),
  rawText: z.string().trim().min(1, "Silence or an empty answer cannot confirm symptoms."),
  transcriptLang: z.string().max(32).optional(),
  responseLang: z.string().max(32).optional(),
  engineStatus: z
    .enum([
      "manual_text",
      "local_wispr",
      "synthetic_fixture",
      "unavailable_fallback",
      "failed",
    ])
    .optional(),
  supersedesTurnId: z.string().uuid().optional(),
  /** Optional staff takeover (requires staff session) */
  encounterId: z.string().uuid().optional(),
});

export async function POST(req: Request): Promise<Response> {
  const patientSession = readPatientSessionCookie(req);
  const staffSession = readStaffSession(req);

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return Response.json({ ok: false, error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = turnSchema.safeParse(raw);
  if (!parsed.success) {
    return Response.json(
      { ok: false, error: parsed.error.issues[0]?.message || "Invalid intake turn" },
      { status: 400 }
    );
  }

  const body = parsed.data;
  let clinicId: string;
  let encounterId: string;
  let actorRole: string;

  if (patientSession) {
    clinicId = patientSession.clinicId;
    encounterId = patientSession.encounterId;
    actorRole = "patient";
  } else if (staffSession && body.encounterId) {
    clinicId = staffSession.clinicId;
    encounterId = body.encounterId;
    actorRole = staffSession.role;
  } else {
    return Response.json(
      { ok: false, error: "Verified patient or staff session required." },
      { status: 401 }
    );
  }

  const questionDef =
    VERSIONED_INTAKE_QUESTIONS_V1.find((q) => q.key === body.questionKey) ||
    VERSIONED_INTAKE_QUESTIONS_V1[0];

  const extracted = extractTurnDetails(body.rawText, body.questionKey);

  const result = await withClinicContext(clinicId, async (client) => {
    const countRes = await client.query<{ next_turn: number }>(
      `SELECT COALESCE(MAX(turn_number), 0)::int + 1 AS next_turn
       FROM intake_turns
       WHERE clinic_id = $1 AND encounter_id = $2`,
      [clinicId, encounterId]
    );
    const nextTurn = countRes.rows[0]?.next_turn ?? 1;

    const inserted = await client.query<IntakeTurnRow>(
      `INSERT INTO intake_turns (
         clinic_id, encounter_id, turn_number, question_key, question_text,
         raw_text, transcript_lang, response_lang, engine_status,
         extracted_json, supersedes_turn_id, corrected_by_role, urgent_flag
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11, $12, $13)
       RETURNING *`,
      [
        clinicId,
        encounterId,
        nextTurn,
        body.questionKey,
        questionDef.prompt,
        body.rawText,
        body.transcriptLang || "en-IN",
        body.responseLang || "en-IN",
        body.engineStatus || "manual_text",
        JSON.stringify(extracted),
        body.supersedesTurnId || null,
        actorRole,
        extracted.urgentFlag,
      ]
    );

    const allTurnsRes = await client.query<IntakeTurnRow>(
      `SELECT * FROM intake_turns
       WHERE clinic_id = $1 AND encounter_id = $2
       ORDER BY turn_number ASC, created_at ASC`,
      [clinicId, encounterId]
    );
    const brief = buildDoctorBrief(allTurnsRes.rows);

    // Sync non-diagnostic summary to encounter; escalate priority if urgent
    if (extracted.urgentFlag) {
      await client.query(
        `UPDATE encounters
         SET triage_priority = 'red_flag',
             triage_reasons = $3::jsonb,
             intake_json = COALESCE(intake_json, '{}'::jsonb) || $4::jsonb
         WHERE clinic_id = $1 AND id = $2`,
        [
          clinicId,
          encounterId,
          JSON.stringify(extracted.urgentReasons),
          JSON.stringify({
            summary: brief.statedConcern || body.rawText,
            turnCount: allTurnsRes.rows.length,
            urgentEscalated: true,
          }),
        ]
      );
    } else {
      await client.query(
        `UPDATE encounters
         SET intake_json = COALESCE(intake_json, '{}'::jsonb) || $3::jsonb
         WHERE clinic_id = $1 AND id = $2`,
        [
          clinicId,
          encounterId,
          JSON.stringify({
            summary: brief.statedConcern || body.rawText,
            turnCount: allTurnsRes.rows.length,
          }),
        ]
      );
    }

    await appendAuditChain(
      client,
      clinicId,
      actorRole,
      body.supersedesTurnId ? "INTAKE_TURN_CORRECTED" : "INTAKE_TURN_RECORDED",
      encounterId,
      {
        turnId: inserted.rows[0].id,
        questionKey: body.questionKey,
        urgentFlag: extracted.urgentFlag,
        engineStatus: body.engineStatus || "manual_text",
      }
    );

    return {
      turn: inserted.rows[0],
      turns: allTurnsRes.rows,
      brief,
    };
  });

  return Response.json({ ok: true, ...result }, { status: 201 });
}
