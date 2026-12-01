import crypto from "node:crypto";
import { z } from "zod";
import { resolveClinicId, withClinicContext } from "../../../lib/db.ts";
import { appendAuditChain } from "../../../lib/engines.ts";
import { hashRawToken } from "../../../lib/auth.ts";
import { upsertUnifiedSummary, patchUnifiedSummary } from "../../../lib/clinicStore.ts";

export const dynamic = "force-dynamic";

const bookingActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("create_booking"),
    clinicId: z.string().optional(),
    slotId: z.string().uuid(),
    patientName: z.string().trim().min(1),
    phone: z.string().trim().min(7),
    age: z.number().int().min(0).max(120).default(35),
    gender: z.string().default("Female"),
    language: z.string().default("hi-IN"),
    intakeMode: z
      .enum(["qr_now", "auto_call_after_registration", "prebooked_call"])
      .default("prebooked_call"),
    callPermission: z.boolean().default(true),
    whatsappOptIn: z.boolean().default(true),
    notes: z.string().max(600).optional(),
    callSummaryId: z.string().max(128).optional(),
    doctorBrief: z.string().max(2000).optional(),
    detectedLanguage: z.string().max(64).optional(),
    chiefComplaint: z.string().max(400).optional(),
    redFlags: z.array(z.string().max(160)).max(10).optional(),
  }),
  z.object({
    action: z.literal("mark_arrived"),
    clinicId: z.string().optional(),
    bookingId: z.string().uuid(),
  }),
  z.object({
    action: z.literal("update_status"),
    clinicId: z.string().optional(),
    bookingId: z.string().uuid(),
    status: z.enum(["booked", "intake_done", "arrived", "in_consult", "done", "no_show", "cancelled"]),
  }),
]);

function getServerlessDefaultSlots() {
  const base = new Date();
  base.setMinutes(0, 0, 0);
  const mk = (id: string, doctor_name: string, addHours: number) => {
    const start = new Date(base.getTime() + addHours * 3600_000);
    const end = new Date(start.getTime() + 30 * 60_000);
    return {
      id,
      doctor_name,
      slot_start: start.toISOString(),
      slot_end: end.toISOString(),
      capacity: 6,
      booked_count: 1,
    };
  };
  return [
    mk("11111111-1111-4111-8111-111111111101", "Dr. Meera Kulkarni (General Medicine)", 1),
    mk("11111111-1111-4111-8111-111111111102", "Dr. Arjun Deshmukh (Internal Medicine)", 2),
    mk("11111111-1111-4111-8111-111111111103", "Dr. Ananya Rao (Pediatrics & Family)", 3),
  ];
}

export async function GET(req: Request): Promise<Response> {
  const url = new URL(req.url);
  let clinicId: string;
  try {
    clinicId = resolveClinicId(url.searchParams.get("clinicId"));
  } catch {
    return Response.json({ ok: false, error: "Invalid clinicId" }, { status: 400 });
  }

  try {
    const data = await withClinicContext(clinicId, async (client) => {
      const slotsRes = await client.query(
        `SELECT
           s.*,
           COUNT(b.id) FILTER (WHERE b.status NOT IN ('cancelled', 'no_show'))::int AS booked_count
         FROM appointment_slots s
         LEFT JOIN bookings b ON b.slot_id = s.id AND b.clinic_id = s.clinic_id
         WHERE s.clinic_id = $1
         GROUP BY s.id
         ORDER BY s.slot_start ASC`,
        [clinicId]
      );

      const bookingsRes = await client.query(
        `SELECT
           b.*,
           p.full_name AS patient_name,
           p.phone AS patient_phone,
           p.preferred_lang,
           s.doctor_name,
           s.slot_start,
           s.slot_end,
           e.token_number
         FROM bookings b
         JOIN patients p ON b.patient_id = p.id
         JOIN appointment_slots s ON b.slot_id = s.id
         LEFT JOIN encounters e ON b.encounter_id = e.id
         WHERE b.clinic_id = $1
         ORDER BY s.slot_start ASC, b.created_at DESC`,
        [clinicId]
      );

      return { slots: slotsRes.rows, bookings: bookingsRes.rows };
    });

    return Response.json({ ok: true, ...data });
  } catch {
    // Serverless fallback when local Docker PostgreSQL is not attached
    return Response.json({
      ok: true,
      slots: getServerlessDefaultSlots(),
      bookings: [],
      mode: "serverless",
    });
  }
}

