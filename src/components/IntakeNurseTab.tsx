"use client";

import React, { useEffect, useState } from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  HeartPulse,
  Mic,
  MicOff,
  ShieldCheck,
  Sparkles,
  Volume2,
  VolumeX,
} from "lucide-react";
import { LanguageSelector, isRtlLanguage } from "./LanguageSelector";
import {
  pickArray,
  pickBool,
  pickNumber,
  pickRecord,
  pickString,
  useWisprOmniBar,
  type ClientEncounter,
  type ClientHealthStatus,
  type ClientPatient,
} from "../hooks/useWisprOmniBar";

interface SpeechRecognitionInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionInstance;

const INTAKE_DEMO_PRESETS = [
  {
    label: "Hinglish Chest Tightness",
    lang: "hinglish",
    text: "Subah se seene mein jakdan aur halka saans phool rahi hai. Metformin regular le raha hoon.",
  },
  {
    label: "Hindi Devanagari (सीने में दर्द)",
    lang: "hi-IN",
    text: "सुबह से सीने में दर्द और सांस फूल रही है। मेटफॉर्मिन नियमित ले रहा हूँ।",
  },
  {
    label: "Tamil (நெஞ்சு வலி)",
    lang: "ta-IN",
    text: "காலை முதல் நெஞ்சு வலி மற்றும் மூச்சு திணறல் உள்ளது.",
  },
  {
    label: "Arabic RTL (ألم في الصدر)",
    lang: "ar-SA",
    text: "أعاني من ألم في الصدر وضيق في التنفس منذ الصباح.",
  },
  {
    label: "Pediatric Parent (Aarav)",
    lang: "hinglish",
    text: "Kal raat se tez bukhar 102 hai aur khansi bhi hai. DTP booster next month due hai.",
  },
];

const VITALS_DEMO_PRESETS = [
  {
    label: "Red-Flag Hypoxia (SpO2 90, BP 150/94)",
    text: "BP 150 by 94, temp 99.2, pulse 94, SpO2 90, weight 74 kg",
  },
  {
    label: "Devanagari Digits (BP १२८/८४, SpO2 ९८)",
    text: "BP १२८ by ८४, pulse ७६, SpO2 ९८, temp ९८.६",
  },
  {
    label: "Pediatric Fever Vitals (15 kg)",
    text: "BP 98 by 64, temp 102.4, pulse 118, SpO2 97, weight 15 kg",
  },
];

export interface PatientVoiceIntakePanelProps {
  clinicId: string;
  encounter: ClientEncounter | null;
  patient: ClientPatient | null;
  onUpdated: () => Promise<void>;
  autoFocus?: boolean;
}

