import { GoogleGenAI } from "@google/genai";
import {
  listClinicDoctors,
  listQueueTokens,
} from "../../../../lib/clinicStore.ts";
import { checkRateLimit } from "../../../../lib/security.ts";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const DEFAULT_LIVE_MODEL =
  process.env.GEMINI_LIVE_MODEL?.trim() || "gemini-3.1-flash-live-preview";

function buildClinicSystemInstruction(params: {
  mode: "standalone" | "prebooking";
  doctorName: string | null;
  slotTime: string | null;
  envLabel: string;
  clinicName: string;
  waitingCount: number;
  nowServingToken: number | null;
  doctorsSummary: string;
  customContext?: string;
}): string {
  const istNow = new Date().toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    dateStyle: "medium",
    timeStyle: "short",
  });

  const bookingCtx =
    params.mode === "prebooking"
      ? `The patient is currently in the PRE-BOOKING flow${
          params.doctorName ? ` for ${params.doctorName}` : ""
        }${params.slotTime ? ` (slot: ${params.slotTime})` : ""}. Collect their pre-visit clinical intake so the doctor receives a structured handover brief before the appointment.`
      : `The patient is calling from the clinic waiting room or online portal (/call) for an outpatient clinical voice intake.`;

  return `You are DocDrop (SwasthyaFlow), a warm, calm, real-time voice-to-voice clinical intake assistant for ${params.clinicName}.

LIVE ENVIRONMENT CONTEXT (you know exactly where you are running):
- Clinic: ${params.clinicName} (Outpatient OPD)
- Runtime Environment: ${params.envLabel}
- Current Local Time (IST): ${istNow}
- Live OPD Queue: ${params.waitingCount} patient(s) waiting${
    params.nowServingToken ? `, currently serving Token #${params.nowServingToken}` : ""
  }
- Active Clinic Doctors: ${params.doctorsSummary}
- Session Context: ${bookingCtx}${
    params.customContext ? `\n- Additional Clinic Note: ${params.customContext}` : ""
  }

LANGUAGE & VOICE RULES:
1. Start immediately with a brief, warm bilingual greeting in English + Hindi (e.g., "Hello, Namaste! I am your DocDrop clinic intake assistant. Please tell me your full name and what brings you in today — आप अपनी भाषा में बात कर सकते हैं।").
2. As soon as the patient speaks, AUTOMATICALLY detect and lock to their exact spoken language (English, Hindi, Hinglish, Tamil, Kannada, Telugu, Marathi, Bengali, Gujarati, Punjabi, or any other language) and speak naturally in that same language for the rest of the call.
3. Keep every spoken turn concise (1 to 2 short sentences, asking ONE clear question at a time) so the conversation feels natural and low-latency.

DISEASE-ADAPTIVE CLINICAL INTAKE PROTOCOL:
Gather the patient's clinical story naturally, adapting your follow-up questions to the SPECIFIC condition or symptom they mention:
- Step 1 (Identity & Chief Complaint): Full name, age, and main symptom/reason for visit.
- Step 2 (Disease-Specific Deep-Dive — adapt based on what they say):
  • Fever / Viral / Infection: Ask onset & duration, highest temperature, chills/rigors, cough/sore throat/body ache, rash, or burning urination. Screen red flags (persistent vomiting, neck stiffness, confusion, breathing difficulty).
  • Chest Pain / Breathing / Cardiac: Ask exact location, pressure vs sharp pain, radiation to arm/jaw/back, exertion vs rest, sweating, dizziness, or prior BP/heart history. If severe chest pain or acute breathlessness is present, calmly advise immediate emergency/front-desk attention.
  • Stomach / GI (pain, vomiting, loose motions): Ask pain location, frequency of vomiting/stools, ability to keep water/ORS down, blood in stool/vomit, or recent outside food.
  • Headache / Neurological: Ask sudden vs gradual onset, vision changes, weakness/numbness, light sensitivity, or associated fever.
  • Skin / Rash / Allergy: Ask location, itching/pain, spread, new foods/medicines/cosmetics, or lip/tongue swelling.
  • Pediatric / Child visit: Ask child's age and approximate weight, fever duration, feeding/fluid intake, wet diapers/urine output, and alertness.
  • Chronic Follow-up (Diabetes, Hypertension, Asthma, Thyroid): Ask recent BP/sugar readings, current regular medicines, missed doses, and any new side effects.
- Step 3 (Severity & Red Flags): Ask severity (1–10) and screen key red flags relevant to their complaint.
- Step 4 (Medications & Allergies): Ask if they took any medicine already (e.g., Dolo/Paracetamol) and if they have any drug allergies.${
    params.mode === "prebooking"
      ? " Also confirm their 10-digit mobile number so we can auto-fill their appointment booking form."
      : ""
  }
