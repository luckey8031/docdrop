"use client";

import React, { useEffect, useRef, useState } from "react";
import { Globe, Mic, Sparkles, Square } from "lucide-react";

export interface VoiceFieldProps {
  id: string;
  label: string;
  value: string;
  onChange: (next: string) => void;
  onFinalTranscript?: (finalText: string, detectedLang: string | null) => void;
  onDetectedLang?: (detectedLang: string) => void;
  placeholder?: string;
  rows?: number;
  langHint?: string;
  portal?: "reception" | "doctor" | "patient" | "pharmacy" | "general";
  multiline?: boolean;
}

/**
 * Universal Zero-API-Key 99-Language Auto-Detect <VoiceField />.
 * - Captures per-turn complete WebM/Ogg audio via MediaRecorder (intact headers for ffmpeg).
 * - Sends to `/api/voice/transcribe` (local Metal whisper-server -> Groq/Gemini fallback + self-correction + snippets).
 * - Shows silent green/amber engine status dot, live RMS waveform, and auto-detected language + latency pill.
 */
export function VoiceField({
  id,
  label,
  value,
  onChange,
  onFinalTranscript,
  onDetectedLang,
  placeholder,
  rows = 3,
  portal = "general",
  multiline = true,
}: VoiceFieldProps) {
  const [engineReady, setEngineReady] = useState(true);
  const [recording, setRecording] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [transcribing, setTranscribing] = useState(false);
  const [detectedBadge, setDetectedBadge] = useState<string | null>(null);
  const [selfCorrected, setSelfCorrected] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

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

  const toggleRecord = async () => {
    setNotice(null);

    if (recording) {
      stopTimer();
      setRecording(false);
      try {
        recorderRef.current?.stop();
      } catch {
        // ignore
      }
      return;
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
          setNotice("Recording too short — speak for a moment and tap Stop.");
          return;
        }

        setTranscribing(true);
        try {
          const fd = new FormData();
          fd.append("audio", blob, "turn.webm");
          fd.append("portal", portal);
          const res = await fetch("/api/voice/transcribe", {
            method: "POST",
            body: fd,
          });
          const data = await res.json();
          if (!res.ok || !data.ok) {
            throw new Error(data.error || "Voice engine warming up — try again.");
          }

          setEngineReady(true);
          const finalText = String(data.final_text || data.clean_text || "").trim();
          const langLabel = data.language_name || data.detected_language || "Auto";
          const ms = typeof data.latency_ms === "number" ? `${data.latency_ms}ms` : "";
          setDetectedBadge(ms ? `${langLabel} • ${ms}` : langLabel);
          setSelfCorrected(
            Array.isArray(data.edits_applied) &&
              data.edits_applied.includes("resolved_self_corrections")
          );

          if (finalText) {
            const nextValue = value ? `${value} ${finalText}` : finalText;
            onChange(nextValue);
            if (data.detected_language && onDetectedLang) {
              onDetectedLang(String(data.detected_language));
            }
            onFinalTranscript?.(finalText, data.detected_language || null);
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
      setRecording(true);
      timerRef.current = setInterval(() => setElapsedSec((s) => s + 1), 1000);
    } catch {
      setNotice("Microphone permission denied. Allow mic access or type directly.");
    }
  };

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label
          htmlFor={id}
          className="text-[11px] font-medium uppercase tracking-[0.14em] text-[#5A6B4F]"
        >
          {label}
        </label>

        <div className="flex flex-wrap items-center gap-1.5">
          {detectedBadge ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-[#243415]/15 bg-[#FBF9EE] px-2.5 py-0.5 text-[11px] font-medium text-[#243415]">
              <Globe className="h-3 w-3 text-[#4E7D3A]" />
              <span>{detectedBadge}</span>
            </span>
          ) : null}

          {selfCorrected ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-[#E8F4E2] px-2 py-0.5 text-[10px] font-medium text-[#1D4225]">
              <Sparkles className="h-2.5 w-2.5" />
              <span>Self-Corrected</span>
            </span>
          ) : null}

          <button
            type="button"
            onClick={() => void toggleRecord()}
            disabled={transcribing}
            className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-full px-3.5 text-xs font-medium transition-colors ${
              recording
                ? "bg-[#8E2424] text-white"
                : "border border-[#4E7D3A]/35 bg-[#E8F4E2] text-[#1D4225] hover:bg-[#d8ecd0]"
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                recording
                  ? "bg-white animate-pulse"
                  : engineReady
                  ? "bg-[#2E7D32]"
                  : "bg-[#D97706]"
              }`}
              aria-hidden="true"
            />
            {recording ? (
              <>
                <Square className="h-3 w-3" />
                <span>Stop ({elapsedSec}s)</span>
              </>
            ) : (
              <>
                <Mic className="h-3.5 w-3.5" />
                <span>{transcribing ? "Cleaning..." : "Voice Dictate"}</span>
              </>
            )}
          </button>
        </div>
      </div>

      {multiline ? (
        <textarea
          id={id}
          rows={rows}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className="sf-input w-full px-3.5 py-2.5 text-sm"
        />
      ) : (
        <input
          id={id}
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className="sf-input min-h-[46px] w-full px-3.5 text-sm"
        />
      )}

      {notice ? (
        <p role="status" className="text-xs text-[#8E2424]">
          {notice}
        </p>
      ) : null}
    </div>
  );
}
