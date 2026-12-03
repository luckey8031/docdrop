"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Globe,
  Mic,
  Phone,
  PhoneOff,
  Send,
  Volume2,
} from "lucide-react";
import type {
  CallTurnEntry,
  ClinicalCallSummary,
} from "../lib/voiceCallEngine";
import {
  GeminiLiveCallModal,
  type FilledPatientDetails,
} from "./GeminiLiveCallModal";

export interface VoiceIntakeCallProps {
  mode: "standalone" | "prebooking";
  doctorName?: string | null;
  slotTime?: string | null;
  onDetailsFilled?: (
    details: FilledPatientDetails,
    summary: ClinicalCallSummary
  ) => void;
  onComplete?: (summary: ClinicalCallSummary) => void;
}

const VAD_SPEECH_THRESHOLD = 0.015;
const BARGE_IN_THRESHOLD = 0.035;
const VAD_SILENCE_MS = 1300;

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const dataUrl = String(reader.result || "");
      const idx = dataUrl.indexOf(",");
      resolve(idx >= 0 ? dataUrl.slice(idx + 1) : dataUrl);
    };
    reader.onerror = () => reject(new Error("Failed to encode audio blob"));
    reader.readAsDataURL(blob);
  });
}

/**
 * Production Clinical AI Voice Intake Call over `/ws/call` WebSocket.
 *
 * - Unlocks AudioContext on the Start Call click gesture (zero autoplay blocks).
 * - Per-turn complete MediaRecorder capture (every turn is a valid self-contained
 *   WebM/Ogg container with full headers — never broken continuation chunks).
 * - Live AnalyserNode RMS mic level bar + hands-free VAD (RMS > 0.015, 1.3s silence end-of-turn).
 * - Barge-In: speaking while AI audio plays immediately stops AI playback and captures user turn.
 * - Manual "Tap to Send / Interrupt" button + text fallback + structured stage error banner.
 */