export function PatientVoiceIntakePanel({
  clinicId,
  encounter,
  patient,
  onUpdated,
  autoFocus = false,
}: PatientVoiceIntakePanelProps) {
  const encounterId = pickString(encounter, "id");
  const patientPreferredLang =
    pickString(patient, "preferred_lang", "preferredLang") ||
    pickString(encounter, "preferred_lang", "preferredLang") ||
    "auto";

  const [language, setLanguage] = useState<string>(patientPreferredLang);
  const [listening, setListening] = useState(false);
  const [sttFallbackNotice, setSttFallbackNotice] = useState<string | null>(null);
  const [ttsFallbackNotice, setTtsFallbackNotice] = useState<string | null>(null);
  const [speaking, setSpeaking] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [intakeError, setIntakeError] = useState<string | null>(null);
  const [intakeFeedback, setIntakeFeedback] = useState<{
    summaryText: string;
    confirmationPrompt: string;
    confirmed: boolean;
    mode?: string;
  } | null>(null);

  const recognitionRef = React.useRef<SpeechRecognitionInstance | null>(null);

  const omni = useWisprOmniBar<HTMLTextAreaElement>({
    autoFocus,
    submitOnEnter: false,
  });

  useEffect(() => {
    setLanguage(patientPreferredLang || "auto");
  }, [encounterId, patientPreferredLang]);

  useEffect(() => {
    return () => {
      try {
        recognitionRef.current?.stop();
      } catch {
        // ignore cleanup error
      }
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const startOrStopSpeech = () => {
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }

    if (typeof window === "undefined") return;
    const win = window as unknown as {
      SpeechRecognition?: SpeechRecognitionCtor;
      webkitSpeechRecognition?: SpeechRecognitionCtor;
    };
    const RecCtor = win.SpeechRecognition || win.webkitSpeechRecognition;

    if (!RecCtor) {
      setSttFallbackNotice(
        "Browser Web Speech API unavailable — dictate directly into the transcript box below using Wispr Flow OS (Fn+Ctrl) or pick a Demo Preset."
      );
      return;
    }

    try {
      const rec = new RecCtor();
      rec.lang =
        language === "hinglish" || language === "auto" ? "en-IN" : language;
      rec.continuous = false;
      rec.interimResults = true;
      rec.onresult = (ev) => {
        const parts: string[] = [];
        for (let i = 0; i < ev.results.length; i += 1) {
          parts.push(ev.results[i][0]?.transcript || "");
        }
        const combined = parts.join(" ").trim();
        if (combined) omni.setValue(combined);
      };
      rec.onerror = (ev) => {
        setListening(false);
        const code = ev.error || "unavailable";
        setSttFallbackNotice(
          `Browser voice recognition reported "${code}" for ${rec.lang} — dictate directly with Wispr Flow OS (Fn+Ctrl) or edit the transcript box below.`
        );
      };
      rec.onend = () => {
        setListening(false);
      };
      recognitionRef.current = rec;
      setSttFallbackNotice(null);
      setListening(true);
      rec.start();
    } catch {
      setListening(false);
      setSttFallbackNotice(
        "Unable to open microphone — dictate directly with Wispr Flow OS (Fn+Ctrl) or use a Demo Preset."
      );
    }
  };

  const speakConfirmation = (textToSpeak: string) => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      setTtsFallbackNotice(
        "OS speech synthesis unavailable in this browser — visual confirmation script active below."
      );
      return;
    }

    const synth = window.speechSynthesis;
    if (speaking) {
      synth.cancel();
      setSpeaking(false);
      return;
    }

    const targetLang =
      language === "hinglish" || language === "auto" ? "hi-IN" : language;
    const baseLang = targetLang.split(/[-_]/)[0].toLowerCase();
    const voices = synth.getVoices();
    const matchedVoice =
      voices.find((v) => v.lang.toLowerCase() === targetLang.toLowerCase()) ||
      voices.find((v) => v.lang.toLowerCase().startsWith(baseLang + "-")) ||
      voices.find((v) => v.lang.toLowerCase().startsWith("en-")) ||
      null;

    if (voices.length > 0 && !matchedVoice) {
      setTtsFallbackNotice(
        `No OS TTS voice installed for ${targetLang} — visual mother-tongue confirmation script active.`
      );
    } else if (voices.length === 0) {
      setTtsFallbackNotice(
        `OS voice list empty (headless/sandbox browser) — visual confirmation script active for ${targetLang}.`
      );
    } else {
      setTtsFallbackNotice(null);
    }

    try {
      synth.cancel();
      const utter = new SpeechSynthesisUtterance(textToSpeak);
      utter.lang = matchedVoice?.lang || targetLang;
      if (matchedVoice) utter.voice = matchedVoice;
      utter.onend = () => setSpeaking(false);
      utter.onerror = () => setSpeaking(false);
      setSpeaking(true);
      synth.speak(utter);
    } catch {
      setSpeaking(false);
      setTtsFallbackNotice(
        "Browser TTS blocked — visual mother-tongue confirmation active below."
      );
    }
  };

  const submitIntake = async (confirm: boolean) => {
    if (!encounterId) {
      setIntakeError("Select or register an encounter first.");
      return;
    }
    const transcript = omni.value.trim();
    if (!transcript) {
      setIntakeError("Please dictate, speak, or select a symptom transcript.");
      return;
    }
    setSubmitting(true);
    setIntakeError(null);
    try {
      const res = await fetch("/api/intake", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clinicId,
          encounterId,
          language,
          transcript,
          confirm,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Failed to save intake");
      }
      const parsed = pickRecord(data, "parsed");
      const encIntake = pickRecord(data.encounter, "intake_json", "intakeJson");
      const summaryText =
        pickString(parsed, "summary_text", "summaryText") ||
        pickString(encIntake, "summary_text", "summaryText") ||
        transcript;
      const confirmationPrompt =
        pickString(parsed, "confirmation_prompt", "confirmationPrompt") ||
        pickString(encIntake, "confirmation_prompt", "confirmationPrompt") ||
        `Confirm symptoms: ${summaryText}`;

      setIntakeFeedback({
        summaryText,
        confirmationPrompt,
        confirmed: Boolean(
          pickBool(data.encounter, "intake_confirmed", "intakeConfirmed") ||
            confirm
        ),
        mode: data.mode,
      });

      if (confirm) {
        await onUpdated();
      }
    } catch (err) {
      setIntakeError(
        err instanceof Error ? err.message : "Unable to save patient intake"
      );
    } finally {
      setSubmitting(false);
    }
  };

  const chronicMeds = pickArray<string>(patient, "regular_meds", "regularMeds");
  const vaccinationNotes = pickString(
    patient,
    "vaccination_notes",
    "vaccinationNotes"
  );
  const allergies = pickArray<string>(patient, "allergies");
  const isConfirmed =
    intakeFeedback?.confirmed ||
    pickBool(encounter, "intake_confirmed", "intakeConfirmed");

  return (
    <section
      aria-labelledby="patient-intake-heading"
      className="rounded-2xl border border-slate-300 bg-white p-5 shadow-sm"
    >
      {/* Prominent Non-Diagnostic Guardrail Banner */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border-2 border-teal-700 bg-teal-50 px-4 py-3 text-teal-950">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-5 w-5 shrink-0 text-teal-800" aria-hidden="true" />
          <p className="text-sm font-bold">
            Clinical Guardrail Active: Context Only — No Diagnosis / No Rx
          </p>
        </div>
        <span className="rounded-full bg-teal-800 px-2.5 py-0.5 text-xs font-bold text-white">
          Doctor Review Required
        </span>
      </div>

      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2
            id="patient-intake-heading"
            className="text-lg font-bold text-slate-900"
          >
            Mother-Tongue Patient Voice Intake
          </h2>
          {encounter ? (
            <p dir="auto" className="text-sm text-slate-600">
              Token #{pickNumber(encounter, "token_number", "tokenNumber") ?? "—"} •{" "}
              <strong>
                {pickString(patient, "full_name", "fullName") ||
                  pickString(encounter, "patient_name", "patientName") ||
                  "Patient"}
              </strong>{" "}
              ({pickNumber(patient, "age") ?? "—"}y{" "}
              {pickString(patient, "gender")}) • Chief complaint:{" "}
              {pickString(encounter, "chief_complaint", "chiefComplaint")}
            </p>
          ) : (
            <p className="text-sm text-slate-600">
              Waiting for active patient encounter...
            </p>
          )}
        </div>
        {isConfirmed ? (
          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400 bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-900">
            <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
            Intake Confirmed
          </span>
        ) : null}
      </div>

      {/* Longitudinal Context Prompts */}
      {(chronicMeds.length > 0 || vaccinationNotes || allergies.length > 0) ? (
        <div className="mt-4 rounded-xl border border-indigo-200 bg-indigo-50/70 p-3.5 text-xs text-indigo-950">
          <p className="font-bold uppercase tracking-wide text-indigo-900">
            Longitudinal Follow-Up Prompts (Auto-Loaded from EHR)
          </p>
          <ul className="mt-1.5 list-disc space-y-1 pl-5">
            {chronicMeds.length > 0 ? (
              <li>
                <strong>Medication Adherence:</strong> Are you still taking{" "}
                {chronicMeds.join(" & ")} regularly?
              </li>
            ) : null}
            {vaccinationNotes ? (
              <li>
                <strong>Vaccination Note:</strong> {vaccinationNotes}
              </li>
            ) : null}
            {allergies.length > 0 ? (
              <li className="font-semibold text-red-800">
                <strong>Known Allergies:</strong> {allergies.join(", ")}
              </li>
            ) : null}
          </ul>
        </div>
      ) : null}

      <div className="mt-4 space-y-4">
        <LanguageSelector
          id="intake-language-select"
          label="Patient Intake Language (All 22 Indian + Global Languages)"
          value={language}
          onChange={setLanguage}
          includeAutoDetect
          hint="Supports Auto-Detect, Hinglish, Hindi, Tamil, Kannada, Marathi, Bengali, Arabic (RTL), Spanish, or any custom BCP-47 tag."
        />

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={startOrStopSpeech}
            className={`inline-flex min-h-[48px] items-center gap-2 rounded-xl px-4 text-sm font-bold text-white ${
              listening
                ? "bg-red-700 hover:bg-red-800"
                : "bg-indigo-700 hover:bg-indigo-800"
            }`}
          >
            {listening ? (
              <>
                <MicOff className="h-4 w-4" aria-hidden="true" />
                <span>Stop Browser Mic</span>
              </>
            ) : (
              <>
                <Mic className="h-4 w-4" aria-hidden="true" />
                <span>Start Browser Voice Mic</span>
              </>
            )}
          </button>

          <span className="text-xs text-slate-600">
            Or press <strong>Fn+Ctrl</strong> with Wispr Flow OS directly inside the box below.
          </span>
        </div>

        {sttFallbackNotice ? (
          <p className="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs font-medium text-amber-950">
            {sttFallbackNotice}
          </p>
        ) : null}

        <div>
          <label
            htmlFor="intake-transcript-box"
            className="mb-1 block text-sm font-semibold text-slate-800"
          >
            Patient Symptom Transcript (Editable, Any Script / RTL-Safe)
          </label>
          <textarea
            id="intake-transcript-box"
            rows={4}
            {...omni.inputProps}
            dir={isRtlLanguage(language) ? "rtl" : "auto"}
            placeholder="Describe your symptoms, duration, and regular medications in your mother tongue..."
            className="w-full rounded-xl border-2 border-slate-300 bg-slate-50 p-3.5 text-sm text-slate-900 focus:border-teal-700 focus:bg-white"
          />
        </div>

        {/* Multilingual Demo Presets */}
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1 text-xs font-bold uppercase text-slate-600">
            <Sparkles className="h-3.5 w-3.5 text-teal-700" aria-hidden="true" />
            Demo Presets:
          </span>
          {INTAKE_DEMO_PRESETS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              onClick={() => {
                setLanguage(preset.lang);
                omni.setValue(preset.text);
              }}
              className="inline-flex min-h-[48px] items-center rounded-xl border border-slate-300 bg-slate-50 px-3 text-xs font-semibold text-slate-800 hover:bg-slate-100"
            >
              {preset.label}
            </button>
          ))}
        </div>

        {intakeError ? (
          <p
            role="alert"
            className="rounded-xl border border-red-300 bg-red-50 px-3.5 py-2.5 text-sm font-medium text-red-800"
          >
            {intakeError}
          </p>
        ) : null}

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={submitting || !encounterId}
            onClick={() => void submitIntake(false)}
            className="inline-flex min-h-[48px] items-center rounded-xl border border-teal-700 bg-white px-4 text-sm font-bold text-teal-800 hover:bg-teal-50 disabled:opacity-50"
          >
            Preview Context Summary
          </button>
          <button
            type="button"
            disabled={submitting || !encounterId}
            onClick={() => void submitIntake(true)}
            className="inline-flex min-h-[48px] items-center gap-2 rounded-xl bg-teal-700 px-5 text-sm font-bold text-white hover:bg-teal-800 disabled:opacity-50"
          >
            <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
            <span>
              {submitting ? "Saving..." : "Confirm Symptoms (Haan / Yes)"}
            </span>
          </button>
        </div>

        {intakeFeedback ? (
          <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-4 text-sm text-emerald-950">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-bold">
                Mother-Tongue Spoken Confirmation (No Diagnosis)
              </p>
              <button
                type="button"
                onClick={() =>
                  speakConfirmation(intakeFeedback.confirmationPrompt)
                }
                className="inline-flex min-h-[48px] items-center gap-1.5 rounded-xl border border-emerald-700 bg-white px-3 text-xs font-bold text-emerald-900 hover:bg-emerald-100"
              >
                {speaking ? (
                  <>
                    <VolumeX className="h-4 w-4" aria-hidden="true" />
                    <span>Stop Audio</span>
                  </>
                ) : (
                  <>
                    <Volume2 className="h-4 w-4" aria-hidden="true" />
                    <span>Speak Confirmation</span>
                  </>
                )}
              </button>
            </div>
            <p
              dir="auto"
              lang={
                language === "hinglish" || language === "auto"
                  ? undefined
                  : language
              }
              className="mt-2 font-medium"
            >
              {intakeFeedback.confirmationPrompt}
            </p>
            <p dir="auto" className="mt-1 text-xs text-emerald-900">
              Summary stored: {intakeFeedback.summaryText}
            </p>
            {ttsFallbackNotice ? (
              <p className="mt-2 text-xs font-medium text-amber-900">
                {ttsFallbackNotice}
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}

export interface MobileIntakeClientProps {
  encounterId: string;
}

export function MobileIntakeClient({ encounterId }: MobileIntakeClientProps) {
  const [clinicId, setClinicId] = useState("11111111-1111-4111-8111-111111111111");
  const [encounter, setEncounter] = useState<ClientEncounter | null>(null);
  const [patient, setPatient] = useState<ClientPatient | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFoundMsg, setNotFoundMsg] = useState<string | null>(null);

  const loadEncounter = React.useCallback(async () => {
    setLoading(true);
    setNotFoundMsg(null);
    const candidateClinics = [
      "11111111-1111-4111-8111-111111111111",
      "22222222-2222-4222-8222-222222222222",
    ];
    try {
      for (const cid of candidateClinics) {
        const res = await fetch(
          `/api/state?clinicId=${encodeURIComponent(cid)}`,
          { cache: "no-store" }
        );
        if (!res.ok) continue;
        const data = await res.json();
        if (!data.ok) continue;
        const queueList = Array.isArray(data.queue) ? data.queue : [];
        const completedList = Array.isArray(data.completedEncounters)
          ? data.completedEncounters
          : [];
        const allList = Array.isArray(data.allEncounters)
          ? data.allEncounters
          : [...queueList, ...completedList];
        const found = allList.find(
          (e: ClientEncounter) => e.id === encounterId
        );
        if (found) {
          const pts = Array.isArray(data.patients) ? data.patients : [];
          const pid = pickString(found, "patient_id", "patientId");
          const pat = pts.find((p: ClientPatient) => p.id === pid) || null;
          setClinicId(cid);
          setEncounter(found);
          setPatient(pat);
          setLoading(false);
          return;
        }
      }
      setNotFoundMsg(
        `Encounter ${encounterId} not found in active clinic queues. You may still test Wispr Flow or browser voice dictation below.`
      );
    } catch {
      setNotFoundMsg(
        "Unable to fetch encounter state right now — Clinical Guardrail remains active."
      );
    } finally {
      setLoading(false);
    }
  }, [encounterId]);

  useEffect(() => {
    void loadEncounter();
  }, [loadEncounter]);

  return (
    <div className="space-y-4">
      {loading ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-4 text-sm text-slate-600">
          Loading encounter {encounterId}...
        </div>
      ) : notFoundMsg ? (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
          {notFoundMsg}
        </div>
      ) : null}

      <PatientVoiceIntakePanel
        clinicId={clinicId}
        encounter={encounter}
        patient={patient}
        onUpdated={loadEncounter}
        autoFocus
      />
    </div>
  );
}

export interface IntakeNurseTabProps {
  clinicId: string;
  isActive: boolean;
  queue: ClientEncounter[];
  patients: ClientPatient[];
  selectedEncounterId: string;
  onSelectEncounter: (id: string) => void;
  health: ClientHealthStatus | null;
  onRefreshState: () => Promise<void>;
  onProceedToCabin: (encounterId: string) => void;
}

export function IntakeNurseTab({
  clinicId,
  isActive,
  queue,
  patients,
  selectedEncounterId,
  onSelectEncounter,
  health,
  onRefreshState,
  onProceedToCabin,
}: IntakeNurseTabProps) {
  const activeEncounter =
    queue.find((e) => e.id === selectedEncounterId) || queue[0] || null;
  const activeEncounterId = pickString(activeEncounter, "id");
  const activePatient =
    patients.find(
      (p) =>
        p.id === pickString(activeEncounter, "patient_id", "patientId")
    ) || null;

  const vitalsOmni = useWisprOmniBar<HTMLInputElement>({
    autoFocus: false,
    submitOnEnter: false,
  });

  const [savingVitals, setSavingVitals] = useState(false);
  const [vitalsError, setVitalsError] = useState<string | null>(null);
  const [vitalsResult, setVitalsResult] = useState<{
    vitals: Record<string, unknown>;
    priority: string;
    reasons: string[];
    googleHealthStatus?: { status: string; message: string; docsUrl?: string };
  } | null>(null);

  const handleSaveVitals = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeEncounterId) {
      setVitalsError("Select a patient encounter from the queue first.");
      return;
    }
    if (!vitalsOmni.value.trim()) {
      setVitalsError("Speak or enter vitals (e.g. BP 150 by 94, SpO2 90).");
      return;
    }
    setSavingVitals(true);
    setVitalsError(null);
    try {
      const res = await fetch("/api/vitals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clinicId,
          encounterId: activeEncounterId,
          utterance: vitalsOmni.value.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Failed to record vitals");
      }
      const vj = pickRecord(data.encounter, "vitals_json", "vitalsJson");
      const priority =
        pickString(data.encounter, "triage_priority", "triagePriority") ||
        "normal";
      const reasons = pickArray<string>(
        data.encounter,
        "triage_reasons",
        "triageReasons"
      );
      setVitalsResult({
        vitals: Object.keys(vj).length ? vj : pickRecord(data, "vitals"),
        priority,
        reasons,
        googleHealthStatus: data.googleHealthStatus,
      });
      await onRefreshState();
    } catch (err) {
      setVitalsError(
        err instanceof Error ? err.message : "Failed to save vitals"
      );
    } finally {
      setSavingVitals(false);
    }
  };

  const currentVitals =
    vitalsResult?.vitals ||
    pickRecord(activeEncounter, "vitals_json", "vitalsJson");
  const currentPriority =
    vitalsResult?.priority ||
    pickString(activeEncounter, "triage_priority", "triagePriority") ||
    "normal";
  const currentReasons =
    vitalsResult?.reasons ||
    pickArray<string>(activeEncounter, "triage_reasons", "triageReasons");

  return (
    <div data-motion-panel className="space-y-6">
      {/* Encounter Selector Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-300 bg-white p-4 shadow-sm">
        <div className="flex flex-1 flex-wrap items-center gap-3">
          <label
            htmlFor="intake-encounter-select"
            className="text-sm font-bold text-slate-900"
          >
            Active Patient Encounter:
          </label>
          <select
            id="intake-encounter-select"
            value={activeEncounterId}
            onChange={(e) => onSelectEncounter(e.target.value)}
            className="min-h-[48px] flex-1 rounded-xl border border-slate-300 bg-slate-50 px-3 text-sm font-semibold text-slate-900"
          >
            {queue.length === 0 ? (
              <option value="">No active encounters — register in Reception</option>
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
                    Token #{tok} — {pName} ({prio.toUpperCase()})
                  </option>
                );
              })
            )}
          </select>
        </div>

        {activeEncounterId ? (
          <button
            type="button"
            onClick={() => onProceedToCabin(activeEncounterId)}
            className="inline-flex min-h-[48px] items-center rounded-xl bg-teal-700 px-4 text-sm font-bold text-white hover:bg-teal-800"
          >
            Send to Doctor Cabin →
          </button>
        ) : null}
      </div>

      {/* Patient Voice Intake Panel */}
      <PatientVoiceIntakePanel
        clinicId={clinicId}
        encounter={activeEncounter}
        patient={activePatient}
        onUpdated={onRefreshState}
        autoFocus={isActive}
      />

      {/* Nurse Voice Vitals & Google Health v4 */}
      <div className="grid gap-5 lg:grid-cols-3">
        <section
          aria-labelledby="nurse-vitals-heading"
          className="rounded-2xl border border-slate-300 bg-white p-5 shadow-sm lg:col-span-2"
        >
          <div className="flex items-center gap-2">
            <Activity className="h-5 w-5 text-teal-700" aria-hidden="true" />
            <h2
              id="nurse-vitals-heading"
              className="text-lg font-bold text-slate-900"
            >
              Stage 2B — Nurse Voice Vitals &amp; Deterministic Escalation
            </h2>
          </div>
          <p className="mt-1 text-sm text-slate-600">
            Dictate vitals in English, Hinglish, or localized numerals (Devanagari / Arabic-Indic). SpO2 &lt; 92% or BP &ge; 180/120 automatically pins Red-Flag #1.
          </p>

          <form onSubmit={handleSaveVitals} className="mt-4 space-y-3">
            <label
              htmlFor="nurse-vitals-omni"
              className="block text-sm font-semibold text-slate-800"
            >
              Spoken Vitals Omni-Bar
            </label>
            <div className="flex flex-wrap gap-2">
              <input
                id="nurse-vitals-omni"
                type="text"
                {...vitalsOmni.inputProps}
                placeholder="e.g. BP 150 by 94, temp 99.2, pulse 94, SpO2 90, weight 74 kg"
                className="min-h-[48px] flex-1 rounded-xl border-2 border-slate-300 bg-slate-50 px-3.5 text-sm text-slate-900 focus:border-teal-700 focus:bg-white"
              />
              <button
                type="submit"
                disabled={savingVitals || !activeEncounterId}
                className="inline-flex min-h-[48px] items-center rounded-xl bg-teal-700 px-5 text-sm font-bold text-white hover:bg-teal-800 disabled:opacity-50"
              >
                {savingVitals ? "Recording..." : "Record Vitals"}
              </button>
            </div>

            <div className="flex flex-wrap gap-2">
              {VITALS_DEMO_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => vitalsOmni.setValue(preset.text)}
                  className="inline-flex min-h-[48px] items-center rounded-xl border border-slate-300 bg-slate-50 px-3 text-xs font-semibold text-slate-800 hover:bg-slate-100"
                >
                  {preset.label}
                </button>
              ))}
            </div>

            {vitalsError ? (
              <p
                role="alert"
                className="rounded-xl border border-red-300 bg-red-50 px-3.5 py-2.5 text-sm font-medium text-red-800"
              >
                {vitalsError}
              </p>
            ) : null}
          </form>

          {/* Clamped Vitals Grid + Escalation Status */}
          <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold uppercase tracking-wide text-slate-700">
                Clamped Vitals Snapshot
              </span>
              {currentPriority === "red_flag" ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-red-600 bg-red-100 px-2.5 py-0.5 text-xs font-extrabold text-red-800">
                  <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                  ESCALATED TO RED FLAG #1
                </span>
              ) : (
                <span className="rounded-full border border-slate-300 bg-white px-2.5 py-0.5 text-xs font-bold uppercase text-slate-700">
                  {currentPriority}
                </span>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
              {[
                {
                  label: "BP",
                  val:
                    currentVitals.bp_sys && currentVitals.bp_dia
                      ? `${currentVitals.bp_sys}/${currentVitals.bp_dia}`
                      : "—",
                },
                {
                  label: "SpO2",
                  val:
                    currentVitals.spo2 !== undefined
                      ? `${currentVitals.spo2}%`
                      : "—",
                },
                {
                  label: "Pulse",
                  val:
                    currentVitals.pulse !== undefined
                      ? `${currentVitals.pulse} bpm`
                      : "—",
                },
                {
                  label: "Temp",
                  val:
                    currentVitals.temp_f !== undefined
                      ? `${currentVitals.temp_f} °F`
                      : "—",
                },
                {
                  label: "Weight",
                  val:
                    currentVitals.weight_kg !== undefined
                      ? `${currentVitals.weight_kg} kg`
                      : "—",
                },
              ].map((cell) => (
                <div
                  key={cell.label}
                  className="rounded-lg border border-slate-200 bg-white p-2.5 text-center"
                >
                  <div className="text-xs font-semibold text-slate-500">
                    {cell.label}
                  </div>
                  <div className="mt-0.5 text-sm font-bold text-slate-900">
                    {cell.val}
                  </div>
                </div>
              ))}
            </div>

            {currentReasons.length > 0 ? (
              <ul className="mt-2.5 list-disc space-y-0.5 pl-5 text-xs font-semibold text-red-800">
                {currentReasons.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            ) : null}
          </div>
        </section>

        {/* Optional Google Health API v4 Card */}
        <section
          aria-labelledby="google-health-heading"
          className="flex flex-col justify-between rounded-2xl border border-slate-300 bg-white p-5 shadow-sm"
        >
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <HeartPulse className="h-5 w-5 text-teal-700" aria-hidden="true" />
              <h2
                id="google-health-heading"
                className="text-base font-bold text-slate-900"
              >
                Google Health API v4 Sync
              </h2>
            </div>

            <div
              className={`rounded-xl border p-3 text-xs ${
                health?.googleHealthConfigured
                  ? "border-emerald-300 bg-emerald-50 text-emerald-950"
                  : "border-amber-300 bg-amber-50 text-amber-950"
              }`}
            >
              <p className="font-bold">
                Status:{" "}
                {vitalsResult?.googleHealthStatus?.status ||
                  (health?.googleHealthConfigured ? "CONNECTED" : "KEY_NOT_SET")}
              </p>
              <p className="mt-1">
                {vitalsResult?.googleHealthStatus?.message ||
                  "Optional GOOGLE_HEALTH_ACCESS_TOKEN not set — Nurse Voice Vitals operate locally with zero external dependencies."}
              </p>
            </div>

            <p className="text-xs text-slate-600">
              Google Fit APIs are deprecated; Clinic Voice OS targets{" "}
              <code>health.googleapis.com/v4</code> for verified patient wearable vitals when linked.
            </p>
          </div>

          <a
            href={
              vitalsResult?.googleHealthStatus?.docsUrl ||
              "https://developers.google.com/health"
            }
            target="_blank"
            rel="noopener noreferrer"
            className="mt-4 inline-flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-slate-50 px-3 text-xs font-semibold text-slate-800 hover:bg-slate-100"
          >
            <span>Google Health API Docs</span>
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
        </section>
      </div>
    </div>
  );
}
