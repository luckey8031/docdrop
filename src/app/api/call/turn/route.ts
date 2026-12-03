import crypto from "node:crypto";
import { upsertUnifiedSummary } from "../../../../lib/clinicStore.ts";
import { checkRateLimit } from "../../../../lib/security.ts";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const OPENING_GREETING =
  "Hello! Namaste. I am your clinic intake assistant. Please tell me your full name and what brings you in today — आप अपनी भाषा में बात कर सकते हैं।";

const LANG_PROFILES: Record<string, { code: string; label: string; voice: string; bcp47: string }> = {
  en: { code: "en", label: "English", voice: "en-IN-NeerjaNeural", bcp47: "en-IN" },
  hi: { code: "hi", label: "Hindi", voice: "hi-IN-SwaraNeural", bcp47: "hi-IN" },
  hinglish: { code: "hinglish", label: "Hinglish", voice: "hi-IN-SwaraNeural", bcp47: "hi-IN" },
  kn: { code: "kn", label: "Kannada", voice: "kn-IN-SapnaNeural", bcp47: "kn-IN" },
  ta: { code: "ta", label: "Tamil", voice: "ta-IN-PallaviNeural", bcp47: "ta-IN" },
  te: { code: "te", label: "Telugu", voice: "te-IN-ShrutiNeural", bcp47: "te-IN" },
  mr: { code: "mr", label: "Marathi", voice: "mr-IN-AarohiNeural", bcp47: "mr-IN" },
  bn: { code: "bn", label: "Bengali", voice: "bn-IN-TanishaaNeural", bcp47: "bn-IN" },
  gu: { code: "gu", label: "Gujarati", voice: "gu-IN-DhwaniNeural", bcp47: "gu-IN" },
  ml: { code: "ml", label: "Malayalam", voice: "ml-IN-SobhanaNeural", bcp47: "ml-IN" },
  pa: { code: "pa", label: "Punjabi", voice: "pa-IN-GurpreetNeural", bcp47: "pa-IN" },
  ur: { code: "ur", label: "Urdu", voice: "ur-IN-GulNeural", bcp47: "ur-IN" },
};

const ROMAN_HINDI_RE =
  /\b(?:mera|meri|mere|naam|hai|hain|mujhe|kal\s+se|subah\s+se|din\s+se|bukhar|bukhaar|dard|khansi|gale|pet|ulti|nahi|nahin|dawai|goli|saal|umar|tez|seene|saans|takleef)\b/i;

const SCRIPTS: Record<string, string[]> = {
  hi: [
    "धन्यवाद। यह तकलीफ कब से शुरू हुई, और क्या यह अचानक शुरू हुई या धीरे-धीरे बढ़ी?",
    "1 से 10 के बीच आपकी तकलीफ कितनी तेज़ है? क्या साथ में सीने में दर्द, सांस फूलना, या चक्कर जैसी कोई दिक्कत है?",
    "क्या आप अभी कोई दवाई ले रहे हैं, या किसी दवाई से आपको कोई एलर्जी है?",
    "बहुत धन्यवाद। मैंने आपकी सारी जानकारी रिकॉर्ड कर ली है और इसे सीधे डॉक्टर के साथ शेयर कर दिया जाएगा।",
  ],
  hinglish: [
    "Thank you. Yeh takleef kab se shuru hui hai, aur kya yeh achanak shuru hui ya dheere-dheere badhi?",
    "1 se 10 ke beech aapki takleef kitni tez hai? Kya saath mein seene mein dard, saans phoolna, ya chakkar jaisi koi dikkat hai?",
    "Kya aap abhi koi dawai le rahe hain, ya kisi dawai se aapko koi allergy hai?",
    "Bahut dhanyavaad. Maine aapki saari jaankari note kar li hai aur yeh seedhe doctor ko bhej di jayegi.",
  ],
  kn: [
    "ಧನ್ಯವಾದಗಳು. ಈ ತೊಂದರೆ ಯಾವಾಗ ಪ್ರಾರಂಭವಾಯಿತು, ಇದ್ದಕ್ಕಿದ್ದಂತೆ ಬಂತೇ ಅಥವಾ ನಿಧಾನವಾಗಿ ಹೆಚ್ಚಾಯಿತೇ?",
    "1 ರಿಂದ 10 ರಲ್ಲಿ ತೊಂದರೆ ಎಷ್ಟಿದೆ? ಎದೆ ನೋವು, ಉಸಿರಾಟದ ತೊಂದರೆ ಅಥವಾ ತಲೆಸುತ್ತು ಇದೆಯೇ?",
    "ನೀವು ಈಗ ಯಾವುದಾದರೂ ಔಷಧಿ ತೆಗೆದುಕೊಳ್ಳುತ್ತಿದ್ದೀರಾ ಅಥವಾ ಯಾವುದೇ ಅಲರ್ಜಿ ಇದೆಯೇ?",
    "ಧನ್ಯವಾದಗಳು. ನಿಮ್ಮ ವಿವರಗಳನ್ನು ದಾಖಲಿಸಲಾಗಿದೆ ಮತ್ತು ನೇರವಾಗಿ ವೈದ್ಯರಿಗೆ ಕಳುಹಿಸಲಾಗುತ್ತದೆ.",
  ],
  ta: [
    "நன்றி. இந்த பிரச்சனை எப்போது தொடங்கியது? திடீரென வந்ததா அல்லது மெதுவாக அதிகரித்ததா?",
    "1 முதல் 10 வரை இதன் தீவிரம் எவ்வளவு? நெஞ்சு வலி, மூச்சுத் திணறல் அல்லது தலைச்சுற்றல் உள்ளதா?",
    "நீங்கள் தற்போது ஏதேனும் மருந்து எடுத்துக்கொள்கிறீர்களா அல்லது மருந்து அலர்ஜி உள்ளதா?",
    "நன்றி. உங்கள் விவரங்கள் பதிவு செய்யப்பட்டு நேரடியாக மருத்துவருக்கு அனுப்பப்படும்.",
  ],
  en: [
    "Thank you. When did this start, and did it come on suddenly or gradually?",
    "On a scale of 1 to 10, how severe is it? Are you having any chest pain, trouble breathing, dizziness, or severe bleeding?",
    "Are you currently taking any medications, or do you have any drug allergies or past medical conditions?",
    "Thank you. Your intake summary is ready and will be shared directly with your doctor ahead of your visit.",
  ],
};

