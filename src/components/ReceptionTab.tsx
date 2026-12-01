"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { QRCodeSVG } from "qrcode.react";
import {
  AlertTriangle,
  ArrowRight,
  Mic,
  NotebookPen,
  PhoneCall,
  QrCode,
  Sparkles,
  UserCheck,
  UserPlus,
} from "lucide-react";
import { NativeDialog } from "./MotionProvider";
import {
  formatLocalTime,
  pickArray,
  pickNumber,
  pickString,
  useWisprOmniBar,
  type ClientEncounter,
  type ClientPatient,
} from "../hooks/useWisprOmniBar";

export interface ReceptionTabProps {
  clinicId: string;
  clinicName: string;
  isActive: boolean;
  queue: ClientEncounter[];
  patients: ClientPatient[];
  onRefreshState: () => Promise<void>;
  onSelectForIntake: (encounterId: string) => void;
  onSelectForCabin: (encounterId: string) => void;
  onOpenWisprModal: (shareUrl?: string) => void;
}

const DEMO_RECEPTION_PRESETS = [
  {
    label: "Ramesh Verma (Red-Flag Chest Tightness)",
    utterance:
      "Ramesh Verma, 54 male, 9876543210, hi-IN, General Medicine, chest tightness since morning",
  },
  {
    label: "Aarav Sharma (Pediatric 4y Fever)",
    utterance:
      "Aarav Sharma, 4 male, 9876500001, hi-IN, Pediatrics, high fever 102 since last night",
  },
  {
    label: "Lakshmi Devi (Tamil நெஞ்சு வலி)",
    utterance:
      "Lakshmi Devi, 46 female, 9811122233, ta-IN, General Medicine, நெஞ்சு வலி",
  },
  {
    label: "Tariq Al-Mansoor (Arabic RTL ألم في الصدر)",
    utterance:
      "Tariq Al-Mansoor, 49 male, 9822334455, ar-SA, General Medicine, ألم في الصدر",
  },
];

