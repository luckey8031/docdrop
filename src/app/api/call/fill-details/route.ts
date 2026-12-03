import crypto from "node:crypto";
import { z } from "zod";
import { upsertUnifiedSummary } from "../../../../lib/clinicStore.ts";
import { checkRateLimit } from "../../../../lib/security.ts";

export const dynamic = "force-dynamic";

const fillDetailsSchema = z.object({
  mode: z.enum(["standalone", "prebooking"]).default("standalone"),
  patient_name: z
    .string()
    .trim()
    .min(2, "Full name is required (at least 2 characters).")
    .max(120)
    .refine(
      (v) => !/^(unknown|n\/a|none|patient|walk-in|anonymous)$/i.test(v),
      "Please ask the patient for their real full name."
    ),
  age: z
    .union([z.number(), z.string()])
    .transform((v) => Number(v))
    .refine(
      (n) => Number.isFinite(n) && n >= 0 && n <= 120,
      "Age must be a valid number between 0 and 120."
    ),
  gender: z.string().trim().max(24).optional().default(""),
  phone: z.string().trim().max(24).optional().default(""),
  chief_complaint: z
    .string()
    .trim()
    .min(3, "Chief complaint (main symptom) is required.")
    .max(400),
  symptoms: z.array(z.string().trim().min(1)).max(20).optional().default([]),
  red_flags: z.array(z.string().trim().min(1)).max(10).optional().default([]),
  medications_and_allergies: z
    .string()
    .trim()
    .max(500)
    .optional()
    .default("None reported"),
  detected_language: z.string().trim().max(40).optional().default("English"),
  doctor_brief: z.string().trim().max(1200).optional().default(""),
  turns: z
    .array(
      z.object({
        turn: z.number(),
        speaker: z.enum(["assistant", "patient"]),
        text: z.string(),
        timestamp: z.string(),
      })
    )
    .optional()
    .default([]),
});

export async function POST(req: Request): Promise<Response> {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  const rl = checkRateLimit(`call-fill-details:${ip}`, 60, 60_000);
  if (!rl.allowed) {
    return Response.json(
      {
        ok: false,
        validation_errors: ["Rate limit reached. Please retry in a few seconds."],
      },
      { status: 429 }
    );
  }

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return Response.json(
      {
        ok: false,
        validation_errors: ["Invalid JSON payload sent to save_patient_intake_details."],
        retry_instruction:
          "Please call save_patient_intake_details again with valid JSON fields.",
      },
      { status: 400 }
    );
  }

  const parsed = fillDetailsSchema.safeParse(raw);
  if (!parsed.success) {
    const errors = parsed.error.issues.map(
      (i) => `${i.path.join(".") || "field"}: ${i.message}`
    );
    return Response.json(
      {
        ok: false,
        validation_errors: errors,
        retry_instruction: `Ask the patient politely for the missing or invalid detail(s): ${errors.join("; ")}. Then call save_patient_intake_details again.`,
      },
      { status: 422 }
    );
  }

  const d = parsed.data;
  const phoneDigits = d.phone.replace(/\D/g, "");
  // Validate phone format if provided OR if required in prebooking mode
  if (d.mode === "prebooking" && phoneDigits.length < 10) {
    return Response.json(
      {
        ok: false,
        validation_errors: [
          `phone: A valid 10-digit mobile number is required for pre-booking (received "${d.phone || "empty"}").`,
        ],
        retry_instruction:
          "Politely ask the patient for their 10-digit mobile number so we can complete their appointment form, then call save_patient_intake_details again.",
      },
      { status: 422 }
    );
  }
  if (phoneDigits.length > 0 && phoneDigits.length < 10) {
    return Response.json(
      {
        ok: false,
        validation_errors: [
          `phone: Mobile number looks incomplete (${phoneDigits.length} digits). It must be 10 digits.`,
        ],
        retry_instruction:
          "Politely ask the patient to repeat their full 10-digit mobile number, then call save_patient_intake_details again.",
      },
      { status: 422 }
    );
  }

  const cleanPhone = phoneDigits.length >= 10 ? phoneDigits.slice(-10) : "";
  const id = crypto.randomUUID();
  const brief =
    d.doctor_brief ||
    `[${d.detected_language} Gemini Live Call -> English Handover] Patient: ${d.patient_name} (${d.age}y${
      d.gender ? ` ${d.gender}` : ""
    }). Chief Complaint: ${d.chief_complaint}. ${
      d.red_flags.length > 0
        ? `URGENT RED FLAGS: ${d.red_flags.join("; ")}.`
        : "No red flags reported."
    } Meds/Allergies: ${d.medications_and_allergies}.`;

  const saved = upsertUnifiedSummary({
    id,
    call_summary_id: id,
    booking_id: null,
    patient_name: d.patient_name,
    patient_age: Math.round(d.age),
    detected_language: d.detected_language.toLowerCase().slice(0, 12),
    locked_language_label: d.detected_language,
    tts_voice: "gemini-3.1-flash-live-preview",
    chief_complaint: d.chief_complaint,
    history_of_present_illness: brief,
    symptoms: d.symptoms.length > 0 ? d.symptoms : [d.chief_complaint],
    red_flags: d.red_flags.length > 0,
    red_flag_details: d.red_flags,
    medications_and_allergies: d.medications_and_allergies,
    doctor_brief: brief,
    transcript: d.turns,
    status: "pending",
    created_at: new Date().toISOString(),
  });

  return Response.json({
    ok: true,
    message:
      "Patient details validated, form auto-filled in UI, and clinical handover saved for the doctor. You may now confirm to the patient and conclude warmly.",
    filled_details: {
      patient_name: d.patient_name,
      age: Math.round(d.age),
      gender: d.gender || null,
      phone: cleanPhone || null,
      chief_complaint: d.chief_complaint,
      symptoms: d.symptoms,
      red_flags: d.red_flags,
      medications_and_allergies: d.medications_and_allergies,
      detected_language: d.detected_language,
    },
    summary: saved,
  });
}
