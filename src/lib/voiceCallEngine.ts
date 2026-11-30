/**
 * Clinical AI Voice Call Engine with First-Turn Dynamic Language Locking
 *
 * - Turn 0: Warm bilingual opening greeting.
 * - Turn 1: Reads `detected_language` from whisper.cpp (`language=auto`) + Hinglish
 *   code-switching detection -> locks `session.locked_language` and maps to the
 *   matching native neural `edge-tts` voice (e.g. hi-IN-SwaraNeural).
 * - Turns 2..5: Conducts standard doctor-style intro questions strictly in
 *   `session.locked_language` (using local Ollama when available or natural
 *   conversational templates offline).
 * - End of call: Synthesizes a standardized ENGLISH clinical handover summary
 *   for the doctor while preserving the original-language transcript alongside
 *   an English translation.
 */

import crypto from "node:crypto";
import { extractPatientVoiceDraft } from "./patientVoiceExtractor.ts";
import { extractReceptionDraft } from "./receptionExtractor.ts";

export type LockedLangCode =
  | "hi-IN"
  | "hinglish"
  | "kn-IN"
  | "ta-IN"
  | "te-IN"
  | "mr-IN"
  | "bn-IN"
  | "gu-IN"
  | "ml-IN"
  | "en-IN";

export interface CallTurnEntry {
  turn: number;
  speaker: "assistant" | "patient";
  text: string;
  english_translation?: string;
  detected_language?: string;
  tts_voice?: string;
  timestamp: string;
}

export interface ClinicalCallSummary {
  call_summary_id: string;
  patient_info: {
    name: string | null;
    age: number | null;
    age_unit: string | null;
    language: string;
  };
  detected_language: LockedLangCode;
  locked_language_label: string;
  tts_voice: string;
  chief_complaint: string;
  history_of_present_illness: string;
  symptoms: string[];
  denied_symptoms: string[];
  red_flags: string[];
  medications_and_allergies: string;
  doctor_brief: string;
  transcript_original: CallTurnEntry[];
  transcript_english: Array<{ turn: number; speaker: string; text: string }>;
  created_at: string;
}

export interface VoiceCallSession {
  id: string;
  mode: "standalone" | "prebooking";
  doctor_name?: string | null;
  slot_time?: string | null;
  turn_count: number;
  locked_language: LockedLangCode | null;
  locked_language_label: string | null;
  tts_voice: string;
  completed: boolean;
  turns: CallTurnEntry[];
  summary: ClinicalCallSummary | null;
}

export const OPENING_GREETING =
  "Hello! Namaste. I am your clinic intake assistant. Please tell me your name and how I can help you today — आप अपनी भाषा में बात कर सकते हैं।";

const VOICE_MAP: Record<LockedLangCode, { voice: string; label: string }> = {
  "hi-IN": { voice: "hi-IN-SwaraNeural", label: "Hindi" },
  hinglish: { voice: "hi-IN-SwaraNeural", label: "Hindi / Hinglish" },
  "kn-IN": { voice: "kn-IN-SapnaNeural", label: "Kannada" },
  "ta-IN": { voice: "ta-IN-PallaviNeural", label: "Tamil" },
  "te-IN": { voice: "te-IN-ShrutiNeural", label: "Telugu" },
  "mr-IN": { voice: "mr-IN-AarohiNeural", label: "Marathi" },
  "bn-IN": { voice: "bn-IN-TanishaaNeural", label: "Bengali" },
  "gu-IN": { voice: "gu-IN-DhwaniNeural", label: "Gujarati" },
  "ml-IN": { voice: "ml-IN-SobhanaNeural", label: "Malayalam" },
  "en-IN": { voice: "en-IN-NeerjaNeural", label: "English" },
};

