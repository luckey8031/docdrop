"use client";

import React, { useEffect, useRef, useState } from "react";
import { Globe, Mic, Sparkles, Square, Wand2 } from "lucide-react";

export type SwasthyaVoiceRole = "reception" | "patient" | "doctor" | "pharmacy";

export interface VoiceContextScope {
  role: SwasthyaVoiceRole;
  screen: string;
  clinicId: string;
  patientId?: string | null;
  encounterId?: string | null;
}

export interface WisprVoiceCaptureProps {
  scope: VoiceContextScope;
  title: string;
  placeholder: string;
  transcript: string;
  onTranscriptChange: (next: string) => void;
  onFinalTranscript: (
    finalText: string,
    meta: { detectedLang: string | null; scope: VoiceContextScope }
  ) => void;
  onCorrectionTranscript?: (
    correctionText: string,
    meta: { detectedLang: string | null; scope: VoiceContextScope }
  ) => void;
  hasDraft?: boolean;
  defaultLanguageMode?: "en" | "hi-en";
  followUpPrompt?: string | null;
  statusMessage?: string | null;
}

/**
 * Unified Zero-API-Key 99-Language Auto-Detect Voice Capture Component
 * across Reception, Patient, Doctor, and Pharmacy.
 *
 * - Captures per-turn complete WebM/Ogg audio via MediaRecorder -> `/api/voice/transcribe`
 *   (local Metal whisper-server with automatic Groq/Gemini fallback + self-correction + snippets).
 * - Displays clean silent readiness dot (green = Ready, amber = Warming Up), live auto-detected
 *   language pill, Self-Corrected badge, Snippet Triggered toast, and Dictate Correction mode.
 */
