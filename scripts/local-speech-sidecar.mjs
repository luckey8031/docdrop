/**
 * Local Zero-Egress Interim Speech Sidecar (Option A).
 * Listens ONLY on 127.0.0.1:8080 (zero external network egress).
 * - True language auto-detection (-l auto) parsing Whisper's detected language code
 * - Devanagari script guidance so spoken Hindi renders in Hindi (not Urdu) unless Urdu is chosen
 * - Hinglish Roman-script guidance when Hinglish is selected
 */

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const PORT = Number(process.env.LOCAL_SPEECH_PORT || 8080);
const MODEL_PATH =
  process.env.WHISPER_MODEL_PATH ||
  path.resolve(process.cwd(), ".data", "models", "ggml-base.bin");
const WHISPER_BIN = process.env.WHISPER_BIN || "whisper-cli";
const FFMPEG_BIN = process.env.FFMPEG_BIN || "ffmpeg";

const WHISPER_TO_BCP47 = {
  en: "en-IN",
  hi: "hi-IN",
  ur: "hi-IN", // In Indian OPD auto-detect, Urdu-detected speech is usually Hindi -> re-transcribe in Devanagari
  ta: "ta-IN",
  kn: "kn-IN",
  te: "te-IN",
  mr: "mr-IN",
  bn: "bn-IN",
  gu: "gu-IN",
  ml: "ml-IN",
  pa: "pa-IN",
};

function mapWhisperLang(langHint) {
  if (!langHint || langHint === "auto") return "auto";
  const lower = langHint.toLowerCase();
  if (lower === "hinglish") return "hi";
  if (lower.startsWith("hi")) return "hi";
  if (lower.startsWith("en")) return "en";
  if (lower.startsWith("ta")) return "ta";
  if (lower.startsWith("kn")) return "kn";
  if (lower.startsWith("te")) return "te";
  if (lower.startsWith("mr")) return "mr";
  if (lower.startsWith("bn")) return "bn";
  if (lower.startsWith("gu")) return "gu";
  if (lower.startsWith("ml")) return "ml";
  if (lower.startsWith("pa")) return "pa";
  if (lower.startsWith("ur")) return "ur";
  return "auto";
}

function getScriptPrompt(langHint, whisperLang) {
  const lower = (langHint || "").toLowerCase();
  if (lower === "hinglish") {
    return "Mujhe subah se pet mein dard, bukhar aur khansi hai. Dolo 650 liya tha.";
  }
  if (whisperLang === "hi" || lower.startsWith("hi")) {
    return "मुझे सुबह से पेट में दर्द, बुखार और खांसी है। कृपया हिंदी देवनागरी में लिखें।";
  }
  if (whisperLang === "ta" || lower.startsWith("ta")) {
    return "காலை முதல் காய்ச்சல் மற்றும் தலைவலி உள்ளது.";
  }
  if (whisperLang === "kn" || lower.startsWith("kn")) {
    return "ಬೆಳಿಗ್ಗೆಯಿಂದ ಜ್ವರ ಮತ್ತು ತಲೆನೋವು ಇದೆ.";
  }
  return null;
}

function hasArabicScript(str) {
  return /[\u0600-\u06FF]/.test(str);
}

function readBody(req, maxBytes = 12 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error("Payload too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

async function runWhisper(tmpWav, whisperLang, prompt) {
  const args = [
    "-m",
    MODEL_PATH,
    "-f",
    tmpWav,
    "-l",
    whisperLang,
    "--no-timestamps",
  ];
  if (prompt) {
    args.push("--prompt", prompt);
  }
  const { stdout, stderr } = await execFileAsync(WHISPER_BIN, args);
  const text = stdout
    .replace(/\[BLANK_AUDIO\]/gi, "")
    .replace(/\s+/g, " ")
    .trim();

  // Parse Whisper's auto-detected language from stderr (e.g. "auto-detected language: hi (p = 0.98)")
  const detMatch = (stderr || "").match(/auto-detected language:\s*([a-z]{2,3})/i);
  const detectedCode = detMatch ? detMatch[1].toLowerCase() : whisperLang;
  return { text, detectedCode };
}

const server = http.createServer(async (req, res) => {
  if (req.method === "GET" && req.url === "/health") {
    const modelReady = fs.existsSync(MODEL_PATH);
    res.writeHead(modelReady ? 200 : 503, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        ok: modelReady,
        engine: "interim:whisper-cpp",
        modelReady,
        externalEgressDisabled: true,
      })
    );
    return;
  }

  if (req.method === "POST" && req.url?.startsWith("/v1/transcribe")) {
    const id = crypto.randomUUID();
    const tmpIn = path.join(os.tmpdir(), `docdrop-in-${id}.webm`);
    const tmpWav = path.join(os.tmpdir(), `docdrop-wav-${id}.wav`);
    try {
      if (!fs.existsSync(MODEL_PATH)) {
        res.writeHead(503, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: false, error: "Whisper model file missing." }));
        return;
      }

      const audioBuf = await readBody(req);
      if (!audioBuf.length) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: false, error: "Empty audio buffer." }));
        return;
      }

      fs.writeFileSync(tmpIn, audioBuf);

      await execFileAsync(FFMPEG_BIN, [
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

      const langHint = String(req.headers["x-lang-hint"] || "auto").trim();
      const whisperLang = mapWhisperLang(langHint);
      const initialPrompt = getScriptPrompt(langHint, whisperLang);

      let { text, detectedCode } = await runWhisper(tmpWav, whisperLang, initialPrompt);

      // If Whisper output Arabic/Urdu script when Hindi or Auto was requested (not explicitly Urdu),
      // re-run with explicit Hindi + Devanagari prompt so Hindi renders cleanly in Devanagari.
      if (
        !langHint.toLowerCase().startsWith("ur") &&
        (detectedCode === "ur" || hasArabicScript(text))
      ) {
        const retry = await runWhisper(
          tmpWav,
          "hi",
          "मुझे सुबह से पेट में दर्द, बुखार और खांसी है। कृपया हिंदी देवनागरी में लिखें।"
        );
        if (retry.text) {
          text = retry.text;
          detectedCode = "hi";
        }
      }

      const bcp47 =
        langHint === "hinglish"
          ? "hinglish"
          : WHISPER_TO_BCP47[detectedCode] ||
            (langHint && langHint !== "auto" ? langHint : "en-IN");

      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          ok: Boolean(text),
          text,
          lang: bcp47,
          segments: text ? [{ t0: 0, t1: 0, text, conf: 0.9 }] : [],
          engine: "interim:whisper-cpp",
        })
      );
    } catch (err) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          ok: false,
          error: err instanceof Error ? err.message : "Local transcription failed",
        })
      );
    } finally {
      try {
        if (fs.existsSync(tmpIn)) fs.unlinkSync(tmpIn);
      } catch {}
      try {
        if (fs.existsSync(tmpWav)) fs.unlinkSync(tmpWav);
      } catch {}
    }
    return;
  }

  res.writeHead(404, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ ok: false, error: "Not found" }));
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(
    `[local-speech-sidecar] Listening on http://127.0.0.1:${PORT} (auto-detect + Devanagari Hindi guard active)`
  );
});
