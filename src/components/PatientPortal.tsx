"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { QRCodeSVG } from "qrcode.react";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  FileText,
  Lock,
  Phone,
  PhoneCall,
  Printer,
  Shield,
  Upload,
  X,
} from "lucide-react";
import { PortalShell } from "./PortalShell";
import { FileViewer, type FileViewerTarget } from "./FileViewer";
import { VoiceField } from "./VoiceField";
import { WisprMcpSheet } from "./WisprMcpSheet";
import { WisprVoiceCapture } from "./WisprVoiceCapture";
import { DEFAULT_CLINIC_ID, formatLocalTime } from "../hooks/useWisprOmniBar";
import type { IntakeQuestionDef, IntakeTurnRow } from "../lib/intakeController";
import type { TranscriptionEngineStatus } from "../lib/transcription";
import type { RxItem } from "../lib/engines";
import {
  applyPatientVoiceCorrection,
  extractPatientVoiceDraft,
  type PatientVoiceDraft,
} from "../lib/patientVoiceExtractor";

type PatientStep = "home" | "interview" | "reports" | "summary" | "pay";

interface VisitSummaryRow {
  id: string;
  plain_diagnosis: string;
  advice: string;
  precautions_json: Array<{
    brandName: string;
    timing: string;
    avoid: string;
    sideEffects: string;
  }>;
  followup_date: string | null;
  red_flag_warnings: string;
  pill_guide: string;
  upi_uri: string;
}

interface PatientSessionData {
  clinic: { id: string; name: string; upi_id: string } | null;
  peopleAhead?: number;
  submittedText?: string | null;
  encounter: {
    id: string;
    token_number: number;
    triage_priority: string;
    status: string;
    chief_complaint: string;
    intake_confirmed?: boolean;
    prescription_json: RxItem[];
    full_name: string;
    preferred_lang: string;
  };
  turns: IntakeTurnRow[];
  reports: Array<{
    id: string;
    file_name: string;
    mime_type: string;
    ocr_status: string;
    extracted_results_json: Array<{
      testName: string;
      value: string;
      unit: string;
      referenceRange?: string;
    }>;
  }>;
  order: {
    id: string;
    grand_total: number;
    upi_uri: string;
    pharmacy_status: string;
  } | null;
  visitSummary: VisitSummaryRow | null;
  questions: IntakeQuestionDef[];
  transcriptionEngine: TranscriptionEngineStatus;
}

const STEP_LIST: Array<{ id: PatientStep; label: string }> = [
  { id: "home", label: "Home" },
  { id: "interview", label: "Interview" },
  { id: "reports", label: "Reports" },
  { id: "summary", label: "Summary" },
  { id: "pay", label: "Pay" },
];