const ROMAN_HINDI_CUES_RE =
  /\b(?:mera|meri|mere|naam|hai|hain|mujhe|mujhko|kal\s+se|subah\s+se|din\s+se|bukhar|bukhaar|dard|sar\s+dard|sir\s+dard|khansi|pet|ulti|nahi|nahin|dawai|goli|saal|umar|bahut|thoda|tez|seene|saans|takleef|dikkat)\b/i;

export function resolveLockedLanguage(
  whisperDetectedLang: string | null | undefined,
  utteranceText: string
): { code: LockedLangCode; label: string; ttsVoice: string } {
  const raw = (whisperDetectedLang || "").trim().toLowerCase();
  const hasDevanagari = /[\u0900-\u097F]/.test(utteranceText);
  const hasLatin = /[a-zA-Z]{2,}/.test(utteranceText);
  const hasRomanHindi = ROMAN_HINDI_CUES_RE.test(utteranceText);

  let code: LockedLangCode = "en-IN";

  if (/[\u0C80-\u0CFF]/.test(utteranceText) || raw.startsWith("kn") || raw.includes("kannada")) {
    code = "kn-IN";
  } else if (/[\u0B80-\u0BFF]/.test(utteranceText) || raw.startsWith("ta") || raw.includes("tamil")) {
    code = "ta-IN";
  } else if (/[\u0C00-\u0C7F]/.test(utteranceText) || raw.startsWith("te") || raw.includes("telugu")) {
    code = "te-IN";
  } else if (raw.startsWith("mr") || raw.includes("marathi")) {
    code = "mr-IN";
  } else if (/[\u0980-\u09FF]/.test(utteranceText) || raw.startsWith("bn") || raw.includes("bengali")) {
    code = "bn-IN";
  } else if (/[\u0A80-\u0AFF]/.test(utteranceText) || raw.startsWith("gu") || raw.includes("gujarati")) {
    code = "gu-IN";
  } else if (/[\u0D00-\u0D7F]/.test(utteranceText) || raw.startsWith("ml") || raw.includes("malayalam")) {
    code = "ml-IN";
  } else if (hasDevanagari && hasLatin) {
    code = "hinglish";
  } else if (hasDevanagari || raw.startsWith("hi") || raw.includes("hindi") || raw.startsWith("ur") || raw.includes("urdu")) {
    code = hasRomanHindi && !hasDevanagari ? "hinglish" : "hi-IN";
  } else if (hasRomanHindi) {
    code = "hinglish";
  } else {
    code = "en-IN";
  }

  const mapped = VOICE_MAP[code] ?? VOICE_MAP["en-IN"];
  return { code, label: mapped.label, ttsVoice: mapped.voice };
}

export function buildStrictLanguageSystemPrompt(lockedLanguageLabel: string): string {
  return `STRICT LANGUAGE RULE: The patient spoke in ${lockedLanguageLabel} on their first turn. Ask ALL remaining intake questions exclusively in ${lockedLanguageLabel} using natural, polite, patient-friendly phrasing (if Hindi/Hinglish, use conversational spoken Hindi/Hinglish rather than overly formal Sanskritized words). Keep every reply to 1–2 short spoken sentences. Never diagnose or prescribe.`;
}

const DOCTOR_INTRO_SCRIPTS: Record<
  LockedLangCode,
  {
    q2_onset: string;
    q3_severity_redflags: string;
    q4_meds_allergies: string;
    q5_wrapup: string;
  }
