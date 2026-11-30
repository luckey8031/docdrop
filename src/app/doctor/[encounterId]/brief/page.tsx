"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, ArrowRight, FileText } from "lucide-react";
import { PortalShell } from "@/components/PortalShell";
import { FileViewer, type FileViewerTarget } from "@/components/FileViewer";
import { DEFAULT_CLINIC_ID, formatLocalTime } from "@/hooks/useWisprOmniBar";
import type {
  DoctorBriefSummary,
  IntakeTurnRow,
} from "@/lib/intakeController";

const BRIEF_QUESTIONS = [
  { key: "main_concern", label: "Main Concern" },
  { key: "onset", label: "Onset & Circumstances" },
  { key: "course", label: "Course & Impact" },
  { key: "associated_symptoms", label: "Associated Symptoms" },
  { key: "actions_taken", label: "Actions Already Taken" },
  { key: "background", label: "Medicines & Allergies" },
  { key: "earlier_records", label: "Earlier Reports" },
] as const;

interface BriefPayload {
  encounter: {
    id: string;
    token_number: number;
    full_name: string;
    age: number;
    gender: string;
    preferred_lang: string;
    intake_mode?: string;
    triage_priority: string;
    status?: string;
    chief_complaint: string;
    intake_json?: {
      patient_submitted_text?: string;
      structured_fields?: {
        symptoms?: Array<{ text: string; evidence: string }>;
        onset_or_duration?: { value: string | null; evidence: string | null };
        denied_symptoms?: Array<{ text: string; evidence: string }>;
        mentioned_medicines?: Array<{ name: string; unknown?: boolean; evidence: string }>;
        allergies?: Array<{ substance: string; denied?: boolean; evidence: string }>;
      };
    } | null;
    vitals_json?: Record<string, number | undefined>;
    allergies?: string[];
    chronic_conditions?: string[];
    regular_meds?: string[];
  } | null;
  previousVisits: Array<{
    id: string;
    created_at: string;
    chief_complaint: string;
    plain_diagnosis?: string;
  }>;
  turns: IntakeTurnRow[];
  brief: DoctorBriefSummary;
  reports: Array<{
    id: string;
    file_name: string;
    mime_type?: string;
    ocr_status: string;
    extracted_results_json: Array<{ testName: string; value: string; unit: string }>;
  }>;
}

