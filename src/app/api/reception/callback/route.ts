import { z } from "zod";
import { resolveClinicId, withClinicContext } from "../../../../lib/db.ts";
import { createEncounterPatientInvite } from "../../../../lib/auth.ts";
import { appendAuditChain } from "../../../../lib/engines.ts";

export const dynamic = "force-dynamic";

const scheduleOrInviteSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("create_invite"),
    clinicId: z.string().optional(),
    patientId: z.string().uuid(),
    encounterId: z.string().uuid(),
  }),
  z.object({
    action: z.literal("schedule_callback"),
    clinicId: z.string().optional(),
    patientId: z.string().uuid(),
    encounterId: z.string().uuid(),
    channel: z.enum(["phone_call", "whatsapp"]).default("phone_call"),
    scheduledFor: z.string().optional(),
    notes: z.string().max(400).optional(),
  }),
  z.object({
    action: z.literal("update_status"),
    clinicId: z.string().optional(),
    jobId: z.string().uuid(),
    status: z.enum([
      "scheduled",
      "dialing",
      "answered",
      "consented",
      "in_progress",
      "completed",
      "partial",
      "declined",
      "failed",
      "handed_off",
      "cancelled",
    ]),
    notes: z.string().max(400).optional(),
  }),
  z.object({
    action: z.literal("update_queue_status"),
    clinicId: z.string().optional(),
    encounterId: z.string().uuid(),
    status: z.enum([
      "queued",
      "intake_confirmed",
      "called",
      "vitals_done",
      "in_consult",
      "completed",
    ]),
    actorRole: z.enum(["receptionist", "doctor", "nurse"]).optional(),
  }),
]);

export async function GET(req: Request): Promise<Response> {
  const url = new URL(req.url);
  let clinicId: string;
  try {
    clinicId = resolveClinicId(url.searchParams.get("clinicId"));
  } catch {
    return Response.json({ ok: false, error: "Invalid clinicId" }, { status: 400 });
  }

  const data = await withClinicContext(clinicId, async (client) => {
    const queueRes = await client.query(
      `SELECT
         e.id, e.clinic_id, e.patient_id, e.token_number, e.department,
         e.channel, e.triage_priority, e.status, e.chief_complaint,
         e.intake_confirmed, e.created_at, e.slot_time, e.intake_json,
         p.full_name, p.phone, p.age, p.gender, p.preferred_lang
       FROM encounters e
       JOIN patients p ON e.patient_id = p.id
       WHERE e.clinic_id = $1 AND e.status <> 'completed'
       ORDER BY
         CASE e.triage_priority WHEN 'red_flag' THEN 0 WHEN 'urgent' THEN 1 ELSE 2 END ASC,
         e.token_number ASC`,
      [clinicId]
    );

    const jobsRes = await client.query(
      `SELECT
         c.*,
         p.full_name AS patient_name,
         p.phone AS patient_phone,
         e.token_number
       FROM callback_jobs c
       JOIN patients p ON c.patient_id = p.id
       JOIN encounters e ON c.encounter_id = e.id
       WHERE c.clinic_id = $1
       ORDER BY c.updated_at DESC
       LIMIT 40`,
      [clinicId]
    );

    return { queue: queueRes.rows, callbackJobs: jobsRes.rows };
  });

  return Response.json({ ok: true, ...data });
}