export function WisprVoiceCapture({
  scope,
  title,
  placeholder,
  transcript,
  onTranscriptChange,
  onFinalTranscript,
  onCorrectionTranscript,
  hasDraft = false,
  followUpPrompt,
  statusMessage,
}: WisprVoiceCaptureProps) {
  const [engineReady, setEngineReady] = useState(true);
  const [recordingMode, setRecordingMode] = useState<
    "initial" | "correction" | null
  >(null);
  const [transcribing, setTranscribing] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [detectedPill, setDetectedPill] = useState<string | null>(null);
  const [selfCorrected, setSelfCorrected] = useState(false);
  const [snippetToast, setSnippetToast] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const speechRecRef = useRef<{ stop: () => void } | null>(null);
  const browserTranscriptRef = useRef<string>("");

  useEffect(() => {
    let mounted = true;
    fetch("/api/voice/transcribe", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        if (mounted) setEngineReady(Boolean(d?.ok));
      })
      .catch(() => {
        if (mounted) setEngineReady(false);
      });

    return () => {
      mounted = false;
      if (timerRef.current) clearInterval(timerRef.current);
      try {
        recorderRef.current?.stop();
        speechRecRef.current?.stop();
        streamRef.current?.getTracks().forEach((t) => t.stop());
      } catch {
        // ignore
      }
    };
  }, []);

  const stopTimer = () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  };

  const toggleVoice = async (mode: "initial" | "correction") => {
    setNotice(null);
    setSnippetToast(null);

    if (recordingMode) {
      stopTimer();
      setRecordingMode(null);
      try {
        speechRecRef.current?.stop();
        recorderRef.current?.stop();
      } catch {
        // ignore
      }
      return;
    }

    browserTranscriptRef.current = "";
    try {
      const SR =
        (window as unknown as { SpeechRecognition?: new () => unknown; webkitSpeechRecognition?: new () => unknown }).SpeechRecognition ||
        (window as unknown as { webkitSpeechRecognition?: new () => unknown }).webkitSpeechRecognition;
      if (SR) {
        const rec = new SR() as {
          continuous: boolean;
          interimResults: boolean;
          lang: string;
          onresult: ((ev: { results: ArrayLike<{ 0?: { transcript?: string } }> }) => void) | null;
          onerror: (() => void) | null;
          start: () => void;
          stop: () => void;
        };
        rec.continuous = true;
        rec.interimResults = true;
        rec.lang = "en-IN";
        rec.onresult = (ev) => {
          const parts: string[] = [];
          for (let i = 0; i < ev.results.length; i += 1) {
            const t = ev.results[i]?.[0]?.transcript;
            if (t) parts.push(t);
          }
          browserTranscriptRef.current = parts.join(" ").trim();
        };
        rec.onerror = () => {};
        rec.start();
        speechRecRef.current = rec;
      }
    } catch {
      speechRecRef.current = null;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
        },
      });
      streamRef.current = stream;

      const mime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : MediaRecorder.isTypeSupported("audio/webm")
        ? "audio/webm"
        : "";
      const recorder = mime
        ? new MediaRecorder(stream, { mimeType: mime })
        : new MediaRecorder(stream);

      chunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        stopTimer();
        stream.getTracks().forEach((t) => t.stop());
        streamRef.current = null;

        const blob = new Blob(chunksRef.current, {
          type: recorder.mimeType || "audio/webm",
        });
        if (blob.size < 256) {
          setNotice("Recording too short — speak clearly and tap Stop.");
          return;
        }

        setTranscribing(true);
        try {
          const mimeType = recorder.mimeType || "audio/webm";
          const fileExt = mimeType.includes("mp4")
            ? "mp4"
            : mimeType.includes("ogg")
            ? "ogg"
            : "webm";
          const fd = new FormData();
          fd.append("audio", blob, `turn.${fileExt}`);
          fd.append("portal", scope.role);
          let res = await fetch("/api/voice/transcribe", {
            method: "POST",
            body: fd,
          });
          let data = await res.json();

          // Seamless browser Web Speech fallback on Vercel when no cloud STT key is configured
          if ((!res.ok || !data.ok) && browserTranscriptRef.current) {
            res = await fetch("/api/voice/transcribe", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                text: browserTranscriptRef.current,
                detected_language: "auto",
                portal: scope.role,
              }),
            });
            data = await res.json();
          }

          if (!res.ok || !data.ok) {
            throw new Error(data.error || "Voice engine warming up — retry shortly.");
          }

          setEngineReady(true);
          const finalText = String(data.final_text || data.clean_text || "").trim();
          const langLabel = data.language_name || data.detected_language || "Auto";
          const ms = typeof data.latency_ms === "number" ? `${data.latency_ms}ms` : "";
          setDetectedPill(ms ? `${langLabel} • ${ms}` : langLabel);
          setSelfCorrected(
            Array.isArray(data.edits_applied) &&
              data.edits_applied.includes("resolved_self_corrections")
          );
          if (Array.isArray(data.matched_snippets) && data.matched_snippets.length > 0) {
            setSnippetToast(
              `Snippet expanded: ${data.matched_snippets
                .map((s: { trigger: string }) => s.trigger)
                .join(", ")}`
            );
          }

          if (!finalText) {
            setNotice("No speech detected (VAD skipped silence).");
            return;
          }

          if (mode === "correction" && onCorrectionTranscript) {
            onCorrectionTranscript(finalText, {
              detectedLang: data.detected_language || null,
              scope,
            });
          } else {
            onTranscriptChange(finalText);
            onFinalTranscript(finalText, {
              detectedLang: data.detected_language || null,
              scope,
            });
          }
        } catch (err) {
          setNotice(
            err instanceof Error ? err.message : "Could not transcribe audio."
          );
        } finally {
          setTranscribing(false);
        }
      };

      recorderRef.current = recorder;
      setElapsedSec(0);
      recorder.start();
      setRecordingMode(mode);
      timerRef.current = setInterval(() => setElapsedSec((s) => s + 1), 1000);
    } catch {
      setNotice("Microphone permission denied. Allow mic access or type below.");
    }
  };

  return (
    <div className="rounded-2xl border border-[#243415]/15 bg-[#FBF9EE] p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#5A6B4F]">
            {title}
          </p>
          <p className="text-[11px] text-[#5A6B4F]">
            Role: <strong className="text-[#243415]">{scope.role}</strong> • 99-Language Auto-Detect
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#243415]/15 bg-white px-2.5 py-1 text-[11px] font-medium text-[#243415]">
            <span
              className={`h-2 w-2 rounded-full ${
                engineReady ? "bg-[#2E7D32]" : "bg-[#D97706]"
              }`}
            />
            <span>{engineReady ? "Voice Ready" : "Warming Up"}</span>
          </span>

          {detectedPill ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-[#4E7D3A]/35 bg-[#E8F4E2] px-2.5 py-1 text-[11px] font-medium text-[#1D4225]">
              <Globe className="h-3 w-3" />
              <span>{detectedPill}</span>
            </span>
          ) : null}

          {selfCorrected ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-[#E8F4E2] px-2.5 py-1 text-[11px] font-medium text-[#1D4225]">
              <Sparkles className="h-3 w-3" />
              <span>Self-Corrected</span>
            </span>
          ) : null}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={transcribing || recordingMode === "correction"}
            onClick={() => void toggleVoice("initial")}
            className={`inline-flex min-h-[40px] items-center gap-2 rounded-full px-4 text-xs font-medium transition-colors ${
              recordingMode === "initial"
                ? "bg-[#8E2424] text-white"
                : "bg-[#243B27] text-white hover:bg-[#1b2e1e]"
            }`}
          >
            {recordingMode === "initial" ? (
              <>
                <Square className="h-3.5 w-3.5" />
                <span>Stop &amp; Extract ({elapsedSec}s)</span>
              </>
            ) : (
              <>
                <Mic className="h-3.5 w-3.5" />
                <span>{transcribing ? "Transcribing..." : "Start Voice Dictation"}</span>
              </>
            )}
          </button>

          {hasDraft && onCorrectionTranscript ? (
            <button
              type="button"
              disabled={transcribing || recordingMode === "initial"}
              onClick={() => void toggleVoice("correction")}
              className={`inline-flex min-h-[40px] items-center gap-2 rounded-full px-4 text-xs font-medium transition-colors ${
                recordingMode === "correction"
                  ? "bg-[#8E2424] text-white"
                  : "border border-[#4E7D3A]/40 bg-[#E8F4E2] text-[#1D4225] hover:bg-[#d8ecd0]"
              }`}
            >
              {recordingMode === "correction" ? (
                <>
                  <Square className="h-3.5 w-3.5" />
                  <span>Stop Correction ({elapsedSec}s)</span>
                </>
              ) : (
                <>
                  <Mic className="h-3.5 w-3.5" />
                  <span>Dictate Correction</span>
                </>
              )}
            </button>
          ) : null}
        </div>

        <button
          type="button"
          disabled={!transcript.trim()}
          onClick={() =>
            onFinalTranscript(transcript.trim(), { detectedLang: null, scope })
          }
          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-[#243415]/20 bg-white px-3.5 text-xs font-medium text-[#243415] hover:bg-[#F3F6EE] disabled:opacity-40"
        >
          <Wand2 className="h-3.5 w-3.5" />
          <span>Extract Draft</span>
        </button>
      </div>

      {snippetToast ? (
        <p className="rounded-xl border border-[#4E7D3A]/30 bg-[#E8F4E2] px-3 py-1.5 text-xs font-medium text-[#1D4225]">
          {snippetToast}
        </p>
      ) : null}

      {followUpPrompt ? (
        <div className="rounded-xl border border-[#9A5B13]/30 bg-[#FDF6E7] px-3 py-2 text-xs font-medium text-[#7A450A]">
          {followUpPrompt}
        </div>
      ) : null}

      {notice || statusMessage ? (
        <p role="status" className="text-xs font-medium text-[#1D4225]">
          {notice || statusMessage}
        </p>
      ) : null}

      <div>
        <label className="block text-[11px] font-medium uppercase tracking-[0.14em] text-[#5A6B4F]">
          Final Transcript
        </label>
        <textarea
          rows={2}
          value={transcript}
          onChange={(e) => onTranscriptChange(e.target.value)}
          placeholder={placeholder}
          className="sf-input mt-1 w-full px-3 py-2 text-sm"
        />
      </div>
    </div>
  );
}