> = {
  "hi-IN": {
    q2_onset:
      "धन्यवाद। यह तकलीफ कब से शुरू हुई, और क्या यह अचानक शुरू हुई या धीरे-धीरे बढ़ी?",
    q3_severity_redflags:
      "1 से 10 के बीच आपकी तकलीफ कितनी तेज़ है? क्या साथ में सीने में दर्द, सांस फूलना, या चक्कर जैसी कोई दिक्कत है?",
    q4_meds_allergies:
      "क्या आप अभी कोई दवाई ले रहे हैं, या किसी दवाई से आपको कोई एलर्जी है?",
    q5_wrapup:
      "बहुत धन्यवाद। मैंने आपकी सारी जानकारी रिकॉर्ड कर ली है और इसे सीधे डॉक्टर के साथ शेयर कर दिया जाएगा।",
  },
  hinglish: {
    q2_onset:
      "Thank you. Yeh takleef kab se shuru hui hai, aur kya yeh achanak shuru hui ya dheere-dheere badhi?",
    q3_severity_redflags:
      "1 se 10 ke beech aapki takleef kitni tez hai? Kya saath mein seene mein dard, saans phoolna, ya chakkar jaisi koi dikkat hai?",
    q4_meds_allergies:
      "Kya aap abhi koi dawai le rahe hain, ya kisi dawai se aapko koi allergy hai?",
    q5_wrapup:
      "Bahut dhanyavaad. Maine aapki saari jaankari note kar li hai aur yeh seedhe doctor ko bhej di jayegi.",
  },
  "kn-IN": {
    q2_onset:
      "ಧನ್ಯವಾದಗಳು. ಈ ತೊಂದರೆ ಯಾವಾಗ ಪ್ರಾರಂಭವಾಯಿತು, ಇದ್ದಕ್ಕಿದ್ದಂತೆ ಬಂತೇ ಅಥವಾ ನಿಧಾನವಾಗಿ ಹೆಚ್ಚಾಯಿತೇ?",
    q3_severity_redflags:
      "1 ರಿಂದ 10 ರಲ್ಲಿ ನೋವು ಅಥವಾ ತೊಂದರೆ ಎಷ್ಟಿದೆ? ಎದೆ ನೋವು, ಉಸಿರಾಟದ ತೊಂದರೆ ಅಥವಾ ತಲೆಸುತ್ತು ಇದೆಯೇ?",
    q4_meds_allergies:
      "ನೀವು ಈಗ ಯಾವುದಾದರೂ ಔಷಧಿ ತೆಗೆದುಕೊಳ್ಳುತ್ತಿದ್ದೀರಾ ಅಥವಾ ಯಾವುದೇ ಅಲರ್ಜಿ ಇದೆಯೇ?",
    q5_wrapup:
      "ಧನ್ಯವಾದಗಳು. ನಿಮ್ಮ ವಿವರಗಳನ್ನು ದಾಖಲಿಸಲಾಗಿದೆ ಮತ್ತು ನೇರವಾಗಿ ವೈದ್ಯರಿಗೆ ಕಳುಹಿಸಲಾಗುತ್ತದೆ.",
  },
  "ta-IN": {
    q2_onset:
      "நன்றி. இந்த பிரச்சனை எப்போது தொடங்கியது, திடீரென வந்ததா அல்லது மெதுவாக அதிகரித்ததா?",
    q3_severity_redflags:
      "1 முதல் 10 வரை இதன் தீவிரம் எவ்வளவு? நெஞ்சு வலி, மூச்சுத் திணறல் அல்லது மயக்கம் ஏதேனும் உள்ளதா?",
    q4_meds_allergies:
      "தற்போது ஏதேனும் மருந்துகள் எடுத்துக்கொள்கிறீர்களா அல்லது மருந்து அலர்ஜி உள்ளதா?",
    q5_wrapup:
      "மிக்க நன்றி. உங்கள் விவரங்கள் பதிவு செய்யப்பட்டு மருத்துவரிடம் பகிரப்படும்.",
  },
  "te-IN": {
    q2_onset:
      "ధన్యవాదాలు. ఈ సమస్య ఎప్పటి నుండి మొదలైంది, అకస్మాత్తుగా వచ్చిందా లేక నెమ్మదిగా పెరిగిందా?",
    q3_severity_redflags:
      "1 నుండి 10 లోపు దీని తీవ్రత ఎంత? ఛాతీ నొప్పి, శ్వాస తీసుకోవడంలో ఇబ్బంది లేదా తల తిరగడం ఉందా?",
    q4_meds_allergies:
      "మీరు ప్రస్తుతం ఏవైనా మందులు వాడుతున్నారా లేదా ఏదైనా అలర్జీ ఉందా?",
    q5_wrapup:
      "ధన్యవాదాలు. మీ వివరాలన్నీ నమోదు చేయబడ్డాయి మరియు నేరుగా డాక్టర్‌కు పంపబడతాయి.",
  },
  "mr-IN": {
    q2_onset:
      "धन्यवाद. हा त्रास कधीपासून सुरू झाला, अचानक सुरू झाला की हळूहळू वाढला?",
    q3_severity_redflags:
      "1 ते 10 मध्ये त्रास किती तीव्र आहे? छातीत दुखणे, श्वास लागणे किंवा चक्कर येणे असे काही आहे का?",
    q4_meds_allergies:
      "तुम्ही सध्या कोणती औषधे घेत आहात का किंवा कोणत्या औषधाची ॲलर्जी आहे का?",
    q5_wrapup:
      "खूप धन्यवाद. तुमची माहिती नोंदवली आहे आणि ती थेट डॉक्टरांना पाठवली जाईल.",
  },
  "bn-IN": {
    q2_onset:
      "ধন্যবাদ। এই সমস্যা কবে থেকে শুরু হয়েছে, হঠাৎ শুরু হয়েছে নাকি ধীরে ধীরে বেড়েছে?",
    q3_severity_redflags:
      "১ থেকে ১০ এর মধ্যে কষ্ট কতটা? বুকে ব্যথা, শ্বাসকষ্ট বা মাথা ঘোরার কোনো সমস্যা আছে কি?",
    q4_meds_allergies:
      "আপনি কি এখন কোনো ওষুধ খাচ্ছেন বা কোনো ওষুধে অ্যালার্জি আছে?",
    q5_wrapup:
      "অনেক ধন্যবাদ। আপনার তথ্য নোট করা হয়েছে এবং সরাসরি ডাক্তারের কাছে পাঠানো হবে।",
  },
  "gu-IN": {
    q2_onset:
      "આભાર. આ તકલીફ ક્યારથી શરૂ થઈ છે, અચાનક શરૂ થઈ કે ધીમે ધીમે વધી?",
    q3_severity_redflags:
      "1 થી 10 માં તકલીફ કેટલી છે? છાતીમાં દુખાવો, શ્વાસ લેવામાં તકલીફ કે ચક્કર આવે છે?",
    q4_meds_allergies:
      "તમે હાલમાં કોઈ દવા લો છો કે કોઈ દવાની એલર્જી છે?",
    q5_wrapup:
      "ખૂબ આભાર. તમારી માહિતી નોંધી લેવામાં આવી છે અને સીધી ડોક્ટરને મોકલવામાં આવશે.",
  },
  "ml-IN": {
    q2_onset:
      "നന്ദി. ഈ ബുദ്ധിമുട്ട് എപ്പോഴാണ് തുടങ്ങിയത്, പെട്ടെന്നാണോ അതോ പതുക്കെയാണോ കൂടിയത്?",
    q3_severity_redflags:
      "1 മുതൽ 10 വരെ തീവ്രത എത്രയാണ്? നെഞ്ചുവേദന, ശ്വാസംമുട്ടൽ അല്ലെങ്കിൽ തലകറക്കം ഉണ്ടോ?",
    q4_meds_allergies:
      "നിങ്ങൾ ഇപ്പോൾ ഏതെങ്കിലും മരുന്ന് കഴിക്കുന്നുണ്ടോ അല്ലെങ്കിൽ അലർജി ഉണ്ടോ?",
    q5_wrapup:
      "വളരെ നന്ദി. നിങ്ങളുടെ വിവരങ്ങൾ രേഖപ്പെടുത്തിയിട്ടുണ്ട്, ഇത് നേരിട്ട് ഡോക്ടർക്ക് കൈമാറും.",
  },
  "en-IN": {
    q2_onset:
      "Thank you. When did this start, and did it come on suddenly or gradually?",
    q3_severity_redflags:
      "On a scale of 1 to 10, how severe is it? Are you having any chest pain, trouble breathing, dizziness, or severe bleeding?",
    q4_meds_allergies:
      "Are you currently taking any medications, or do you have any drug allergies or past medical conditions?",
    q5_wrapup:
      "Thank you. Your intake summary is ready and will be shared directly with your doctor ahead of your visit.",
  },
};