export async function POST(req: Request): Promise<Response> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return Response.json({ ok: false, error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = scheduleOrInviteSchema.safeParse(raw);
  if (!parsed.success) {
    return Response.json(
      { ok: false, error: parsed.error.issues[0]?.message || "Invalid request" },
      { status: 400 }
    );
  }

  const body = parsed.data;
  let clinicId: string;
  try {
    clinicId = resolveClinicId(body.clinicId);
  } catch {
    return Response.json({ ok: false, error: "Invalid clinicId" }, { status: 400 });
  }

  if (body.action === "create_invite") {
    const invite = await createEncounterPatientInvite(
      clinicId,
      body.patientId,
      body.encounterId
    );
    const invitePath = `/patient?token=${encodeURIComponent(invite.rawToken)}`;
    return Response.json(
      {
        ok: true,
        invitePath,
        token: invite.rawToken,
        expiresAt: invite.expiresAt,
      },
      { status: 201 }
    );
  }

  if (body.action === "schedule_callback") {
    const job = await withClinicContext(clinicId, async (client) => {
      const res = await client.query(
        `INSERT INTO callback_jobs (
           clinic_id, encounter_id, patient_id, channel, scheduled_for, status, notes
         ) VALUES ($1, $2, $3, $4, COALESCE($5::timestamptz, NOW()), 'scheduled', $6)
         RETURNING *`,
        [
          clinicId,
          body.encounterId,
          body.patientId,
          body.channel,
          body.scheduledFor || null,
          body.notes || "Scheduled by reception desk",
        ]
      );

      await appendAuditChain(
        client,
        clinicId,
        "receptionist",
        "CALLBACK_SCHEDULED",
        body.encounterId,
        { jobId: res.rows[0].id, channel: body.channel }
      );

      return res.rows[0];
    });

    return Response.json({ ok: true, job }, { status: 201 });
  }

  if (body.action === "update_queue_status") {
    const out = await withClinicContext(clinicId, async (client) => {
      const curRes = await client.query<{
        id: string;
        token_number: number;
        status: string;
      }>(
        `SELECT id, token_number, status
         FROM encounters
         WHERE clinic_id = $1 AND id = $2
         LIMIT 1`,
        [clinicId, body.encounterId]
      );
      const cur = curRes.rows[0];
      if (!cur) return { error: "Visit not found.", status: 404 };
      if (cur.status === "completed" && body.status !== "completed") {
        return { encounter: cur, status: 200 };
      }

      const updRes = await client.query(
        `UPDATE encounters
         SET status = $3,
             finalized_at = CASE WHEN $3 = 'completed' THEN COALESCE(finalized_at, NOW()) ELSE finalized_at END
         WHERE clinic_id = $1 AND id = $2
         RETURNING id, token_number, status, triage_priority, intake_confirmed`,
        [clinicId, body.encounterId, body.status]
      );

      await appendAuditChain(
        client,
        clinicId,
        body.actorRole || "receptionist",
        "QUEUE_STATUS_UPDATED",
        body.encounterId,
        {
          tokenNumber: Number(cur.token_number),
          fromStatus: cur.status,
          toStatus: body.status,
        }
      );

      return { encounter: updRes.rows[0], status: 200 };
    });

    if ("error" in out) {
      return Response.json(
        { ok: false, error: out.error },
        { status: out.status }
      );
    }
    return Response.json({ ok: true, encounter: out.encounter });
  }

  // update_status: real lifecycle transition (late events cannot reopen a completed call)
  const updated = await withClinicContext(clinicId, async (client) => {
    const existingRes = await client.query<{ status: string; encounter_id: string }>(
      `SELECT status, encounter_id FROM callback_jobs
       WHERE clinic_id = $1 AND id = $2
       FOR UPDATE`,
      [clinicId, body.jobId]
    );
    const existing = existingRes.rows[0];
    if (!existing) return { error: "Callback job not found", status: 404 };
    if (existing.status === "completed" && body.status !== "completed") {
      return {
        error: "Completed call cannot be reopened by a late event.",
        status: 409,
      };
    }

    const res = await client.query(
      `UPDATE callback_jobs
       SET status = $3,
           attempts = CASE WHEN $3 = 'dialing' THEN attempts + 1 ELSE attempts END,
           notes = COALESCE(NULLIF($4, ''), notes),
           updated_at = NOW()
       WHERE clinic_id = $1 AND id = $2
       RETURNING *`,
      [clinicId, body.jobId, body.status, body.notes || ""]
    );

    await appendAuditChain(
      client,
      clinicId,
      "receptionist",
      "CALLBACK_STATUS_UPDATED",
      existing.encounter_id,
      { jobId: body.jobId, nextStatus: body.status }
    );

    return { job: res.rows[0], status: 200 };
  });

  if ("error" in updated) {
    return Response.json(
      { ok: false, error: updated.error },
      { status: updated.status }
    );
  }

  return Response.json({ ok: true, job: updated.job });
}
