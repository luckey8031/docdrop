import { z } from "zod";
import { withClinicContext } from "../../../../lib/db.ts";
import {
  PATIENT_COOKIE_NAME,
  buildSetCookieHeader,
  readPatientSessionCookie,
  resolvePatientInviteToken,
  signPayload,
} from "../../../../lib/auth.ts";
import {
  VERSIONED_INTAKE_QUESTIONS_V1,
  buildDoctorBrief,
  type IntakeTurnRow,
} from "../../../../lib/intakeController.ts";
import { getTranscriptionEngineStatus } from "../../../../lib/transcription.ts";

export const dynamic = "force-dynamic";

const consentSchema = z.object({
  consentType: z.enum([
    "whatsapp_opt_in",
    "call_permission",
    "intake_collection",
    "audio_retention",
    "pharmacy_handoff",
  ]),
  granted: z.boolean(),
  language: z.string().optional(),
  purpose: z.string().optional(),
});

async function resolveActivePatientScope(req: Request) {
  const url = new URL(req.url);
  const inviteToken = url.searchParams.get("token");
  if (inviteToken) {
    const resolved = await resolvePatientInviteToken(inviteToken);
    if (!resolved) return null;
    const cookiePayload = {
      kind: "patient" as const,
      sessionId: resolved.sessionId,
      clinicId: resolved.clinicId,
      patientId: resolved.patientId,
      encounterId: resolved.encounterId,
      exp: new Date(resolved.expiresAt).getTime(),
    };
    return {
      ...cookiePayload,
      setCookie: buildSetCookieHeader(
        PATIENT_COOKIE_NAME,
        signPayload(cookiePayload),
        4 * 60 * 60
      ),
    };
  }

  const cookie = readPatientSessionCookie(req);
  if (!cookie) return null;
  return { ...cookie, setCookie: null as string | null };
}

/**
 * Strictly encounter-scoped Patient API.
 * NEVER returns clinic patient directory, other encounters, inventory, or audit logs.
 */