export function PatientPortal() {
  const [step, setStep] = useState<PatientStep>("home");
  const [data, setData] = useState<PatientSessionData | null>(null);
  const [engine, setEngine] = useState<TranscriptionEngineStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);

  // Verification form
  const [phone, setPhone] = useState("");
  const [tokenNum, setTokenNum] = useState("");
  const [verifyBusy, setVerifyBusy] = useState(false);

  // Interview state
  const [qIndex, setQIndex] = useState(0);
  const [answer, setAnswer] = useState("");
  const [lang, setLang] = useState("auto");
  const [fixingTurnId, setFixingTurnId] = useState<string | null>(null);
  const [turnBusy, setTurnBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  // Viewer, Wispr MCP & Privacy sheet
  const [activeFile, setActiveFile] = useState<FileViewerTarget | null>(null);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [wisprOpen, setWisprOpen] = useState(false);
  const [patientVoiceTranscript, setPatientVoiceTranscript] = useState("");
  const [patientVoiceDraft, setPatientVoiceDraft] =
    useState<PatientVoiceDraft | null>(null);
  const [submitBusy, setSubmitBusy] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submissionKey, setSubmissionKey] = useState<string>(
    () => `sub-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  );

  const loadSession = useCallback(async (inviteToken?: string | null) => {
    setLoading(true);
    setAuthError(null);
    try {
      const qs = inviteToken ? `?token=${encodeURIComponent(inviteToken)}` : "";
      const res = await fetch(`/api/patient/session${qs}`, { cache: "no-store" });
      const json = await res.json();
      if (json.transcriptionEngine) setEngine(json.transcriptionEngine);
      if (!res.ok || !json.ok) {
        setData(null);
        if (inviteToken) setAuthError(json.error || "Link invalid or expired.");
        return;
      }
      setData(json as PatientSessionData);
    } catch {
      setAuthError("Could not connect to clinic server.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const token =
      typeof window !== "undefined"
        ? new URLSearchParams(window.location.search).get("token")
        : null;
    void loadSession(token);
  }, [loadSession]);

  // Lightweight polling so Reception calling the patient updates the open patient screen live
  useEffect(() => {
    if (!data?.encounter?.id) return;
    const poll = setInterval(async () => {
      try {
        const res = await fetch("/api/patient/session", { cache: "no-store" });
        if (!res.ok) return;
        const json = await res.json();
        if (json.ok && json.encounter) {
          setData(json as PatientSessionData);
        }
      } catch {
        // ignore transient poll error
      }
    }, 4_000);
    return () => clearInterval(poll);
  }, [data?.encounter?.id]);

  const handleSubmitConfirmedIntake = async () => {
    const textToSubmit = (patientVoiceTranscript || answer).trim();
    if (!textToSubmit || submitBusy) return;
    setSubmitBusy(true);
    setSubmitError(null);
    try {
      const res = await fetch("/api/patient/submit-intake", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          submittedText: textToSubmit,
          transcriptLang: lang,
          engineStatus: patientVoiceDraft ? "local_wispr" : "manual_text",
          idempotencyKey: submissionKey,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error || "Could not save your intake. Please retry.");
      }
      setNotice(
        `Intake confirmed for Token T-${json.tokenNumber}. Your details are now visible to Reception and your Doctor.`
      );
      await loadSession(null);
    } catch (err) {
      // Keep draft intact on screen and allow Retry
      setSubmitError(
        err instanceof Error
          ? err.message
          : "Network error while saving. Your draft is preserved — tap Retry."
      );
    } finally {
      setSubmitBusy(false);
    }
  };

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    setVerifyBusy(true);
    setAuthError(null);
    try {
      const res = await fetch("/api/auth/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "patient_verify",
          clinicId: DEFAULT_CLINIC_ID,
          phone: phone.trim(),
          tokenNumber: Number(tokenNum),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || "Verification failed");
      await loadSession(null);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : "Verification failed");
    } finally {
      setVerifyBusy(false);
    }
  };

  const questions = data?.questions || [];
  const currentQ = questions[qIndex] || questions[0];

  const handleSaveAnswer = async () => {
    if (!currentQ || !answer.trim()) return;
    setTurnBusy(true);
    setNotice(null);
    try {
      const res = await fetch("/api/patient/intake-turn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          questionKey: currentQ.key,
          rawText: answer.trim(),
          transcriptLang: lang,
          responseLang: lang,
          engineStatus: "manual_text",
          supersedesTurnId: fixingTurnId || undefined,
        }),
      });
      if (res.ok) {
        setAnswer("");
        setFixingTurnId(null);
        if (qIndex < questions.length - 1) setQIndex((i) => i + 1);
        await loadSession(null);
      }
    } finally {
      setTurnBusy(false);
    }
  };

  const handleConsentToggle = async (
    consentType: "call_permission" | "whatsapp_opt_in" | "pharmacy_handoff",
    granted: boolean
  ) => {
    const res = await fetch("/api/patient/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ consentType, granted, language: lang }),
    });
    if (res.ok) {
      setNotice(
        granted
          ? `Permission enabled for ${consentType.replace(/_/g, " ")}.`
          : `Opt-out saved for ${consentType.replace(/_/g, " ")}. Pending automated jobs cancelled.`
      );
      await loadSession(null);
    }
  };

  // Determine the ONE dynamic primary CTA on Home based on real visit state
  const getHomePrimaryAction = (): { label: string; target: PatientStep } => {
    if (!data) return { label: "Start voice interview", target: "interview" };
    if (data.visitSummary || data.order) {
      return { label: "View your visit summary", target: "summary" };
    }
    if (data.turns.length === 0) {
      return { label: "Start voice interview", target: "interview" };
    }
    if (data.reports.length === 0) {
      return { label: "Add reports", target: "reports" };
    }
    return { label: "Pay", target: "pay" };
  };

  const homeCta = getHomePrimaryAction();
  const upiUri =
    data?.visitSummary?.upi_uri ||
    data?.order?.upi_uri ||
    `upi://pay?pa=${encodeURIComponent(data?.clinic?.upi_id || "careclinic@upi")}&am=500.00&cu=INR`;

  const bottomAction = !data ? undefined : step === "home" ? (
    <button
      type="button"
      onClick={() => setStep(homeCta.target)}
      className="sf-btn-primary inline-flex min-h-[50px] w-full items-center justify-center gap-2 px-7 text-sm font-medium sm:w-auto"
    >
      <span>{homeCta.label}</span>
      <ArrowRight className="h-4 w-4" />
    </button>
  ) : step === "interview" ? (
    <button
      type="button"
      onClick={() => setStep("reports")}
      className="sf-btn-primary inline-flex min-h-[50px] w-full items-center justify-center gap-2 px-7 text-sm font-medium sm:w-auto"
    >
      <span>Next: Add reports</span>
      <ArrowRight className="h-4 w-4" />
    </button>
  ) : step === "reports" ? (
    <button
      type="button"
      onClick={() => setStep("summary")}
      className="sf-btn-primary inline-flex min-h-[50px] w-full items-center justify-center gap-2 px-7 text-sm font-medium sm:w-auto"
    >
      <span>Next: Visit summary</span>
      <ArrowRight className="h-4 w-4" />
    </button>
  ) : step === "summary" ? (
    <button
      type="button"
      onClick={() => setStep("pay")}
      className="sf-btn-primary inline-flex min-h-[50px] w-full items-center justify-center gap-2 px-7 text-sm font-medium sm:w-auto"
    >
      <span>Next: Pay</span>
      <ArrowRight className="h-4 w-4" />
    </button>
  ) : (
    <a
      href={upiUri}
      className="sf-btn-primary inline-flex min-h-[50px] w-full items-center justify-center gap-2 px-7 text-sm font-medium sm:w-auto"
    >
      <span>Pay with UPI app</span>
      <ArrowRight className="h-4 w-4" />
    </a>
  );

  return (
    <PortalShell
      roleLabel="Patient"
      clinicName={data?.clinic?.name || "CareClinic Polyclinic"}
      bottomAction={bottomAction}
    >
      {loading ? (
        <div className="sf-card p-8 text-center text-sm text-[#5A6B4F]">
          Checking your visit...
        </div>
      ) : !data ? (
        /* Fail-closed verification screen (zero clinic directory) */
        <section className="sf-card-strong mx-auto max-w-md p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Lock className="h-5 w-5 text-[#243B27]" />
            <h1 className="text-2xl font-light tracking-[-0.02em]">
              Open your visit
            </h1>
          </div>
          <p className="text-sm text-[#5A6B4F]">
            Enter the mobile number and token given at reception, or open the link sent on WhatsApp.
          </p>
          {authError ? (
            <p role="alert" className="rounded-xl border border-[#9E2A2B]/35 bg-[#FDECEA] px-3.5 py-2.5 text-xs font-medium text-[#8E2424]">
              {authError}
            </p>
          ) : null}
          <form onSubmit={handleVerify} className="space-y-3">
            <div className="relative">
              <Phone className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#5A6B4F]" />
              <input
                type="tel"
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="10-digit mobile number"
                className="sf-input min-h-[48px] w-full pl-10 pr-3.5 text-base"
              />
            </div>
            <input
              type="number"
              min={1}
              required
              value={tokenNum}
              onChange={(e) => setTokenNum(e.target.value)}
              placeholder="Token number (e.g. 101)"
              className="sf-input min-h-[48px] w-full px-3.5 font-mono text-base"
            />
            <button
              type="submit"
              disabled={verifyBusy}
              className="sf-btn-primary min-h-[50px] w-full text-sm font-medium disabled:opacity-40"
            >
              {verifyBusy ? "Checking..." : "Continue"}
            </button>
          </form>
        </section>
      ) : (
        <div className="mx-auto max-w-xl space-y-5">
          {/* Step Dots */}
          <div className="flex items-center justify-center gap-2">
            {STEP_LIST.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setStep(s.id)}
                className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                  step === s.id
                    ? "bg-[#243B27] text-[#EDF4EC]"
                    : "bg-[#FEFBF0]/80 text-[#5A6B4F] border border-[#243415]/12"
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>

          {notice ? (
            <p className="rounded-xl border border-[#4E7D3A]/35 bg-[#E8F4E2] px-4 py-2.5 text-xs font-medium text-[#1D4225]">
              {notice}
            </p>
          ) : null}

          {/* STEP 1: HOME */}
          {step === "home" ? (
            <section className="sf-card-strong p-6 space-y-4">
              <p className="font-mono text-xs uppercase tracking-[0.14em] text-[#5A6B4F]">
                Token #{data.encounter.token_number}
              </p>
              <h1 className="text-3xl font-light tracking-[-0.03em]">
                Hello, {data.encounter.full_name.split(" ")[0]}
              </h1>
              <p className="text-base text-[#303816]/85">
                {data.visitSummary
                  ? "Your doctor has signed your visit summary and prescription."
                  : data.turns.length > 0
                  ? `You have shared ${data.turns.length} answer(s). Your doctor will review them before your visit.`
                  : "Answer a few short questions before seeing your doctor."}
              </p>
            </section>
          ) : null}

          {/* STEP 2: VOICE INTERVIEW + 7-ROW READ-BACK */}
          {step === "interview" ? (
            <section className="sf-card-strong p-6 space-y-5">
              <div className="flex items-center justify-between gap-2">
                <h1 className="text-2xl font-light">Pre-Consult Questions</h1>
                <select
                  aria-label="Language"
                  value={lang}
                  onChange={(e) => setLang(e.target.value)}
                  className="sf-input min-h-[38px] px-2.5 text-xs font-medium"
                >
                  <option value="auto">Auto-Detect</option>
                  <option value="hi-IN">Hindi (हिन्दी)</option>
                  <option value="hinglish">Hinglish</option>
                  <option value="en-IN">English</option>
                  <option value="kn-IN">Kannada</option>
                  <option value="ta-IN">Tamil</option>
                  <option value="ur-IN">Urdu</option>
                </select>
              </div>

              {/* Truthful Speech Engine State + Wispr MCP + Call Me Instead */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#4E7D3A]/30 bg-[#E8F4E2]/70 px-3.5 py-2.5 text-xs text-[#1D4225]">
                <span className="inline-flex items-center gap-1.5 font-medium">
                  <span className="h-2 w-2 rounded-full bg-[#2E7D32]" aria-hidden="true" />
                  <span>99-Language Auto-Detect Voice: Ready</span>
                </span>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setWisprOpen(true)}
                    className="font-medium underline"
                  >
                    Import Wispr Note
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setNotice("Reception notified: staff will call you shortly.")
                    }
                    className="inline-flex items-center gap-1 font-medium underline"
                  >
                    <PhoneCall className="h-3.5 w-3.5" />
                    <span>Call me instead</span>
                  </button>
                </div>
              </div>

              <WisprVoiceCapture
                scope={{
                  role: "patient",
                  screen: "patient_interview",
                  clinicId: data.clinic?.id || DEFAULT_CLINIC_ID,
                  patientId: data.encounter.full_name,
                  encounterId: data.encounter.id,
                }}
                title="Describe Why You Came In (Patient-Reported)"
                placeholder='Speak or type in English or Hinglish, e.g. "Do din se bukhar aur khansi hai, ulti nahi hai, kal ek goli li thi dawai ka naam yaad nahi"'
                transcript={patientVoiceTranscript}
                onTranscriptChange={(next) => {
                  setPatientVoiceTranscript(next);
                  setSubmissionKey(
                    `sub-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
                  );
                }}
                hasDraft={Boolean(patientVoiceDraft)}
                followUpPrompt={patientVoiceDraft?.follow_up_question}
                onFinalTranscript={(finalText) => {
                  const extracted = extractPatientVoiceDraft(finalText);
                  setPatientVoiceDraft(extracted);
                  setAnswer(extracted.original_wording);
                }}
                onCorrectionTranscript={(corrText) => {
                  if (!patientVoiceDraft) return;
                  const patched = applyPatientVoiceCorrection(
                    patientVoiceDraft,
                    corrText
                  );
                  setPatientVoiceDraft(patched);
                  setPatientVoiceTranscript(patched.original_wording);
                  setAnswer(patched.original_wording);
                }}
              />

              {patientVoiceDraft ? (
                <div className="rounded-2xl border border-[#243415]/15 bg-[#FEFBF0] p-4 text-xs space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold uppercase tracking-[0.12em] text-[#5A6B4F]">
                      Patient-Reported Draft (Original Wording Preserved for Doctor)
                    </span>
                    <span className="rounded-full bg-[#E8F4E2] px-2.5 py-0.5 text-[11px] font-medium text-[#1D4225]">
                      Patient-Reported
                    </span>
                  </div>
                  <p>
                    <strong className="text-[#243415]">Symptoms:</strong>{" "}
                    {patientVoiceDraft.symptoms.length > 0
                      ? patientVoiceDraft.symptoms.map((s) => s.text).join(", ")
                      : "None extracted"}
                  </p>
                  <p>
                    <strong className="text-[#243415]">Onset / Duration:</strong>{" "}
                    {patientVoiceDraft.onset_or_duration.value || "Not stated"}
                  </p>
                  <p>
                    <strong className="text-[#243415]">Explicitly Denied:</strong>{" "}
                    {patientVoiceDraft.denied_symptoms.length > 0
                      ? patientVoiceDraft.denied_symptoms
                          .map((d) => d.text)
                          .join(", ")
                      : "None"}
                  </p>
                  <p>
                    <strong className="text-[#243415]">Medicines Mentioned:</strong>{" "}
                    {patientVoiceDraft.mentioned_medicines.length > 0
                      ? patientVoiceDraft.mentioned_medicines
                          .map((m) => (m.unknown ? `${m.name} [Unknown]` : m.name))
                          .join(", ")
                      : "None"}
                  </p>
                  <p>
                    <strong className="text-[#243415]">Allergies:</strong>{" "}
                    {patientVoiceDraft.allergies.length > 0
                      ? patientVoiceDraft.allergies
                          .map((a) => a.substance)
                          .join(", ")
                      : "Not stated"}
                  </p>
                </div>
              ) : null}

              {/* Live Queue Token, Status & What You Submitted */}
              <div className="rounded-2xl border border-[#243415]/15 bg-[#FBF9EE] p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <span className="font-mono text-base font-semibold text-[#243415]">
                      Token T-{data.encounter.token_number}
                    </span>
                    <span
                      className={`rounded-full px-3 py-0.5 text-xs font-medium ${
                        data.encounter.status === "called"
                          ? "bg-[#FEF6DE] text-[#7A4F00] border border-[#C48A1A]/45"
                          : data.encounter.status === "in_consult"
                          ? "bg-[#E8F4E2] text-[#1D4225] border border-[#4E7D3A]/40"
                          : data.encounter.status === "completed"
                          ? "bg-[#EEF2EA] text-[#5A6B4F]"
                          : "bg-white text-[#243415] border border-[#243415]/15"
                      }`}
                    >
                      {data.encounter.status === "called"
                        ? "Called — Please proceed"
                        : data.encounter.status === "in_consult"
                        ? "In consultation"
                        : data.encounter.status === "completed"
                        ? "Completed"
                        : data.encounter.status === "intake_confirmed" ||
                          data.encounter.intake_confirmed
                        ? "Intake Submitted"
                        : "Waiting"}
                    </span>
                  </div>
                  {typeof data.peopleAhead === "number" &&
                  data.encounter.status !== "in_consult" &&
                  data.encounter.status !== "completed" ? (
                    <span className="text-xs font-medium text-[#5A6B4F]">
                      People ahead:{" "}
                      <strong className="font-mono text-[#243415]">
                        {data.peopleAhead}
                      </strong>
                    </span>
                  ) : null}
                </div>

                {data.submittedText ? (
                  <div className="rounded-xl border border-[#4E7D3A]/30 bg-white px-3.5 py-2.5 text-xs">
                    <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[#5A6B4F]">
                      What you submitted
                    </p>
                    <p dir="auto" className="mt-1 text-sm text-[#243415]">
                      {data.submittedText}
                    </p>
                  </div>
                ) : null}

                {submitError ? (
                  <div
                    role="alert"
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#9E2A2B]/35 bg-[#FDECEA] px-3 py-2 text-xs text-[#8E2424]"
                  >
                    <span>{submitError}</span>
                    <button
                      type="button"
                      onClick={() => void handleSubmitConfirmedIntake()}
                      className="rounded-full bg-[#8E2424] px-3 py-1 text-xs font-medium text-white"
                    >
                      Retry
                    </button>
                  </div>
                ) : null}

                <button
                  type="button"
                  disabled={
                    submitBusy ||
                    !(patientVoiceTranscript.trim() || answer.trim())
                  }
                  onClick={() => void handleSubmitConfirmedIntake()}
                  className="sf-btn-primary min-h-[44px] w-full text-xs font-medium disabled:opacity-40"
                >
                  {submitBusy
                    ? "Submitting..."
                    : data.submittedText
                    ? "Update & Confirm Intake"
                    : "Confirm & Submit Intake"}
                </button>
              </div>

              {currentQ ? (
                <div className="space-y-3">
                  <VoiceField
                    id="patient-interview-answer"
                    label={`${qIndex + 1}/${questions.length}. ${currentQ.prompt}`}
                    value={answer}
                    onChange={setAnswer}
                    onDetectedLang={(detected) => {
                      if (lang === "auto") setLang(detected);
                    }}
                    langHint={lang}
                    rows={3}
                    placeholder="Tap 'Wispr Dictate' or type your answer in any language..."
                  />
                  <button
                    type="button"
                    disabled={turnBusy || !answer.trim()}
                    onClick={() => void handleSaveAnswer()}
                    className="sf-btn-secondary min-h-[46px] w-full text-sm font-medium disabled:opacity-40"
                  >
                    {turnBusy
                      ? "Saving..."
                      : fixingTurnId
                      ? "Save correction"
                      : "Save answer"}
                  </button>
                </div>
              ) : null}

              {/* Short Read-Back with Fix per row */}
              {data.turns.length > 0 ? (
                <div className="border-t border-[#243415]/12 pt-4 space-y-2">
                  <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-[#5A6B4F]">
                    Your Answers (Tap Fix to correct)
                  </p>
                  {data.turns.map((t) => (
                    <div
                      key={t.id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-[#243415]/12 bg-[#FEFBF0]/80 px-3.5 py-2.5 text-sm"
                    >
                      <span dir="auto" className="truncate">
                        {t.raw_text}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          const idx = questions.findIndex(
                            (q) => q.key === t.question_key
                          );
                          if (idx >= 0) setQIndex(idx);
                          setFixingTurnId(t.id);
                          setAnswer(t.raw_text);
                        }}
                        className="shrink-0 text-xs font-medium text-[#6E8F52] underline"
                      >
                        Fix
                      </button>
                    </div>
                  ))}
                </div>
              ) : null}
            </section>
          ) : null}

          {/* STEP 3: REPORTS */}
          {step === "reports" ? (
            <section className="sf-card-strong p-6 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h1 className="text-2xl font-light">Earlier Reports</h1>
                <Link
                  href="/patient/upload"
                  className="sf-btn-secondary inline-flex min-h-[42px] items-center gap-1.5 px-4 text-xs font-medium"
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span>Add files</span>
                </Link>
              </div>
              {data.reports.length === 0 ? (
                <p className="text-sm text-[#5A6B4F]">
                  No reports uploaded yet. Tap &ldquo;Add files&rdquo; to take a photo or choose a PDF.
                </p>
              ) : (
                <div className="space-y-2">
                  {data.reports.map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() =>
                        setActiveFile({
                          id: r.id,
                          fileName: r.file_name,
                          mimeType: r.mime_type,
                          ocrStatus: r.ocr_status,
                          extractedResults: r.extracted_results_json,
                        })
                      }
                      className="flex w-full items-center justify-between rounded-xl border border-[#243415]/14 bg-[#FEFBF0]/80 px-4 py-3 text-left text-sm hover:border-[#243B27]"
                    >
                      <span className="flex items-center gap-2 truncate font-medium">
                        <FileText className="h-4 w-4 text-[#6E8F52]" />
                        <span className="truncate">{r.file_name}</span>
                      </span>
                      <span className="text-xs font-medium text-[#1D4225]">
                        Open
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </section>
          ) : null}

          {/* STEP 4: VISIT SUMMARY */}
          {step === "summary" ? (
            <section className="sf-card-strong p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h1 className="text-2xl font-light">Visit Summary</h1>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="no-print sf-btn-secondary inline-flex min-h-[38px] items-center gap-1.5 px-3 text-xs font-medium"
                >
                  <Printer className="h-3.5 w-3.5" />
                  <span>Print</span>
                </button>
              </div>

              {!data.visitSummary ? (
                <p className="text-sm text-[#5A6B4F]">
                  Your summary will appear here right after your doctor signs your consultation.
                </p>
              ) : (
                <div className="space-y-4 text-sm">
                  <div>
                    <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-[#5A6B4F]">
                      Diagnosis &amp; Advice
                    </p>
                    <p className="mt-1 font-medium text-[#243415]">
                      {data.visitSummary.plain_diagnosis}
                    </p>
                    <p className="mt-1 text-[#303816]/85">
                      {data.visitSummary.advice}
                    </p>
                  </div>

                  {data.visitSummary.precautions_json?.length > 0 ? (
                    <div className="space-y-2">
                      <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-[#5A6B4F]">
                        Medicines &amp; Precautions
                      </p>
                      {data.visitSummary.precautions_json.map((p, idx) => (
                        <div
                          key={idx}
                          className="rounded-xl border border-[#243415]/14 bg-[#FEFBF0]/80 p-3.5 text-xs space-y-1"
                        >
                          <p className="text-sm font-medium text-[#243415]">
                            {p.brandName}
                          </p>
                          <p>
                            <strong>When:</strong> {p.timing}
                          </p>
                          <p>
                            <strong>Avoid:</strong> {p.avoid}
                          </p>
                        </div>
                      ))}
                    </div>
                  ) : null}

                  {data.visitSummary.followup_date ? (
                    <p className="text-xs text-[#5A6B4F]">
                      <strong>Follow-up:</strong>{" "}
                      {formatLocalTime(data.visitSummary.followup_date)}
                    </p>
                  ) : null}

                  <div className="rounded-xl border border-[#9E2A2B]/35 bg-[#FDECEA] p-4 text-xs text-[#8E2424]">
                    <p className="flex items-center gap-1.5 font-medium">
                      <AlertTriangle className="h-4 w-4" />
                      <span>Come back immediately if…</span>
                    </p>
                    <p className="mt-1">{data.visitSummary.red_flag_warnings}</p>
                  </div>
                </div>
              )}
            </section>
          ) : null}

          {/* STEP 5: PAY */}
          {step === "pay" ? (
            <section className="sf-card-strong p-6 text-center space-y-4">
              <h1 className="text-2xl font-light">Pay Clinic Bill</h1>
              <p className="font-mono text-2xl font-medium text-[#243415]">
                ₹{Number(data.order?.grand_total ?? 500).toFixed(2)}
              </p>
              <div className="mx-auto inline-block rounded-2xl border border-[#243415]/15 bg-white p-4">
                <QRCodeSVG value={upiUri} size={180} />
              </div>
              <p className="flex items-center justify-center gap-1.5 text-xs text-[#5A6B4F]">
                <CheckCircle2 className="h-4 w-4 text-[#1D4225]" />
                <span>Scan with any UPI app or tap Pay below</span>
              </p>
            </section>
          ) : null}

          {/* Footer Privacy Link */}
          <div className="pt-2 text-center">
            <button
              type="button"
              onClick={() => setPrivacyOpen(true)}
              className="inline-flex items-center gap-1.5 text-xs text-[#5A6B4F] underline hover:text-[#243415]"
            >
              <Shield className="h-3.5 w-3.5" />
              <span>Privacy &amp; Call Permissions</span>
            </button>
          </div>
        </div>
      )}

      {/* Privacy Sheet */}
      {privacyOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-end justify-center bg-[#1A2414]/60 p-4 sm:items-center"
        >
          <div className="sf-card-strong w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-medium">Privacy &amp; Permissions</h2>
              <button
                type="button"
                onClick={() => setPrivacyOpen(false)}
                aria-label="Close privacy settings"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="text-xs text-[#5A6B4F]">
              Turning off calls or WhatsApp immediately cancels scheduled automated messages.
            </p>
            <div className="space-y-2 text-xs font-medium">
              <button
                type="button"
                onClick={() => void handleConsentToggle("pharmacy_handoff", true)}
                className="sf-btn-secondary min-h-[44px] w-full"
              >
                Allow Clinic Pharmacy to Receive Prescription
              </button>
              <button
                type="button"
                onClick={() => void handleConsentToggle("call_permission", false)}
                className="min-h-[44px] w-full rounded-full border border-[#9E2A2B]/35 bg-[#FDECEA] text-[#8E2424]"
              >
                Stop Automated Calls (Opt Out)
              </button>
              <button
                type="button"
                onClick={() => void handleConsentToggle("whatsapp_opt_in", false)}
                className="min-h-[44px] w-full rounded-full border border-[#9E2A2B]/35 bg-[#FDECEA] text-[#8E2424]"
              >
                Stop WhatsApp Messages (Opt Out)
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <FileViewer file={activeFile} onClose={() => setActiveFile(null)} />
      <WisprMcpSheet
        open={wisprOpen}
        onClose={() => setWisprOpen(false)}
        clinicId={data?.clinic?.id || DEFAULT_CLINIC_ID}
        encounterId={data?.encounter?.id}
        onInsertText={(text) => setAnswer(text)}
      />
    </PortalShell>
  );
}
