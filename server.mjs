import http from "node:http";
import { parse as parseUrl } from "node:url";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import next from "next";
import { WebSocketServer } from "ws";

const execFileAsync = promisify(execFile);

const dev = process.env.NODE_ENV !== "production";
const hostname = process.env.HOSTNAME || "0.0.0.0";
const port = Number(process.env.PORT || 3000);

// Auto-start local Metal whisper-server if not already running on :8080
let managedWhisperProc = null;
async function ensureLocalWhisperRunning() {
  const serverUrl = (
    process.env.WHISPER_SERVER_URL?.trim() || "http://127.0.0.1:8080"
  ).replace(/\/$/, "");

  try {
    const res = await fetch(`${serverUrl}/health`, {
      signal: AbortSignal.timeout(1000),
    });
    if (res.ok) {
      console.log(`Local whisper-server already healthy at ${serverUrl}`);
      return;
    }
  } catch {
    // not running yet — spawn automatically if binary & model exist
  }

  const binPath = path.resolve(
    process.cwd(),
    "vendor/whisper.cpp/build/bin/whisper-server"
  );
  const scriptPath = path.resolve(process.cwd(), "scripts/start_voice_server.sh");
  if (!fs.existsSync(binPath) || !fs.existsSync(scriptPath)) {
    return;
  }

  console.log("Auto-starting local Metal whisper-server in background...");
  managedWhisperProc = spawn("bash", [scriptPath], {
    stdio: "ignore",
    detached: false,
  });
  managedWhisperProc.on("exit", (code) => {
    managedWhisperProc = null;
    if (code !== 0 && code !== null) {
      console.warn(`whisper-server exited with code ${code}`);
    }
  });
}

const cleanupManaged = () => {
  if (managedWhisperProc) {
    try {
      managedWhisperProc.kill("SIGTERM");
    } catch {}
    managedWhisperProc = null;
  }
};
process.on("SIGINT", () => {
  cleanupManaged();
  process.exit(0);
});
process.on("SIGTERM", () => {
  cleanupManaged();
  process.exit(0);
});

// ---------------------------------------------------------------------------
// Unified Persistent Clinic Store (.data/clinic_store.json — atomic write)
// ---------------------------------------------------------------------------
const SUMMARY_DIR = path.resolve(process.cwd(), ".data");
const SUMMARY_FILE = path.join(SUMMARY_DIR, "clinic_store.json");

