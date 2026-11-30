import { z } from "zod";
import { resolveClinicId, withClinicContext } from "../../../../lib/db.ts";
import {
  PATIENT_COOKIE_NAME,
  STAFF_COOKIE_NAME,
  buildClearCookieHeader,
  buildSetCookieHeader,
  readPatientSessionCookie,
  readStaffSession,
  resolvePatientInviteToken,
  signPayload,
  type StaffRole,
  type StaffSession,
} from "../../../../lib/auth.ts";

export const dynamic = "force-dynamic";

const authBodySchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("staff"),
    clinicId: z.string().optional(),
    email: z.string().email().optional(),
    role: z.enum(["receptionist", "nurse", "doctor", "pharmacist", "admin"]).optional(),
    pin: z.string().optional(),
  }),
  z.object({
    mode: z.literal("patient_invite"),
    token: z.string().min(12),
  }),
  z.object({
    mode: z.literal("patient_verify"),
    clinicId: z.string().optional(),
    phone: z.string().min(7),
    tokenNumber: z.number().int().positive(),
  }),
]);

export async function GET(req: Request): Promise<Response> {
  const staff = readStaffSession(req);
  const patient = readPatientSessionCookie(req);
  return Response.json({
    ok: true,
    staff,
    patient,
  });
}

export async function POST(req: Request): Promise<Response> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return Response.json({ ok: false, error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = authBodySchema.safeParse(raw);
  if (!parsed.success) {
    return Response.json(
      { ok: false, error: parsed.error.issues[0]?.message || "Invalid auth request" },
      { status: 400 }
    );
  }

  const body = parsed.data;

  if (body.mode === "staff") {
    let clinicId: string;
    try {
      clinicId = resolveClinicId(body.clinicId);
    } catch {
      return Response.json({ ok: false, error: "Invalid clinicId" }, { status: 400 });
    }

    const member = await withClinicContext(clinicId, async (client) => {
      if (body.email) {
        const res = await client.query<{
          id: string;
          clinic_id: string;
          email: string;
          full_name: string;
          role: StaffRole;
          pin_code: string;
        }>(
          `SELECT id, clinic_id, email, full_name, role, pin_code
           FROM staff_memberships
           WHERE clinic_id = $1 AND LOWER(email) = LOWER($2) AND active = TRUE
           LIMIT 1`,
          [clinicId, body.email]
        );
        return res.rows[0] || null;
      }
      if (body.role) {
        const res = await client.query<{
          id: string;
          clinic_id: string;
          email: string;
          full_name: string;
          role: StaffRole;
          pin_code: string;
        }>(
          `SELECT id, clinic_id, email, full_name, role, pin_code
           FROM staff_memberships
           WHERE clinic_id = $1 AND role = $2 AND active = TRUE
           LIMIT 1`,
          [clinicId, body.role]
        );
        return res.rows[0] || null;
      }
      return null;
    });

    if (!member) {
      return Response.json(
        { ok: false, error: "Staff membership not found for this clinic." },
        { status: 401 }
      );
    }

    if (body.pin && body.pin !== member.pin_code) {
      return Response.json(
        { ok: false, error: "Invalid staff PIN." },
        { status: 401 }
      );
    }

    const session: StaffSession = {
      kind: "staff",
      staffId: member.id,
      clinicId: member.clinic_id,
      email: member.email,
      fullName: member.full_name,
      role: member.role,
      exp: Date.now() + 12 * 60 * 60 * 1000,
    };

    const signed = signPayload(session);
    return new Response(JSON.stringify({ ok: true, staff: session }), {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "Set-Cookie": buildSetCookieHeader(STAFF_COOKIE_NAME, signed),
      },
    });
  }

  if (body.mode === "patient_invite") {
    const resolved = await resolvePatientInviteToken(body.token);
    if (!resolved) {
      return Response.json(
        { ok: false, error: "Invite link is invalid or expired. Ask reception for a new link." },
        { status: 401 }
      );
    }

    const cookiePayload = {
      kind: "patient" as const,
      sessionId: resolved.sessionId,
      clinicId: resolved.clinicId,
      patientId: resolved.patientId,
      encounterId: resolved.encounterId,
      exp: new Date(resolved.expiresAt).getTime(),
    };
    const signed = signPayload(cookiePayload);

    return new Response(JSON.stringify({ ok: true, patient: cookiePayload }), {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "Set-Cookie": buildSetCookieHeader(PATIENT_COOKIE_NAME, signed, 4 * 60 * 60),
      },
    });
  }

  // patient_verify: phone + clinic-assigned token number (encounter-scoped, never exposes clinic directory)
  let clinicId: string;
  try {
    clinicId = resolveClinicId(body.clinicId);
  } catch {
    return Response.json({ ok: false, error: "Invalid clinicId" }, { status: 400 });
  }
  const cleanPhone = body.phone.replace(/\D/g, "").slice(-10);

  const match = await withClinicContext(clinicId, async (client) => {
    const res = await client.query<{
      encounter_id: string;
      patient_id: string;
    }>(
      `SELECT e.id AS encounter_id, p.id AS patient_id
       FROM encounters e
       JOIN patients p ON e.patient_id = p.id
       WHERE e.clinic_id = $1
         AND RIGHT(REGEXP_REPLACE(p.phone, '\\D', '', 'g'), 10) = $2
         AND e.token_number = $3
       ORDER BY e.created_at DESC
       LIMIT 1`,
      [clinicId, cleanPhone, body.tokenNumber]
    );
    return res.rows[0] || null;
  });

  if (!match) {
    return Response.json(
      { ok: false, error: "No matching visit found for that phone number and token." },
      { status: 401 }
    );
  }

  const cookiePayload = {
    kind: "patient" as const,
    sessionId: `verify-${match.encounter_id}`,
    clinicId,
    patientId: match.patient_id,
    encounterId: match.encounter_id,
    exp: Date.now() + 4 * 60 * 60 * 1000,
  };
  const signed = signPayload(cookiePayload);

  return new Response(JSON.stringify({ ok: true, patient: cookiePayload }), {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      "Set-Cookie": buildSetCookieHeader(PATIENT_COOKIE_NAME, signed, 4 * 60 * 60),
    },
  });
}

export async function DELETE(): Promise<Response> {
  const headers = new Headers({ "Content-Type": "application/json" });
  headers.append("Set-Cookie", buildClearCookieHeader(STAFF_COOKIE_NAME));
  headers.append("Set-Cookie", buildClearCookieHeader(PATIENT_COOKIE_NAME));
  return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
}
