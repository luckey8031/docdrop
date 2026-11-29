"use client";

import React, { useMemo, useState } from "react";
import {
  AlertOctagon,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  ClipboardCheck,
  FlaskConical,
  Lock,
  NotebookPen,
  Pill,
  ShieldAlert,
  Sparkles,
  Wand2,
} from "lucide-react";
import type { RxItem, SafetyWarning } from "../lib/engines";
import { NativeDialog } from "./MotionProvider";
import {
  pickArray,
  pickNumber,
  pickRecord,
  pickString,
  useWisprOmniBar,
  type ClientEncounter,
  type ClientPatient,
} from "../hooks/useWisprOmniBar";

export interface DoctorCabinTabProps {
  clinicId: string;
  isActive: boolean;
  queue: ClientEncounter[];
  allEncounters: ClientEncounter[];
  patients: ClientPatient[];
  selectedEncounterId: string;
  onSelectEncounter: (id: string) => void;
  onRefreshState: () => Promise<void>;
  onFinalizeSuccess: (encounterId: string) => void;
  onOpenWisprModal: (shareUrl?: string) => void;
}

const RX_DEMO_PRESETS = [
  {
    label: "Trigger Penicillin Blocker (Augmentin 625)",
    text: "Augmentin 625 1-0-1 for 5 days, Dolo 650 SOS. Order 12-Lead ECG.",
  },
  {
    label: "Trigger Duplicate Salt Blocker (Dolo + Ultracet)",
    text: "Dolo 650 1-0-1 and Ultracet 1-0-1 for 3 days",
  },
  {
    label: "Trigger Pediatric Bound (Dolo 650 on 4y/15kg)",
    text: "Dolo 650 1-0-1 for 3 days",
  },
  {
    label: "[PROTOCOL:DENGUE]",
    text: "[PROTOCOL:DENGUE]",
  },
  {
    label: "[PROTOCOL:DIABETES]",
    text: "[PROTOCOL:DIABETES]",
  },
];

const COMMAND_MODE_PRESETS = [
  "Swap antibiotic for penicillin allergy: Azithral 500 1-0-0 for 3 days and keep 12-Lead ECG",
  "Translate patient instructions to Tamil",
  "Translate patient instructions to Spanish",
  "Keep only Calpol Pediatric Syrup 150mg TID for 3 days",
];

