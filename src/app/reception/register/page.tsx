"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { QRCodeSVG } from "qrcode.react";
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Mic,
  PhoneCall,
  QrCode,
  Square,
  Wand2,
} from "lucide-react";
import { PortalShell } from "@/components/PortalShell";
import { GeminiLiveCallModal } from "@/components/GeminiLiveCallModal";
import { DEFAULT_CLINIC_ID } from "@/hooks/useWisprOmniBar";
import {
  WisprWebSocketSession,
  type WisprInputLanguageMode,
} from "@/lib/wisprWebSocketClient";
import {
  applyReceptionCorrection,
  extractReceptionDraft,
  type AgeUnit,
  type ExplicitGender,
  type ReceptionFieldKey,
  type ReceptionIntakeDraft,
} from "@/lib/receptionExtractor";

type IntakeMode = "qr_now" | "auto_call_after_registration" | "prebooked_call";

function createIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `rec-${crypto.randomUUID()}`;
  }
  return `rec-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export default function ReceptionRegisterWizardPage() {
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Wispr Flow voice session state
  const [wisprReady, setWisprReady] = useState(false);
  const [wisprStatusMessage, setWisprStatusMessage] = useState<string | null>(null);
  const [languageMode, setLanguageMode] = useState<WisprInputLanguageMode>("hi-en");
  const [recordingMode, setRecordingMode] = useState<"initial" | "correction" | null>(
    null
  );
  const [finalizing, setFinalizing] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [partialPreview, setPartialPreview] = useState("");
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);

  // Transcript + grounded draft state
  const [transcript, setTranscript] = useState("");
  const [draft, setDraft] = useState<ReceptionIntakeDraft | null>(null);
  const [manualEdits, setManualEdits] = useState<
    Partial<Record<ReceptionFieldKey, boolean>>
  >({});
  const [lastUpdatedFields, setLastUpdatedFields] = useState<ReceptionFieldKey[]>([]);

  // Step 1: Editable patient details (start empty — never invent fake defaults)
  const [phone, setPhone] = useState("");
  const [fullName, setFullName] = useState("");
  const [age, setAge] = useState("");
  const [ageUnit, setAgeUnit] = useState<AgeUnit>("years");
  const [gender, setGender] = useState<ExplicitGender | "">("");
  const [language, setLanguage] = useState("");
  const [complaint, setComplaint] = useState("");
  const [matchNotice, setMatchNotice] = useState<string | null>(null);

  // Step 2: Granular consents (each separate)
  const [whatsappOptIn, setWhatsappOptIn] = useState(true);
  const [callPermission, setCallPermission] = useState(true);
  const [intakeCollection, setIntakeCollection] = useState(true);
  const [audioRetention, setAudioRetention] = useState(false);

  // Step 3: Intake mode
  const [intakeMode, setIntakeMode] = useState<IntakeMode>("qr_now");

  // Stable idempotency key per draft so retries / repeated clicks create ONE visit
  const [idempotencyKey] = useState<string>(() => createIdempotencyKey());

  // Step 4: Confirmed result
  const [confirmed, setConfirmed] = useState<{
    tokenNumber: number;
    encounterId: string;
    patientId: string;
    inviteUrl: string;
    shortCode: string;
  } | null>(null);
  const [liveCallOpen, setLiveCallOpen] = useState(false);

  const sessionRef = useRef<WisprWebSocketSession | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    let mounted = true;
    fetch("/api/voice/transcribe", { cache: "no-store" })
      .then((r) => r.json())
      .then((data) => {
        if (!mounted) return;
        setWisprReady(Boolean(data?.ok));
        setWisprStatusMessage(null);
      })
      .catch(() => {
        if (!mounted) return;
        setWisprReady(false);
        setWisprStatusMessage(null);
      });

    return () => {
      mounted = false;
      if (timerRef.current) clearInterval(timerRef.current);
      try {
        sessionRef.current?.abort();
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

  const syncFormFromDraft = (nextDraft: ReceptionIntakeDraft) => {
    setDraft(nextDraft);
    setTranscript(nextDraft.transcript);
    setFullName(nextDraft.fields.patient_name.value ?? "");
    setAge(
      nextDraft.fields.age.value !== null
        ? String(nextDraft.fields.age.value)
        : ""
    );
    setAgeUnit(nextDraft.fields.age_unit.value ?? "years");
    setGender(nextDraft.fields.gender.value ?? "");
    setPhone(nextDraft.fields.phone.value ?? "");
    setLanguage(nextDraft.fields.preferred_language.value ?? "");
    setComplaint(nextDraft.fields.reason_for_visit.value ?? "");
  };

  const buildCurrentDraftSnapshot = (): ReceptionIntakeDraft => {
    const base = draft ?? extractReceptionDraft(transcript);
    const parsedAge = age.trim() ? Number(age.trim()) : null;
    return {
      ...base,
      transcript,
      fields: {
        patient_name: {
          ...base.fields.patient_name,
          value: fullName.trim() || null,
        },
        age: {
          ...base.fields.age,
          value: parsedAge !== null && Number.isFinite(parsedAge) ? parsedAge : null,
        },
        age_unit: {
          ...base.fields.age_unit,
          value: parsedAge !== null && Number.isFinite(parsedAge) ? ageUnit : null,
        },
        gender: {
          ...base.fields.gender,
          value: gender || null,
        },
        phone: {
          ...base.fields.phone,
          value: phone.trim() || null,
        },
        preferred_language: {
          ...base.fields.preferred_language,
          value: language.trim() || null,
        },
        reason_for_visit: {
          ...base.fields.reason_for_visit,
          value: complaint.trim() || null,
        },
      },
    };
  };

  const handleExtractFromTranscript = () => {
    setVoiceNotice(null);
    const extracted = extractReceptionDraft(transcript);
    setManualEdits({});
    setLastUpdatedFields([]);
    syncFormFromDraft(extracted);
  };

  const startOrStopVoice = async (mode: "initial" | "correction") => {
    setVoiceNotice(null);

    if (recordingMode && sessionRef.current) {
      stopTimer();
      const activeMode = recordingMode;
      setRecordingMode(null);
      setFinalizing(true);
      try {
        const result = await sessionRef.current.stop();
        sessionRef.current = null;
        setPartialPreview("");

        if (!result.text) {
          setVoiceNotice("No speech captured before Stop. Please try again.");
          return;
        }

        if (activeMode === "correction" && draft) {
          const snapshot = buildCurrentDraftSnapshot();
          const { draft: patched, updatedFields } = applyReceptionCorrection(
            snapshot,
            result.text,
            manualEdits
          );
          setLastUpdatedFields(updatedFields);
          syncFormFromDraft(patched);
          if (updatedFields.length === 0) {
            setVoiceNotice(
              `Heard "${result.text}", but no specific field update was recognized. Edit the field directly below.`
            );
          } else {
            setVoiceNotice(
              `Updated ${updatedFields.join(", ")} from follow-up correction. Other fields preserved.`
            );
          }
        } else {
          // Run extraction ONCE on the final transcript
          const extracted = extractReceptionDraft(result.text);
          setManualEdits({});
          setLastUpdatedFields([]);
          syncFormFromDraft(extracted);
        }
      } catch (err) {
        setVoiceNotice(
          err instanceof Error
            ? err.message
            : "Could not finalize Wispr Flow transcript."
        );
      } finally {
        setFinalizing(false);
      }
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
      });
      const mime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : MediaRecorder.isTypeSupported("audio/webm")
        ? "audio/webm"
        : "";
      const recorder = mime
        ? new MediaRecorder(stream, { mimeType: mime })
        : new MediaRecorder(stream);
      const chunks: Blob[] = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };
      recorder.onstop = async () => {
        stopTimer();
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunks, { type: recorder.mimeType || "audio/webm" });
        if (blob.size < 256) {
          setVoiceNotice("Recording too short — speak clearly and tap Stop.");
          return;
        }
        setFinalizing(true);
        try {
          const fd = new FormData();
          fd.append("audio", blob, "reception.webm");
          fd.append("portal", "reception");
          const res = await fetch("/api/voice/transcribe", { method: "POST", body: fd });
          const data = await res.json();
          if (!res.ok || !data.ok) throw new Error(data.error || "Voice engine warming up.");
          const finalText = String(data.final_text || data.clean_text || "").trim();
          if (!finalText) {
            setVoiceNotice("No speech detected before Stop.");
            return;
          }
          if (mode === "correction" && draft) {
            const snapshot = buildCurrentDraftSnapshot();
            const { draft: patched, updatedFields } = applyReceptionCorrection(
              snapshot,
              finalText,
              manualEdits
            );
            setLastUpdatedFields(updatedFields);
            syncFormFromDraft(patched);
            setVoiceNotice(
              updatedFields.length > 0
                ? `Updated ${updatedFields.join(", ")} (${data.language_name || data.detected_language}).`
                : `Heard "${finalText}". Edit any field below.`
            );
          } else {
            const extracted = extractReceptionDraft(finalText);
            setManualEdits({});
            setLastUpdatedFields([]);
            syncFormFromDraft(extracted);
            setVoiceNotice(
              `Detected ${data.language_name || data.detected_language} (${data.latency_ms}ms)`
            );
          }
        } catch (err) {
          setVoiceNotice(err instanceof Error ? err.message : "Could not transcribe audio.");
        } finally {
          setFinalizing(false);
        }
      };

      sessionRef.current = {
        stop: async () => {
          recorder.stop();
          return { text: "", detectedLanguage: null, totalPackets: 0 };
        },
        abort: () => {
          try {
            recorder.stop();
            stream.getTracks().forEach((t) => t.stop());
          } catch {}
        },
      } as unknown as WisprWebSocketSession;

      setElapsedSec(0);
      setPartialPreview("");
      recorder.start();
      setRecordingMode(mode);
      timerRef.current = setInterval(() => setElapsedSec((s) => s + 1), 1000);
    } catch {
      sessionRef.current = null;
      setRecordingMode(null);
      setVoiceNotice("Microphone permission denied. Allow mic access or type below.");
    }
  };

  const handlePhoneLookup = async () => {
    const clean = phone.replace(/\D/g, "").slice(-10);
    if (clean.length < 10) return;
    try {
      const res = await fetch("/api/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clinicId: DEFAULT_CLINIC_ID, query: clean }),
      });
      const data = await res.json();
      const first = data?.patients?.[0];
      if (first) {
        if (!fullName.trim()) setFullName(first.full_name || "");
        if (!age.trim() && first.age) setAge(String(first.age));
        if (!gender && first.gender) setGender(first.gender);
        if (!language && first.preferred_lang) setLanguage(first.preferred_lang);
        setMatchNotice(`Returning patient matched: ${first.full_name}`);
      } else {
        setMatchNotice(null);
      }
    } catch {
      // ignore lookup error
    }
  };

  const handleConfirmRegistration = async () => {
    if (intakeMode === "prebooked_call") {
      window.location.href = "/reception/bookings";
      return;
    }
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const cleanPhone = phone.replace(/\D/g, "");
      const parsedAgeNum = age.trim() ? Number(age.trim()) : null;
      const utterance =
        transcript.trim() ||
        `${fullName.trim()}, ${age || "0"} ${ageUnit} ${gender || ""}, phone ${cleanPhone}, complaint ${complaint.trim() || "OPD visit"}`;

      const regRes = await fetch("/api/reception", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clinicId: DEFAULT_CLINIC_ID,
          utterance,
          idempotencyKey,
          channel:
            intakeMode === "auto_call_after_registration"
              ? "senior_callback"
              : "qr_web",
          ...(language ? { language } : {}),
          draft: {
            full_name: fullName.trim(),
            age:
              parsedAgeNum !== null && Number.isFinite(parsedAgeNum)
                ? parsedAgeNum
                : null,
            age_unit: ageUnit,
            gender: gender || "",
            phone: cleanPhone,
            preferred_language: language || null,
            reason_for_visit: complaint.trim() || "OPD visit",
            transcript: transcript.trim(),
          },
        }),
      });
      const regJson = await regRes.json();
      if (!regRes.ok || !regJson.ok) {
        throw new Error(regJson.error || "Registration failed");
      }

      const encounterId: string = regJson.encounter.id;
      const patientId: string = regJson.patient.id;
      const tokenNumber: number = regJson.encounter.token_number;

      const invRes = await fetch("/api/reception/callback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create_invite",
          clinicId: DEFAULT_CLINIC_ID,
          patientId,
          encounterId,
        }),
      });
      const invJson = await invRes.json();
      const origin = typeof window !== "undefined" ? window.location.origin : "";
      const inviteUrl = `${origin}${invJson.invitePath || `/intake/${encounterId}`}`;

      if (intakeMode === "auto_call_after_registration" && callPermission) {
        await fetch("/api/reception/callback", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "schedule_callback",
            clinicId: DEFAULT_CLINIC_ID,
            patientId,
            encounterId,
            channel: "phone_call",
            scheduledFor: new Date(Date.now() + 30_000).toISOString(),
            notes: "Auto-call scheduled immediately after registration",
          }),
        });
      }

      setConfirmed({
        tokenNumber,
        encounterId,
        patientId,
        inviteUrl,
        shortCode: `T-${tokenNumber}`,
      });
      setStep(4);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not complete registration."
      );
    } finally {
      setBusy(false);
    }
  };

  const phoneDigits = phone.replace(/\D/g, "");
  const phoneIncomplete = phoneDigits.length > 0 && phoneDigits.length !== 10;

  const steps = [
    { label: "Patient", active: step === 1, done: step > 1 },
    { label: "Consent", active: step === 2, done: step > 2 },
    { label: "Intake Mode", active: step === 3, done: step > 3 },
    { label: "Confirm", active: step === 4, done: false },
  ];

  const nextAction =
    step === 1 ? (
      <button
        type="button"
        disabled={!fullName.trim() || phoneDigits.length !== 10}
        onClick={() => setStep(2)}
        className="sf-btn-primary min-h-[48px] px-7 text-sm font-medium disabled:opacity-40"
      >
        Next: Consent →
      </button>
    ) : step === 2 ? (
      <button
        type="button"
        disabled={!intakeCollection}
        onClick={() => setStep(3)}
        className="sf-btn-primary min-h-[48px] px-7 text-sm font-medium disabled:opacity-40"
      >
        Next: Intake Mode →
      </button>
    ) : step === 3 ? (
      <button
        type="button"
        disabled={busy}
        onClick={() => void handleConfirmRegistration()}
        className="sf-btn-primary min-h-[48px] px-7 text-sm font-medium disabled:opacity-40"
      >
        {busy ? "Confirming..." : "Confirm & Issue Token →"}
      </button>
    ) : (
      <Link
        href="/reception/queue"
        className="sf-btn-primary inline-flex min-h-[48px] items-center px-7 text-sm font-medium"
      >
        Go to Today&apos;s Queue →
      </Link>
    );

  return (
    <PortalShell
      roleLabel="Reception"
      steps={steps}
      backHref="/reception"
      backLabel="Today"
      bottomAction={nextAction}
    >
      {error ? (
        <div
          role="alert"
          className="mb-4 rounded-xl border border-[#9E2A2B]/35 bg-[#FDECEA] px-4 py-3 text-xs font-medium text-[#8E2424]"
        >
          {error}
        </div>
      ) : null}

      {step === 1 ? (
        <section className="sf-card-strong p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="text-2xl font-light tracking-[-0.02em]">
              Step 1 — Patient voice intake &amp; review
            </h1>
            <div
              className="inline-flex rounded-full border border-[#243415]/15 bg-[#FBF9EE] p-0.5 text-xs"
              role="group"
              aria-label="Voice language hint"
            >
              <button
                type="button"
                disabled={Boolean(recordingMode) || finalizing}
                onClick={() => setLanguageMode("en")}
                className={`rounded-full px-3 py-1 font-medium transition-colors ${
                  languageMode === "en"
                    ? "bg-[#243B27] text-white"
                    : "text-[#5A6B4F] hover:text-[#243415]"
                }`}
              >
                English
              </button>
              <button
                type="button"
                disabled={Boolean(recordingMode) || finalizing}
                onClick={() => setLanguageMode("hi-en")}
                className={`rounded-full px-3 py-1 font-medium transition-colors ${
                  languageMode === "hi-en"
                    ? "bg-[#243B27] text-white"
                    : "text-[#5A6B4F] hover:text-[#243415]"
                }`}
              >
                Mixed Hindi–English
              </button>
            </div>
          </div>

          {/* Wispr Flow Voice Intake Bar */}
          <div className="rounded-2xl border border-[#243415]/15 bg-[#FBF9EE] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setLiveCallOpen(true)}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-full bg-[#243B27] px-4 text-xs font-medium text-white hover:bg-[#1b2e1e]"
                >
                  <PhoneCall className="h-3.5 w-3.5" />
                  <span>AI Voice Call (Gemini Live — Auto-Fills Form)</span>
                </button>

                <button
                  type="button"
                  disabled={finalizing || recordingMode === "correction"}
                  onClick={() => void startOrStopVoice("initial")}
                  className={`inline-flex min-h-[42px] items-center gap-2 rounded-full px-4 text-xs font-medium transition-colors ${
                    recordingMode === "initial"
                      ? "bg-[#8E2424] text-white"
                      : wisprReady
                      ? "border border-[#243B27]/30 bg-white text-[#243415] hover:bg-[#F4F1E2]"
                      : "border border-[#9A5B13]/35 bg-[#FDF6E7] text-[#7A450A]"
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
                      <span>
                        {finalizing
                          ? "Transcribing..."
                          : "Start 99-Lang Voice Intake"}
                      </span>
                    </>
                  )}
                </button>

                {draft ? (
                  <button
                    type="button"
                    disabled={finalizing || recordingMode === "initial"}
                    onClick={() => void startOrStopVoice("correction")}
                    className={`inline-flex min-h-[42px] items-center gap-2 rounded-full px-4 text-xs font-medium transition-colors ${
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
                onClick={handleExtractFromTranscript}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-[#243415]/20 bg-white px-3.5 text-xs font-medium text-[#243415] hover:bg-[#F3F6EE] disabled:opacity-40"
              >
                <Wand2 className="h-3.5 w-3.5" />
                <span>Extract Draft</span>
              </button>
            </div>

            {!wisprReady && wisprStatusMessage ? (
              <p className="rounded-xl border border-[#9A5B13]/25 bg-[#FDF6E7] px-3 py-2 text-xs text-[#7A450A]">
                {wisprStatusMessage}
              </p>
            ) : null}

            {partialPreview ? (
              <div
                aria-live="polite"
                className="rounded-xl border border-[#4E7D3A]/30 bg-[#E8F4E2]/70 px-3 py-2 text-xs text-[#1D4225]"
              >
                <span className="font-semibold">Live preview: </span>
                {partialPreview}
              </div>
            ) : null}

            {voiceNotice ? (
              <p role="status" className="text-xs font-medium text-[#1D4225]">
                {voiceNotice}
              </p>
            ) : null}

            <div>
              <label
                htmlFor="reception-transcript"
                className="block text-[11px] font-medium uppercase tracking-[0.14em] text-[#5A6B4F]"
              >
                Final Transcript (Review alongside fields)
              </label>
              <textarea
                id="reception-transcript"
                rows={2}
                value={transcript}
                onChange={(e) => setTranscript(e.target.value)}
                placeholder='Speak or paste transcript, e.g. "Patient Ramesh Verma, 34 male, fever for 3 days no vomiting, phone 9876543210"'
                className="sf-input mt-1 w-full px-3 py-2 text-sm"
              />
            </div>

            {draft && draft.warnings.length > 0 ? (
              <div className="space-y-1">
                {draft.warnings.map((w) => (
                  <div
                    key={w}
                    className="flex items-center gap-2 rounded-xl border border-[#9A5B13]/30 bg-[#FDF6E7] px-3 py-2 text-xs font-medium text-[#7A450A]"
                  >
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    <span>{w}</span>
                  </div>
                ))}
              </div>
            ) : null}
          </div>

          {/* Editable Structured Fields */}
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-[11px] font-medium uppercase tracking-[0.14em] text-[#5A6B4F]">
                Full Name *
              </label>
              <input
                type="text"
                value={fullName}
                onChange={(e) => {
                  setFullName(e.target.value);
                  setManualEdits((prev) => ({ ...prev, patient_name: true }));
                }}
                placeholder="Patient name"
                className={`sf-input mt-1 min-h-[46px] w-full px-3.5 text-sm ${
                  lastUpdatedFields.includes("patient_name")
                    ? "ring-2 ring-[#4E7D3A]"
                    : ""
                }`}
              />
              {draft?.fields.patient_name.evidence ? (
                <p className="mt-1 text-[11px] text-[#5A6B4F]">
                  From transcript: &ldquo;{draft.fields.patient_name.evidence}&rdquo;
                </p>
              ) : null}
            </div>

            <div>
              <label className="block text-[11px] font-medium uppercase tracking-[0.14em] text-[#5A6B4F]">
                Mobile Number *
              </label>
              <input
                type="tel"
                value={phone}
                onChange={(e) => {
                  setPhone(e.target.value);
                  setManualEdits((prev) => ({ ...prev, phone: true }));
                }}
                onBlur={() => void handlePhoneLookup()}
                placeholder="10-digit mobile number"
                className={`sf-input mt-1 min-h-[46px] w-full px-3.5 text-sm ${
                  phoneIncomplete
                    ? "border-[#9A5B13] bg-[#FDF6E7]/60"
                    : lastUpdatedFields.includes("phone")
                    ? "ring-2 ring-[#4E7D3A]"
                    : ""
                }`}
              />
              {phoneIncomplete ? (
                <p className="mt-1 text-xs font-medium text-[#7A450A]">
                  Incomplete phone number ({phoneDigits.length} digits; 10 required before confirming)
                </p>
              ) : null}
              {draft?.fields.phone.evidence ? (
                <p className="mt-1 text-[11px] text-[#5A6B4F]">
                  From transcript: &ldquo;{draft.fields.phone.evidence}&rdquo;
                </p>
              ) : null}
              {matchNotice ? (
                <p className="mt-1 text-xs font-medium text-[#1D4225]">
                  {matchNotice}
                </p>
              ) : null}
            </div>

            <div>
              <label className="block text-[11px] font-medium uppercase tracking-[0.14em] text-[#5A6B4F]">
                Age &amp; Unit
              </label>
              <div className="mt-1 grid grid-cols-2 gap-2">
                <input
                  type="number"
                  min={0}
                  max={120}
                  step="any"
                  value={age}
                  onChange={(e) => {
                    setAge(e.target.value);
                    setManualEdits((prev) => ({ ...prev, age: true }));
                  }}
                  placeholder="Age"
                  className={`sf-input min-h-[46px] w-full px-3.5 text-sm ${
                    draft?.fields.age.ambiguous
                      ? "border-[#9A5B13] bg-[#FDF6E7]/60"
                      : lastUpdatedFields.includes("age")
                      ? "ring-2 ring-[#4E7D3A]"
                      : ""
                  }`}
                />
                <select
                  value={ageUnit}
                  onChange={(e) => {
                    setAgeUnit(e.target.value as AgeUnit);
                    setManualEdits((prev) => ({ ...prev, age_unit: true }));
                  }}
                  className="sf-input min-h-[46px] px-3 text-sm"
                >
                  <option value="years">Years</option>
                  <option value="months">Months</option>
                  <option value="weeks">Weeks</option>
                  <option value="days">Days</option>
                </select>
              </div>
              {draft?.fields.age.evidence ? (
                <p className="mt-1 text-[11px] text-[#5A6B4F]">
                  From transcript: &ldquo;{draft.fields.age.evidence}&rdquo;
                </p>
              ) : null}
            </div>

            <div>
              <label className="block text-[11px] font-medium uppercase tracking-[0.14em] text-[#5A6B4F]">
                Explicit Gender &amp; Preferred Language
              </label>
              <div className="mt-1 grid grid-cols-2 gap-2">
                <select
                  value={gender}
                  onChange={(e) => {
                    setGender(e.target.value as ExplicitGender | "");
                    setManualEdits((prev) => ({ ...prev, gender: true }));
                  }}
                  className="sf-input min-h-[46px] px-3 text-sm"
                >
                  <option value="">Not stated</option>
                  <option value="Female">Female</option>
                  <option value="Male">Male</option>
                  <option value="Other">Other</option>
                </select>
                <select
                  value={language}
                  onChange={(e) => {
                    setLanguage(e.target.value);
                    setManualEdits((prev) => ({
                      ...prev,
                      preferred_language: true,
                    }));
                  }}
                  className="sf-input min-h-[46px] px-3 text-sm"
                >
                  <option value="">Not stated</option>
                  <option value="Hindi">Hindi</option>
                  <option value="English">English</option>
                  <option value="Hinglish">Hinglish</option>
                  <option value="Kannada">Kannada</option>
                  <option value="Tamil">Tamil</option>
                  <option value="Telugu">Telugu</option>
                  <option value="Marathi">Marathi</option>
                  <option value="Bengali">Bengali</option>
                  <option value="Gujarati">Gujarati</option>
                  <option value="Malayalam">Malayalam</option>
                  <option value="Punjabi">Punjabi</option>
                </select>
              </div>
              {draft?.fields.gender.evidence ||
              draft?.fields.preferred_language.evidence ? (
                <p className="mt-1 text-[11px] text-[#5A6B4F]">
                  {draft.fields.gender.evidence
                    ? `Gender: "${draft.fields.gender.evidence}"`
                    : ""}
                  {draft.fields.gender.evidence &&
                  draft.fields.preferred_language.evidence
                    ? " • "
                    : ""}
                  {draft.fields.preferred_language.evidence
                    ? `Language: "${draft.fields.preferred_language.evidence}"`
                    : ""}
                </p>
              ) : null}
            </div>

            <div className="sm:col-span-2">
              <label className="block text-[11px] font-medium uppercase tracking-[0.14em] text-[#5A6B4F]">
                Reason for Visit (Symptoms, Duration &amp; Negations — Non-Diagnostic)
              </label>
              <input
                type="text"
                value={complaint}
                onChange={(e) => {
                  setComplaint(e.target.value);
                  setManualEdits((prev) => ({
                    ...prev,
                    reason_for_visit: true,
                  }));
                }}
                placeholder="e.g. Fever for 3 days, no vomiting or rash"
                className={`sf-input mt-1 min-h-[46px] w-full px-3.5 text-sm ${
                  lastUpdatedFields.includes("reason_for_visit")
                    ? "ring-2 ring-[#4E7D3A]"
                    : ""
                }`}
              />
              {draft?.fields.reason_for_visit.evidence ? (
                <p className="mt-1 text-[11px] text-[#5A6B4F]">
                  From transcript: &ldquo;{draft.fields.reason_for_visit.evidence}&rdquo;
                </p>
              ) : null}
            </div>
          </div>
        </section>
      ) : null}

      {step === 2 ? (
        <section className="sf-card-strong p-6 space-y-4">
          <h1 className="text-2xl font-light tracking-[-0.02em]">
            Step 2 — Patient consent
          </h1>
          <p className="text-xs text-[#5A6B4F]">
            Record each permission separately. Opt-outs are honoured immediately.
          </p>
          <div className="space-y-3">
            {[
              {
                label: "Intake collection (Required)",
                desc: "Allow the clinic to record pre-consult symptoms for the doctor.",
                checked: intakeCollection,
                set: setIntakeCollection,
              },
              {
                label: "WhatsApp updates & visit summary",
                desc: "Receive intake link, reminders, and doctor-signed visit summary on WhatsApp.",
                checked: whatsappOptIn,
                set: setWhatsappOptIn,
              },
              {
                label: "Automated phone call permission",
                desc: "Allow the clinic's automated intake call within permitted hours.",
                checked: callPermission,
                set: setCallPermission,
              },
              {
                label: "Audio retention (Optional, off by default)",
                desc: "Keep raw audio recording in addition to the written transcript.",
                checked: audioRetention,
                set: setAudioRetention,
              },
            ].map((item) => (
              <label
                key={item.label}
                className="flex cursor-pointer items-start gap-3 rounded-xl border border-[#243415]/14 bg-[#FEFBF0]/70 p-4"
              >
                <input
                  type="checkbox"
                  checked={item.checked}
                  onChange={(e) => item.set(e.target.checked)}
                  className="mt-1 h-4 w-4 accent-[#243B27]"
                />
                <div>
                  <p className="text-sm font-medium text-[#243415]">
                    {item.label}
                  </p>
                  <p className="text-xs text-[#5A6B4F]">{item.desc}</p>
                </div>
              </label>
            ))}
          </div>
        </section>
      ) : null}

      {step === 3 ? (
        <section className="sf-card-strong p-6 space-y-4">
          <h1 className="text-2xl font-light tracking-[-0.02em]">
            Step 3 — Choose intake mode
          </h1>
          <div className="grid gap-3">
            {[
              {
                id: "qr_now" as const,
                title: "QR Now (Patient scans in waiting area)",
                desc: "Displays a large QR & short code opening the 7-question voice/text intake immediately.",
                icon: QrCode,
              },
              {
                id: "auto_call_after_registration" as const,
                title: "Auto-Call After Registration (within 60 s)",
                desc: "Triggers an automated intake phone call (retries up to 2×, falls back to WhatsApp link).",
                icon: PhoneCall,
              },
              {
                id: "prebooked_call" as const,
                title: "Pre-Booked Slot & Scheduled Call",
                desc: "Book a future appointment slot with an automated pre-visit call 3 hours before the slot.",
                icon: CalendarClock,
              },
            ].map((opt) => {
              const Icon = opt.icon;
              const selected = intakeMode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setIntakeMode(opt.id)}
                  className={`flex items-start gap-4 rounded-xl border p-4 text-left transition-all ${
                    selected
                      ? "border-[#243B27] bg-[#E8F4E2]/80"
                      : "border-[#243415]/15 bg-[#FEFBF0]/70 hover:border-[#243415]/35"
                  }`}
                >
                  <Icon className="mt-0.5 h-5 w-5 shrink-0 text-[#243B27]" />
                  <div>
                    <p className="text-sm font-medium text-[#243415]">
                      {opt.title}
                    </p>
                    <p className="mt-0.5 text-xs text-[#5A6B4F]">{opt.desc}</p>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      ) : null}

      {step === 4 && confirmed ? (
        <section className="sf-card-strong p-6 text-center space-y-5">
          <CheckCircle2 className="mx-auto h-10 w-10 text-[#1D4225]" />
          <div>
            <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-[#5A6B4F]">
              TOKEN ISSUED
            </p>
            <h1 className="mt-1 font-mono text-4xl font-medium text-[#243415]">
              #{confirmed.tokenNumber}
            </h1>
            <p className="mt-1 text-sm text-[#5A6B4F]">
              {fullName} • Mode:{" "}
              <strong className="text-[#243415]">
                {intakeMode.replace(/_/g, " ")}
              </strong>
            </p>
          </div>

          {intakeMode === "qr_now" ? (
            <div className="mx-auto flex max-w-sm flex-col items-center gap-3 rounded-2xl border border-[#243415]/15 bg-white p-5">
              <QRCodeSVG value={confirmed.inviteUrl} size={184} />
              <p className="font-mono text-sm font-medium text-[#243415]">
                Short Code: {confirmed.shortCode}
              </p>
              <a
                href={confirmed.inviteUrl}
                className="sf-btn-secondary inline-flex min-h-[40px] items-center px-4 text-xs font-medium"
              >
                Open Patient Intake Link →
              </a>
            </div>
          ) : (
            <div className="mx-auto max-w-md space-y-3 rounded-xl border border-[#4E7D3A]/30 bg-[#E8F4E2] p-4 text-xs font-medium text-[#1D4225]">
              <p>
                Automated intake call queued — or launch the live Gemini Voice-to-Voice AI call right now:
              </p>
              <button
                type="button"
                onClick={() => setLiveCallOpen(true)}
                className="sf-btn-primary inline-flex min-h-[42px] items-center gap-2 px-5 text-xs font-medium"
              >
                <PhoneCall className="h-4 w-4" />
                <span>Start AI Voice Call Now (Gemini Live)</span>
              </button>
            </div>
          )}

          <div className="pt-1">
            <button
              type="button"
              onClick={() => setLiveCallOpen(true)}
              className="sf-btn-secondary inline-flex min-h-[40px] items-center gap-2 px-4 text-xs font-medium"
            >
              <PhoneCall className="h-3.5 w-3.5" />
              <span>Launch Live AI Voice Intake Modal</span>
            </button>
          </div>
        </section>
      ) : null}

      <GeminiLiveCallModal
        open={liveCallOpen}
        onClose={() => setLiveCallOpen(false)}
        mode="prebooking"
        customContext={
          confirmed
            ? `Outbound clinic intake call right after Reception registration. Patient: ${fullName || "Walk-in Patient"}, Age: ${age || "unknown"} ${ageUnit}, Gender: ${gender || "unspecified"}, Token #${confirmed.tokenNumber}, Initial Complaint: ${complaint || "not yet stated"}. Greet the patient by name and ask disease-specific follow-up questions.`
            : `Live Reception Desk Registration (/reception/register Step 1). Collect the patient's full name, age, gender (if stated), 10-digit mobile phone number, and disease-specific symptom details. Once collected, ALWAYS call save_patient_intake_details to auto-fill the Reception registration form!`
        }
        onDetailsFilled={(details) => {
          if (details.patient_name) setFullName(details.patient_name);
          if (Number.isFinite(details.age)) setAge(String(details.age));
          if (
            details.gender === "Male" ||
            details.gender === "Female" ||
            details.gender === "Other"
          ) {
            setGender(details.gender);
          }
          if (details.phone) setPhone(details.phone);
          if (details.detected_language) setLanguage(details.detected_language);
          if (details.chief_complaint) setComplaint(details.chief_complaint);
          setVoiceNotice(
            `Filled patient details (${details.patient_name}) directly from Gemini 3.1 Flash Live call.`
          );
        }}
      />
    </PortalShell>
  );
}