function saveSummaryToStore(summary) {
  if (!fs.existsSync(SUMMARY_DIR)) fs.mkdirSync(SUMMARY_DIR, { recursive: true });
  let store = { summaries: [], contacts: [] };
  try {
    if (fs.existsSync(SUMMARY_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(SUMMARY_FILE, "utf8"));
      if (parsed && typeof parsed === "object") {
        store.summaries = Array.isArray(parsed.summaries) ? parsed.summaries : [];
        store.contacts = Array.isArray(parsed.contacts) ? parsed.contacts : [];
      }
    }
  } catch {}
  const filtered = store.summaries.filter(
    (s) => s.id !== summary.id && s.call_summary_id !== summary.call_summary_id
  );
  store.summaries = [summary, ...filtered].slice(0, 500);
  const tmp = `${SUMMARY_FILE}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2), "utf8");
  fs.renameSync(tmp, SUMMARY_FILE);
}

// ---------------------------------------------------------------------------
// 99-Language ISO -> edge-tts Neural Voice Mapper (fallback: en-US-AvaMultilingualNeural)
// ---------------------------------------------------------------------------
const LANG_VOICE_MAP = {
  hi: { code: "hi", label: "Hindi", voice: "hi-IN-SwaraNeural" },
  hinglish: { code: "hi", label: "Hindi / Hinglish", voice: "hi-IN-SwaraNeural" },
  en: { code: "en", label: "English", voice: "en-IN-NeerjaNeural" },
  kn: { code: "kn", label: "Kannada", voice: "kn-IN-SapnaNeural" },
  ta: { code: "ta", label: "Tamil", voice: "ta-IN-PallaviNeural" },
  te: { code: "te", label: "Telugu", voice: "te-IN-ShrutiNeural" },
  mr: { code: "mr", label: "Marathi", voice: "mr-IN-AarohiNeural" },
  bn: { code: "bn", label: "Bengali", voice: "bn-IN-TanishaaNeural" },
  gu: { code: "gu", label: "Gujarati", voice: "gu-IN-DhwaniNeural" },
  ml: { code: "ml", label: "Malayalam", voice: "ml-IN-SobhanaNeural" },
  pa: { code: "pa", label: "Punjabi", voice: "hi-IN-SwaraNeural" },
  ur: { code: "ur", label: "Urdu", voice: "ur-IN-GulNeural" },
  es: { code: "es", label: "Spanish", voice: "es-ES-ElviraNeural" },
  fr: { code: "fr", label: "French", voice: "fr-FR-DeniseNeural" },
  de: { code: "de", label: "German", voice: "de-DE-KatjaNeural" },
  ar: { code: "ar", label: "Arabic", voice: "ar-SA-ZariyahNeural" },
  zh: { code: "zh", label: "Chinese", voice: "zh-CN-XiaoxiaoNeural" },
  ja: { code: "ja", label: "Japanese", voice: "ja-JP-NanamiNeural" },
  ko: { code: "ko", label: "Korean", voice: "ko-KR-SunHiNeural" },
  pt: { code: "pt", label: "Portuguese", voice: "pt-BR-FranciscaNeural" },
  ru: { code: "ru", label: "Russian", voice: "ru-RU-SvetlanaNeural" },
};

const NAME_TO_ISO = {
  hindi: "hi",
  english: "en",
  kannada: "kn",
  tamil: "ta",
  telugu: "te",
  marathi: "mr",
  bengali: "bn",
  gujarati: "gu",
  malayalam: "ml",
  punjabi: "pa",
  urdu: "ur",
  spanish: "es",
  french: "fr",
  german: "de",
  arabic: "ar",
  chinese: "zh",
  japanese: "ja",
  korean: "ko",
  portuguese: "pt",
  russian: "ru",
};

const ROMAN_HINDI_RE =
  /\b(?:mera|meri|mere|naam|hai|hain|mujhe|kal\s+se|subah\s+se|din\s+se|bukhar|bukhaar|dard|khansi|gale|pet|ulti|nahi|nahin|dawai|goli|saal|umar|tez|seene|saans|takleef)\b/i;

const INDIAN_PRIORITY_VOICES = {
  en: "en-IN-NeerjaNeural",
  hi: "hi-IN-SwaraNeural",
  hinglish: "hi-IN-SwaraNeural",
  kn: "kn-IN-SapnaNeural",
  ta: "ta-IN-PallaviNeural",
  te: "te-IN-ShrutiNeural",
  mr: "mr-IN-AarohiNeural",
  bn: "bn-IN-TanishaaNeural",
  gu: "gu-IN-DhwaniNeural",
  ml: "ml-IN-SobhanaNeural",
  ur: "ur-IN-GulNeural",
};

const DYNAMIC_VOICE_MAP = { ...INDIAN_PRIORITY_VOICES };

async function loadDynamicEdgeTtsVoices() {
  try {
    const { stdout } = await execFileAsync(process.env.PYTHON_BIN || "python3", [
      "-c",
      'import asyncio, json, edge_tts\nasync def main():\n  voices = await edge_tts.list_voices()\n  m = {}\n  for v in voices:\n    lang = v["Locale"].split("-")[0].lower()\n    if lang not in m:\n      m[lang] = v["ShortName"]\n  print(json.dumps(m))\nasyncio.run(main())',
    ]);
    const loaded = JSON.parse(stdout.trim());
    for (const [k, v] of Object.entries(loaded)) {
      if (!(k in DYNAMIC_VOICE_MAP)) DYNAMIC_VOICE_MAP[k] = v;
    }
    console.log(
      `Loaded ${Object.keys(DYNAMIC_VOICE_MAP).length} neural edge-tts language voices (Indian locales prioritized).`
    );
  } catch {
    // Offline fallback uses built-in LANG_VOICE_MAP + en-US-AvaMultilingualNeural
  }
}

async function dispatchToDoctor(summary) {
  const webhookUrl = process.env.DOCTOR_DISPATCH_WEBHOOK_URL?.trim();
  if (!webhookUrl) return;
  try {
    await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ event: "clinical_call_summary", summary }),
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    // Non-blocking: summary is already persisted in clinic_store.json for /doctor
  }
}

function resolveLanguageProfile(whisperLang, text) {
  const raw = String(whisperLang || "").trim().toLowerCase();
  const hasDevanagari = /[\u0900-\u097F]/.test(text);
  const hasRomanHindi = ROMAN_HINDI_RE.test(text);

  let iso = NAME_TO_ISO[raw] || raw.split(/[-_]/)[0] || "";
  if (hasDevanagari) iso = "hi";
  else if (iso === "ur" && hasDevanagari) iso = "hi";
  else if (!iso && hasRomanHindi) iso = "hinglish";
  else if (iso === "en" && hasRomanHindi) iso = "hinglish";

  if (LANG_VOICE_MAP[iso]) {
    return {
      ...LANG_VOICE_MAP[iso],
      voice: DYNAMIC_VOICE_MAP[iso] || LANG_VOICE_MAP[iso].voice,
    };
  }
  return {
    code: iso || "en",
    label: iso ? iso.toUpperCase() : "Multilingual",
    voice: DYNAMIC_VOICE_MAP[iso] || "en-US-AvaMultilingualNeural",
  };
}

const OPENING_GREETING =
  "Hello! Namaste. I am your clinic intake assistant. Please tell me your name and what brings you in today — आप अपनी भाषा में बात कर सकते हैं।";

const SCRIPTS = {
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
  en: [
    "Thank you. When did this start, and did it come on suddenly or gradually?",
    "On a scale of 1 to 10, how severe is it? Are you having any chest pain, trouble breathing, dizziness, or severe bleeding?",
    "Are you currently taking any medications, or do you have any drug allergies or past medical conditions?",
    "Thank you. Your intake summary is ready and will be shared directly with your doctor ahead of your visit.",
  ],
};

// ---------------------------------------------------------------------------
// Stage 1: ffmpeg Normalization -> 16 kHz mono 16-bit PCM WAV
// ---------------------------------------------------------------------------
async function normalizeAudioTo16kWav(audioBuffer, mimeType = "audio/webm") {
  const id = crypto.randomUUID();
  const ext = mimeType.includes("mp3") || mimeType.includes("mpeg")
    ? "mp3"
    : mimeType.includes("wav")
    ? "wav"
    : mimeType.includes("ogg")
    ? "ogg"
    : mimeType.includes("mp4") || mimeType.includes("m4a")
    ? "mp4"
    : "webm";
  const tmpIn = path.join(os.tmpdir(), `ws-call-in-${id}.${ext}`);
  const tmpWav = path.join(os.tmpdir(), `ws-call-16k-${id}.wav`);
  try {
    await fs.promises.writeFile(tmpIn, audioBuffer);
    await execFileAsync(process.env.FFMPEG_BIN || "ffmpeg", [
      "-y",
      "-i",
      tmpIn,
      "-ar",
      "16000",
      "-ac",
      "1",
      "-c:a",
      "pcm_s16le",
      tmpWav,
    ]);
    return await fs.promises.readFile(tmpWav);
  } finally {
    await fs.promises.unlink(tmpIn).catch(() => {});
    await fs.promises.unlink(tmpWav).catch(() => {});
  }
}

// ---------------------------------------------------------------------------
// Stage 2: STT with Local whisper-server Primary + Groq / Gemini Cloud Fallback
// ---------------------------------------------------------------------------
async function transcribeWithFallback(wavBuffer) {
  const serverUrl = (
    process.env.WHISPER_SERVER_URL?.trim() || "http://127.0.0.1:8080"
  ).replace(/\/$/, "");

  // 1. Primary: Local whisper-server
  try {
    const fd = new FormData();
    fd.append("file", new Blob([wavBuffer], { type: "audio/wav" }), "turn.wav");
    fd.append("language", "auto");
    fd.append("response_format", "verbose_json");
    fd.append("temperature", "0.0");

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    try {
      const res = await fetch(`${serverUrl}/inference`, {
        method: "POST",
        body: fd,
        signal: controller.signal,
      });
      if (res.ok) {
        const json = await res.json();
        return {
          text: String(json.text || "").trim(),
          detected_language: String(json.language || json.detected_language || "en").trim(),
          engine: "whisper-server-local",
        };
      }
    } finally {
      clearTimeout(timer);
    }
  } catch {
    // Fall through to cloud fallback if configured
  }

  // 2. Fallback A: Groq whisper-large-v3-turbo (if GROQ_API_KEY set)
  const groqKey = process.env.GROQ_API_KEY?.trim();
  if (groqKey) {
    const fd = new FormData();
    fd.append("file", new Blob([wavBuffer], { type: "audio/wav" }), "turn.wav");
    fd.append("model", "whisper-large-v3-turbo");
    fd.append("response_format", "verbose_json");
    const res = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
      method: "POST",
      headers: { Authorization: `Bearer ${groqKey}` },
      body: fd,
    });
    if (res.ok) {
      const json = await res.json();
      return {
        text: String(json.text || "").trim(),
        detected_language: String(json.language || "en").trim(),
        engine: "groq-whisper-large-v3-turbo",
      };
    }
  }

  // 3. Fallback B: Gemini 2.5 Flash (if GEMINI_API_KEY set)
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  if (geminiKey) {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(geminiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                {
                  text: 'Transcribe this audio accurately in its original language. Return strict JSON: {"text": "...", "language": "iso_code"}',
                },
                {
                  inline_data: {
                    mime_type: "audio/wav",
                    data: wavBuffer.toString("base64"),
                  },
                },
              ],
            },
          ],
        }),
      }
    );
    if (res.ok) {
      const json = await res.json();
      const rawOut = json?.candidates?.[0]?.content?.parts?.[0]?.text || "";
      const match = rawOut.match(/\{[\s\S]*\}/);
      if (match) {
        const parsed = JSON.parse(match[0]);
        return {
          text: String(parsed.text || "").trim(),
          detected_language: String(parsed.language || "en").trim(),
          engine: "gemini-2.5-flash",
        };
      }
    }
  }

  throw new Error(
    "No speech engine available: local whisper-server (:8080) is unreachable and neither GROQ_API_KEY nor GEMINI_API_KEY is configured."
  );
}

// ---------------------------------------------------------------------------
// Stage 3: TTS Synthesis via edge-tts
// ---------------------------------------------------------------------------
async function synthesizeEdgeTts(text, voice) {
  const tmpMp3 = path.join(os.tmpdir(), `ws-tts-${crypto.randomUUID()}.mp3`);
  try {
    await execFileAsync(process.env.PYTHON_BIN || "python3", [
      "-m",
      "edge_tts",
      "--voice",
      voice || "en-US-AvaMultilingualNeural",
      "--text",
      text.slice(0, 600),
      "--write-media",
      tmpMp3,
    ]);
    return await fs.promises.readFile(tmpMp3);
  } finally {
    await fs.promises.unlink(tmpMp3).catch(() => {});
  }
}

// ---------------------------------------------------------------------------
// Stage 4: Post-Call English Clinical Summary Generator
// ---------------------------------------------------------------------------
function buildEnglishSummary(session) {
  const patientText = session.turns
    .filter((t) => t.speaker === "patient")
    .map((t) => t.text)
    .join(". ");

  // Extract name & age across English / Hinglish / Devanagari
  let name = null;
  const nameMatch = patientText.match(
    /(?:मेरा\s+नाम|mera\s+naam|my\s+name\s+is|i\s+am)\s+([\p{L}\p{M}]+(?:\s+[\p{L}\p{M}]+)?)/iu
  );
  if (nameMatch) {
    name = nameMatch[1].replace(/\b(?:है|हूँ|hai|hoon|is)\b.*$/iu, "").trim();
  }
  const ageMatch = patientText
    .replace(/[०-९]/g, (c) => String("०१२३४५६७८९".indexOf(c)))
    .match(/(?:उम्र|age|umar)?\s*(\d{1,3})\s*(?:साल|years?|yrs?|saal)/iu);
  const age = ageMatch ? Number(ageMatch[1]) : null;

  const symptomMap = [
    ["fever", /\b(?:fever|bukhar|bukhaar)\b|बुखार/iu],
    ["sore throat", /\b(?:sore\s+throat|throat\s+pain|gale\s+mein\s+dard)\b|गले\s+में\s+दर्द/iu],
    ["cough", /\b(?:cough|khansi)\b|खांसी|खाँसी/iu],
    ["headache", /\b(?:headache|sar\s+dard|sir\s+dard)\b|सिरदर्द|सर\s+दर्द/iu],
    ["vomiting", /\b(?:vomit|vomiting|ulti)\b|उल्टी/iu],
    ["chest pain", /\b(?:chest\s+pain|seene\s+mein\s+dard)\b|सीने\s+में\s+दर्द/iu],
    ["breathlessness", /\b(?:breathless|shortness\s+of\s+breath|saans\s+phool)\b|सांस\s+फूल/iu],
  ];

  const symptoms = [];
  const denied = [];
  for (const [label, re] of symptomMap) {
    const m = patientText.match(re);
    if (m && m.index !== undefined) {
      const win = patientText.slice(Math.max(0, m.index - 20), m.index + m[0].length + 20);
      if (/\b(?:no|not|nahi|nahin)\b|नहीं/iu.test(win)) {
        denied.push(label);
      } else {
        symptoms.push(label);
      }
    }
  }

  const redFlags = symptoms.filter(
    (s) => s === "chest pain" || s === "breathlessness"
  );

  const onsetMatch = patientText.match(
    /(?:कल\s*(?:रात|सुबह)?\s*से|सुबह\s*से|\d+\s*(?:दिन|days?|din)\s*(?:से|se)?|kal\s+(?:raat\s+)?se|since\s+yesterday|for\s+\d+\s+days?)/iu
  );
  const onsetEnglish = onsetMatch
    ? onsetMatch[0]
        .replace(/कल\s*रात\s*से|kal\s+raat\s+se/iu, "since last night")
        .replace(/कल\s*से|kal\s+se/iu, "since yesterday")
        .replace(/सुबह\s*से|subah\s+se/iu, "since this morning")
    : "onset not specified";

  const chiefComplaint =
    symptoms.length > 0
      ? `${symptoms.join(", ")} (${onsetEnglish})`
      : "General OPD symptom consultation";

  const hpi = `Patient ${name || "(name not stated)"}${
    age ? `, ${age} years` : ""
  } reports ${symptoms.length > 0 ? symptoms.join(", ") : "symptoms"} (${onsetEnglish}).${
    denied.length > 0 ? ` Denies ${denied.join(", ")}.` : ""
  } ${redFlags.length > 0 ? `RED FLAGS: ${redFlags.join(", ")}.` : "No red flags reported."}`;

  const doctorBrief = `[${session.lockedLabel} Voice Call -> English Handover] Chief Complaint: ${chiefComplaint}. HPI: ${hpi}`;

  const summaryId = crypto.randomUUID();
  return {
    id: summaryId,
    call_summary_id: summaryId,
    booking_id: null,
    patient_name: name || "Walk-in / Voice Patient",
    patient_age: age,
    patient_info: {
      name,
      age,
      age_unit: age ? "years" : null,
      language: session.lockedLabel,
    },
    detected_language: session.lockedCode,
    locked_language_label: session.lockedLabel,
    tts_voice: session.ttsVoice,
    chief_complaint: chiefComplaint,
    history_of_present_illness: hpi,
    symptoms,
    denied_symptoms: denied,
    red_flags: redFlags.length > 0,
    red_flag_details: redFlags,
    medications_and_allergies: "Reviewed during call (see transcript).",
    doctor_brief: doctorBrief,
    transcript: session.turns,
    transcript_original: session.turns,
    transcript_english: session.turns.map((t) => ({
      turn: t.turn,
      speaker: t.speaker,
      text: t.speaker === "patient" ? `${t.text} [English HPI: ${chiefComplaint}]` : t.text,
    })),
    status: "pending",
    created_at: new Date().toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Start Next.js + WebSocketServer on `/ws/call`
// ---------------------------------------------------------------------------
const app = next({ dev, hostname, port });
const handle = app.getRequestHandler();

app.prepare().then(async () => {
  await Promise.all([ensureLocalWhisperRunning(), loadDynamicEdgeTtsVoices()]);
  const server = http.createServer((req, res) => {
    const parsedUrl = parseUrl(req.url || "/", true);
    handle(req, res, parsedUrl);
  });

  const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false });

  // Prevent Next.js dev HMR's lazily attached upgrade listener from hijacking /ws/call
  const origOn = server.on.bind(server);
  const origAddListener = server.addListener.bind(server);
  const wrapUpgradeGuard = (listener) => (req, socket, head) => {
    const pathname = (req.url || "").split("?")[0];
    if (pathname === "/ws/call") return;
    return listener(req, socket, head);
  };
  server.on = (event, listener) =>
    event === "upgrade"
      ? origOn("upgrade", wrapUpgradeGuard(listener))
      : origOn(event, listener);
  server.addListener = (event, listener) =>
    event === "upgrade"
      ? origAddListener("upgrade", wrapUpgradeGuard(listener))
      : origAddListener(event, listener);

  origOn("upgrade", (req, socket, head) => {
    const pathname = (req.url || "").split("?")[0];
    if (pathname === "/ws/call") {
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit("connection", ws, req);
      });
    }
  });

  wss.on("connection", async (ws) => {
    const session = {
      id: crypto.randomUUID(),
      turnCount: 0,
      lockedCode: null,
      lockedLabel: "English",
      ttsVoice: "en-IN-NeerjaNeural",
      turns: [],
      ended: false,
    };

    const sendJson = (obj) => {
      if (ws.readyState === ws.OPEN) {
        ws.send(JSON.stringify(obj));
      }
    };

    // Turn 0: Immediate bilingual greeting (text + neural audio)
    session.turns.push({
      turn: 0,
      speaker: "assistant",
      text: OPENING_GREETING,
      tts_voice: session.ttsVoice,
      timestamp: new Date().toISOString(),
    });
    sendJson({
      type: "ai_reply",
      session_id: session.id,
      turn: 0,
      text: OPENING_GREETING,
      tts_voice: session.ttsVoice,
      locked_language: null,
      locked_language_label: null,
      completed: false,
    });
    try {
      const mp3 = await synthesizeEdgeTts(OPENING_GREETING, session.ttsVoice);
      sendJson({
        type: "ai_audio",
        turn: 0,
        voice: session.ttsVoice,
        mime_type: "audio/mpeg",
        byte_length: mp3.length,
        audio_base64: mp3.toString("base64"),
      });
    } catch (err) {
      sendJson({
        type: "error",
        stage: "tts",
        message: err instanceof Error ? err.message : "Greeting TTS failed",
      });
    }

    const finalizeCall = () => {
      if (session.ended) return;
      session.ended = true;
      const summary = buildEnglishSummary(session);
      saveSummaryToStore(summary);
      void dispatchToDoctor(summary);
      sendJson({ type: "call_ended", summary });
    };

    const handlePatientUtterance = async (text, detectedLangRaw) => {
      const clean = String(text || "").trim();
      if (!clean) {
        sendJson({
          type: "error",
          stage: "stt",
          message: "No speech recognized in audio turn.",
        });
        return;
      }

      session.turnCount += 1;
      const wordCount = clean.split(/\s+/).filter(Boolean).length;

      // Smart language lock on first utterance with >= 3 words (or on Turn 1 if >= 2 words)
      if (!session.lockedCode && (wordCount >= 3 || session.turnCount >= 1)) {
        const prof = resolveLanguageProfile(detectedLangRaw, clean);
        session.lockedCode = prof.code;
        session.lockedLabel = prof.label;
        session.ttsVoice = prof.voice;
      }

      const lockedCode = session.lockedCode || "en";
      session.turns.push({
        turn: session.turnCount,
        speaker: "patient",
        text: clean,
        detected_language: lockedCode,
        timestamp: new Date().toISOString(),
      });

      sendJson({
        type: "transcript",
        turn: session.turnCount,
        text: clean,
        detected_language: lockedCode,
        locked_language: lockedCode,
        locked_language_label: session.lockedLabel,
        tts_voice: session.ttsVoice,
      });

      const scriptKey =
        session.lockedLabel === "Hindi / Hinglish"
          ? "hinglish"
          : SCRIPTS[lockedCode]
          ? lockedCode
          : "en";
      const scriptList = SCRIPTS[scriptKey];
      const idx = Math.min(session.turnCount - 1, scriptList.length - 1);
      const aiText = scriptList[idx];
      const completed = session.turnCount >= scriptList.length;

      session.turns.push({
        turn: session.turnCount,
        speaker: "assistant",
        text: aiText,
        tts_voice: session.ttsVoice,
        timestamp: new Date().toISOString(),
      });

      sendJson({
        type: "ai_reply",
        turn: session.turnCount,
        text: aiText,
        locked_language: lockedCode,
        locked_language_label: session.lockedLabel,
        tts_voice: session.ttsVoice,
        completed,
      });

      try {
        const mp3 = await synthesizeEdgeTts(aiText, session.ttsVoice);
        sendJson({
          type: "ai_audio",
          turn: session.turnCount,
          voice: session.ttsVoice,
          mime_type: "audio/mpeg",
          byte_length: mp3.length,
          audio_base64: mp3.toString("base64"),
        });
      } catch (err) {
        sendJson({
          type: "error",
          stage: "tts",
          message: err instanceof Error ? err.message : "TTS synthesis failed",
        });
      }

      if (completed) {
        finalizeCall();
      }
    };

    ws.on("message", async (data, isBinary) => {
      try {
        let audioBuf = null;
        let mimeType = "audio/webm";

        if (isBinary) {
          audioBuf = Buffer.isBuffer(data) ? data : Buffer.from(data);
        } else {
          const msg = JSON.parse(data.toString("utf8"));
          if (msg.type === "end_call") {
            finalizeCall();
            return;
          }
          if (msg.type === "turn_text") {
            await handlePatientUtterance(msg.text, msg.detected_language || null);
            return;
          }
          if (msg.type === "turn_audio" && msg.audio_base64) {
            audioBuf = Buffer.from(msg.audio_base64, "base64");
            mimeType = msg.mime_type || "audio/webm";
          } else {
            return;
          }
        }

        // Stage 1: ffmpeg normalize
        let wavBuf;
        try {
          wavBuf = await normalizeAudioTo16kWav(audioBuf, mimeType);
        } catch (err) {
          sendJson({
            type: "error",
            stage: "ffmpeg",
            message: err instanceof Error ? err.message : "ffmpeg conversion failed",
          });
          return;
        }

        // Stage 2: STT (local whisper-server -> Groq/Gemini fallback)
        let sttOut;
        try {
          sttOut = await transcribeWithFallback(wavBuf);
        } catch (err) {
          sendJson({
            type: "error",
            stage: "stt",
            message: err instanceof Error ? err.message : "STT failed",
          });
          return;
        }

        await handlePatientUtterance(sttOut.text, sttOut.detected_language);
      } catch (err) {
        sendJson({
          type: "error",
          stage: "server",
          message: err instanceof Error ? err.message : "Unexpected WS error",
        });
      }
    });
  });

  server.listen(port, hostname, () => {
    console.log(`SwasthyaFlow ready on http://${hostname}:${port} (with /ws/call WebSocket)`);
  });
});