export function DoctorCabinTab({
  clinicId,
  isActive,
  queue,
  allEncounters,
  patients,
  selectedEncounterId,
  onSelectEncounter,
  onRefreshState,
  onFinalizeSuccess,
  onOpenWisprModal,
}: DoctorCabinTabProps) {
  const activeEncounter =
    queue.find((e) => e.id === selectedEncounterId) || queue[0] || null;
  const activeEncounterId = pickString(activeEncounter, "id");
  const activePatient =
    patients.find(
      (p) =>
        p.id === pickString(activeEncounter, "patient_id", "patientId")
    ) || null;

  const [commandEdit, setCommandEdit] = useState("");
  const [rxLoading, setRxLoading] = useState(false);
  const [rxError, setRxError] = useState<string | null>(null);
  const [rxState, setRxState] = useState<{
    rxList: RxItem[];
    labTests: string[];
    cleanNotes: string;
    appliedProtocols: string[];
    safety: { blocked: boolean; warnings: SafetyWarning[] };
    mode?: string;
  } | null>(null);

  const [overrideOpen, setOverrideOpen] = useState(false);
  const [overrideReason, setOverrideReason] = useState("");
  const [savedOverrideReason, setSavedOverrideReason] = useState<string | null>(
    null
  );
  const [finalizing, setFinalizing] = useState(false);
  const [finalizeError, setFinalizeError] = useState<string | null>(null);

  const submitRx = async (
    textInput: string,
    cmdEditInput?: string,
    overrideInput?: string
  ) => {
    if (!activeEncounterId) {
      setRxError("No active encounter selected in queue.");
      return;
    }
    const cleanText = textInput.trim();
    if (!cleanText && !cmdEditInput?.trim()) {
      setRxError("Dictate Rx text or select a protocol snippet.");
      return;
    }
    setRxLoading(true);
    setRxError(null);
    setFinalizeError(null);
    try {
      const res = await fetch("/api/rx", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clinicId,
          encounterId: activeEncounterId,
          text: cleanText || "Review active prescription",
          commandEdit: cmdEditInput?.trim() || undefined,
          overrideReason: overrideInput?.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Failed to evaluate prescription");
      }
      setRxState({
        rxList: Array.isArray(data.rxList) ? data.rxList : [],
        labTests: Array.isArray(data.labTests) ? data.labTests : [],
        cleanNotes: data.cleanNotes || "",
        appliedProtocols: Array.isArray(data.appliedProtocols)
          ? data.appliedProtocols
          : [],
        safety: data.safety || { blocked: false, warnings: [] },
        mode: data.mode,
      });
      if (overrideInput?.trim()) {
        setSavedOverrideReason(overrideInput.trim());
      } else {
        setSavedOverrideReason(null);
      }
      await onRefreshState();
    } catch (err) {
      setRxError(
        err instanceof Error ? err.message : "Failed to save prescription"
      );
    } finally {
      setRxLoading(false);
    }
  };

  const handleFinalize = async (reasonOverride?: string) => {
    if (!activeEncounterId) return;
    setFinalizing(true);
    setFinalizeError(null);
    try {
      const res = await fetch("/api/finalize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clinicId,
          encounterId: activeEncounterId,
          overrideReason:
            reasonOverride || savedOverrideReason || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || `Finalize blocked (HTTP ${res.status})`);
      }
      await onRefreshState();
      onFinalizeSuccess(activeEncounterId);
    } catch (err) {
      setFinalizeError(
        err instanceof Error ? err.message : "Failed to finalize encounter"
      );
    } finally {
      setFinalizing(false);
    }
  };

  const rxOmni = useWisprOmniBar<HTMLTextAreaElement>({
    autoFocus: isActive,
    submitOnEnter: false,
    onTokenDetected: (evt) => {
      if (evt.kind === "protocol") {
        const expanded =
          evt.token === "DENGUE"
            ? `${evt.strippedText ? evt.strippedText + ". " : ""}[PROTOCOL:DENGUE] Dolo 650 1-0-1 for 5 days. Order NS1 Antigen, CBC with Platelets.`
            : evt.token === "DIABETES"
            ? `${evt.strippedText ? evt.strippedText + ". " : ""}[PROTOCOL:DIABETES] Glycomet GP1 1-0-0 for 30 days. Order HbA1c, Fasting Blood Sugar.`
            : `${evt.strippedText} ${evt.rawToken}`.trim();
        rxOmni.setValue(expanded);
        void submitRx(expanded);
      } else if (evt.kind === "action" && evt.token === "FINALIZE") {
        void handleFinalize();
      } else if (evt.kind === "share_link") {
        onOpenWisprModal(evt.url);
      }
    },
  });

  // Compute Longitudinal Diff against most recent prior completed encounter
  const priorEncounter = useMemo(() => {
    if (!activeEncounter) return null;
    const pid = pickString(activeEncounter, "patient_id", "patientId");
    const completedForPatient = allEncounters.filter(
      (e) =>
        e.id !== activeEncounter.id &&
        pickString(e, "patient_id", "patientId") === pid &&
        pickString(e, "status") === "completed"
    );
    return completedForPatient[0] || null;
  }, [activeEncounter, allEncounters]);

  const currentVitals = pickRecord(activeEncounter, "vitals_json", "vitalsJson");
  const priorVitals = pickRecord(priorEncounter, "vitals_json", "vitalsJson");

  const activeRxList: RxItem[] =
    rxState?.rxList ||
    pickArray<RxItem>(activeEncounter, "prescription_json", "prescriptionJson");
  const activeLabTests: string[] =
    rxState?.labTests ||
    pickArray<string>(activeEncounter, "lab_tests_json", "labTestsJson");
  const safety = rxState?.safety || { blocked: false, warnings: [] };
  const existingOverride =
    savedOverrideReason ||
    pickString(activeEncounter, "safety_override_reason", "safetyOverrideReason");
  const isFinalizeLocked = Boolean(safety.blocked && !existingOverride);

  const allergies = pickArray<string>(activePatient, "allergies");
  const chronic = pickArray<string>(
    activePatient,
    "chronic_conditions",
    "chronicConditions"
  );
  const regularMeds = pickArray<string>(
    activePatient,
    "regular_meds",
    "regularMeds"
  );
  const vaccinationNotes = pickString(
    activePatient,
    "vaccination_notes",
    "vaccinationNotes"
  );
  const priority =
    pickString(activeEncounter, "triage_priority", "triagePriority") || "normal";
  const triageReasons = pickArray<string>(
    activeEncounter,
    "triage_reasons",
    "triageReasons"
  );
  const patientAge = pickNumber(activePatient, "age") ?? 0;

  const verificationPrompts = [
    allergies.length > 0
      ? `Confirm ${allergies.join(", ")} allergy reaction history before prescribing.`
      : "Confirm no known drug allergies prior to prescribing.",
    regularMeds.length > 0
      ? `Verify adherence & recent labs for ${regularMeds.join(", ")}.`
      : vaccinationNotes
      ? `Verify pediatric schedule: ${vaccinationNotes}.`
      : "Verify symptom onset timeline and OTC medications taken.",
    triageReasons.length > 0
      ? `Clarify acute red-flag finding: ${triageReasons[0]}.`
      : "Confirm hydration, sleep, and follow-up availability in 72 hours.",
  ];

  const bpSysNow = pickNumber(currentVitals, "bp_sys");
  const bpSysPrev = pickNumber(priorVitals, "bp_sys");
  const spo2Now = pickNumber(currentVitals, "spo2");
  const spo2Prev = pickNumber(priorVitals, "spo2");

  return (
    <div data-motion-panel className="space-y-6">
      {/* Queue Selector */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-300 bg-white p-4 shadow-sm">
        <div className="flex flex-1 flex-wrap items-center gap-3">
          <label
            htmlFor="doctor-queue-select"
            className="text-sm font-bold text-slate-900"
          >
            Cabin Queue (Red-Flag #1 First):
          </label>
          <select
            id="doctor-queue-select"
            value={activeEncounterId}
            onChange={(e) => {
              onSelectEncounter(e.target.value);
              setRxState(null);
              setSavedOverrideReason(null);
            }}
            className="min-h-[48px] flex-1 rounded-xl border border-slate-300 bg-slate-50 px-3 text-sm font-semibold text-slate-900"
          >
            {queue.length === 0 ? (
              <option value="">Queue empty — register patient in Reception</option>
            ) : (
              queue.map((enc) => {
                const pid = pickString(enc, "patient_id", "patientId");
                const p = patients.find((pt) => pt.id === pid);
                const pName =
                  pickString(enc, "patient_name", "patientName", "full_name") ||
                  pickString(p, "full_name", "fullName") ||
                  "Patient";
                const tok = pickNumber(enc, "token_number", "tokenNumber") ?? "—";
                const prio =
                  pickString(enc, "triage_priority", "triagePriority") ||
                  "normal";
                return (
                  <option key={enc.id} value={enc.id}>
                    {prio === "red_flag" ? "[RED FLAG #1] " : `[${prio.toUpperCase()}] `}
                    Token #{tok} — {pName}
                  </option>
                );
              })
            )}
          </select>
        </div>

        <button
          type="button"
          onClick={() => onOpenWisprModal()}
          className="inline-flex min-h-[48px] items-center gap-2 rounded-xl border border-indigo-300 bg-indigo-50 px-3.5 text-xs font-semibold text-indigo-900 hover:bg-indigo-100"
        >
          <NotebookPen className="h-4 w-4" aria-hidden="true" />
          <span>Load Wispr Rx Note</span>
        </button>
      </div>

      {/* 10-Second Pre-Consult Brief (F9) */}
      {activeEncounter ? (
        <section
          data-motion-card
          aria-labelledby="pre-consult-brief-heading"
          className="rounded-2xl border border-slate-300 bg-white p-5 shadow-sm"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2
              id="pre-consult-brief-heading"
              className="text-lg font-bold text-slate-900"
            >
              10-Second Pre-Consult Brief
            </h2>
            {priority === "red_flag" ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-red-600 bg-red-100 px-3 py-1 text-xs font-extrabold text-red-800">
                <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                RED FLAG #1 PRIORITY
              </span>
            ) : (
              <span className="rounded-full border border-slate-300 bg-slate-100 px-3 py-1 text-xs font-bold uppercase text-slate-800">
                {priority}
              </span>
            )}
          </div>

          {triageReasons.length > 0 ? (
            <div className="mt-3 rounded-xl border-2 border-red-400 bg-red-50 p-3.5 text-sm text-red-950">
              <p className="font-bold">Deterministic Red-Flag Triggers:</p>
              <ul className="mt-1 list-disc pl-5 text-xs font-semibold">
                {triageReasons.map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
            </div>
          ) : null}

          <div className="mt-4 grid gap-4 md:grid-cols-3">
            {/* Allergy & Chronic Banner */}
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs">
              <p className="font-bold uppercase tracking-wide text-slate-700">
                Patient Safety Profile
              </p>
              <p dir="auto" className="mt-1.5 text-sm font-bold text-slate-900">
                {pickString(activePatient, "full_name", "fullName") || "Patient"} (
                {patientAge}y {pickString(activePatient, "gender")},{" "}
                {pickNumber(activePatient, "weight_kg", "weightKg") ?? "—"} kg)
              </p>
              <p className="mt-1.5 rounded-lg border border-red-300 bg-red-50 px-2.5 py-1 font-bold text-red-900">
                Allergies: {allergies.join(", ") || "None"}
              </p>
              <p className="mt-1 text-slate-700">
                <strong>Chronic:</strong> {chronic.join(", ") || "None"}
              </p>
              <p className="mt-0.5 text-slate-700">
                <strong>Meds:</strong> {regularMeds.join(", ") || "None"}
              </p>
              {vaccinationNotes ? (
                <p className="mt-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2 py-1 font-semibold text-indigo-900">
                  Vaccines: {vaccinationNotes}
                </p>
              ) : null}
            </div>

            {/* Longitudinal Vitals Diff */}
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs">
              <p className="font-bold uppercase tracking-wide text-slate-700">
                Longitudinal Vitals Diff
              </p>
              {priorEncounter ? (
                <div className="mt-2 space-y-1.5 text-slate-800">
                  <div className="flex items-center justify-between">
                    <span>Systolic BP:</span>
                    <span className="inline-flex items-center gap-1 font-bold">
                      {bpSysPrev ?? "—"} → {bpSysNow ?? "—"}
                      {bpSysNow && bpSysPrev ? (
                        bpSysNow > bpSysPrev ? (
                          <ArrowUp className="h-3.5 w-3.5 text-red-700" aria-hidden="true" />
                        ) : (
                          <ArrowDown className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                        )
                      ) : null}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span>SpO2:</span>
                    <span className="inline-flex items-center gap-1 font-bold">
                      {spo2Prev ?? "—"}% → {spo2Now ?? "—"}%
                      {spo2Now && spo2Prev && spo2Now < spo2Prev ? (
                        <ArrowDown className="h-3.5 w-3.5 text-red-700" aria-hidden="true" />
                      ) : null}
                    </span>
                  </div>
                  <p className="text-slate-600">
                    Prior labs:{" "}
                    {Object.keys(priorVitals).length
                      ? `HbA1c ${pickString(priorVitals, "hba1c") || "—"}, FBS ${pickString(priorVitals, "fbs") || "—"}`
                      : "See EHR timeline"}
                  </p>
                </div>
              ) : (
                <p className="mt-2 text-slate-600">
                  First Visit — No Prior Baseline. Current vitals:{" "}
                  {Object.keys(currentVitals).length
                    ? JSON.stringify(currentVitals)
                    : "Pending"}
                </p>
              )}
            </div>

            {/* 3 Targeted Verification Prompts */}
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs">
              <p className="font-bold uppercase tracking-wide text-slate-700">
                3 Verification Prompts
              </p>
              <ol className="mt-2 list-decimal space-y-1 pl-4 text-slate-800">
                {verificationPrompts.map((prompt) => (
                  <li key={prompt}>{prompt}</li>
                ))}
              </ol>
            </div>
          </div>
        </section>
      ) : null}

      {/* Hinglish Rx Pad, Command Mode & Deterministic Safety Blocker */}
      <section
        aria-labelledby="rx-pad-heading"
        className="rounded-2xl border border-slate-300 bg-white p-5 shadow-sm"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 id="rx-pad-heading" className="text-lg font-bold text-slate-900">
              Stage 3 — Hinglish Rx Dictation, Snippets &amp; Wispr Command Mode
            </h2>
            <p className="text-sm text-slate-600">
              Use Indian brand names or instant tokens (<code>[PROTOCOL:DENGUE]</code>,{" "}
              <code>[PROTOCOL:DIABETES]</code>, <code>[ACTION:FINALIZE]</code>). Deterministic safety runs on every save.
            </p>
          </div>
        </div>

        <div className="mt-4 space-y-4">
          <div>
            <label
              htmlFor="doctor-rx-omni"
              className="mb-1 block text-sm font-semibold text-slate-800"
            >
              Doctor Voice Rx &amp; Clinical Note Pad
            </label>
            <textarea
              id="doctor-rx-omni"
              rows={3}
              {...rxOmni.inputProps}
              placeholder="e.g. Augmentin 625 1-0-1 for 5 days, Dolo 650 SOS. Order 12-Lead ECG."
              className="w-full rounded-xl border-2 border-slate-300 bg-slate-50 p-3.5 text-sm text-slate-900 focus:border-teal-700 focus:bg-white"
            />
          </div>

          {/* Demo & Protocol Chips */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 text-xs font-bold uppercase text-slate-600">
              <Sparkles className="h-3.5 w-3.5 text-teal-700" aria-hidden="true" />
              Protocols &amp; Safety Demos:
            </span>
            {RX_DEMO_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => {
                  rxOmni.setValue(preset.text);
                  void submitRx(preset.text);
                }}
                className="inline-flex min-h-[48px] items-center rounded-xl border border-slate-300 bg-slate-50 px-3 text-xs font-semibold text-slate-800 hover:bg-slate-100"
              >
                {preset.label}
              </button>
            ))}
          </div>

          {/* Command Mode Bar */}
          <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-3.5">
            <label
              htmlFor="doctor-command-edit"
              className="mb-1.5 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-indigo-950"
            >
              <Wand2 className="h-4 w-4 text-indigo-700" aria-hidden="true" />
              <span>Wispr Command Mode — Live In-Place Rx / Translation Refactor</span>
            </label>
            <div className="flex flex-wrap gap-2">
              <input
                id="doctor-command-edit"
                type="text"
                dir="auto"
                value={commandEdit}
                onChange={(e) => setCommandEdit(e.target.value)}
                placeholder="e.g. Swap antibiotic for penicillin allergy: Azithral 500 1-0-0 for 3 days"
                className="min-h-[48px] flex-1 rounded-xl border border-indigo-300 bg-white px-3 text-sm text-slate-900"
              />
              <button
                type="button"
                disabled={rxLoading || !activeEncounterId}
                onClick={() => void submitRx(rxOmni.value, commandEdit)}
                className="inline-flex min-h-[48px] items-center gap-1.5 rounded-xl bg-indigo-700 px-4 text-sm font-bold text-white hover:bg-indigo-800 disabled:opacity-50"
              >
                <Wand2 className="h-4 w-4" aria-hidden="true" />
                <span>Apply Command Edit</span>
              </button>
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {COMMAND_MODE_PRESETS.map((cmd) => (
                <button
                  key={cmd}
                  type="button"
                  onClick={() => {
                    setCommandEdit(cmd);
                    void submitRx(rxOmni.value, cmd);
                  }}
                  className="inline-flex min-h-[48px] items-center rounded-lg border border-indigo-300 bg-white px-2.5 text-xs font-semibold text-indigo-900 hover:bg-indigo-100"
                >
                  {cmd}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={rxLoading || !activeEncounterId}
              onClick={() => void submitRx(rxOmni.value)}
              className="inline-flex min-h-[48px] items-center gap-2 rounded-xl border border-teal-700 bg-white px-4 text-sm font-bold text-teal-800 hover:bg-teal-50 disabled:opacity-50"
            >
              <ClipboardCheck className="h-4 w-4" aria-hidden="true" />
              <span>{rxLoading ? "Checking Safety..." : "Save & Run Safety Check"}</span>
            </button>
          </div>

          {rxError ? (
            <p
              role="alert"
              className="rounded-xl border border-red-300 bg-red-50 px-3.5 py-2.5 text-sm font-medium text-red-800"
            >
              {rxError}
            </p>
          ) : null}

          {/* Deterministic Clinical Safety Blocker (F11) */}
          {safety.warnings.length > 0 ? (
            <div
              role="alert"
              className={`rounded-2xl border-2 p-4 ${
                safety.blocked
                  ? "border-red-600 bg-red-50 text-red-950"
                  : "border-amber-500 bg-amber-50 text-amber-950"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <AlertOctagon className="h-5 w-5 text-red-700" aria-hidden="true" />
                  <h3 className="text-base font-extrabold">
                    {safety.blocked
                      ? "Blocked by Deterministic Clinical Safety Engine"
                      : "Clinical Safety Advisory"}
                  </h3>
                </div>
                {safety.blocked && !existingOverride ? (
                  <button
                    type="button"
                    onClick={() => setOverrideOpen(true)}
                    className="inline-flex min-h-[48px] items-center gap-1.5 rounded-xl border border-red-700 bg-white px-3.5 text-xs font-bold text-red-800 hover:bg-red-100"
                  >
                    <ShieldAlert className="h-4 w-4" aria-hidden="true" />
                    <span>Log Clinical Override</span>
                  </button>
                ) : null}
              </div>

              <ul className="mt-2 space-y-1.5 text-sm">
                {safety.warnings.map((w, idx) => (
                  <li key={`${w.code}-${idx}`} className="font-semibold">
                    [{w.severity.toUpperCase()} — {w.code}]: {w.message}
                  </li>
                ))}
              </ul>

              {existingOverride ? (
                <p className="mt-2 rounded-lg border border-amber-400 bg-white px-3 py-1.5 text-xs font-bold text-amber-900">
                  Clinical Override Logged to SHA-256 Audit Chain: &ldquo;{existingOverride}&rdquo;
                </p>
              ) : null}
            </div>
          ) : null}

          {/* Structured Rx & Labs Preview */}
          {(activeRxList.length > 0 || activeLabTests.length > 0) ? (
            <div className="grid gap-4 md:grid-cols-2">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                <h3 className="mb-2 flex items-center gap-1.5 text-sm font-bold text-slate-900">
                  <Pill className="h-4 w-4 text-teal-700" aria-hidden="true" />
                  <span>Structured Prescription ({activeRxList.length})</span>
                </h3>
                <ul className="space-y-2 text-xs">
                  {activeRxList.map((item, idx) => (
                    <li
                      key={`${item.brand}-${idx}`}
                      className="rounded-lg border border-slate-200 bg-white p-2.5"
                    >
                      <div className="font-bold text-slate-900">
                        {item.brand} ({item.salt}) — {item.freq} × {item.days} days
                      </div>
                      {item.instructions ? (
                        <div dir="auto" className="mt-0.5 text-slate-600">
                          {item.instructions}
                        </div>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                <h3 className="mb-2 flex items-center gap-1.5 text-sm font-bold text-slate-900">
                  <FlaskConical className="h-4 w-4 text-teal-700" aria-hidden="true" />
                  <span>Ordered Lab / Diagnostic Tests ({activeLabTests.length})</span>
                </h3>
                {activeLabTests.length === 0 ? (
                  <p className="text-xs text-slate-500">No lab tests ordered yet.</p>
                ) : (
                  <ul className="list-disc space-y-1 pl-5 text-xs font-semibold text-slate-800">
                    {activeLabTests.map((lab) => (
                      <li key={lab}>{lab}</li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          ) : null}

          {finalizeError ? (
            <p
              role="alert"
              className="rounded-xl border border-red-300 bg-red-50 px-3.5 py-2.5 text-sm font-medium text-red-800"
            >
              {finalizeError}
            </p>
          ) : null}

          {/* One-Voice Finalize CTA */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4">
            <p className="text-xs text-slate-600">
              {isFinalizeLocked
                ? "Blocked: Swap the unsafe drug via Command Mode or log a Clinical Override to unlock."
                : "Ready: Click Finalize or dictate [ACTION:FINALIZE] to trigger 6-in-1 atomic dispatch."}
            </p>
            <button
              type="button"
              disabled={finalizing || !activeEncounterId || isFinalizeLocked}
              aria-disabled={isFinalizeLocked}
              onClick={() => void handleFinalize()}
              className={`inline-flex min-h-[48px] items-center gap-2 rounded-xl px-5 text-sm font-bold text-white shadow-sm ${
                isFinalizeLocked
                  ? "cursor-not-allowed bg-slate-400"
                  : "bg-teal-700 hover:bg-teal-800"
              }`}
            >
              {isFinalizeLocked ? (
                <Lock className="h-4 w-4" aria-hidden="true" />
              ) : (
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              )}
              <span>
                {finalizing
                  ? "Finalizing 6-in-1 Dispatch..."
                  : "[ACTION:FINALIZE] Finalize & Dispatch (6-in-1)"}
              </span>
            </button>
          </div>
        </div>
      </section>

      {/* Clinical Override Native <dialog> */}
      <NativeDialog
        open={overrideOpen}
        onClose={() => setOverrideOpen(false)}
        title="Log Clinical Safety Override"
        subtitle="Required: Provide explicit clinician rationale before overriding a deterministic safety blocker. Logged to SHA-256 audit chain."
        maxWidthClass="max-w-xl"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!overrideReason.trim()) return;
            void submitRx(rxOmni.value, commandEdit, overrideReason.trim());
            setOverrideOpen(false);
          }}
          className="space-y-4"
        >
          <div>
            <label
              htmlFor="safety-override-reason"
              className="mb-1 block text-sm font-semibold text-slate-800"
            >
              Clinician Override Rationale
            </label>
            <textarea
              id="safety-override-reason"
              rows={3}
              required
              dir="auto"
              value={overrideReason}
              onChange={(e) => setOverrideReason(e.target.value)}
              placeholder="e.g. Patient tolerated prior dose under direct monitoring; reduced single dose prescribed."
              className="w-full rounded-xl border border-slate-300 bg-white p-3 text-sm text-slate-900"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setOverrideOpen(false)}
              className="inline-flex min-h-[48px] items-center rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="inline-flex min-h-[48px] items-center rounded-xl bg-red-700 px-5 text-sm font-bold text-white hover:bg-red-800"
            >
              Confirm Override &amp; Audit
            </button>
          </div>
        </form>
      </NativeDialog>
    </div>
  );
}