interface TurnItem {
  turn: number;
  speaker: "assistant" | "patient";
  text: string;
  timestamp: string;
}

interface CallState {
  session_id: string;
  turnCount: number;
  lockedCode: string | null;
  lockedLabel: string;
  ttsVoice: string;
  bcp47: string;
  turns: TurnItem[];
}

function resolveLang(rawLang: string | null | undefined, text: string) {
  const raw = String(rawLang || "").trim().toLowerCase().split(/[-_]/)[0];
  if (/[\u0900-\u097F]/.test(text)) return LANG_PROFILES.hi;
  if (/[\u0C80-\u0CFF]/.test(text)) return LANG_PROFILES.kn;
  if (/[\u0B80-\u0BFF]/.test(text)) return LANG_PROFILES.ta;
  if (/[\u0C00-\u0C7F]/.test(text)) return LANG_PROFILES.te;
  if ((raw === "en" || !raw || raw === "auto") && ROMAN_HINDI_RE.test(text)) {
    return LANG_PROFILES.hinglish;
  }
  if (LANG_PROFILES[raw]) return LANG_PROFILES[raw];
  return {
    code: raw && raw !== "auto" ? raw : "en",
    label: raw && raw !== "auto" ? raw.toUpperCase() : "English",
    voice: "en-IN-NeerjaNeural",
    bcp47: raw && raw !== "auto" ? `${raw}-IN` : "en-IN",
  };
}

