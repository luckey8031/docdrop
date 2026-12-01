import { z } from "zod";
import {
  advanceQueueNext,
  deleteClinicDoctor,
  issueQueueToken,
  listClinicDoctors,
  listQueueTokens,
  listWhatsAppLogs,
  updateQueueTokenStatus,
  upsertClinicDoctor,
} from "../../../../lib/clinicStore.ts";
import { checkRateLimit } from "../../../../lib/security.ts";

export const dynamic = "force-dynamic";

const queueActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("issue"),
    patient_name: z.string().trim().min(1).max(120),
    phone: z.string().trim().min(7).max(20),
    doctor_name: z.string().trim().max(120).optional(),
    source: z.enum(["online", "walk_in"]).default("walk_in"),
    notes: z.string().max(400).optional(),
  }),
  z.object({
    action: z.literal("next"),
  }),
  z.object({
    action: z.literal("status"),
    id: z.string().min(1),
    status: z.enum(["waiting", "serving", "completed", "no_show"]).optional(),
    follow_up_date: z.string().max(40).nullable().optional(),
  }),
  z.object({
    action: z.literal("upsert_doctor"),
    id: z.string().optional(),
    name: z.string().trim().min(1).max(120),
    specialty: z.string().trim().max(120).default("General Medicine"),
    fee_inr: z.number().min(0).max(50000).default(500),
    timings: z.string().trim().max(120).default("10:00 AM - 7:00 PM"),
    daily_token_limit: z.number().int().min(1).max(500).default(40),
    on_leave: z.boolean().default(false),
  }),
  z.object({
    action: z.literal("delete_doctor"),
    id: z.string().min(1),
  }),
]);

export async function GET(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const tokenParam = url.searchParams.get("token");
  const tokenNum = tokenParam ? Number(tokenParam) : null;

  const tokens = listQueueTokens();
  const serving = tokens.find((t) => t.status === "serving") || null;
  const waiting = tokens.filter((t) => t.status === "waiting");
  const completed = tokens.filter((t) => t.status === "completed");
  const noShows = tokens.filter((t) => t.status === "no_show");

  let your_token: {
    token_number: number;
    patient_name: string;
    doctor_name: string;
    status: string;
    ahead: number;
    estimated_wait_min: number;
    is_near: boolean;
    follow_up_date: string | null;
  } | null = null;

  if (tokenNum && Number.isFinite(tokenNum)) {
    const found = tokens.find((t) => t.token_number === tokenNum);
    if (found) {
      const idxInWaiting = waiting.findIndex((t) => t.id === found.id);
      const ahead =
        found.status === "waiting"
          ? idxInWaiting + (serving ? 1 : 0)
          : 0;
      your_token = {
        token_number: found.token_number,
        patient_name: found.patient_name,
        doctor_name: found.doctor_name,
        status: found.status,
        ahead,
        estimated_wait_min: ahead * 5,
        is_near: found.status === "waiting" && ahead <= 3,
        follow_up_date: found.follow_up_date,
      };
    }
  }

  return Response.json({
    ok: true,
    now_serving: serving,
    stats: {
      total_today: tokens.length,
      waiting: waiting.length,
      completed: completed.length,
      no_shows: noShows.length,
    },
    tokens,
    your_token,
    doctors: listClinicDoctors(),
    whatsapp_logs: listWhatsAppLogs(40),
  });
}

export async function POST(req: Request): Promise<Response> {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  const rl = checkRateLimit(`queue-live:${ip}`, 90, 60_000);
  if (!rl.allowed) {
    return Response.json(
      { ok: false, error: "Too many queue requests. Please wait." },
      { status: 429 }
    );
  }

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return Response.json({ ok: false, error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = queueActionSchema.safeParse(raw);
  if (!parsed.success) {
    return Response.json(
      { ok: false, error: parsed.error.issues[0]?.message || "Invalid payload" },
      { status: 400 }
    );
  }

  const origin = new URL(req.url).origin;
  const body = parsed.data;

  if (body.action === "issue") {
    const { token, wa_log } = issueQueueToken({
      patient_name: body.patient_name,
      phone: body.phone,
      doctor_name: body.doctor_name || "Duty Doctor",
      source: body.source,
      notes: body.notes,
      siteUrl: origin,
    });
    return Response.json({ ok: true, token, wa_log }, { status: 201 });
  }

  if (body.action === "next") {
    const res = advanceQueueNext(origin);
    return Response.json({ ok: true, ...res });
  }

  if (body.action === "status") {
    const res = updateQueueTokenStatus(body.id, {
      status: body.status,
      follow_up_date: body.follow_up_date,
    });
    if (!res.token) {
      return Response.json({ ok: false, error: "Token not found." }, { status: 404 });
    }
    return Response.json({ ok: true, ...res });
  }

  if (body.action === "upsert_doctor") {
    const doctor = upsertClinicDoctor({
      id: body.id,
      name: body.name,
      specialty: body.specialty,
      fee_inr: body.fee_inr,
      timings: body.timings,
      daily_token_limit: body.daily_token_limit,
      on_leave: body.on_leave,
    });
    return Response.json({ ok: true, doctor });
  }

  const deleted = deleteClinicDoctor(body.id);
  return Response.json({ ok: true, deleted });
}
