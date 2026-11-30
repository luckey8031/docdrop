"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Globe, Keyboard, Mic, Square } from "lucide-react";

export interface LocalVoiceDictationProps {
  /** Called with cleaned text to insert into the active input or controlled field */
  onTranscript?: (result: {
    raw_text: string;
    clean_text: string;
    detected_language: string;
    duration_ms: number;
  }) => void;
  /** Optional ref to a specific textarea/input; if omitted, inserts into document.activeElement */
  targetRef?: React.RefObject<HTMLInputElement | HTMLTextAreaElement | null>;
  /** Keyboard shortcut mode: "toggle" (Alt+Shift+V) or "hold" (hold Right-Alt / F8) */
  shortcutMode?: "toggle" | "hold";
  compact?: boolean;
}

function insertTextIntoElement(
  el: HTMLInputElement | HTMLTextAreaElement,
  text: string
): void {
  const start = el.selectionStart ?? el.value.length;
  const end = el.selectionEnd ?? el.value.length;
  const prefix = el.value.slice(0, start);
  const suffix = el.value.slice(end);
  const spacer = prefix && !/\s$/.test(prefix) ? " " : "";
  const nextValue = `${prefix}${spacer}${text}${suffix}`;

  // Trigger React-compatible value setter + input event
  const proto =
    el instanceof HTMLTextAreaElement
      ? window.HTMLTextAreaElement.prototype
      : window.HTMLInputElement.prototype;
  const nativeSetter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  if (nativeSetter) {
    nativeSetter.call(el, nextValue);
  } else {
    el.value = nextValue;
  }
  el.dispatchEvent(new Event("input", { bubbles: true }));
  const cursor = prefix.length + spacer.length + text.length;
  el.setSelectionRange(cursor, cursor);
  el.focus();
}

/**
 * Reusable, low-latency, zero-API-key Local Voice Dictation Widget.
 * - Captures microphone audio via browser MediaRecorder API
 * - Sends to `/api/voice/transcribe` (ffmpeg 16 kHz mono PCM16 -> local whisper-server -> Wispr-style cleaner)
 * - Real-time visual waveform bars & recording timer
 * - Keyboard shortcut support (Alt+Shift+V toggle or hold F8 Push-to-Talk)
 * - Auto-detected language badge display
 * - Automatically inserts cleaned text into the active input field or controlled target
 */