export async function POST(req: Request): Promise<Response> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return Response.json({ ok: false, error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = bookingActionSchema.safeParse(raw);
  if (!parsed.success) {
    return Response.json(
      { ok: false, error: parsed.error.issues[0]?.message || "Invalid booking payload" },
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

  if (body.action === "create_booking") {
    const cleanPhone = body.phone.replace(/\D/g, "").slice(-10);
    const rawToken = crypto.randomBytes(18).toString("base64url");
    const tokenHash = hashRawToken(rawToken);

    try {
      const out = await withClinicContext(clinicId, async (client) => {
      const slotRes = await client.query<{
        id: string;
        slot_start: string;
        capacity: number;
      }>(
        `SELECT id, slot_start, capacity FROM appointment_slots
         WHERE clinic_id = $1 AND id = $2
         LIMIT 1`,
        [clinicId, body.slotId]
      );
      const slot = slotRes.rows[0];
      if (!slot) return { status: 404, error: "Appointment slot not found." };

      // Upsert patient by (clinic_id, phone)
      const patRes = await client.query<{ id: string }>(
        `INSERT INTO patients (clinic_id, phone, full_name, age, gender, preferred_lang)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (clinic_id, phone)
         DO UPDATE SET full_name = EXCLUDED.full_name, preferred_lang = EXCLUDED.preferred_lang
         RETURNING id`,
        [clinicId, cleanPhone, body.patientName, body.age, body.gender, body.language]
      );
      const patientId = patRes.rows[0].id;

      // Record explicit consents
      await client.query(
        `INSERT INTO patient_consents (clinic_id, patient_id, consent_type, granted, purpose, language)
         VALUES
           ($1, $2, 'call_permission', $3, 'Pre-booked automated intake call', $5),
           ($1, $2, 'whatsapp_opt_in', $4, 'Booking confirmation & reminder', $5)`,
        [clinicId, patientId, body.callPermission, body.whatsappOptIn, body.language]
      );

      let linkedEncounterId: string | null = null;
      const hasVoiceSummary = Boolean(body.callSummaryId || body.doctorBrief);

      if (hasVoiceSummary) {
        const tokRes = await client.query<{ next_tok: number }>(
          `SELECT COALESCE(MAX(token_number), 0) + 1 AS next_tok
           FROM encounters
           WHERE clinic_id = $1 AND created_at::date = CURRENT_DATE`,
          [clinicId]
        );
        const tokenNumber = Number(tokRes.rows[0]?.next_tok ?? 1);
        const redFlags = body.redFlags ?? [];
        const triagePriority = redFlags.length > 0 ? "red_flag" : "normal";

        const encRes = await client.query<{ id: string }>(
          `INSERT INTO encounters (
             clinic_id, patient_id, department, token_number, channel,
             triage_priority, triage_reasons, status, chief_complaint,
             intake_json, intake_confirmed, intake_mode, slot_time
           ) VALUES (
             $1, $2, 'General Medicine', $3, 'qr_web',
             $4, $5::jsonb, 'intake_confirmed', $6,
             $7::jsonb, TRUE, 'prebooked_call', $8
           )
           RETURNING id`,
          [
            clinicId,
            patientId,
            tokenNumber,
            triagePriority,
            JSON.stringify(redFlags),
            body.chiefComplaint?.trim() || "Pre-booked consultation",
            JSON.stringify({
              call_summary_id: body.callSummaryId || null,
              detected_language: body.detectedLanguage || body.language,
              doctor_brief: body.doctorBrief || null,
              red_flags: redFlags,
            }),
            slot.slot_start,
          ]
        );
        linkedEncounterId = encRes.rows[0].id;
      }

      const bookingRes = await client.query(
        `INSERT INTO bookings (
           clinic_id, patient_id, slot_id, encounter_id, intake_mode, status, booking_token_hash, notes
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING *`,
        [
          clinicId,
          patientId,
          slot.id,
          linkedEncounterId,
          body.intakeMode,
          hasVoiceSummary ? "intake_done" : "booked",
          tokenHash,
          body.notes ||
            (body.doctorBrief
              ? `Voice brief (${body.detectedLanguage || body.language}): ${body.doctorBrief.slice(0, 320)}`
              : "Booked via SwasthyaFlow"),
        ]
      );
      const booking = bookingRes.rows[0];

      if (body.callSummaryId) {
        patchUnifiedSummary(body.callSummaryId, { booking_id: booking.id });
      }

      await appendAuditChain(
        client,
        clinicId,
        "receptionist",
        "BOOKING_CREATED",
        booking.id,
        { slotId: slot.id, intakeMode: body.intakeMode }
      );

      return {
        status: 201,
        booking,
        selfBookPath: `/book?token=${encodeURIComponent(rawToken)}`,
      };
      });

      if ("error" in out) {
        return Response.json({ ok: false, error: out.error }, { status: out.status });
      }
      return Response.json({ ok: true, ...out }, { status: 201 });
    } catch {
      // Serverless fallback when PostgreSQL is not attached on Vercel
      const bookingId = crypto.randomUUID();
      if (body.callSummaryId) {
        patchUnifiedSummary(body.callSummaryId, {
          booking_id: bookingId,
        });
      } else {
        upsertUnifiedSummary({
          id: bookingId,
          call_summary_id: bookingId,
          booking_id: bookingId,
          patient_name: body.patientName,
          patient_age: body.age,
          detected_language: body.language,
          locked_language_label: body.detectedLanguage || "English",
          tts_voice: "en-IN-NeerjaNeural",
          chief_complaint: body.chiefComplaint || body.notes || "Pre-booked outpatient visit",
          history_of_present_illness: body.notes || "Pre-booked appointment via DocDrop.",
          symptoms: body.chiefComplaint ? [body.chiefComplaint] : [],
          red_flags: Boolean(body.redFlags && body.redFlags.length > 0),
          red_flag_details: body.redFlags || [],
          medications_and_allergies: "Pending clinic verification.",
          doctor_brief:
            body.doctorBrief ||
            `Pre-booked appointment for ${body.patientName} (${cleanPhone}). ${body.chiefComplaint || ""}`.trim(),
          transcript: [],
          status: "pending",
          created_at: new Date().toISOString(),
        });
      }
      return Response.json(
        {
          ok: true,
          booking: {
            id: bookingId,
            slot_id: body.slotId,
            patient_name: body.patientName,
            phone: cleanPhone,
            status: "booked",
          },
          selfBookPath: `/book?token=${encodeURIComponent(rawToken)}`,
          mode: "serverless",
        },
        { status: 201 }
      );
    }
  }

  if (body.action === "mark_arrived") {
    const out = await withClinicContext(clinicId, async (client) => {
      const bRes = await client.query<{
        id: string;
        patient_id: string;
        slot_id: string;
        encounter_id: string | null;
        intake_mode: string;
        notes: string;
        slot_start: string;
      }>(
        `SELECT b.*, s.slot_start
         FROM bookings b
         JOIN appointment_slots s ON b.slot_id = s.id
         WHERE b.clinic_id = $1 AND b.id = $2
         FOR UPDATE`,
        [clinicId, body.bookingId]
      );
      const b = bRes.rows[0];
      if (!b) return { status: 404, error: "Booking not found." };

      let encounterId = b.encounter_id;
      let tokenNumber = 0;

      if (!encounterId) {
        const tokRes = await client.query<{ next_tok: number }>(
          `SELECT COALESCE(MAX(token_number), 100)::int + 1 AS next_tok
           FROM encounters WHERE clinic_id = $1`,
          [clinicId]
        );
        tokenNumber = tokRes.rows[0]?.next_tok ?? 101;

        const encRes = await client.query<{ id: string }>(
          `INSERT INTO encounters (
             clinic_id, patient_id, token_number, channel, intake_mode,
             slot_time, triage_priority, status, chief_complaint
           ) VALUES ($1, $2, $3, 'qr_web', $4, $5, 'normal', 'queued', $6)
           RETURNING id`,
          [
            clinicId,
            b.patient_id,
            tokenNumber,
            b.intake_mode,
            b.slot_start,
            b.notes || "Pre-booked consultation",
          ]
        );
        encounterId = encRes.rows[0].id;
      }

      const updRes = await client.query(
        `UPDATE bookings
         SET status = 'arrived', encounter_id = $3, updated_at = NOW()
         WHERE clinic_id = $1 AND id = $2
         RETURNING *`,
        [clinicId, b.id, encounterId]
      );

      await appendAuditChain(
        client,
        clinicId,
        "receptionist",
        "BOOKING_ARRIVED",
        b.id,
        { encounterId, tokenNumber }
      );

      return { status: 200, booking: updRes.rows[0], encounterId, tokenNumber };
    });

    if ("error" in out) {
      return Response.json({ ok: false, error: out.error }, { status: out.status });
    }
    return Response.json({ ok: true, ...out });
  }

  // update_status
  const updated = await withClinicContext(clinicId, async (client) => {
    const res = await client.query(
      `UPDATE bookings
       SET status = $3, updated_at = NOW()
       WHERE clinic_id = $1 AND id = $2
       RETURNING *`,
      [clinicId, body.bookingId, body.status]
    );
    if (res.rows[0] && body.status === "cancelled" && res.rows[0].encounter_id) {
      await client.query(
        `UPDATE callback_jobs
         SET status = 'cancelled', notes = 'Cancelled with booking', updated_at = NOW()
         WHERE clinic_id = $1 AND encounter_id = $2 AND status IN ('scheduled', 'dialing')`,
        [clinicId, res.rows[0].encounter_id]
      );
    }
    return res.rows[0] || null;
  });

  if (!updated) {
    return Response.json({ ok: false, error: "Booking not found." }, { status: 404 });
  }
  return Response.json({ ok: true, booking: updated });
}