const RED_FLAG_RULES: Array<{ label: string; re: RegExp }> = [
  {
    label: "Chest pain / tightness",
    re: /\b(?:chest\s+pain|chest\s+tightness|seene\s+mein\s+dard|seene\s+mein\s+jakdan)\b|सीने\s+में\s+(?:दर्द|जकड़न)/iu,
  },
  {
    label: "Shortness of breath / breathing difficulty",
    re: /\b(?:shortness\s+of\s+breath|trouble\s+breathing|difficulty\s+breathing|breathless|saans\s+phool|saans\s+lene\s+mein\s+takleef)\b|सांस\s+(?:फूल|लेने\s+में\s+तकलीफ)/iu,
  },
  {
    label: "Severe bleeding",
    re: /\b(?:severe\s+bleeding|heavy\s+bleeding|bahut\s+khoon|khoon\s+beh)\b|खून\s+बह/iu,
  },
  {
    label: "Fainting / loss of consciousness",
    re: /\b(?:fainted|unconscious|behosh|passed\s+out)\b|बेहोश/iu,
  },
];

function translatePatientTurnToEnglish(text: string): string {
  // Deterministic clinical Hinglish/Hindi -> English gloss for doctor handover
  const draft = extractPatientVoiceDraft(text);
  const parts: string[] = [];

  if (draft.symptoms.length > 0) {
    parts.push(`Reports ${draft.symptoms.map((s) => s.text).join(", ")}`);
  }
  if (draft.onset_or_duration.value) {
    parts.push(`onset/duration: ${draft.onset_or_duration.value}`);
  }
  if (draft.denied_symptoms.length > 0) {
    parts.push(`denies ${draft.denied_symptoms.map((d) => d.text).join(", ")}`);
  }
  if (draft.mentioned_medicines.length > 0) {
    parts.push(
      `medicines: ${draft.mentioned_medicines.map((m) => m.name).join(", ")}`
    );
  }
  if (draft.allergies.length > 0) {
    parts.push(
      `allergies: ${draft.allergies.map((a) => a.substance).join(", ")}`
    );
  }
  const sevMatch = text.match(/\b(10|[1-9])\s*(?:\/\s*10|out\s+of\s+10|mein\s+se)?\b/i);
  if (sevMatch && /\b(?:10|severity|scale|tez|pain|dard|level|out\s+of\s+10)\b/i.test(text)) {
    parts.push(`severity ${sevMatch[1]}/10`);
  }

  if (parts.length > 0) return parts.join("; ") + ".";
  return text;
}

