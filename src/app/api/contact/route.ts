import { z } from "zod";
import {
  listContactSubmissions,
  saveContactSubmission,
} from "../../../lib/clinicStore.ts";
import { checkRateLimit } from "../../../lib/security.ts";

export const dynamic = "force-dynamic";

const contactSchema = z.object({
  name: z.string().trim().min(2, "Please enter your full name.").max(120),
  email: z.string().trim().email("Please enter a valid email address.").max(160),
  phone: z.string().trim().max(30).optional().default(""),
  subject: z.string().trim().min(2, "Please enter a subject.").max(160),
  message: z.string().trim().min(5, "Please enter a message (at least 5 characters).").max(3000),
});

export async function GET(): Promise<Response> {
  return Response.json({ ok: true, contacts: listContactSubmissions(50) });
}

export async function POST(req: Request): Promise<Response> {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  const rl = checkRateLimit(`contact:${ip}`, 10, 60_000);
  if (!rl.allowed) {
    return Response.json(
      { ok: false, error: "Too many contact submissions. Please wait a moment." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
    );
  }

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return Response.json({ ok: false, error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = contactSchema.safeParse(raw);
  if (!parsed.success) {
    return Response.json(
      { ok: false, error: parsed.error.issues[0]?.message || "Invalid contact form input." },
      { status: 400 }
    );
  }

  const saved = saveContactSubmission(parsed.data);
  return Response.json({ ok: true, id: saved.id, submission: saved }, { status: 201 });
}