export function ReceptionTab({
  clinicId,
  clinicName,
  isActive,
  queue,
  patients,
  onRefreshState,
  onSelectForIntake,
  onSelectForCabin,
  onOpenWisprModal,
}: ReceptionTabProps) {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [registeredResult, setRegisteredResult] = useState<{
    encounter: ClientEncounter;
    patient: ClientPatient;
    isReturning: boolean;
    longitudinalSummary?: string;
    mode?: string;
    keyNotice?: string;
  } | null>(null);

  const [callbackOpen, setCallbackOpen] = useState(false);
  const [callbackTranscript, setCallbackTranscript] = useState("");
  const [callbackSaving, setCallbackSaving] = useState(false);
  const [callbackStatus, setCallbackStatus] = useState<string | null>(null);

  const handleRegister = async (rawUtterance: string) => {
    const utterance = rawUtterance.trim();
    if (!utterance) {
      setError("Speak or type patient name, age, phone, language, and chief complaint.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/reception", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clinicId, utterance }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Reception registration failed");
      }
      setRegisteredResult({
        encounter: data.encounter,
        patient: data.patient,
        isReturning: Boolean(data.isReturning),
        longitudinalSummary: data.longitudinalSummary,
        mode: data.mode,
        keyNotice: data.keyNotice,
      });
      await onRefreshState();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to register patient");
    } finally {
      setSubmitting(false);
    }
  };

  const omni = useWisprOmniBar<HTMLTextAreaElement>({
    autoFocus: isActive,
    submitOnEnter: false,
    onTokenDetected: (evt) => {
      if (evt.kind === "share_link") {
        onOpenWisprModal(evt.url);
      }
    },
  });

  const activeEncounter = registeredResult?.encounter || queue[0] || null;
  const activeEncounterId = activeEncounter ? pickString(activeEncounter, "id") : "";
  const activePatient = useMemo(() => {
    if (registeredResult?.patient) return registeredResult.patient;
    if (!activeEncounter) return null;
    const pid = pickString(activeEncounter, "patient_id", "patientId");
    return patients.find((p) => p.id === pid) || null;
  }, [registeredResult, activeEncounter, patients]);

  const origin =
    typeof window !== "undefined" ? window.location.origin : "https://docdrop-sooty.vercel.app";
  const qrUrl = activeEncounterId ? `${origin}/intake/${activeEncounterId}` : "";

  const handleSaveCallback = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeEncounterId) return;
    setCallbackSaving(true);
    setCallbackStatus(null);
    try {
      const lang =
        pickString(activePatient, "preferred_lang", "preferredLang") || "hi-IN";
      const res = await fetch("/api/intake", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clinicId,
          encounterId: activeEncounterId,
          language: lang,
          transcript:
            callbackTranscript.trim() ||
            "Senior callback: Patient reports symptoms via phone call and confirms intake.",
          confirm: true,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Callback intake failed");
      }
      setCallbackStatus("Senior callback intake saved & triage re-evaluated.");
      await onRefreshState();
      setTimeout(() => setCallbackOpen(false), 600);
    } catch (err) {
      setCallbackStatus(
        err instanceof Error ? err.message : "Failed to save callback intake"
      );
    } finally {
      setCallbackSaving(false);
    }
  };

  return (
    <div data-motion-panel className="space-y-6">
      {/* Stage 1: Voice Omni-Bar */}
      <section
        aria-labelledby="reception-heading"
        className="rounded-2xl border border-slate-300 bg-white p-5 shadow-sm"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2
              id="reception-heading"
              className="text-lg font-bold text-slate-900"
            >
              Stage 1 — 10-Second Voice Reception &amp; Smart Triage
            </h2>
            <p className="text-sm text-slate-600">
              Dictate once with Wispr Flow or click a demo preset to match returning EHR history, assign a token, and route to Channel A (QR) or Channel B (Senior Callback).
            </p>
          </div>
          <button
            type="button"
            onClick={() => onOpenWisprModal()}
            className="inline-flex min-h-[48px] items-center gap-2 rounded-xl border border-indigo-300 bg-indigo-50 px-3.5 text-xs font-semibold text-indigo-900 hover:bg-indigo-100"
          >
            <NotebookPen className="h-4 w-4" aria-hidden="true" />
            <span>Import Wispr Note</span>
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleRegister(omni.value);
          }}
          className="mt-4 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label
              htmlFor="reception-omni"
              className="text-sm font-semibold text-slate-800"
            >
              Voice / Wispr Flow Registration Omni-Bar
            </label>
            <div className="flex items-center gap-2 text-xs text-slate-600">
              {omni.isComposing ? (
                <span className="rounded-full bg-amber-100 px-2 py-0.5 font-semibold text-amber-900">
                  IME Composing...
                </span>
              ) : null}
              {omni.detectedShareUrl ? (
                <button
                  type="button"
                  onClick={() => onOpenWisprModal(omni.detectedShareUrl || undefined)}
                  className="rounded-full bg-indigo-100 px-2.5 py-0.5 font-semibold text-indigo-900"
                >
                  Resolve Wispr Share Link
                </button>
              ) : null}
            </div>
          </div>

          <textarea
            id="reception-omni"
            rows={3}
            {...omni.inputProps}
            placeholder="e.g. Ramesh Verma, 54 male, 9876543210, hi-IN, General Medicine, chest tightness since morning"
            className="w-full rounded-xl border-2 border-slate-300 bg-slate-50 p-3.5 text-sm text-slate-900 focus:border-teal-700 focus:bg-white"
          />

          {/* Demo Presets */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 text-xs font-bold uppercase tracking-wide text-slate-600">
              <Sparkles className="h-3.5 w-3.5 text-teal-700" aria-hidden="true" />
              Demo Presets:
            </span>
            {DEMO_RECEPTION_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => omni.setValue(preset.utterance)}
                className="inline-flex min-h-[48px] items-center rounded-xl border border-slate-300 bg-slate-50 px-3 text-xs font-semibold text-slate-800 hover:bg-slate-100"
              >
                {preset.label}
              </button>
            ))}
          </div>

          {error ? (
            <p
              role="alert"
              className="rounded-xl border border-red-300 bg-red-50 px-4 py-2.5 text-sm font-medium text-red-800"
            >
              {error}
            </p>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-slate-500">
              Active clinic: <strong>{clinicName}</strong> • Deterministic triage runs automatically (zero LLM guessing).
            </p>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex min-h-[48px] items-center gap-2 rounded-xl bg-teal-700 px-5 text-sm font-bold text-white shadow-sm hover:bg-teal-800 disabled:opacity-60"
            >
              <Mic className="h-4 w-4" aria-hidden="true" />
              <span>
                {submitting ? "Registering..." : "Register & Issue Token"}
              </span>
            </button>
          </div>
        </form>
      </section>

      {/* Returning Patient Match + Dual-Channel Token Slip */}
      {activeEncounter ? (
        <section
          data-motion-card
          aria-labelledby="token-slip-heading"
          className="grid gap-4 lg:grid-cols-3"
        >
          {/* Patient Match Banner + Summary */}
          <div className="rounded-2xl border border-slate-300 bg-white p-5 shadow-sm lg:col-span-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {registeredResult?.isReturning ? (
                  <UserCheck className="h-5 w-5 text-teal-700" aria-hidden="true" />
                ) : (
                  <UserPlus className="h-5 w-5 text-indigo-700" aria-hidden="true" />
                )}
                <h3
                  id="token-slip-heading"
                  className="text-base font-bold text-slate-900"
                >
                  {registeredResult
                    ? registeredResult.isReturning
                      ? "Returning Patient Matched — Longitudinal History Loaded"
                      : "New Patient Registered"
                    : "Active Token Slip"}
                </h3>
              </div>
              <span className="rounded-full border border-slate-300 bg-slate-100 px-3 py-1 text-xs font-bold text-slate-900">
                Token #{pickNumber(activeEncounter, "token_number", "tokenNumber") ?? 1}
              </span>
            </div>

            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-sm">
                <p dir="auto" className="font-bold text-slate-900">
                  {pickString(activePatient, "full_name", "fullName") ||
                    pickString(activeEncounter, "patient_name", "patientName") ||
                    "Patient"}
                </p>
                <p className="mt-1 text-xs text-slate-600">
                  Phone: {pickString(activePatient, "phone") || "—"} • Age:{" "}
                  {pickNumber(activePatient, "age") ?? "—"} • Lang:{" "}
                  <strong className="text-teal-800">
                    {pickString(activePatient, "preferred_lang", "preferredLang") ||
                      "hi-IN"}
                  </strong>
                </p>
                <p dir="auto" className="mt-2 text-xs font-medium text-slate-800">
                  Complaint:{" "}
                  {pickString(
                    activeEncounter,
                    "chief_complaint",
                    "chiefComplaint"
                  )}
                </p>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs">
                <p className="font-bold uppercase tracking-wide text-slate-700">
                  Longitudinal Clinical Alerts
                </p>
                <div className="mt-1.5 space-y-1">
                  <p className="text-red-800">
                    <strong>Allergies:</strong>{" "}
                    {pickArray<string>(activePatient, "allergies").join(", ") ||
                      "None recorded"}
                  </p>
                  <p className="text-slate-700">
                    <strong>Chronic:</strong>{" "}
                    {pickArray<string>(
                      activePatient,
                      "chronic_conditions",
                      "chronicConditions"
                    ).join(", ") || "None"}
                  </p>
                  <p className="text-slate-700">
                    <strong>Meds:</strong>{" "}
                    {pickArray<string>(
                      activePatient,
                      "regular_meds",
                      "regularMeds"
                    ).join(", ") || "None"}
                  </p>
                  {registeredResult?.longitudinalSummary ? (
                    <p className="text-teal-800">
                      {registeredResult.longitudinalSummary}
                    </p>
                  ) : null}
                </div>
              </div>
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onSelectForIntake(activeEncounterId)}
                className="inline-flex min-h-[48px] items-center gap-2 rounded-xl bg-teal-700 px-4 text-sm font-semibold text-white hover:bg-teal-800"
              >
                <span>Open in Intake &amp; Nurse Tab</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={() => {
                  setCallbackStatus(null);
                  setCallbackOpen(true);
                }}
                className="inline-flex min-h-[48px] items-center gap-2 rounded-xl border border-amber-400 bg-amber-50 px-4 text-sm font-semibold text-amber-950 hover:bg-amber-100"
              >
                <PhoneCall className="h-4 w-4" aria-hidden="true" />
                <span>Channel B: Trigger 2-Min Senior Callback</span>
              </button>
            </div>
          </div>

          {/* Channel A: Token Slip QR */}
          <div className="flex flex-col items-center justify-between rounded-2xl border border-slate-300 bg-white p-5 text-center shadow-sm">
            <div className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
              <QrCode className="h-4 w-4 text-teal-700" aria-hidden="true" />
              <span>Channel A — Mobile QR Intake</span>
            </div>
            <div className="my-3 rounded-xl border border-slate-200 bg-white p-3">
              {qrUrl ? (
                <QRCodeSVG value={qrUrl} size={136} level="M" />
              ) : null}
            </div>
            <p className="text-xs text-slate-600">
              Patient scans QR to answer 3 mother-tongue context questions while waiting.
            </p>
            <Link
              href={`/intake/${activeEncounterId}`}
              className="mt-2 inline-flex min-h-[48px] w-full items-center justify-center rounded-xl border border-teal-700 bg-teal-50 px-3 text-xs font-bold text-teal-900 hover:bg-teal-100"
            >
              Open Mobile QR Route (/intake/...)
            </Link>
          </div>
        </section>
      ) : null}

      {/* Live Triage Queue Board */}
      <section
        aria-labelledby="queue-board-heading"
        className="rounded-2xl border border-slate-300 bg-white p-5 shadow-sm"
      >
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 id="queue-board-heading" className="text-base font-bold text-slate-900">
            Live OPD Triage Queue ({queue.length} active)
          </h3>
          <span className="text-xs font-medium text-slate-600">
            Sorted deterministically: Red-Flag #1 → Urgent → Normal → Token #
          </span>
        </div>

        <div
          tabIndex={0}
          role="region"
          aria-labelledby="queue-board-heading"
          className="overflow-x-auto rounded-xl border border-slate-200"
        >
          <table className="w-full min-w-[680px] border-collapse text-left text-sm">
            <caption className="sr-only">
              Active outpatient clinic triage queue ordered by clinical priority
            </caption>
            <thead className="bg-slate-100 text-xs font-bold uppercase tracking-wide text-slate-700">
              <tr>
                <th scope="col" className="px-4 py-3">
                  Token
                </th>
                <th scope="col" className="px-4 py-3">
                  Patient &amp; Lang
                </th>
                <th scope="col" className="px-4 py-3">
                  Chief Complaint
                </th>
                <th scope="col" className="px-4 py-3">
                  Triage Priority
                </th>
                <th scope="col" className="px-4 py-3">
                  Status
                </th>
                <th scope="col" className="px-4 py-3">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 bg-white">
              {queue.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-slate-500">
                    Queue is clear. Register a patient above to issue Token #1.
                  </td>
                </tr>
              ) : (
                queue.map((enc) => {
                  const id = pickString(enc, "id");
                  const tokenNum = pickNumber(enc, "token_number", "tokenNumber") ?? 0;
                  const priority =
                    pickString(enc, "triage_priority", "triagePriority") ||
                    "normal";
                  const status = pickString(enc, "status") || "queued";
                  const pid = pickString(enc, "patient_id", "patientId");
                  const pat = patients.find((p) => p.id === pid);
                  const patName =
                    pickString(enc, "patient_name", "patientName", "full_name") ||
                    pickString(pat, "full_name", "fullName") ||
                    "Patient";
                  const lang =
                    pickString(enc, "preferred_lang", "preferredLang") ||
                    pickString(pat, "preferred_lang", "preferredLang") ||
                    "hi-IN";
                  const complaint = pickString(
                    enc,
                    "chief_complaint",
                    "chiefComplaint"
                  );
                  const reasons = pickArray<string>(
                    enc,
                    "triage_reasons",
                    "triageReasons"
                  );

                  return (
                    <tr
                      key={id}
                      className={priority === "red_flag" ? "bg-red-50/50" : ""}
                    >
                      <th scope="row" className="px-4 py-3 font-bold text-slate-900">
                        #{tokenNum}
                      </th>
                      <td className="px-4 py-3">
                        <div dir="auto" className="font-semibold text-slate-900">
                          {patName}
                        </div>
                        <div className="text-xs text-slate-600">
                          {lang} • {formatLocalTime(pickString(enc, "created_at", "createdAt"))}
                        </div>
                      </td>
                      <td dir="auto" className="px-4 py-3 text-slate-800">
                        <div>{complaint}</div>
                        {reasons.length > 0 ? (
                          <div className="mt-0.5 text-xs text-red-700">
                            {reasons[0]}
                          </div>
                        ) : null}
                      </td>
                      <td className="px-4 py-3">
                        {priority === "red_flag" ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-red-600 bg-red-100 px-2.5 py-1 text-xs font-extrabold text-red-800">
                            <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                            RED FLAG #1
                          </span>
                        ) : priority === "urgent" ? (
                          <span className="inline-flex items-center rounded-full border border-amber-500 bg-amber-100 px-2.5 py-1 text-xs font-bold text-amber-900">
                            URGENT
                          </span>
                        ) : (
                          <span className="inline-flex items-center rounded-full border border-green-600 bg-green-100 px-2.5 py-1 text-xs font-bold text-green-800">
                            NORMAL
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <span className="rounded-lg border border-slate-300 bg-slate-100 px-2 py-1 text-xs font-semibold uppercase text-slate-700">
                          {status.replace(/_/g, " ")}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            onClick={() => onSelectForIntake(id)}
                            className="inline-flex min-h-[48px] items-center rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-100"
                          >
                            Intake
                          </button>
                          <button
                            type="button"
                            onClick={() => onSelectForCabin(id)}
                            className="inline-flex min-h-[48px] items-center rounded-lg bg-teal-700 px-3 text-xs font-semibold text-white hover:bg-teal-800"
                          >
                            Doctor Cabin
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Channel B: 2-Min Senior Callback Simulator Native <dialog> */}
      <NativeDialog
        open={callbackOpen}
        onClose={() => setCallbackOpen(false)}
        title="Channel B — 2-Minute Senior Voice Callback"
        subtitle="Feature-phone & elderly accessibility flow: plays clinic callback prompt in patient's preferred language and captures voice/keypad response."
        maxWidthClass="max-w-xl"
      >
        <form onSubmit={handleSaveCallback} className="space-y-4">
          <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-sm text-amber-950">
            <p className="font-bold">
              Automated Outbound Call Prompt (
              {pickString(activePatient, "preferred_lang", "preferredLang") ||
                "hi-IN"}
              ):
            </p>
            <p dir="auto" className="mt-1">
              &ldquo;Namaste{" "}
              {pickString(activePatient, "full_name", "fullName") || "Ji"}, aapka
              Clinic Voice OS Token #
              {pickNumber(activeEncounter, "token_number", "tokenNumber") ?? 1}{" "}
              confirm ho gaya hai. Kripya apni takleef aur regular dawaiyon ke
              baare mein batayein.&rdquo;
            </p>
          </div>

          <div>
            <label
              htmlFor="callback-transcript"
              className="mb-1 block text-sm font-semibold text-slate-800"
            >
              Patient Spoken / Keypad Callback Response
            </label>
            <textarea
              id="callback-transcript"
              rows={3}
              dir="auto"
              value={callbackTranscript}
              onChange={(e) => setCallbackTranscript(e.target.value)}
              placeholder="e.g. Seene mein jakdan aur saans phool rahi hai. Metformin le raha hoon."
              className="w-full rounded-xl border border-slate-300 bg-white p-3 text-sm text-slate-900"
            />
          </div>

          {callbackStatus ? (
            <p className="rounded-xl border border-teal-300 bg-teal-50 p-3 text-sm font-medium text-teal-900">
              {callbackStatus}
            </p>
          ) : null}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setCallbackOpen(false)}
              className="inline-flex min-h-[48px] items-center rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700"
            >
              Close
            </button>
            <button
              type="submit"
              disabled={callbackSaving}
              className="inline-flex min-h-[48px] items-center gap-2 rounded-xl bg-teal-700 px-5 text-sm font-bold text-white hover:bg-teal-800 disabled:opacity-60"
            >
              <PhoneCall className="h-4 w-4" aria-hidden="true" />
              <span>
                {callbackSaving ? "Saving..." : "Save Callback Intake"}
              </span>
            </button>
          </div>
        </form>
      </NativeDialog>
    </div>
  );
}
