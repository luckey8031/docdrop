"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { GoogleGenAI, Modality, Type } from "@google/genai";
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Mic,
  MicOff,
  PhoneOff,
  Send,
  Sparkles,
  Volume2,
  X,
} from "lucide-react";
import type { ClinicalCallSummary } from "../lib/voiceCallEngine";

export interface FilledPatientDetails {
  patient_name: string;
  age: number;
  gender: string | null;
  phone: string | null;
  chief_complaint: string;
  symptoms: string[];
  red_flags: string[];
  medications_and_allergies: string;
  detected_language: string;
}

export interface GeminiLiveCallModalProps {
  open: boolean;
  onClose: () => void;
  mode: "standalone" | "prebooking";
  doctorName?: string | null;
  slotTime?: string | null;
  customContext?: string;
  onDetailsFilled?: (
    details: FilledPatientDetails,
    summary: ClinicalCallSummary
  ) => void;
  onComplete?: (summary: ClinicalCallSummary) => void;
}

interface LiveTranscriptBubble {
  id: string;
  speaker: "patient" | "assistant";
  text: string;
  timestamp: string;
}

interface EnvContextInfo {
  clinicName: string;
  envLabel: string;
  waitingCount: number;
  nowServingToken: number | null;
  doctorName: string | null;
  slotTime: string | null;
}