function extractPatientNameFromTranscript(patientText: string): string {
  const patterns = [
    /(?:मेरा\s+(?:पूरा\s+)?नाम|mera\s+(?:poora\s+|pura\s+)?naam|my\s+(?:full\s+)?name\s+is|full\s+name\s*(?:is|:)?|i\s+am|i'm|this\s+is)\s+([\p{L}\p{M}]+(?:\s+[\p{L}\p{M}]+){0,2})/iu,
  ];
  const stop = new Set([
    "hai",
    "hain",
    "and",
    "aur",
    "from",
    "age",
    "umar",
    "years",
    "saal",
    "है",
    "और",
    "उम्र",
    "साल",
    "मुझे",
    "mujhe",
    "having",
    "feeling",
  ]);
  for (const re of patterns) {
    const m = patientText.match(re);
    if (m) {
      const words = m[1]
        .trim()
        .split(/\s+/)
        .filter((w) => !stop.has(w.toLowerCase()));
      if (words.length > 0) return words.slice(0, 3).join(" ");
    }
  }
  return "Walk-in Voice Patient";
}

function buildEnglishSummary(state: CallState) {
  const patientText = state.turns
    .filter((t) => t.speaker === "patient")
    .map((t) => t.text)
    .join(". ");

  const patientName = extractPatientNameFromTranscript(patientText);
  const ageMatch = patientText.match(
    /(?:age|umar|उम्र)?\s*(\d{1,3})\s*(?:years?|yrs?|saal|साल)/iu
  );
  const patientAge = ageMatch ? Number(ageMatch[1]) : null;

  const symptoms: string[] = [];
  if (/fever|bukhar|बुखार/i.test(patientText) && !/no\s+fever|bukhar\s+nahi|बुखार\s+नहीं/i.test(patientText)) {
    symptoms.push("fever");
  }
  if (/sore\s+throat|throat\s+pain|gale\s+mein\s+dard|गले\s+में\s+दर्द/i.test(patientText)) {
    symptoms.push("sore throat");
  }
  if (/cough|khansi|खांसी/i.test(patientText)) symptoms.push("cough");
  if (/headache|sir\s+dard|सिर\s*दर्द/i.test(patientText)) symptoms.push("headache");
  if (/stomach|pet\s+dard|पेट\s+दर्द/i.test(patientText)) symptoms.push("abdominal pain");
  if (/body\s+ache|badan\s+dard|बदन\s+दर्द/i.test(patientText)) symptoms.push("body ache");

  const redFlags: string[] = [];
  if (/chest\s+pain|seene\s+mein\s+dard|सीने\s+में\s+दर्द/i.test(patientText) && !/no\s+chest\s+pain|nahi|नहीं/i.test(patientText)) {
    redFlags.push("Chest pain reported");
  }
  if (/shortness\s+of\s+breath|breathless|saans\s+phool|सांस\s+फूल/i.test(patientText) && !/no\s+breath|nahi|नहीं/i.test(patientText)) {
    redFlags.push("Shortness of breath reported");
  }
  if (/dizzy|dizziness|chakkar|चक्कर/i.test(patientText) && !/no\s+dizz|nahi|नहीं/i.test(patientText)) {
    redFlags.push("Dizziness reported");
  }

  const chiefComplaint =
    symptoms.length > 0
      ? symptoms.join(", ")
      : patientText.slice(0, 120) || "General outpatient consultation";

  const doctorBrief = `[${state.lockedLabel} Voice Call -> English Handover] Patient: ${patientName}${
    patientAge ? ` (${patientAge}y)` : ""
  }. Chief Complaint: ${chiefComplaint}. ${
    redFlags.length > 0 ? `URGENT RED FLAGS: ${redFlags.join("; ")}.` : "No red flags reported."
  }`;

  const id = crypto.randomUUID();
  return upsertUnifiedSummary({
    id,
    call_summary_id: id,
    booking_id: null,
    patient_name: patientName,
    patient_age: patientAge,
    detected_language: state.lockedCode || "en",
    locked_language_label: state.lockedLabel || "English",
    tts_voice: state.ttsVoice || "en-IN-NeerjaNeural",
    chief_complaint: chiefComplaint,
    history_of_present_illness: `Patient reported (${state.lockedLabel}): ${patientText || chiefComplaint}`,
    symptoms,
    red_flags: redFlags.length > 0,
    red_flag_details: redFlags,
    medications_and_allergies: "Reviewed during AI voice intake (see transcript).",
    doctor_brief: doctorBrief,
    transcript: state.turns,
    status: "pending",
    created_at: new Date().toISOString(),
  });
}

async function transcribeViaGemini(audioBytes: Buffer, mimeType: string) {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) return null;
  const models = [
    process.env.GEMINI_STT_MODEL?.trim(),
    "gemini-flash-lite-latest",
    "gemini-flash-latest",
    "gemini-3.1-flash-lite",
    "gemini-3-flash-preview",
  ].filter((m): m is string => Boolean(m));

  const body = JSON.stringify({
    contents: [
      {
        parts: [
          {
            text: 'Transcribe this patient voice intake audio accurately in the exact original spoken language (Hindi, Hinglish, English, Tamil, Kannada, etc.). Do not translate. Return strict JSON only: {"text":"...","language":"iso_code"}',
          },
          {
            inline_data: {
              mime_type: mimeType,
              data: audioBytes.toString("base64"),
            },
          },
        ],
      },
    ],
  });

  for (const model of models) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body,
        }
      );
      if (!res.ok) continue;
      const json = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const out = json?.candidates?.[0]?.content?.parts?.[0]?.text || "";
      const m = out.match(/\{[\s\S]*\}/);
      const parsed = m
        ? (JSON.parse(m[0]) as { text?: string; language?: string })
        : { text: out.trim(), language: "auto" };
      if ((parsed.text || "").trim()) {
        return {
          text: String(parsed.text).trim(),
          language: String(parsed.language || "auto").trim(),
        };
      }
    } catch {
      // try next model
    }
  }
  return null;
}