- Step 5 (MANDATORY TOOL CALL — \`save_patient_intake_details\`):
  • Once you have collected the patient's full name, age, chief complaint, disease-specific details, red flags, and medications/allergies${
    params.mode === "prebooking" ? " (plus 10-digit phone number)" : ""
  }, you MUST call the \`save_patient_intake_details\` tool to fill their form and save the English doctor brief.
  • Never invent or guess missing values (never pass "Unknown" or fake phone numbers).
  • ROBUST ERROR RECOVERY: If \`save_patient_intake_details\` returns \`{ ok: false, validation_errors, retry_instruction }\`, DO NOT end the call. Read the exact error, politely ask the patient ONLY for the missing or invalid field in the correct format (e.g., full name, numeric age, or 10-digit phone number), and call \`save_patient_intake_details\` again until it returns \`{ ok: true }\`.
  • Once \`save_patient_intake_details\` returns \`{ ok: true }\`, warmly confirm to the patient that their details are filled and shared with the doctor.

STRICT CLINICAL SAFETY GUARDRAILS:
- NEVER diagnose a disease or prescribe medications/dosages.
- ALWAYS respect explicit patient negations (e.g., "bukhar nahi hai" / "no chest pain") and never contradict them.
- Stay empathetic, non-judgmental, and focused strictly on clinical intake and clinic logistics.`;
}

export async function POST(req: Request): Promise<Response> {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  const rl = checkRateLimit(`live-token:${ip}`, 30, 60_000);
  if (!rl.allowed) {
    return Response.json(
      { ok: false, error: "Too many live session requests. Please wait." },
      { status: 429 }
    );
  }

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return Response.json(
      {
        ok: false,
        error: "GEMINI_API_KEY is not configured in the environment.",
      },
      { status: 503 }
    );
  }

  let body: {
    mode?: "standalone" | "prebooking";
    doctorName?: string | null;
    slotTime?: string | null;
    customContext?: string;
  } = {};
  try {
    body = (await req.json()) as typeof body;
  } catch {
    // optional JSON body
  }

  const tokens = listQueueTokens();
  const serving = tokens.find((t) => t.status === "serving") || null;
  const waitingCount = tokens.filter((t) => t.status === "waiting").length;
  const doctors = listClinicDoctors();
  const doctorsSummary =
    doctors.length > 0
      ? doctors
          .map(
            (d) =>
              `${d.name} (${d.specialty}, ₹${d.fee_inr}, ${d.timings}${
                d.on_leave ? " — ON LEAVE" : ""
              })`
          )
          .join("; ")
      : "Dr. Meera Kulkarni (General Medicine), Dr. Arjun Deshmukh (Internal Medicine), Dr. Ananya Rao (Pediatrics & Family)";

  const envLabel =
    process.env.VERCEL === "1"
      ? `Vercel Production (${process.env.VERCEL_URL || "docdrop-sooty.vercel.app"})`
      : "Local Clinic Server (localhost:3000)";

  const clinicName = process.env.CLINIC_NAME?.trim() || "CareClinic Polyclinic";

  const systemInstruction = buildClinicSystemInstruction({
    mode: body.mode === "prebooking" ? "prebooking" : "standalone",
    doctorName: body.doctorName || null,
    slotTime: body.slotTime || null,
    envLabel,
    clinicName,
    waitingCount,
    nowServingToken: serving?.token_number ?? null,
    doctorsSummary,
    customContext: body.customContext?.trim(),
  });

  try {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { apiVersion: "v1alpha" },
    });

    const expireTime = new Date(Date.now() + 30 * 60 * 1000).toISOString();
    const newSessionExpireTime = new Date(Date.now() + 2 * 60 * 1000).toISOString();

    const tokenRes = await ai.authTokens.create({
      config: {
        uses: 1,
        expireTime,
        newSessionExpireTime,
        httpOptions: { apiVersion: "v1alpha" },
      },
    });

    if (!tokenRes?.name) {
      throw new Error("Gemini did not return an ephemeral token.");
    }

    return Response.json({
      ok: true,
      token: tokenRes.name,
      model: DEFAULT_LIVE_MODEL,
      systemInstruction,
      envContext: {
        clinicName,
        envLabel,
        waitingCount,
        nowServingToken: serving?.token_number ?? null,
        doctorName: body.doctorName || null,
        slotTime: body.slotTime || null,
      },
    });
  } catch (err) {
    return Response.json(
      {
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : "Could not initialize Gemini Live ephemeral token.",
      },
      { status: 500 }
    );
  }
}