function downsampleTo16kPcmBase64(
  input: Float32Array,
  inputSampleRate: number
): string {
  const targetRate = 16000;
  const ratio = inputSampleRate / targetRate;
  const outLength = Math.max(1, Math.floor(input.length / ratio));
  const pcm16 = new Int16Array(outLength);

  for (let i = 0; i < outLength; i += 1) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    let count = 0;
    for (let j = start; j < end; j += 1) {
      sum += input[j];
      count += 1;
    }
    const sample = count > 0 ? sum / count : 0;
    const clamped = Math.max(-1, Math.min(1, sample));
    pcm16[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
  }

  const bytes = new Uint8Array(pcm16.buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function decodePcm24kBase64ToFloat32(base64: string): Float32Array {
  try {
    const normalized = base64
      .replace(/-/g, "+")
      .replace(/_/g, "/")
      .replace(/\s+/g, "");
    const padded =
      normalized.length % 4 === 0
        ? normalized
        : normalized + "=".repeat(4 - (normalized.length % 4));
    const binary = atob(padded);
    const len = binary.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    const view = new DataView(bytes.buffer);
    const samples = Math.floor(len / 2);
    const out = new Float32Array(samples);
    for (let i = 0; i < samples; i += 1) {
      out[i] = view.getInt16(i * 2, true) / 32768;
    }
    return out;
  } catch {
    return new Float32Array(0);
  }
}

async function parseJsonSafe<T>(res: Response): Promise<T> {
  const text = await res.text();
  if (!text.trim()) return {} as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(
      `Server returned non-JSON response (HTTP ${res.status}). Please refresh and retry.`
    );
  }
}

export function GeminiLiveCallModal({
  open,
  onClose,
  mode,
  doctorName,
  slotTime,
  customContext,
  onDetailsFilled,
  onComplete,
}: GeminiLiveCallModalProps) {
  const [status, setStatus] = useState<
    "connecting" | "live" | "ai_speaking" | "saving" | "error"
  >("connecting");
  const [toolState, setToolState] = useState<
    "idle" | "filling" | "retrying" | "filled"
  >("idle");
  const [filledDetails, setFilledDetails] =
    useState<FilledPatientDetails | null>(null);
  const [muted, setMuted] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [modelName, setModelName] = useState("gemini-3.1-flash-live-preview");
  const [envInfo, setEnvInfo] = useState<EnvContextInfo | null>(null);
  const [bubbles, setBubbles] = useState<LiveTranscriptBubble[]>([]);
  const [textInput, setTextInput] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const sessionRef = useRef<{
    sendRealtimeInput: (input: Record<string, unknown>) => void;
    sendToolResponse: (input: Record<string, unknown>) => void;
    close: () => void;
  } | null>(null);
  const filledSummaryRef = useRef<ClinicalCallSummary | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const micCtxRef = useRef<AudioContext | null>(null);
  const procRef = useRef<ScriptProcessorNode | null>(null);
  const playCtxRef = useRef<AudioContext | null>(null);
  const nextPlayTimeRef = useRef<number>(0);
  const activeSourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const mutedRef = useRef<boolean>(false);
  mutedRef.current = muted;
  const bubblesRef = useRef<LiveTranscriptBubble[]>([]);
  bubblesRef.current = bubbles;
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [bubbles]);

  const clearPlaybackQueue = useCallback(() => {
    for (const src of activeSourcesRef.current) {
      try {
        src.stop();
      } catch {
        // ignore
      }
    }
    activeSourcesRef.current = [];
    if (playCtxRef.current) {
      nextPlayTimeRef.current = playCtxRef.current.currentTime;
    }
  }, []);

  const schedulePcm24kChunk = useCallback((base64Pcm: string) => {
    const ctx = playCtxRef.current;
    if (!ctx) return;
    if (ctx.state === "suspended") {
      void ctx.resume();
    }
    const float32 = decodePcm24kBase64ToFloat32(base64Pcm);
    if (float32.length === 0) return;

    const buffer = ctx.createBuffer(1, float32.length, 24000);
    buffer.getChannelData(0).set(float32);

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(ctx.destination);

    const now = ctx.currentTime;
    const startAt = Math.max(now + 0.02, nextPlayTimeRef.current);
    src.start(startAt);
    nextPlayTimeRef.current = startAt + buffer.duration;

    activeSourcesRef.current.push(src);
    setStatus("ai_speaking");
    src.onended = () => {
      activeSourcesRef.current = activeSourcesRef.current.filter((s) => s !== src);
      if (activeSourcesRef.current.length === 0) {
        setStatus((prev) => (prev === "ai_speaking" ? "live" : prev));
      }
    };
  }, []);

  const appendTranscriptDelta = useCallback(
    (speaker: "patient" | "assistant", delta: string) => {
      const clean = delta.replace(/\s+/g, " ");
      if (!clean.trim()) return;
      setBubbles((prev) => {
        const last = prev[prev.length - 1];
        if (last && last.speaker === speaker) {
          const joined = `${last.text}${last.text.endsWith(" ") || clean.startsWith(" ") ? "" : " "}${clean}`.trim();
          return [...prev.slice(0, -1), { ...last, text: joined }];
        }
        return [
          ...prev,
          {
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            speaker,
            text: clean.trim(),
            timestamp: new Date().toISOString(),
          },
        ];
      });
    },
    []
  );

  const teardown = useCallback(() => {
    clearPlaybackQueue();
    try {
      procRef.current?.disconnect();
    } catch {}
    procRef.current = null;
    try {
      streamRef.current?.getTracks().forEach((t) => t.stop());
    } catch {}
    streamRef.current = null;
    try {
      void micCtxRef.current?.close();
    } catch {}
    micCtxRef.current = null;
    try {
      void playCtxRef.current?.close();
    } catch {}
    playCtxRef.current = null;
    try {
      sessionRef.current?.close();
    } catch {}
    sessionRef.current = null;
    setMicLevel(0);
  }, [clearPlaybackQueue]);

  useEffect(() => {
    if (!open) {
      teardown();
      return;
    }

    let cancelled = false;
    setStatus("connecting");
    setToolState("idle");
    setFilledDetails(null);
    filledSummaryRef.current = null;
    setErrorMsg(null);
    setBubbles([]);
    setMuted(false);

    (async () => {
      try {
        // 1. Fetch ephemeral token + live clinic context from server
        const tokenRes = await fetch("/api/call/live-token", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ mode, doctorName, slotTime, customContext }),
        });
        const tokenData = await parseJsonSafe<{
          ok?: boolean;
          error?: string;
          token?: string;
          model?: string;
          systemInstruction?: string;
          envContext?: EnvContextInfo;
        }>(tokenRes);
        if (cancelled) return;
        if (!tokenRes.ok || !tokenData.ok || !tokenData.token) {
          throw new Error(
            tokenData.error || "Could not initialize Gemini Live session."
          );
        }

        const resolvedModel = tokenData.model || "gemini-3.1-flash-live-preview";
        setModelName(resolvedModel);
        if (tokenData.envContext) setEnvInfo(tokenData.envContext);

        // 2. Prepare playback AudioContext + microphone capture
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext })
            .webkitAudioContext;
        const playCtx = new AudioCtx({ sampleRate: 24000 });
        if (playCtx.state === "suspended") await playCtx.resume();
        playCtxRef.current = playCtx;
        nextPlayTimeRef.current = playCtx.currentTime;

        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;

        // 3. Connect directly to Gemini 3.1 Flash Live Preview over WebSocket
        const ai = new GoogleGenAI({
          apiKey: tokenData.token,
          httpOptions: { apiVersion: "v1alpha" },
        });

        const liveSession = await ai.live.connect({
          model: resolvedModel,
          config: {
            responseModalities: [Modality.AUDIO],
            systemInstruction: {
              parts: [{ text: tokenData.systemInstruction || "" }],
            },
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            tools: [
              {
                functionDeclarations: [
                  {
                    name: "save_patient_intake_details",
                    description:
                      "Validate, auto-fill the patient's intake/booking form in the UI, and save the structured English handover brief for the doctor. If validation fails, read validation_errors and retry_instruction, ask the patient for the missing/corrected field in the required format, and call this tool again.",
                    parameters: {
                      type: Type.OBJECT,
                      properties: {
                        patient_name: {
                          type: Type.STRING,
                          description: "Patient's real full name (at least 2 characters).",
                        },
                        age: {
                          type: Type.NUMBER,
                          description: "Patient's numeric age in years (0 to 120).",
                        },
                        gender: {
                          type: Type.STRING,
                          description: "Explicitly stated gender (Male, Female, or Other) if mentioned.",
                        },
                        phone: {
                          type: Type.STRING,
                          description: "10-digit Indian mobile number (required in pre-booking mode).",
                        },
                        chief_complaint: {
                          type: Type.STRING,
                          description: "Clear English summary of the main symptom and duration.",
                        },
                        symptoms: {
                          type: Type.ARRAY,
                          items: { type: Type.STRING },
                          description: "List of patient symptoms in English.",
                        },
                        red_flags: {
                          type: Type.ARRAY,
                          items: { type: Type.STRING },
                          description: "Any urgent red-flag symptoms reported, or empty array.",
                        },
                        medications_and_allergies: {
                          type: Type.STRING,
                          description: "Current medications taken and any drug allergies, or 'None reported'.",
                        },
                        detected_language: {
                          type: Type.STRING,
                          description: "Language spoken by the patient (e.g., Hindi, Hinglish, English, Tamil).",
                        },
                        doctor_brief: {
                          type: Type.STRING,
                          description: "Concise 2-sentence English clinical handover brief for the doctor.",
                        },
                      },
                      required: ["patient_name", "age", "chief_complaint"],
                    },
                  },
                ],
              },
            ],
          },
          callbacks: {
            onopen: () => {
              if (!cancelled) setStatus("live");
            },
            onmessage: (response) => {
              if (cancelled || !response) return;
              try {
              // Handle native Gemini Live tool calls (save_patient_intake_details)
              const toolCalls = response.toolCall?.functionCalls;
              if (Array.isArray(toolCalls) && toolCalls.length > 0) {
                for (const fc of toolCalls) {
                  if (fc.name === "save_patient_intake_details") {
                    setToolState("filling");
                    void (async () => {
                      try {
                        let parsedArgs: Record<string, unknown> = {};
                        if (typeof fc.args === "string") {
                          try {
                            parsedArgs = JSON.parse(fc.args) as Record<string, unknown>;
                          } catch {
                            parsedArgs = {};
                          }
                        } else if (fc.args && typeof fc.args === "object") {
                          parsedArgs = fc.args as Record<string, unknown>;
                        }

                        const res = await fetch("/api/call/fill-details", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({
                            ...parsedArgs,
                            mode,
                            turns: bubblesRef.current.map((b, idx) => ({
                              turn: idx + 1,
                              speaker: b.speaker,
                              text: b.text,
                              timestamp: b.timestamp,
                            })),
                          }),
                        });
                        const result = await parseJsonSafe<{
                          ok?: boolean;
                          message?: string;
                          validation_errors?: string[];
                          retry_instruction?: string;
                          filled_details?: FilledPatientDetails;
                          summary?: ClinicalCallSummary;
                        }>(res);
                        if (cancelled) return;

                        if (res.ok && result.ok && result.filled_details && result.summary) {
                          setToolState("filled");
                          setFilledDetails(result.filled_details);
                          filledSummaryRef.current = result.summary;
                          onDetailsFilled?.(result.filled_details, result.summary);
                          sessionRef.current?.sendToolResponse({
                            functionResponses: [
                              {
                                id: fc.id,
                                name: fc.name,
                                response: {
                                  ok: true,
                                  message: result.message || "Details saved and form filled.",
                                  filled_details: result.filled_details,
                                },
                              },
                            ],
                          });
                        } else {
                          setToolState("retrying");
                          sessionRef.current?.sendToolResponse({
                            functionResponses: [
                              {
                                id: fc.id,
                                name: fc.name,
                                response: {
                                  ok: false,
                                  validation_errors: result.validation_errors || [
                                    "Invalid or missing fields.",
                                  ],
                                  retry_instruction:
                                    result.retry_instruction ||
                                    "Ask the patient for the missing or invalid field in the correct format and call save_patient_intake_details again.",
                                },
                              },
                            ],
                          });
                        }
                      } catch (err) {
                        if (cancelled) return;
                        setToolState("retrying");
                        sessionRef.current?.sendToolResponse({
                          functionResponses: [
                            {
                              id: fc.id,
                              name: fc.name,
                              response: {
                                ok: false,
                                validation_errors: [
                                  err instanceof Error
                                    ? err.message
                                    : "Temporary network error saving details.",
                                ],
                                retry_instruction:
                                  "Apologize briefly for a slight delay and retry calling save_patient_intake_details with the patient's verified details.",
                              },
                            },
                          ],
                        });
                      }
                    })();
                  }
                }
              }

              const content = response.serverContent;
              if (!content) return;

              if (content.interrupted) {
                clearPlaybackQueue();
                setStatus("live");
              }

              if (content.modelTurn?.parts) {
                for (const part of content.modelTurn.parts) {
                  const mime = part.inlineData?.mimeType || "";
                  if (
                    part.inlineData?.data &&
                    (!mime || mime.startsWith("audio/"))
                  ) {
                    schedulePcm24kChunk(part.inlineData.data);
                  }
                }
              }

              if (content.inputTranscription?.text) {
                appendTranscriptDelta("patient", content.inputTranscription.text);
              }
              if (content.outputTranscription?.text) {
                appendTranscriptDelta("assistant", content.outputTranscription.text);
              }
              } catch {
                // Swallow transient frame-level parse glitches without dropping live call
              }
            },
            onerror: (ev) => {
              if (cancelled) return;
              setErrorMsg(
                ev?.message || "Gemini Live connection interrupted. Try restarting the call."
              );
              setStatus("error");
            },
            onclose: () => {
              if (!cancelled) {
                setStatus((prev) => (prev === "saving" ? "saving" : "live"));
              }
            },
          },
        });

        if (cancelled) {
          liveSession.close();
          return;
        }
        sessionRef.current = liveSession as unknown as {
          sendRealtimeInput: (input: Record<string, unknown>) => void;
          sendToolResponse: (input: Record<string, unknown>) => void;
          close: () => void;
        };

        // 4. Stream continuous 16 kHz PCM16 mic frames to Gemini Live
        const micCtx = new AudioCtx();
        micCtxRef.current = micCtx;
        const source = micCtx.createMediaStreamSource(stream);
        const processor = micCtx.createScriptProcessor(4096, 1, 1);
        procRef.current = processor;

        processor.onaudioprocess = (ev) => {
          if (cancelled || mutedRef.current || !sessionRef.current) return;
          const input = ev.inputBuffer.getChannelData(0);
          let sumSq = 0;
          for (let i = 0; i < input.length; i += 1) {
            sumSq += input[i] * input[i];
          }
          const rms = Math.sqrt(sumSq / input.length);
          setMicLevel(Math.min(1, rms * 10));

          const b64 = downsampleTo16kPcmBase64(input, micCtx.sampleRate);
          try {
            sessionRef.current.sendRealtimeInput({
              audio: { data: b64, mimeType: "audio/pcm;rate=16000" },
            });
          } catch {
            // ignore frame send error if closing
          }
        };

        source.connect(processor);
        processor.connect(micCtx.destination);

        // 5. Prompt Gemini to speak the warm opening greeting immediately
        sessionRef.current.sendRealtimeInput({
          text: "Start the clinic intake call now with your warm bilingual greeting.",
        });
      } catch (err) {
        if (!cancelled) {
          setErrorMsg(
            err instanceof Error
              ? err.message
              : "Unable to start Gemini Live voice session."
          );
          setStatus("error");
        }
      }
    })();

    return () => {
      cancelled = true;
      teardown();
    };
  }, [
    open,
    mode,
    doctorName,
    slotTime,
    customContext,
    appendTranscriptDelta,
    clearPlaybackQueue,
    onDetailsFilled,
    schedulePcm24kChunk,
    teardown,
  ]);

  const handleSendText = () => {
    const clean = textInput.trim();
    if (!clean || !sessionRef.current) return;
    setTextInput("");
    appendTranscriptDelta("patient", clean);
    sessionRef.current.sendRealtimeInput({ text: clean });
  };

  const handleEndAndSave = async () => {
    setStatus("saving");
    teardown();

    if (filledSummaryRef.current) {
      onComplete?.(filledSummaryRef.current);
      onClose();
      return;
    }

    const captured = bubblesRef.current;
    if (captured.length > 0) {
      try {
        const res = await fetch("/api/call/turn", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "save_live_summary",
            turns: captured.map((b, idx) => ({
              turn: idx + 1,
              speaker: b.speaker,
              text: b.text,
              timestamp: b.timestamp,
            })),
          }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          summary?: ClinicalCallSummary;
        };
        if (data.ok && data.summary) {
          onComplete?.(data.summary);
        }
      } catch {
        // non-blocking save
      }
    }
    onClose();
  };

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Gemini Live Voice-to-Voice Clinical Intake"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#182217]/75 p-4 backdrop-blur-sm"
    >
      <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-[#243415]/20 bg-[#FBF9EE] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-[#243415]/12 bg-[#243B27] px-6 py-4 text-[#F7F4E8]">
          <div>
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-[#C2D0B1]" />
              <span className="text-xs font-semibold uppercase tracking-[0.14em] text-[#C2D0B1]">
                Voice-to-Voice AI Call • {modelName}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-[#F7F4E8]/80">
              {envInfo
                ? `${envInfo.clinicName} • ${envInfo.waitingCount} waiting • ${envInfo.envLabel}`
                : "Loading live clinic context & disease-adaptive intake..."}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleEndAndSave()}
            className="rounded-full p-2 text-[#F7F4E8]/80 hover:bg-white/10 hover:text-white"
            aria-label="Close voice call modal"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Live Voice Orb & Status */}
        <div className="flex flex-col items-center gap-3 border-b border-[#243415]/10 bg-[#F4F1E2]/70 px-6 py-5">
          <div className="relative flex h-24 w-24 items-center justify-center">
            <span
              className={`absolute inset-0 rounded-full transition-transform duration-150 ${
                status === "ai_speaking"
                  ? "animate-ping bg-[#4E7D3A]/25"
                  : status === "live" && micLevel > 0.08
                  ? "bg-[#243B27]/20"
                  : "bg-[#243B27]/10"
              }`}
              style={{
                transform: `scale(${1 + Math.min(0.45, micLevel * 0.6)})`,
              }}
            />
            <div
              className={`relative z-10 flex h-16 w-16 items-center justify-center rounded-full shadow-lg ${
                status === "error"
                  ? "bg-[#9E2A2B] text-white"
                  : status === "ai_speaking"
                  ? "bg-[#4E7D3A] text-white"
                  : "bg-[#243B27] text-[#F7F4E8]"
              }`}
            >
              {status === "ai_speaking" ? (
                <Volume2 className="h-7 w-7 animate-pulse" />
              ) : muted ? (
                <MicOff className="h-7 w-7" />
              ) : (
                <Mic className="h-7 w-7" />
              )}
            </div>
          </div>

          <p className="text-xs font-medium text-[#243415]">
            {status === "connecting" && "Connecting to Gemini 3.1 Flash Live..."}
            {status === "live" &&
              (muted
                ? "Microphone muted — tap Unmute to speak"
                : "Listening live — speak naturally in any language (Hindi, Hinglish, English, Tamil, Kannada...)")}
            {status === "ai_speaking" &&
              "DocDrop AI is speaking — you can interrupt anytime"}
            {status === "saving" &&
              "Generating English clinical brief for your doctor..."}
            {status === "error" && "Connection issue"}
          </p>

          {toolState === "filling" ? (
            <div className="flex w-full items-center justify-center gap-2.5 rounded-xl border border-[#243B27]/25 bg-[#E8F4E2] px-4 py-2.5 text-xs font-semibold text-[#1D4225]">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Filling your details...</span>
            </div>
          ) : null}

          {toolState === "retrying" ? (
            <div className="flex w-full items-center justify-center gap-2 rounded-xl border border-[#B45309]/30 bg-[#FEF3C7] px-4 py-2 text-xs font-medium text-[#92400E]">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>AI is confirming a detail to fill your form accurately...</span>
            </div>
          ) : null}

          {toolState === "filled" && filledDetails ? (
            <div className="w-full rounded-xl border border-[#4E7D3A]/40 bg-[#E8F4E2] px-4 py-2.5 text-xs text-[#1D4225]">
              <div className="flex items-center gap-2 font-semibold">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>Your details have been filled &amp; saved for the doctor!</span>
              </div>
              <p className="mt-1 text-[11px] text-[#243415]">
                <strong>{filledDetails.patient_name}</strong> ({filledDetails.age}y
                {filledDetails.gender ? ` ${filledDetails.gender}` : ""})
                {filledDetails.phone ? ` • ${filledDetails.phone}` : ""} —{" "}
                {filledDetails.chief_complaint}
              </p>
            </div>
          ) : null}

          {errorMsg ? (
            <div className="flex w-full items-center gap-2 rounded-xl border border-[#9E2A2B]/30 bg-[#FDECEA] px-3.5 py-2.5 text-xs text-[#8E2424]">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          ) : null}
        </div>

        {/* Live Transcript Stream */}
        <div
          ref={scrollRef}
          className="flex-1 space-y-2.5 overflow-y-auto px-6 py-4"
          style={{ minHeight: "180px", maxHeight: "320px" }}
        >
          {bubbles.length === 0 ? (
            <p className="text-center text-xs text-[#5A6B4F]">
              Live captions appear here as you and DocDrop AI talk.
            </p>
          ) : (
            bubbles.map((b) => (
              <div
                key={b.id}
                className={`flex ${
                  b.speaker === "patient" ? "justify-end" : "justify-start"
                }`}
              >
                <div
                  className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-xs leading-relaxed ${
                    b.speaker === "patient"
                      ? "bg-[#243B27] text-[#F7F4E8]"
                      : "border border-[#243415]/14 bg-white text-[#243415]"
                  }`}
                >
                  <p className="mb-0.5 text-[10px] font-semibold uppercase tracking-wider opacity-70">
                    {b.speaker === "patient" ? "You" : "DocDrop Live AI"}
                  </p>
                  <p>{b.text}</p>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Footer Controls */}
        <div className="space-y-3 border-t border-[#243415]/12 bg-white px-6 py-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSendText();
            }}
            className="flex gap-2"
          >
            <input
              type="text"
              placeholder="Or type a message to the live AI..."
              value={textInput}
              onChange={(e) => setTextInput(e.target.value)}
              className="sf-input min-h-[40px] flex-1 px-3.5 text-xs"
            />
            <button
              type="submit"
              disabled={!textInput.trim()}
              className="sf-btn-secondary inline-flex min-h-[40px] items-center gap-1.5 px-3.5 text-xs disabled:opacity-40"
            >
              <Send className="h-3.5 w-3.5" />
              <span>Send</span>
            </button>
          </form>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                setMuted((m) => {
                  const next = !m;
                  if (next && sessionRef.current) {
                    try {
                      sessionRef.current.sendRealtimeInput({
                        audioStreamEnd: true,
                      });
                    } catch {}
                  }
                  return next;
                });
              }}
              className="sf-btn-secondary inline-flex min-h-[44px] items-center gap-2 px-4 text-xs font-medium"
            >
              {muted ? (
                <>
                  <MicOff className="h-4 w-4 text-[#9E2A2B]" />
                  <span>Unmute Mic</span>
                </>
              ) : (
                <>
                  <Mic className="h-4 w-4 text-[#1D4225]" />
                  <span>Mute Mic</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => void handleEndAndSave()}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-full bg-[#9E2A2B] px-5 text-xs font-medium text-white hover:bg-[#842223]"
            >
              <PhoneOff className="h-4 w-4" />
              <span>End Call &amp; Send Brief to Doctor</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