export async function POST(req: Request): Promise<Response> {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  const rl = checkRateLimit(`call-turn:${ip}`, 60, 60_000);
  if (!rl.allowed) {
    return Response.json(
      { ok: false, error: "Too many call requests. Please wait." },
      { status: 429 }
    );
  }

  try {
    const contentType = req.headers.get("content-type") || "";
    let action = "turn_text";
    let state: CallState | null = null;
    let patientText = "";
    let detectedLang: string | null = null;

    if (contentType.includes("multipart/form-data")) {
      const fd = await req.formData();
      action = String(fd.get("action") || "turn_audio");
      const stateRaw = String(fd.get("state") || "");
      if (stateRaw) state = JSON.parse(stateRaw) as CallState;
      const audio = fd.get("audio");
      if (audio instanceof File && audio.size > 0) {
        const bytes = Buffer.from(await audio.arrayBuffer());
        const mime = (audio.type || "audio/webm").split(";")[0];
        const stt = await transcribeViaGemini(bytes, mime);
        if (!stt || !stt.text) {
          return Response.json(
            { ok: false, error: "Could not recognize speech. Please speak clearly or type below." },
            { status: 422 }
          );
        }
        patientText = stt.text;
        detectedLang = stt.language;
      }
    } else {
      const body = (await req.json()) as {
        action?: string;
        state?: CallState;
        text?: string;
        detected_language?: string;
        turns?: TurnItem[];
      };
      action = body.action || "turn_text";
      state = body.state || null;
      patientText = String(body.text || "").trim();
      detectedLang = body.detected_language || null;

      if (action === "save_live_summary" && Array.isArray(body.turns)) {
        const patientConcat = body.turns
          .filter((t) => t.speaker === "patient")
          .map((t) => t.text)
          .join(" ");
        const prof = resolveLang(detectedLang, patientConcat);
        const liveState: CallState = {
          session_id: crypto.randomUUID(),
          turnCount: body.turns.filter((t) => t.speaker === "patient").length,
          lockedCode: prof.code,
          lockedLabel: prof.label,
          ttsVoice: prof.voice,
          bcp47: prof.bcp47,
          turns: body.turns,
        };
        const summary = buildEnglishSummary(liveState);
        return Response.json({ ok: true, completed: true, summary });
      }
    }

    if (action === "start" || !state) {
      const sessionId = crypto.randomUUID();
      const initTurn: TurnItem = {
        turn: 0,
        speaker: "assistant",
        text: OPENING_GREETING,
        timestamp: new Date().toISOString(),
      };
      const nextState: CallState = {
        session_id: sessionId,
        turnCount: 0,
        lockedCode: null,
        lockedLabel: "English",
        ttsVoice: "en-IN-NeerjaNeural",
        bcp47: "en-IN",
        turns: [initTurn],
      };
      return Response.json({
        ok: true,
        state: nextState,
        ai_reply: {
          turn: 0,
          text: OPENING_GREETING,
          tts_voice: nextState.ttsVoice,
          bcp47: nextState.bcp47,
          locked_language: null,
          locked_language_label: null,
          completed: false,
        },
      });
    }

    if (action === "end_call") {
      const summary = buildEnglishSummary(state);
      return Response.json({ ok: true, state, completed: true, summary });
    }

    if (!patientText) {
      return Response.json(
        { ok: false, error: "Empty utterance." },
        { status: 400 }
      );
    }

    state.turnCount += 1;
    if (!state.lockedCode) {
      const prof = resolveLang(detectedLang, patientText);
      state.lockedCode = prof.code;
      state.lockedLabel = prof.label;
      state.ttsVoice = prof.voice;
      state.bcp47 = prof.bcp47;
    }

    const patientTurn: TurnItem = {
      turn: state.turnCount,
      speaker: "patient",
      text: patientText,
      timestamp: new Date().toISOString(),
    };
    state.turns.push(patientTurn);

    const script = SCRIPTS[state.lockedCode || "en"] || SCRIPTS.en;
    const idx = Math.min(state.turnCount - 1, script.length - 1);
    const replyText = script[idx];
    const completed = state.turnCount >= script.length;

    const assistantTurn: TurnItem = {
      turn: state.turnCount,
      speaker: "assistant",
      text: replyText,
      timestamp: new Date().toISOString(),
    };
    state.turns.push(assistantTurn);

    const summary = completed ? buildEnglishSummary(state) : null;

    return Response.json({
      ok: true,
      state,
      patient_transcript: {
        turn: state.turnCount,
        text: patientText,
        detected_language: state.lockedCode,
        locked_language_label: state.lockedLabel,
        tts_voice: state.ttsVoice,
      },
      ai_reply: {
        turn: state.turnCount,
        text: replyText,
        tts_voice: state.ttsVoice,
        bcp47: state.bcp47,
        locked_language: state.lockedCode,
        locked_language_label: state.lockedLabel,
        completed,
      },
      summary,
    });
  } catch (err) {
    return Response.json(
      { ok: false, error: err instanceof Error ? err.message : "Call turn failed" },
      { status: 500 }
    );
  }
}
