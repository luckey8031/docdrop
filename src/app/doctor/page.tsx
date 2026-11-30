"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Globe,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { PortalShell } from "@/components/PortalShell";
import { DEFAULT_CLINIC_ID, formatLocalTime } from "@/hooks/useWisprOmniBar";
import type { UnifiedClinicalSummary } from "@/lib/clinicStore";

interface DoctorQueueRow {
  id: string;
  token_number: number;
  full_name: string;
  age: number;
  gender: string;
  preferred_lang: string;
  triage_priority: string;
  chief_complaint: string;
  intake_confirmed: boolean;
  created_at: string;
  slot_time?: string | null;
  intake_json?: {
    call_summary_id?: string | null;
    detected_language?: string | null;
    doctor_brief?: string | null;
  } | null;
}

export default function DoctorPriorityQueuePage() {
  const [queue, setQueue] = useState<DoctorQueueRow[]>([]);
  const [summaries, setSummaries] = useState<UnifiedClinicalSummary[]>([]);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [transcriptOpenId, setTranscriptOpenId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [sentRxId, setSentRxId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [qRes, sRes] = await Promise.all([
        fetch(`/api/reception/callback?clinicId=${DEFAULT_CLINIC_ID}`, {
          cache: "no-store",
        }),
        fetch("/api/doctor/summaries", { cache: "no-store" }),
      ]);
      const qData = await qRes.json();
      const sData = await sRes.json();
      if (qRes.ok && qData.ok) setQueue(qData.queue || []);
      if (sRes.ok && sData.ok) setSummaries(sData.summaries || []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
    const timer = setInterval(() => void loadAll(), 15_000);
    return () => clearInterval(timer);
  }, [loadAll]);

  const handleToggleReviewed = async (s: UnifiedClinicalSummary) => {
    const nextStatus = s.status === "reviewed" ? "pending" : "reviewed";
    const res = await fetch(`/api/doctor/summaries/${encodeURIComponent(s.id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: nextStatus }),
    });
    if (res.ok) {
      setSummaries((prev) =>
        prev.map((item) =>
          item.id === s.id ? { ...item, status: nextStatus } : item
        )
      );
    }
  };

  const handleDeleteSummary = async (id: string) => {
    const res = await fetch(`/api/doctor/summaries/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    if (res.ok) {
      setSummaries((prev) => prev.filter((item) => item.id !== id));
    }
  };

  const handleSendRxToPharmacy = async (s: UnifiedClinicalSummary) => {
    const res = await fetch("/api/pharmacy/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        summary_id: s.id,
        patient_name: s.patient_name,
        detected_language: s.locked_language_label || s.detected_language,
        medications: [
          s.symptoms.includes("fever") ? "Dolo 650 mg (1 tab BD x 3 days)" : "Supportive OPD Rx",
        ],
        instructions: `Prepared from Doctor Dashboard for ${s.chief_complaint}`,
      }),
    });
    if (res.ok) {
      setSentRxId(s.id);
      setTimeout(() => setSentRxId(null), 2500);
    }
  };

  const handleCopyEhr = async (s: UnifiedClinicalSummary) => {
    const text = [
      `Patient: ${s.patient_name}${s.patient_age ? `, ${s.patient_age}y` : ""}`,
      `Language: ${s.locked_language_label || s.detected_language}`,
      `Chief Complaint: ${s.chief_complaint}`,
      `HPI: ${s.history_of_present_illness}`,
      `Symptoms: ${s.symptoms.join(", ") || "None"}`,
      `Red Flags: ${s.red_flags ? s.red_flag_details.join(", ") : "None"}`,
      `Meds & Allergies: ${s.medications_and_allergies}`,
    ].join("\n");
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(s.id);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      // ignore clipboard denial
    }
  };

  const firstPatient = queue[0];
  const totalCases = queue.length + summaries.length;
  const urgentCount =
    queue.filter((q) => q.triage_priority === "red_flag").length +
    summaries.filter((s) => s.red_flags).length;
  const pendingReviewCount = summaries.filter((s) => s.status !== "reviewed").length;

  return (
    <PortalShell
      roleLabel="Doctor"
      bottomAction={
        firstPatient ? (
          <Link
            href={`/doctor/${firstPatient.id}/brief`}
            className="sf-btn-primary inline-flex min-h-[48px] items-center gap-2 px-7 text-sm font-medium"
          >
            <span>Open Next Patient (#{firstPatient.token_number})</span>
            <ArrowRight className="h-4 w-4" />
          </Link>
        ) : undefined
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-[#5A6B4F]">
            DOCTOR PORTAL • PRIORITY QUEUE &amp; VOICE HANDOVERS
          </p>
          <h1 className="mt-1 text-3xl font-light tracking-[-0.03em]">
            Doctor Clinical Dashboard
          </h1>
        </div>
        <button
          type="button"
          onClick={() => void loadAll()}
          className="sf-btn-secondary inline-flex min-h-[40px] items-center gap-1.5 px-4 text-xs font-medium"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          <span>Refresh</span>
        </button>
      </div>

      {/* Real-Time Clinical Stats */}
      <div className="mt-5 grid gap-3 sm:grid-cols-3">
        <div className="sf-card-strong p-4">
          <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-[#5A6B4F]">
            Total Active Cases
          </p>
          <p className="mt-1 font-mono text-2xl font-medium text-[#243415]">
            {totalCases}
          </p>
        </div>
        <div className="sf-card-strong p-4">
          <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-[#8E2424]">
            Urgent Red Flags
          </p>
          <p className="mt-1 font-mono text-2xl font-medium text-[#8E2424]">
            {urgentCount}
          </p>
        </div>
        <div className="sf-card-strong p-4">
          <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-[#5A6B4F]">
            Pending Voice Review
          </p>
          <p className="mt-1 font-mono text-2xl font-medium text-[#243415]">
            {pendingReviewCount}
          </p>
        </div>
      </div>

      {/* AI Voice Call Handover Summaries */}
      <section className="mt-6 space-y-3">
        <h2 className="text-sm font-semibold uppercase tracking-[0.14em] text-[#5A6B4F]">
          AI Voice Intake Handover Summaries ({summaries.length})
        </h2>

        {summaries.length === 0 ? (
          <div className="sf-card p-6 text-center text-sm text-[#5A6B4F]">
            No voice intake summaries yet. Completed calls from{" "}
            <Link href="/call" className="underline text-[#243B27]">
              /call
            </Link>{" "}
            or{" "}
            <Link href="/pre-book" className="underline text-[#243B27]">
              /pre-book
            </Link>{" "}
            appear here automatically.
          </div>
        ) : (
          summaries.map((s) => {
            const expanded = expandedId === s.id;
            const transcriptOpen = transcriptOpenId === s.id;
            return (
              <div
                key={s.id}
                className={`sf-card-strong p-4 space-y-3 ${
                  s.red_flags ? "border-[#9E2A2B]/45 bg-[#FDECEA]/70" : ""
                }`}
              >
                {s.red_flags ? (
                  <div className="flex items-center gap-2 rounded-lg border border-[#9E2A2B]/40 bg-[#FDECEA] px-3 py-1.5 text-xs font-semibold text-[#8E2424]">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    <span>
                      URGENT RED FLAG: {s.red_flag_details.join(", ")}
                    </span>
                  </div>
                ) : null}

                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-base font-medium text-[#243415]">
                        {s.patient_name}
                        {s.patient_age ? ` (${s.patient_age}y)` : ""}
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-full border border-[#243415]/15 bg-[#FBF9EE] px-2.5 py-0.5 text-[11px] font-medium text-[#243415]">
                        <Globe className="h-3 w-3" />
                        <span>{s.locked_language_label || s.detected_language}</span>
                      </span>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                          s.status === "reviewed"
                            ? "bg-[#E8F4E2] text-[#1D4225]"
                            : "bg-[#FEF6DE] text-[#7A4F00]"
                        }`}
                      >
                        {s.status === "reviewed" ? "Reviewed" : "Pending"}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-[#303816]/85">
                      <strong>Chief Complaint:</strong> {s.chief_complaint} •{" "}
                      {formatLocalTime(s.created_at)}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setExpandedId(expanded ? null : s.id)}
                      className="inline-flex min-h-[34px] items-center gap-1 rounded-full border border-[#243415]/15 bg-white px-3 text-xs font-medium text-[#243415]"
                    >
                      <span>30s Brief</span>
                      {expanded ? (
                        <ChevronUp className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCopyEhr(s)}
                      className="inline-flex min-h-[34px] items-center gap-1 rounded-full border border-[#243415]/15 bg-white px-3 text-xs font-medium text-[#243415]"
                    >
                      <Copy className="h-3 w-3" />
                      <span>{copiedId === s.id ? "Copied" : "Copy EHR"}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleSendRxToPharmacy(s)}
                      className="inline-flex min-h-[34px] items-center gap-1 rounded-full border border-[#243B27]/35 bg-[#243B27] px-3 text-xs font-medium text-white"
                    >
                      <span>{sentRxId === s.id ? "Sent to Pharmacy" : "Send Rx to Pharmacy"}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleToggleReviewed(s)}
                      className="inline-flex min-h-[34px] items-center gap-1 rounded-full border border-[#4E7D3A]/35 bg-[#E8F4E2] px-3 text-xs font-medium text-[#1D4225]"
                    >
                      <CheckCircle2 className="h-3 w-3" />
                      <span>
                        {s.status === "reviewed" ? "Mark Pending" : "Mark Reviewed"}
                      </span>
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete summary for ${s.patient_name}`}
                      onClick={() => void handleDeleteSummary(s.id)}
                      className="inline-flex min-h-[34px] items-center rounded-full border border-[#9E2A2B]/30 bg-white px-2.5 text-xs text-[#8E2424] hover:bg-[#FDECEA]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {expanded ? (
                  <div className="rounded-xl border border-[#243415]/12 bg-[#FEFBF0] p-3.5 text-xs space-y-1.5">
                    <p>
                      <strong>What Happened / HPI:</strong>{" "}
                      {s.history_of_present_illness}
                    </p>
                    <p>
                      <strong>Symptoms:</strong>{" "}
                      {s.symptoms.length > 0 ? s.symptoms.join(", ") : "—"}
                    </p>
                    <p>
                      <strong>Meds &amp; Allergies:</strong>{" "}
                      {s.medications_and_allergies}
                    </p>
                    <button
                      type="button"
                      onClick={() =>
                        setTranscriptOpenId(transcriptOpen ? null : s.id)
                      }
                      className="pt-1 text-xs font-medium text-[#243B27] underline"
                    >
                      {transcriptOpen
                        ? "Hide Original Transcript"
                        : `View Original Transcript (${s.transcript?.length || 0} turns)`}
                    </button>
                    {transcriptOpen && s.transcript?.length ? (
                      <div className="mt-2 space-y-1.5 border-t border-[#243415]/10 pt-2">
                        {s.transcript.map((t, i) => (
                          <p key={i} dir="auto">
                            <strong className="uppercase">{t.speaker}:</strong>{" "}
                            {t.text}
                          </p>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            );
          })
        )}
      </section>

      {/* Clinic Priority Queue */}
      <section className="mt-8 space-y-2.5">
        <h2 className="text-sm font-semibold uppercase tracking-[0.14em] text-[#5A6B4F]">
          Waiting Patients ({queue.length})
        </h2>
        {queue.length === 0 ? (
          <div className="sf-card p-8 text-center text-sm text-[#5A6B4F]">
            Queue is clear. New patients registered at Reception will appear here automatically.
          </div>
        ) : (
          queue.map((p) => {
            const isRed = p.triage_priority === "red_flag";
            return (
              <Link
                key={p.id}
                href={`/doctor/${p.id}/brief`}
                className={`sf-card-strong group flex flex-wrap items-center justify-between gap-3 p-4 transition-all hover:border-[#243415]/40 ${
                  isRed ? "border-[#9E2A2B]/45 bg-[#FDECEA]/85" : ""
                }`}
              >
                <div className="flex items-center gap-3.5">
                  <span className="font-mono text-base font-medium text-[#243415]">
                    #{p.token_number}
                  </span>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-base font-medium text-[#243415]">
                        {p.full_name}
                      </span>
                      <span className="text-xs text-[#5A6B4F]">
                        {p.age}y {p.gender} •{" "}
                        {p.intake_json?.detected_language || p.preferred_lang}
                      </span>
                      {p.slot_time ? (
                        <span className="rounded-full border border-[#4E7D3A]/35 bg-[#E8F4E2] px-2.5 py-0.5 text-[11px] font-medium text-[#1D4225]">
                          Slot: {formatLocalTime(p.slot_time)}
                        </span>
                      ) : null}
                      {isRed ? (
                        <span className="inline-flex items-center gap-1 rounded-full border border-[#9E2A2B]/40 bg-[#FDECEA] px-2.5 py-0.5 text-[11px] font-medium text-[#8E2424]">
                          <AlertTriangle className="h-3 w-3" />
                          <span>RED FLAG</span>
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-0.5 text-xs text-[#303816]/80">
                      {p.chief_complaint} • {formatLocalTime(p.created_at)}
                    </p>
                    {p.intake_json?.doctor_brief ? (
                      <p className="mt-1 line-clamp-2 text-[11px] text-[#5A6B4F]">
                        {p.intake_json.doctor_brief}
                      </p>
                    ) : null}
                  </div>
                </div>
                <ArrowRight className="h-4 w-4 text-[#5A6B4F] transition-transform group-hover:translate-x-1 group-hover:text-[#243415]" />
              </Link>
            );
          })
        )}
      </section>
    </PortalShell>
  );
}