export function LocalVoiceDictation({
  onTranscript,
  targetRef,
  shortcutMode = "toggle",
  compact = false,
}: LocalVoiceDictationProps) {
  const [serverReady, setServerReady] = useState<boolean | null>(null);
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [level, setLevel] = useState(0.15);
  const [detectedLang, setDetectedLang] = useState<string | null>(null);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const rafRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const lastFocusedRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);

  useEffect(() => {
    let mounted = true;
    fetch("/api/voice/transcribe", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        if (mounted) setServerReady(Boolean(d?.ok));
      })
      .catch(() => {
        if (mounted) setServerReady(false);
      });

    const handleFocusIn = (ev: FocusEvent) => {
      const target = ev.target;
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement
      ) {
        lastFocusedRef.current = target;
      }
    };
    window.addEventListener("focusin", handleFocusIn);

    return () => {
      mounted = false;
      window.removeEventListener("focusin", handleFocusIn);
      if (timerRef.current) clearInterval(timerRef.current);
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      try {
        recorderRef.current?.stop();
        streamRef.current?.getTracks().forEach((t) => t.stop());
        void audioCtxRef.current?.close();
      } catch {
        // ignore
      }
    };
  }, []);

  const stopMeter = () => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    try {
      void audioCtxRef.current?.close();
    } catch {
      // ignore
    }
    audioCtxRef.current = null;
    setLevel(0.15);
  };

  const startRecording = useCallback(async () => {
    if (recording || transcribing) return;
    setNotice(null);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
        },
      });
      streamRef.current = stream;

      // Live audio level meter for waveform visual feedback
      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext })
            .webkitAudioContext;
        const ctx = new AudioCtx();
        const src = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        src.connect(analyser);
        audioCtxRef.current = ctx;
        const data = new Uint8Array(analyser.frequencyBinCount);
        const tick = () => {
          analyser.getByteTimeDomainData(data);
          let sum = 0;
          for (let i = 0; i < data.length; i += 1) {
            const v = (data[i] - 128) / 128;
            sum += v * v;
          }
          setLevel(Math.min(1, Math.max(0.12, Math.sqrt(sum / data.length) * 4)));
          rafRef.current = requestAnimationFrame(tick);
        };
        rafRef.current = requestAnimationFrame(tick);
      } catch {
        // optional meter
      }

      const preferredMime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : MediaRecorder.isTypeSupported("audio/webm")
        ? "audio/webm"
        : "";
      const recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream);

      chunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        stopMeter();
        stream.getTracks().forEach((t) => t.stop());
        streamRef.current = null;

        const mime = recorder.mimeType || "audio/webm";
        const blob = new Blob(chunksRef.current, { type: mime });
        if (blob.size < 256) {
          setNotice("Recording too short — hold slightly longer and speak.");
          return;
        }

        setTranscribing(true);
        try {
          const fd = new FormData();
          fd.append("audio", blob, "dictation.webm");
          const res = await fetch("/api/voice/transcribe", {
            method: "POST",
            body: fd,
          });
          const data = await res.json();
          if (!res.ok || !data.ok) {
            throw new Error(data.error || "Local whisper-server unavailable.");
          }

          setServerReady(true);
          setDetectedLang(data.detected_language || "auto");
          setLatencyMs(typeof data.duration_ms === "number" ? data.duration_ms : null);

          const cleanText = String(data.clean_text || "").trim();
          if (cleanText) {
            onTranscript?.({
              raw_text: String(data.raw_text || ""),
              clean_text: cleanText,
              detected_language: String(data.detected_language || "auto"),
              duration_ms: Number(data.duration_ms || 0),
            });

            const target = targetRef?.current ?? lastFocusedRef.current;
            if (target && !onTranscript) {
              insertTextIntoElement(target, cleanText);
            }
          } else {
            setNotice("No speech detected (VAD skipped silence).");
          }
        } catch (err) {
          setNotice(
            err instanceof Error
              ? err.message
              : "Could not reach /api/voice/transcribe."
          );
        } finally {
          setTranscribing(false);
        }
      };

      recorderRef.current = recorder;
      setElapsedMs(0);
      const started = Date.now();
      timerRef.current = setInterval(() => {
        setElapsedMs(Date.now() - started);
      }, 100);
      recorder.start();
      setRecording(true);
    } catch {
      setNotice("Microphone permission denied. Allow mic access in browser settings.");
    }
  }, [onTranscript, recording, targetRef, transcribing]);

  const stopRecording = useCallback(() => {
    if (!recording) return;
    setRecording(false);
    try {
      recorderRef.current?.stop();
    } catch {
      stopMeter();
    }
  }, [recording]);

  // Keyboard shortcut: Alt+Shift+V (toggle) or F8 (push-to-talk hold)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (shortcutMode === "toggle" && e.altKey && e.shiftKey && e.code === "KeyV") {
        e.preventDefault();
        if (recording) stopRecording();
        else void startRecording();
      } else if (shortcutMode === "hold" && e.code === "F8" && !e.repeat) {
        e.preventDefault();
        void startRecording();
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (shortcutMode === "hold" && e.code === "F8") {
        e.preventDefault();
        stopRecording();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [recording, shortcutMode, startRecording, stopRecording]);

  const secDisplay = (elapsedMs / 1000).toFixed(1);

  return (
    <div className="inline-flex flex-wrap items-center gap-2">
      <button
        type="button"
        disabled={transcribing}
        onClick={() => (recording ? stopRecording() : void startRecording())}
        title={
          shortcutMode === "toggle"
            ? "Local Whisper Dictation (Shortcut: Alt+Shift+V)"
            : "Hold F8 or click for Local Whisper Dictation"
        }
        className={`inline-flex min-h-[38px] items-center gap-2 rounded-full px-3.5 text-xs font-medium transition-all ${
          recording
            ? "bg-[#8E2424] text-white shadow-sm"
            : "border border-[#4E7D3A]/40 bg-[#E8F4E2] text-[#1D4225] hover:bg-[#d8ecd0]"
        }`}
      >
        {recording ? (
          <>
            <Square className="h-3 w-3" />
            <span className="inline-flex items-end gap-0.5 h-3.5" aria-hidden="true">
              {[0.55, 1, 0.75, 0.9].map((mul, idx) => (
                <span
                  key={idx}
                  className="w-0.5 rounded-full bg-white transition-all duration-75"
                  style={{ height: `${Math.max(25, Math.round(level * mul * 100))}%` }}
                />
              ))}
            </span>
            <span className="font-mono">{secDisplay}s</span>
          </>
        ) : (
          <>
            <Mic className="h-3.5 w-3.5" />
            <span>
              {transcribing
                ? "Cleaning..."
                : compact
                ? "Local Voice"
                : "Local Whisper (Auto)"}
            </span>
          </>
        )}
      </button>

      {detectedLang ? (
        <span className="inline-flex items-center gap-1 rounded-full border border-[#243415]/15 bg-[#FBF9EE] px-2.5 py-1 text-[11px] font-medium text-[#243415]">
          <Globe className="h-3 w-3 text-[#4E7D3A]" />
          <span>{detectedLang.toUpperCase()}</span>
          {latencyMs !== null ? (
            <span className="font-mono text-[#5A6B4F]">• {latencyMs}ms</span>
          ) : null}
        </span>
      ) : null}

      {!compact ? (
        <span className="inline-flex items-center gap-1 text-[11px] text-[#5A6B4F]">
          <Keyboard className="h-3 w-3" />
          <span>{shortcutMode === "toggle" ? "Alt+Shift+V" : "Hold F8"}</span>
        </span>
      ) : null}

      {serverReady === false && !notice ? (
        <span className="text-[11px] text-[#7A450A]">
          Start local server: <code>bash scripts/start_voice_server.sh</code>
        </span>
      ) : null}

      {notice ? (
        <span role="status" className="text-[11px] font-medium text-[#8E2424]">
          {notice}
        </span>
      ) : null}
    </div>
  );
}