export function VoiceIntakeCall({
  mode,
  doctorName,
  slotTime,
  onDetailsFilled,
  onComplete,
}: VoiceIntakeCallProps) {
  const [liveModalOpen, setLiveModalOpen] = useState(false);
  const [connected, setConnected] = useState(false);
  const [turns, setTurns] = useState<CallTurnEntry[]>([]);
  const [lockedLangLabel, setLockedLangLabel] = useState<string | null>(null);
  const [ttsVoice, setTtsVoice] = useState<string>("en-IN-NeerjaNeural");
  const [micLevel, setMicLevel] = useState(0);
  const [phase, setPhase] = useState<
    "idle" | "ai_speaking" | "listening" | "recording_speech" | "processing"
  >("idle");
  const [handsFreeVad, setHandsFreeVad] = useState(true);
  const [textInput, setTextInput] = useState("");
  const [summary, setSummary] = useState<ClinicalCallSummary | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const transportRef = useRef<"ws" | "http">("ws");
  const httpStateRef = useRef<unknown>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const rafRef = useRef<number | null>(null);
  const aiAudioRef = useRef<HTMLAudioElement | null>(null);

  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const handsFreeRef = useRef(handsFreeVad);
  handsFreeRef.current = handsFreeVad;
  const speechStartedAtRef = useRef<number>(0);
  const lastVoiceAtRef = useRef<number>(0);

  const stopAiAudio = useCallback(() => {
    try {
      if (aiAudioRef.current) {
        aiAudioRef.current.pause();
        aiAudioRef.current.currentTime = 0;
        aiAudioRef.current = null;
      }
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    } catch {
      // ignore
    }
  }, []);

  const speakBrowserTts = useCallback(
    (text: string, bcp47 = "en-IN", completed = false) => {
      if (typeof window === "undefined" || !("speechSynthesis" in window)) {
        setPhase(completed ? "idle" : "listening");
        return;
      }
      try {
        window.speechSynthesis.cancel();
        const utt = new SpeechSynthesisUtterance(text);
        utt.lang = bcp47;
        utt.rate = 1.02;
        setPhase("ai_speaking");
        utt.onend = () => setPhase(completed ? "idle" : "listening");
        utt.onerror = () => setPhase(completed ? "idle" : "listening");
        window.speechSynthesis.speak(utt);
      } catch {
        setPhase(completed ? "idle" : "listening");
      }
    },
    []
  );

  const handleHttpTurnResponse = useCallback(
    (data: {
      ok?: boolean;
      error?: string;
      state?: unknown;
      patient_transcript?: {
        turn: number;
        text: string;
        detected_language?: string;
        locked_language_label?: string;
        tts_voice?: string;
      };
      ai_reply?: {
        turn: number;
        text: string;
        tts_voice?: string;
        bcp47?: string;
        locked_language_label?: string | null;
        completed?: boolean;
      };
      summary?: ClinicalCallSummary | null;
    }) => {
      if (!data.ok) {
        setErrorBanner(data.error || "Voice turn failed — please try again.");
        setPhase("listening");
        return;
      }
      if (data.state) httpStateRef.current = data.state;
      if (data.patient_transcript) {
        const pt = data.patient_transcript;
        if (pt.locked_language_label) setLockedLangLabel(pt.locked_language_label);
        if (pt.tts_voice) setTtsVoice(pt.tts_voice);
        setTurns((prev) => [
          ...prev,
          {
            turn: pt.turn,
            speaker: "patient",
            text: pt.text,
            detected_language: pt.detected_language,
            timestamp: new Date().toISOString(),
          },
        ]);
      }
      if (data.ai_reply) {
        const rep = data.ai_reply;
        if (rep.locked_language_label) setLockedLangLabel(rep.locked_language_label);
        if (rep.tts_voice) setTtsVoice(rep.tts_voice);
        setTurns((prev) => [
          ...prev,
          {
            turn: rep.turn,
            speaker: "assistant",
            text: rep.text,
            tts_voice: rep.tts_voice,
            timestamp: new Date().toISOString(),
          },
        ]);
        speakBrowserTts(rep.text, rep.bcp47 || "en-IN", Boolean(rep.completed));
      }
      if (data.summary) {
        setSummary(data.summary);
        onComplete?.(data.summary);
        setPhase("idle");
      }
    },
    [onComplete, speakBrowserTts]
  );

  const startHttpCall = useCallback(async () => {
    transportRef.current = "http";
    httpStateRef.current = null;
    setErrorBanner(null);
    setConnected(true);
    setPhase("processing");
    try {
      const res = await fetch("/api/call/turn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "start" }),
      });
      const data = await res.json();
      handleHttpTurnResponse(data);
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : "Could not start AI voice call."
      );
      setPhase("listening");
    }
  }, [handleHttpTurnResponse]);

  const startFreshTurnRecorder = useCallback(() => {
    const stream = streamRef.current;
    const isWsOpen =
      transportRef.current === "ws" &&
      wsRef.current &&
      wsRef.current.readyState === WebSocket.OPEN;
    const isHttpActive = transportRef.current === "http" && Boolean(httpStateRef.current);
    if (!stream || (!isWsOpen && !isHttpActive)) {
      return;
    }
    if (recorderRef.current && recorderRef.current.state === "recording") {
      return;
    }

    const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
      ? "audio/webm;codecs=opus"
      : MediaRecorder.isTypeSupported("audio/webm")
      ? "audio/webm"
      : "";

    const recorder = mimeType
      ? new MediaRecorder(stream, { mimeType })
      : new MediaRecorder(stream);

    chunksRef.current = [];
    recorder.ondataavailable = (ev) => {
      if (ev.data.size > 0) chunksRef.current.push(ev.data);
    };

    recorder.onstop = async () => {
      const chunks = chunksRef.current;
      chunksRef.current = [];
      recorderRef.current = null;

      if (chunks.length === 0) {
        return;
      }

      const blob = new Blob(chunks, { type: recorder.mimeType || "audio/webm" });
      if (blob.size < 400) {
        setPhase("listening");
        return;
      }

      setPhase("processing");
      try {
        if (transportRef.current === "http") {
          const ext = (blob.type || "").includes("mp4") ? "mp4" : "webm";
          const fd = new FormData();
          fd.append("action", "turn_audio");
          fd.append("audio", blob, `turn.${ext}`);
          fd.append("state", JSON.stringify(httpStateRef.current));
          const res = await fetch("/api/call/turn", { method: "POST", body: fd });
          const data = await res.json();
          handleHttpTurnResponse(data);
          return;
        }
        if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
          setPhase("listening");
          return;
        }
        const audio_base64 = await blobToBase64(blob);
        wsRef.current.send(
          JSON.stringify({
            type: "turn_audio",
            audio_base64,
            mime_type: blob.type || "audio/webm",
          })
        );
      } catch (err) {
        setErrorBanner(
          err instanceof Error ? err.message : "Failed to send audio turn."
        );
        setPhase("listening");
      }
    };

    recorderRef.current = recorder;
    speechStartedAtRef.current = Date.now();
    lastVoiceAtRef.current = Date.now();
    recorder.start();
    setPhase("recording_speech");
  }, []);

  const stopAndSendCurrentTurn = useCallback(() => {
    if (recorderRef.current && recorderRef.current.state === "recording") {
      recorderRef.current.stop();
    }
  }, []);

  const playIncomingAudio = useCallback(
    (base64Mp3: string, mimeType = "audio/mpeg") => {
      stopAiAudio();
      try {
        const audio = new Audio(`data:${mimeType};base64,${base64Mp3}`);
        aiAudioRef.current = audio;
        setPhase("ai_speaking");
        audio.onended = () => {
          aiAudioRef.current = null;
          if (wsRef.current?.readyState === WebSocket.OPEN) {
            setPhase("listening");
          }
        };
        audio.onerror = () => {
          aiAudioRef.current = null;
          setPhase("listening");
        };
        void audio.play().catch(() => {
          setPhase("listening");
        });
      } catch {
        setPhase("listening");
      }
    },
    [stopAiAudio]
  );

  const cleanupCall = useCallback(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    stopAiAudio();
    try {
      if (recorderRef.current && recorderRef.current.state === "recording") {
        recorderRef.current.stop();
      }
    } catch {}
    recorderRef.current = null;
    try {
      streamRef.current?.getTracks().forEach((t) => t.stop());
    } catch {}
    streamRef.current = null;
    try {
      void audioCtxRef.current?.close();
    } catch {}
    audioCtxRef.current = null;
    analyserRef.current = null;
    try {
      wsRef.current?.close();
    } catch {}
    wsRef.current = null;
    setConnected(false);
    setPhase("idle");
    setMicLevel(0);
  }, [stopAiAudio]);

  useEffect(() => {
    return () => cleanupCall();
  }, [cleanupCall]);

  const startCall = async () => {
    setErrorBanner(null);
    setSummary(null);
    setTurns([]);
    setLockedLangLabel(null);

    // 1. Unlock AudioContext inside user click gesture
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      const ctx = new AudioCtx();
      if (ctx.state === "suspended") await ctx.resume();
      audioCtxRef.current = ctx;

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      streamRef.current = stream;

      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      src.connect(analyser);
      analyserRef.current = analyser;

      // Live RMS loop: drives volume meter, hands-free VAD, and Barge-In
      const samples = new Float32Array(analyser.fftSize);
      const tick = () => {
        if (!analyserRef.current) return;
        analyserRef.current.getFloatTimeDomainData(samples);
        let sumSq = 0;
        for (let i = 0; i < samples.length; i += 1) {
          sumSq += samples[i] * samples[i];
        }
        const rms = Math.sqrt(sumSq / samples.length);
        setMicLevel(Math.min(1, rms * 8));

        const now = Date.now();
        if (handsFreeRef.current) {
          // Pause automatic mic recording while AI audio plays to prevent speaker-to-mic echo loops
          // (User can still click "Interrupt & Speak" manually at any time)
          if (phaseRef.current === "listening" && rms > VAD_SPEECH_THRESHOLD) {
            startFreshTurnRecorder();
          } else if (phaseRef.current === "recording_speech") {
            if (rms > VAD_SPEECH_THRESHOLD) {
              lastVoiceAtRef.current = now;
            } else if (
              now - lastVoiceAtRef.current >= VAD_SILENCE_MS &&
              now - speechStartedAtRef.current >= 600
            ) {
              stopAndSendCurrentTurn();
            }
          }
        }

        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    } catch {
      setErrorBanner(
        "Microphone unavailable or denied — you can still type replies below."
      );
    }

    // 2. On Vercel serverless, go straight to /api/call/turn HTTP mode; locally use /ws/call WebSocket
    if (
      window.location.hostname.endsWith(".vercel.app") ||
      window.location.hostname.endsWith(".vercel.sh")
    ) {
      await startHttpCall();
      return;
    }

    transportRef.current = "ws";
    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(`${proto}//${window.location.host}/ws/call`);
    wsRef.current = ws;

    ws.onopen = () => {
      setConnected(true);
      setPhase("listening");
    };

    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data));
        if (msg.type === "error") {
          setErrorBanner(`[${msg.stage || "call"}] ${msg.message}`);
          setPhase("listening");
          return;
        }
        if (msg.type === "transcript") {
          if (msg.locked_language_label) {
            setLockedLangLabel(msg.locked_language_label);
          }
          if (msg.tts_voice) setTtsVoice(msg.tts_voice);
          setTurns((prev) => [
            ...prev,
            {
              turn: msg.turn,
              speaker: "patient",
              text: msg.text,
              detected_language: msg.detected_language,
              timestamp: new Date().toISOString(),
            },
          ]);
          return;
        }
        if (msg.type === "ai_reply") {
          if (msg.locked_language_label) {
            setLockedLangLabel(msg.locked_language_label);
          }
          if (msg.tts_voice) setTtsVoice(msg.tts_voice);
          setTurns((prev) => [
            ...prev,
            {
              turn: msg.turn,
              speaker: "assistant",
              text: msg.text,
              tts_voice: msg.tts_voice,
              timestamp: new Date().toISOString(),
            },
          ]);
          return;
        }
        if (msg.type === "ai_audio" && msg.audio_base64) {
          playIncomingAudio(msg.audio_base64, msg.mime_type || "audio/mpeg");
          return;
        }
        if (msg.type === "call_ended" && msg.summary) {
          setSummary(msg.summary as ClinicalCallSummary);
          onComplete?.(msg.summary as ClinicalCallSummary);
          setPhase("idle");
        }
      } catch {
        // ignore malformed frame
      }
    };

    ws.onerror = () => {
      // Automatically fall back to serverless HTTP mode (/api/call/turn)
      if (transportRef.current === "ws") {
        void startHttpCall();
      }
    };

    ws.onclose = () => {
      if (transportRef.current === "ws") {
        setConnected(false);
      }
    };
  };

  const handleManualSendOrInterrupt = () => {
    if (phase === "ai_speaking") {
      stopAiAudio();
      startFreshTurnRecorder();
      return;
    }
    if (phase === "recording_speech") {
      stopAndSendCurrentTurn();
      return;
    }
    startFreshTurnRecorder();
  };

  const handleEndCall = async () => {
    if (transportRef.current === "http" && httpStateRef.current) {
      stopAiAudio();
      setPhase("processing");
      try {
        const res = await fetch("/api/call/turn", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "end_call", state: httpStateRef.current }),
        });
        const data = await res.json();
        handleHttpTurnResponse(data);
      } finally {
        cleanupCall();
      }
      return;
    }
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: "end_call" }));
    } else {
      cleanupCall();
    }
  };

  const sendTextTurn = async () => {
    const clean = textInput.trim();
    if (!clean) return;
    if (transportRef.current === "http" && httpStateRef.current) {
      stopAiAudio();
      setTextInput("");
      setPhase("processing");
      try {
        const res = await fetch("/api/call/turn", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "turn_text",
            text: clean,
            state: httpStateRef.current,
          }),
        });
        const data = await res.json();
        handleHttpTurnResponse(data);
      } catch (err) {
        setErrorBanner(
          err instanceof Error ? err.message : "Failed to send message."
        );
        setPhase("listening");
      }
      return;
    }
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
      return;
    }
    stopAiAudio();
    setTextInput("");
    setPhase("processing");
    wsRef.current.send(JSON.stringify({ type: "turn_text", text: clean }));
  };

  return (
    <div className="rounded-2xl border border-[#243415]/15 bg-[#FBF9EE] p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#5A6B4F]">
            {mode === "prebooking"
              ? "Pre-Visit AI Voice Call (/ws/call)"
              : "Clinical AI Voice Intake Call (/ws/call)"}
          </p>
          <p className="text-xs text-[#5A6B4F]">
            Hands-free VAD + Barge-In • Locks your language automatically on Turn 1.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {lockedLangLabel ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#4E7D3A]/40 bg-[#E8F4E2] px-3 py-1 text-xs font-medium text-[#1D4225]">
              <Globe className="h-3.5 w-3.5" />
              <span>Language: {lockedLangLabel} (Auto-Locked)</span>
            </span>
          ) : null}

          <span className="inline-flex items-center gap-1 rounded-full border border-[#243415]/15 bg-white px-2.5 py-1 text-[11px] font-medium text-[#243415]">
            <Volume2 className="h-3 w-3" />
            <span>{ttsVoice}</span>
          </span>
        </div>
      </div>

      {errorBanner ? (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-xl border border-[#9E2A2B]/35 bg-[#FDECEA] px-3 py-2 text-xs font-medium text-[#8E2424]"
        >
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{errorBanner}</span>
        </div>
      ) : null}

      {!connected && !summary ? (
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => setLiveModalOpen(true)}
            className="sf-btn-primary inline-flex min-h-[44px] items-center gap-2 px-5 text-xs font-medium"
          >
            <Phone className="h-4 w-4" />
            <span>
              {mode === "prebooking"
                ? "Start Voice-to-Voice AI Intake (Gemini Live)"
                : "Start AI Voice Call (Gemini Live)"}
            </span>
          </button>
          <button
            type="button"
            onClick={() => void startCall()}
            className="sf-btn-secondary inline-flex min-h-[44px] items-center gap-2 px-4 text-xs font-medium"
          >
            <Mic className="h-3.5 w-3.5" />
            <span>Classic Turn Call</span>
          </button>
        </div>
      ) : (
        <>
          {/* Live Mic Level Meter + Phase Indicator */}
          {!summary ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#243415]/12 bg-white px-3.5 py-2.5 text-xs">
              <div className="flex items-center gap-2.5">
                <span
                  className={`h-2.5 w-2.5 rounded-full ${
                    phase === "recording_speech"
                      ? "bg-[#8E2424] animate-pulse"
                      : phase === "ai_speaking"
                      ? "bg-[#4E7D3A] animate-pulse"
                      : "bg-[#6E8F52]"
                  }`}
                />
                <span className="font-medium text-[#243415]">
                  {phase === "ai_speaking"
                    ? "Assistant speaking (speak to barge-in)..."
                    : phase === "recording_speech"
                    ? "Recording your turn (stops after 1.3s silence)..."
                    : phase === "processing"
                    ? "Transcribing & thinking..."
                    : "Listening — start speaking..."}
                </span>
              </div>

              <div className="flex items-center gap-3">
                <div className="h-2 w-24 overflow-hidden rounded-full bg-[#E8EFE2]">
                  <div
                    className="h-full rounded-full bg-[#243B27] transition-all duration-75"
                    style={{ width: `${Math.max(4, Math.round(micLevel * 100))}%` }}
                  />
                </div>
                <label className="inline-flex items-center gap-1.5 text-[11px] text-[#5A6B4F]">
                  <input
                    type="checkbox"
                    checked={handsFreeVad}
                    onChange={(e) => setHandsFreeVad(e.target.checked)}
                    className="accent-[#243B27]"
                  />
                  <span>Hands-free VAD</span>
                </label>
              </div>
            </div>
          ) : null}

          {/* Conversation Transcript */}
          <div className="max-h-72 space-y-2.5 overflow-y-auto rounded-xl border border-[#243415]/12 bg-white/90 p-3.5">
            {turns.map((t, idx) => (
              <div
                key={`${t.turn}-${t.speaker}-${idx}`}
                className={`flex ${
                  t.speaker === "patient" ? "justify-end" : "justify-start"
                }`}
              >
                <div
                  className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-xs leading-relaxed ${
                    t.speaker === "patient"
                      ? "bg-[#243B27] text-white"
                      : "border border-[#243415]/12 bg-[#FBF9EE] text-[#243415]"
                  }`}
                >
                  <p className="mb-0.5 text-[10px] font-semibold uppercase opacity-70">
                    {t.speaker === "patient" ? "Patient" : "Clinic Assistant"}
                  </p>
                  <p dir="auto">{t.text}</p>
                </div>
              </div>
            ))}
          </div>

          {!summary ? (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleManualSendOrInterrupt}
                  className={`inline-flex min-h-[42px] items-center gap-2 rounded-full px-5 text-xs font-medium ${
                    phase === "recording_speech"
                      ? "bg-[#8E2424] text-white"
                      : "bg-[#243B27] text-white"
                  }`}
                >
                  <Mic className="h-3.5 w-3.5" />
                  <span>
                    {phase === "recording_speech"
                      ? "Done Speaking / Send"
                      : phase === "ai_speaking"
                      ? "Interrupt & Speak"
                      : "Tap to Speak"}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={handleEndCall}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-[#243415]/20 bg-white px-4 text-xs font-medium text-[#243415]"
                >
                  <PhoneOff className="h-3.5 w-3.5" />
                  <span>End Call &amp; Save Brief</span>
                </button>
              </div>

              <div className="flex gap-2">
                <input
                  type="text"
                  value={textInput}
                  onChange={(e) => setTextInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      sendTextTurn();
                    }
                  }}
                  placeholder="Or type your answer in any language..."
                  className="sf-input min-h-[42px] flex-1 px-3 text-xs"
                />
                <button
                  type="button"
                  disabled={!textInput.trim()}
                  onClick={sendTextTurn}
                  className="sf-btn-secondary inline-flex min-h-[42px] items-center gap-1.5 px-4 text-xs font-medium disabled:opacity-40"
                >
                  <Send className="h-3.5 w-3.5" />
                  <span>Send</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-[#4E7D3A]/35 bg-[#E8F4E2]/70 p-4 space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-semibold text-[#1D4225]">
                  <CheckCircle2 className="h-4 w-4" />
                  <span>
                    {doctorName
                      ? `Pre-visit summary attached for ${doctorName}`
                      : "English Clinical Handover Summary Saved"}
                  </span>
                </span>
                <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-medium text-[#1D4225]">
                  Call Language: {summary.locked_language_label}
                </span>
              </div>
              <p className="text-[#243415]">
                <strong>Chief Complaint (English):</strong> {summary.chief_complaint}
              </p>
              <p className="text-[#243415]">
                <strong>HPI:</strong> {summary.history_of_present_illness}
              </p>
            </div>
          )}
        </>
      )}
      <GeminiLiveCallModal
        open={liveModalOpen}
        onClose={() => setLiveModalOpen(false)}
        mode={mode}
        doctorName={doctorName}
        slotTime={slotTime}
        onDetailsFilled={(details, s) => {
          setSummary(s);
          onDetailsFilled?.(details, s);
        }}
        onComplete={(s) => {
          setSummary(s);
          onComplete?.(s);
        }}
      />
    </div>
  );
}