export function createVoiceCallSession(options?: {
  mode?: "standalone" | "prebooking";
  doctorName?: string | null;
  slotTime?: string | null;
}): VoiceCallSession {
  return {
    id: crypto.randomUUID(),
    mode: options?.mode ?? "standalone",
    doctor_name: options?.doctorName ?? null,
    slot_time: options?.slotTime ?? null,
    turn_count: 0,
    locked_language: null,
    locked_language_label: null,
    tts_voice: "en-IN-NeerjaNeural",
    completed: false,
    turns: [
      {
        turn: 0,
        speaker: "assistant",
        text: OPENING_GREETING,
        english_translation: OPENING_GREETING,
        tts_voice: "en-IN-NeerjaNeural",
        timestamp: new Date().toISOString(),
      },
    ],
    summary: null,
  };
}

export function generateEnglishDoctorBrief(
  session: VoiceCallSession
): ClinicalCallSummary {
  const patientTurns = session.turns.filter((t) => t.speaker === "patient");
  const combinedText = patientTurns.map((t) => t.text).join(". ");

  const reception = extractReceptionDraft(combinedText);
  const patientDraft = extractPatientVoiceDraft(combinedText);

  // Extract explicit name from "Mera naam Rahul hai" / "My name is Rahul" as well
  let patientName = reception.fields.patient_name.value;
  if (!patientName) {
    const selfIntro = combinedText.match(
      /(?:mera\s+naam|my\s+name\s+is|i\s+am|मेरा\s+नाम)\s+([\p{L}\p{M}]+(?:\s+[\p{L}\p{M}]+)?)/iu
    );
    if (selfIntro) {
      patientName = selfIntro[1]
        .replace(/\b(?:hai|hoon|hu|is|है|हूँ)\b.*$/iu, "")
        .trim();
    }
  }

  const symptoms = patientDraft.symptoms.map((s) => s.text);
  const denied_symptoms = patientDraft.denied_symptoms.map((d) => d.text);

  // Screen for non-negated red flags
  const red_flags: string[] = [];
  for (const rf of RED_FLAG_RULES) {
    for (const pt of patientTurns) {
      const m = pt.text.match(rf.re);
      if (m && m.index !== undefined) {
        const window = pt.text
          .slice(Math.max(0, m.index - 22), m.index + m[0].length + 22)
          .toLowerCase();
        if (!/\b(?:no|not|nahi|nahin|denies)\b|नहीं/iu.test(window)) {
          if (!red_flags.includes(rf.label)) red_flags.push(rf.label);
        }
      }
    }
  }

  const sevMatch = combinedText.match(/\b(10|[1-9])\s*(?:\/\s*10|out\s+of\s+10)\b/i);
  const severityNote = sevMatch ? `Severity rated ${sevMatch[1]}/10.` : "";
  const onsetNote = patientDraft.onset_or_duration.value
    ? `Onset/duration: ${patientDraft.onset_or_duration.value}.`
    : "Onset not specified.";

  const chief_complaint =
    symptoms.length > 0
      ? `${symptoms.join(", ")}${
          patientDraft.onset_or_duration.value
            ? ` (${patientDraft.onset_or_duration.value})`
            : ""
        }`
      : reception.fields.reason_for_visit.value || "General OPD consultation";

  const hpiParts = [
    `Patient ${patientName || "(name unstated)"}${
      reception.fields.age.value !== null
        ? `, ${reception.fields.age.value} ${reception.fields.age_unit.value || "years"}`
        : ""
    } reports ${symptoms.length > 0 ? symptoms.join(", ") : "unspecified symptoms"}.`,
    onsetNote,
    severityNote,
    denied_symptoms.length > 0
      ? `Explicitly denies ${denied_symptoms.join(", ")}.`
      : "",
    red_flags.length > 0 ? `RED FLAGS: ${red_flags.join(", ")}.` : "No red flags reported.",
  ].filter(Boolean);

  const history_of_present_illness = hpiParts.join(" ");

  const medsPart =
    patientDraft.mentioned_medicines.length > 0
      ? `Medications: ${patientDraft.mentioned_medicines.map((m) => m.name).join(", ")}.`
      : "No current medications reported.";
  const allergyPart =
    patientDraft.allergies.length > 0
      ? `Allergies: ${patientDraft.allergies.map((a) => a.substance).join(", ")}.`
      : "No allergies reported.";
  const medications_and_allergies = `${medsPart} ${allergyPart}`;

  const lockedCode = session.locked_language ?? "en-IN";
  const lockedLabel = session.locked_language_label ?? "English";

  const doctor_brief = [
    `[${lockedLabel} Voice Intake -> English Handover]`,
    `Chief Complaint: ${chief_complaint}.`,
    `HPI: ${history_of_present_illness}`,
    medications_and_allergies,
  ].join(" ");

  const transcript_english = session.turns.map((t) => ({
    turn: t.turn,
    speaker: t.speaker,
    text:
      t.speaker === "patient"
        ? translatePatientTurnToEnglish(t.text)
        : t.english_translation || t.text,
  }));

  return {
    call_summary_id: crypto.randomUUID(),
    patient_info: {
      name: patientName,
      age: reception.fields.age.value,
      age_unit: reception.fields.age_unit.value,
      language: lockedLabel,
    },
    detected_language: lockedCode,
    locked_language_label: lockedLabel,
    tts_voice: session.tts_voice,
    chief_complaint,
    history_of_present_illness,
    symptoms,
    denied_symptoms,
    red_flags,
    medications_and_allergies,
    doctor_brief,
    transcript_original: session.turns,
    transcript_english,
    created_at: new Date().toISOString(),
  };
}