export default function DoctorBriefPage({
  params,
}: {
  params: { encounterId: string };
}) {
  const router = useRouter();
  const encounterId = params.encounterId;
  const [data, setData] = useState<BriefPayload | null>(null);
  const [openSourceKey, setOpenSourceKey] = useState<string | null>(null);
  const [activeFile, setActiveFile] = useState<FileViewerTarget | null>(null);
  const [renderMs, setRenderMs] = useState<number | null>(null);

  useEffect(() => {
    const t0 = performance.now();
    fetch(
      `/api/doctor/brief?clinicId=${DEFAULT_CLINIC_ID}&encounterId=${encodeURIComponent(
        encounterId
      )}`,
      { cache: "no-store" }
    )
      .then((r) => r.json())
      .then((json) => {
        if (json.ok) {
          setData(json as BriefPayload);
          setRenderMs(Math.round(performance.now() - t0));
          // Opening the patient brief transitions queue status to 'in_consult' while preserving token_number
          if (json.encounter && json.encounter.status !== "completed" && json.encounter.status !== "in_consult") {
            void fetch("/api/reception/callback", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                action: "update_queue_status",
                clinicId: DEFAULT_CLINIC_ID,
                encounterId,
                status: "in_consult",
                actorRole: "doctor",
              }),
            });
          }
        }
      });
  }, [encounterId]);

  // Keyboard shortcuts: Enter = Start consult, N = Next patient (queue)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === "Enter") {
        router.push(`/doctor/${encounterId}/consult`);
      } else if (e.key.toLowerCase() === "n") {
        router.push("/doctor");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [encounterId, router]);

  const enc = data?.encounter;
  const brief = data?.brief;
  const turns = data?.turns || [];
  const vitals = enc?.vitals_json || {};

  const steps = [
    { label: "Brief", active: true, href: `/doctor/${encounterId}/brief` },
    { label: "Consult", href: `/doctor/${encounterId}/consult` },
    { label: "Prescription", href: `/doctor/${encounterId}/rx` },
    { label: "Sign & Send", href: `/doctor/${encounterId}/sign` },
  ];

  return (
    <PortalShell
      roleLabel="Doctor"
      steps={steps}
      backHref="/doctor"
      backLabel="Queue (N)"
      bottomAction={
        <Link
          href={`/doctor/${encounterId}/consult`}
          className="sf-btn-primary inline-flex min-h-[48px] items-center gap-2 px-7 text-sm font-medium"
        >
          <span>Start consult</span>
          <ArrowRight className="h-4 w-4" />
        </Link>
      }
    >
      {!enc || !brief ? (
        <div className="sf-card p-6 text-sm text-[#5A6B4F]">
          Loading structured brief...
        </div>
      ) : (
        <div className="space-y-3.5">
          {/* 1. Header + Red-Flag Banner First */}
          {enc.triage_priority === "red_flag" || brief.urgentAlerts.length > 0 ? (
            <div className="flex items-center gap-2 rounded-xl border border-[#9E2A2B]/40 bg-[#FDECEA] px-4 py-2.5 text-xs font-medium text-[#8E2424]">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>
                RED FLAG PRIORITY:{" "}
                {brief.urgentAlerts.join(" • ") || "Urgent symptom/vital threshold exceeded"}
              </span>
            </div>
          ) : null}

          <div className="sf-card-strong flex flex-wrap items-center justify-between gap-2 px-4 py-3">
            <div>
              <h1 className="text-xl font-medium text-[#243415]">
                {enc.full_name}{" "}
                <span className="text-sm font-normal text-[#5A6B4F]">
                  {enc.age}y {enc.gender}
                </span>
              </h1>
              <p className="font-mono text-xs text-[#5A6B4F]">
                Token #{enc.token_number} • {enc.intake_mode || "qr_now"} •{" "}
                {enc.preferred_lang}
              </p>
            </div>
            <div className="text-right">
              <span className="inline-block rounded-full border border-[#4E7D3A]/35 bg-[#E8F4E2] px-2.5 py-0.5 text-[11px] font-medium text-[#1D4225]">
                {enc.triage_priority === "red_flag"
                  ? "Urgent"
                  : brief.corrections.length > 0
                  ? "Needs attention"
                  : "Routine"}
                {renderMs !== null ? ` • ${renderMs}ms` : ""}
              </span>
              <p className="mt-1 text-[10px] font-medium uppercase tracking-[0.14em] text-[#6E8F52]">
                Enter = Start • N = Queue
              </p>
            </div>
          </div>

          {enc.intake_json?.patient_submitted_text ? (
            <div className="sf-card-strong border-[#4E7D3A]/35 bg-[#F3F8EE]/85 p-4 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#1D4225]">
                  Patient&apos;s own words (Confirmed Intake)
                </p>
                <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-medium text-[#1D4225]">
                  Patient-Reported
                </span>
              </div>
              <p dir="auto" className="text-sm font-medium text-[#243415]">
                &ldquo;{enc.intake_json.patient_submitted_text}&rdquo;
              </p>
              {enc.intake_json.structured_fields ? (
                <div className="grid gap-1.5 pt-1 text-xs text-[#303816]/85 sm:grid-cols-2">
                  <p>
                    <strong>Symptoms:</strong>{" "}
                    {enc.intake_json.structured_fields.symptoms?.length
                      ? enc.intake_json.structured_fields.symptoms
                          .map((s) => s.text)
                          .join(", ")
                      : "—"}
                  </p>
                  <p>
                    <strong>Onset / Duration:</strong>{" "}
                    {enc.intake_json.structured_fields.onset_or_duration?.value ||
                      "—"}
                  </p>
                  <p>
                    <strong>Explicitly Denied:</strong>{" "}
                    {enc.intake_json.structured_fields.denied_symptoms?.length
                      ? enc.intake_json.structured_fields.denied_symptoms
                          .map((d) => `${d.text} ("${d.evidence}")`)
                          .join(", ")
                      : "—"}
                  </p>
                  <p>
                    <strong>Meds / Allergies:</strong>{" "}
                    {[
                      ...(enc.intake_json.structured_fields.mentioned_medicines?.map(
                        (m) => m.name
                      ) || []),
                      ...(enc.intake_json.structured_fields.allergies?.map(
                        (a) => `Allergy: ${a.substance}`
                      ) || []),
                    ].join(", ") || "—"}
                  </p>
                </div>
              ) : null}
            </div>
          ) : null}

          {/* 2. Chief Complaint + Duration + Severity */}
          <div className="sf-card-strong grid gap-3 px-4 py-3 sm:grid-cols-3 text-xs">
            <div className="sm:col-span-2">
              <p className="text-[10px] font-medium uppercase tracking-[0.14em] text-[#5A6B4F]">
                Chief complaint
              </p>
              <p className="mt-0.5 text-sm font-medium text-[#243415]">
                {brief.statedConcern || enc.chief_complaint || "Not answered"}
              </p>
            </div>
            <div>
              <p className="text-[10px] font-medium uppercase tracking-[0.14em] text-[#5A6B4F]">
                Duration &amp; Severity
              </p>
              <p className="mt-0.5 font-medium text-[#243415]">
                {brief.onset || "Not answered"} •{" "}
                {brief.severity.includes("Unknown") ? "Not answered" : brief.severity}
              </p>
            </div>
          </div>

          {/* 3. All 7 Structured Intake Rows with tiny source links */}
          <div className="sf-card-strong divide-y divide-[#243415]/10 px-4 py-1 text-xs">
            {BRIEF_QUESTIONS.map((q) => {
              const matching = turns.filter((t) => t.question_key === q.key);
              const latest = matching[matching.length - 1];
              const isOpen = openSourceKey === q.key;
              return (
                <div key={q.key} className="py-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <span className="font-medium text-[#6E8F52]">
                        {q.label}:{" "}
                      </span>
                      <span className="text-[#243415]" dir="auto">
                        {latest ? latest.raw_text : "Not answered"}
                      </span>
                    </div>
                    {latest ? (
                      <button
                        type="button"
                        onClick={() => setOpenSourceKey(isOpen ? null : q.key)}
                        className="shrink-0 font-mono text-[11px] text-[#5A6B4F] underline hover:text-[#243415]"
                      >
                        source #{latest.turn_number}
                      </button>
                    ) : null}
                  </div>
                  {isOpen && latest ? (
                    <div className="mt-1.5 rounded-lg border border-[#243415]/12 bg-[#FEFBF0] p-2 text-[11px] text-[#5A6B4F]">
                      <p>
                        <strong>Original turn #{latest.turn_number}</strong> (
                        {latest.transcript_lang}, {latest.engine_status}): &ldquo;
                        {latest.raw_text}&rdquo;
                      </p>
                      {latest.extracted_json?.correctedFromLaterality ? (
                        <p className="mt-0.5 font-medium text-[#7A4F00]">
                          Self-correction: said{" "}
                          {latest.extracted_json.correctedFromLaterality} → corrected
                          to {latest.extracted_json.laterality}
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>

          {/* 4 & 5. Allergies/Meds + Vitals */}
          <div className="grid gap-3 sm:grid-cols-2 text-xs">
            <div className="sf-card p-3.5 space-y-1">
              <p className="text-[10px] font-medium uppercase tracking-[0.14em] text-[#5A6B4F]">
                Allergies, Meds &amp; History
              </p>
              <p
                className={
                  (enc.allergies?.length || 0) === 0 &&
                  brief.allergiesStatus.includes("missing")
                    ? "font-medium text-[#7A4F00]"
                    : "font-medium text-[#8E2424]"
                }
              >
                Allergies:{" "}
                {enc.allergies && enc.allergies.length > 0
                  ? enc.allergies.join(", ")
                  : brief.allergiesStatus.includes("missing")
                  ? "Not answered"
                  : brief.allergiesStatus}
              </p>
              <p className="text-[#303816]">
                Regular meds:{" "}
                {enc.regular_meds && enc.regular_meds.length > 0
                  ? enc.regular_meds.join(", ")
                  : "Not answered"}
              </p>
              <p className="text-[#303816]">
                Chronic:{" "}
                {enc.chronic_conditions && enc.chronic_conditions.length > 0
                  ? enc.chronic_conditions.join(", ")
                  : "Not answered"}
              </p>
            </div>

            <div className="sf-card p-3.5 space-y-1">
              <p className="text-[10px] font-medium uppercase tracking-[0.14em] text-[#5A6B4F]">
                Vitals &amp; Triage ({enc.triage_priority})
              </p>
              <p className="font-mono text-xs text-[#243415]">
                BP:{" "}
                {vitals.bp_sys && vitals.bp_dia
                  ? `${vitals.bp_sys}/${vitals.bp_dia}`
                  : "—"}{" "}
                • SpO2: {vitals.spo2 ?? "—"}% • Pulse: {vitals.pulse ?? "—"} •
                Temp: {vitals.temp_f ?? "—"}°F
              </p>
            </div>
          </div>

          {/* 6 & 7. Uploaded Reports + Last 2 Previous Visits */}
          <div className="grid gap-3 sm:grid-cols-2 text-xs">
            <div className="sf-card p-3.5">
              <p className="text-[10px] font-medium uppercase tracking-[0.14em] text-[#5A6B4F]">
                Uploaded Reports ({data.reports.length})
              </p>
              {data.reports.length === 0 ? (
                <p className="mt-1 text-[#5A6B4F]">None uploaded</p>
              ) : (
                <ul className="mt-1 space-y-1.5">
                  {data.reports.map((r) => (
                    <li key={r.id}>
                      <button
                        type="button"
                        onClick={() =>
                          setActiveFile({
                            id: r.id,
                            fileName: r.file_name,
                            mimeType: r.mime_type || "application/pdf",
                            ocrStatus: r.ocr_status,
                            extractedResults: r.extracted_results_json,
                          })
                        }
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#243415]/14 bg-[#FEFBF0] px-2.5 py-1 hover:border-[#243B27]"
                      >
                        <FileText className="h-3.5 w-3.5 text-[#6E8F52]" />
                        <span className="font-medium underline">
                          {r.file_name}
                        </span>
                        <span className="rounded bg-[#FEF6DE] px-1.5 py-0.5 text-[10px] text-[#7A4F00]">
                          {r.ocr_status}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="sf-card p-3.5">
              <p className="text-[10px] font-medium uppercase tracking-[0.14em] text-[#5A6B4F]">
                Previous Visits (Last 2)
              </p>
              {data.previousVisits.length === 0 ? (
                <p className="mt-1 text-[#5A6B4F]">First recorded visit</p>
              ) : (
                <ul className="mt-1 space-y-1">
                  {data.previousVisits.map((v) => (
                    <li key={v.id} className="truncate text-[#303816]">
                      <span className="font-mono text-[11px] text-[#5A6B4F]">
                        {formatLocalTime(v.created_at).slice(0, 10)}:
                      </span>{" "}
                      {v.plain_diagnosis || v.chief_complaint}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}
      <FileViewer file={activeFile} onClose={() => setActiveFile(null)} />
    </PortalShell>
  );
}