export async function GET(req: Request): Promise<Response> {
  const scope = await resolveActivePatientScope(req);
  if (!scope) {
    return Response.json(
      {
        ok: false,
        authenticated: false,
        error:
          "Verified patient session required. Open your clinic invite link or verify with your phone number and token.",
        transcriptionEngine: getTranscriptionEngineStatus(),
      },
      { status: 401 }
    );
  }

  const payload = await withClinicContext(scope.clinicId, async (client) => {
    const clinicRes = await client.query<{
      id: string;
      name: string;
      upi_id: string;
    }>(`SELECT id, name, upi_id FROM clinics WHERE id = $1`, [scope.clinicId]);

    const encRes = await client.query(
      `SELECT
         e.id, e.clinic_id, e.patient_id, e.department, e.token_number,
         e.triage_priority, e.status, e.chief_complaint, e.intake_confirmed,
         e.intake_json, e.vitals_json, e.prescription_json, e.lab_tests_json,
         e.pill_guide_script, e.created_at, e.finalized_at,
         p.full_name, p.age, p.gender, p.preferred_lang, p.allergies,
         p.chronic_conditions, p.regular_meds, p.vaccination_notes
       FROM encounters e
       JOIN patients p ON e.patient_id = p.id
       WHERE e.clinic_id = $1 AND e.id = $2 AND e.patient_id = $3
       LIMIT 1`,
      [scope.clinicId, scope.encounterId, scope.patientId]
    );
    const encounter = encRes.rows[0] || null;
    if (!encounter) return null;

    const turnsRes = await client.query<IntakeTurnRow>(
      `SELECT * FROM intake_turns
       WHERE clinic_id = $1 AND encounter_id = $2
       ORDER BY turn_number ASC, created_at ASC`,
      [scope.clinicId, scope.encounterId]
    );

    const reportsRes = await client.query(
      `SELECT id, file_name, mime_type, byte_size, ocr_status,
              extracted_results_json, ocr_notes, clinician_verified, uploaded_at
       FROM patient_reports
       WHERE clinic_id = $1 AND encounter_id = $2 AND patient_id = $3
       ORDER BY uploaded_at DESC`,
      [scope.clinicId, scope.encounterId, scope.patientId]
    );

    const orderRes = await client.query(
      `SELECT id, pharmacy_status, lab_status, consult_fee, pharmacy_total,
              gst_amount, grand_total, upi_uri, followup_due_at, created_at
       FROM orders_and_bills
       WHERE clinic_id = $1 AND encounter_id = $2
       LIMIT 1`,
      [scope.clinicId, scope.encounterId]
    );

    const summaryRes = await client.query(
      `SELECT id, summary_version, plain_diagnosis, advice, precautions_json,
              followup_date, red_flag_warnings, pill_guide, upi_uri,
              delivery_status, signed_by, signed_at
       FROM visit_summaries
       WHERE clinic_id = $1 AND encounter_id = $2
       ORDER BY summary_version DESC
       LIMIT 1`,
      [scope.clinicId, scope.encounterId]
    );

    const consentsRes = await client.query(
      `SELECT id, consent_type, granted, purpose, language, notice_version, recorded_at, withdrawn_at
       FROM patient_consents
       WHERE clinic_id = $1 AND patient_id = $2
       ORDER BY recorded_at DESC
       LIMIT 20`,
      [scope.clinicId, scope.patientId]
    );

    const callbacksRes = await client.query(
      `SELECT id, channel, scheduled_for, status, attempts, notes, updated_at
       FROM callback_jobs
       WHERE clinic_id = $1 AND encounter_id = $2 AND patient_id = $3
       ORDER BY created_at DESC
       LIMIT 5`,
      [scope.clinicId, scope.encounterId, scope.patientId]
    );

    // Calculate people ahead separately from immutable token_number (numeric count only — no other patient data leaked)
    const aheadRes = await client.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt
       FROM encounters
       WHERE clinic_id = $1
         AND id <> $2
         AND status IN ('queued', 'intake_confirmed', 'called', 'vitals_done')
         AND (
           (CASE triage_priority WHEN 'red_flag' THEN 0 WHEN 'urgent' THEN 1 ELSE 2 END)
             < (CASE $3::text WHEN 'red_flag' THEN 0 WHEN 'urgent' THEN 1 ELSE 2 END)
           OR (
             (CASE triage_priority WHEN 'red_flag' THEN 0 WHEN 'urgent' THEN 1 ELSE 2 END)
               = (CASE $3::text WHEN 'red_flag' THEN 0 WHEN 'urgent' THEN 1 ELSE 2 END)
             AND token_number < $4
           )
         )`,
      [
        scope.clinicId,
        scope.encounterId,
        String(encounter.triage_priority || "normal"),
        Number(encounter.token_number ?? 0),
      ]
    );
    const peopleAhead =
      encounter.status === "in_consult" || encounter.status === "completed"
        ? 0
        : Number(aheadRes.rows[0]?.cnt ?? 0);

    const turns = turnsRes.rows;
    const intakeJson = (encounter.intake_json || {}) as Record<string, unknown>;
    return {
      clinic: clinicRes.rows[0] || null,
      encounter,
      peopleAhead,
      submittedText:
        typeof intakeJson.patient_submitted_text === "string"
          ? intakeJson.patient_submitted_text
          : null,
      structuredFields: intakeJson.structured_fields ?? null,
      turns,
      brief: buildDoctorBrief(turns),
      reports: reportsRes.rows,
      order: orderRes.rows[0] || null,
      visitSummary: summaryRes.rows[0] || null,
      consents: consentsRes.rows,
      callbacks: callbacksRes.rows,
      questions: VERSIONED_INTAKE_QUESTIONS_V1,
      transcriptionEngine: getTranscriptionEngineStatus(),
    };
  });

  if (!payload) {
    return Response.json(
      { ok: false, authenticated: false, error: "Encounter not found for this session." },
      { status: 404 }
    );
  }

  const headers = new Headers({ "Content-Type": "application/json" });
  if (scope.setCookie) {
    headers.set("Set-Cookie", scope.setCookie);
  }

  return new Response(
    JSON.stringify({ ok: true, authenticated: true, ...payload }),
    { status: 200, headers }
  );
}

/**
 * Record explicit patient consent or withdrawal (opt-out cancels pending callbacks).
 */
export async function POST(req: Request): Promise<Response> {
  const scope = await resolveActivePatientScope(req);
  if (!scope) {
    return Response.json(
      { ok: false, error: "Verified patient session required." },
      { status: 401 }
    );
  }

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return Response.json({ ok: false, error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = consentSchema.safeParse(raw);
  if (!parsed.success) {
    return Response.json(
      { ok: false, error: parsed.error.issues[0]?.message || "Invalid consent payload" },
      { status: 400 }
    );
  }

  const { consentType, granted, language, purpose } = parsed.data;

  const result = await withClinicContext(scope.clinicId, async (client) => {
    const insertRes = await client.query(
      `INSERT INTO patient_consents (
         clinic_id, patient_id, encounter_id, consent_type, granted, purpose, language, withdrawn_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING *`,
      [
        scope.clinicId,
        scope.patientId,
        scope.encounterId,
        consentType,
        granted,
        purpose || `Patient ${granted ? "granted" : "withdrew"} ${consentType}`,
        language || "en-IN",
        granted ? null : new Date().toISOString(),
      ]
    );

    // If patient withdraws call_permission or whatsapp_opt_in, cancel scheduled outbound jobs immediately
    let cancelledJobs = 0;
    if (!granted && (consentType === "call_permission" || consentType === "whatsapp_opt_in")) {
      const channel = consentType === "call_permission" ? "phone_call" : "whatsapp";
      const cancelRes = await client.query(
        `UPDATE callback_jobs
         SET status = 'cancelled', notes = 'Cancelled automatically after patient opt-out', updated_at = NOW()
         WHERE clinic_id = $1 AND encounter_id = $2 AND channel = $3
           AND status IN ('scheduled', 'dialing')`,
        [scope.clinicId, scope.encounterId, channel]
      );
      cancelledJobs = cancelRes.rowCount ?? 0;
    }

    return { consent: insertRes.rows[0], cancelledJobs };
  });

  return Response.json({ ok: true, ...result });
}