export function processVoiceCallTurn(
  session: VoiceCallSession,
  input: {
    patientText: string;
    whisperDetectedLanguage?: string | null;
  }
): {
  session: VoiceCallSession;
  assistantReply: string;
  ttsVoice: string;
  lockedLanguage: LockedLangCode;
  lockedLanguageLabel: string;
  systemPromptDirective: string;
  completed: boolean;
  summary: ClinicalCallSummary | null;
} {
  const nextTurn = session.turn_count + 1;
  const cleanText = input.patientText.trim();

  // Turn 1: Detect & lock language + native neural TTS voice for the rest of the call
  if (nextTurn === 1 || !session.locked_language) {
    const locked = resolveLockedLanguage(input.whisperDetectedLanguage, cleanText);
    session.locked_language = locked.code;
    session.locked_language_label = locked.label;
    session.tts_voice = locked.ttsVoice;
  }

  const lockedCode = session.locked_language;
  const lockedLabel = session.locked_language_label || "English";
  const ttsVoice = session.tts_voice;

  session.turn_count = nextTurn;
  session.turns.push({
    turn: nextTurn,
    speaker: "patient",
    text: cleanText,
    english_translation: translatePatientTurnToEnglish(cleanText),
    detected_language: lockedCode,
    timestamp: new Date().toISOString(),
  });

  const scripts = DOCTOR_INTRO_SCRIPTS[lockedCode] ?? DOCTOR_INTRO_SCRIPTS["en-IN"];
  const enScripts = DOCTOR_INTRO_SCRIPTS["en-IN"];

  let assistantReply = scripts.q5_wrapup;
  let assistantEnglish = enScripts.q5_wrapup;
  let completed = false;

  if (nextTurn === 1) {
    assistantReply = scripts.q2_onset;
    assistantEnglish = enScripts.q2_onset;
  } else if (nextTurn === 2) {
    assistantReply = scripts.q3_severity_redflags;
    assistantEnglish = enScripts.q3_severity_redflags;
  } else if (nextTurn === 3) {
    assistantReply = scripts.q4_meds_allergies;
    assistantEnglish = enScripts.q4_meds_allergies;
  } else {
    assistantReply = scripts.q5_wrapup;
    assistantEnglish = enScripts.q5_wrapup;
    completed = true;
  }

  session.turns.push({
    turn: nextTurn,
    speaker: "assistant",
    text: assistantReply,
    english_translation: assistantEnglish,
    tts_voice: ttsVoice,
    timestamp: new Date().toISOString(),
  });

  session.completed = completed;
  if (completed) {
    session.summary = generateEnglishDoctorBrief(session);
  }

  return {
    session,
    assistantReply,
    ttsVoice,
    lockedLanguage: lockedCode,
    lockedLanguageLabel: lockedLabel,
    systemPromptDirective: buildStrictLanguageSystemPrompt(lockedLabel),
    completed,
    summary: session.summary,
  };
}
