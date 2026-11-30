"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  CheckCircle2,
  FileText,
  Pill,
  Send,
  ShieldAlert,
} from "lucide-react";
import type { DoctorBriefSummary, IntakeTurnRow } from "../lib/intakeController";

interface ReportSummary {
  id: string;
  file_name: string;
  ocr_status: string;
  ocr_notes: string | null;
  extracted_results_json: Array<{
    testName: string;
    value: string;
    unit: string;
    referenceRange: string;
  }>;
}

interface DoctorBriefPanelProps {
  clinicId: string;
  encounterId: string;
}

export function DoctorBriefPanel({
  clinicId,
  encounterId,
}: DoctorBriefPanelProps) {
  const [brief, setBrief] = useState<DoctorBriefSummary | null>(null);
  const [turns, setTurns] = useState<IntakeTurnRow[]>([]);
  const [reports, setReports] = useState<ReportSummary[]>([]);
  const [loading, setLoading] = useState(false);

  // Quick Quantified Rx Sign-Off to Pharmacy
  const [brandName, setBrandName] = useState("Dolo 650");
  const [quantity, setQuantity] = useState("6");
  const [unit, setUnit] = useState("tablet");
  const [directions, setDirections] = useState("1-0-1 after food");
  const [signBusy, setSignBusy] = useState(false);
  const [signNotice, setSignNotice] = useState<string | null>(null);
  const [signError, setSignError] = useState<string | null>(null);

  const loadBrief = useCallback(async () => {
    if (!encounterId) return;
    setLoading(true);
    try {
      const res = await fetch(
        `/api/doctor/brief?clinicId=${encodeURIComponent(
          clinicId
        )}&encounterId=${encodeURIComponent(encounterId)}`,
        { cache: "no-store" }
      );
      const data = await res.json();
      if (res.ok && data.ok) {
        setBrief(data.brief || null);
        setTurns(data.turns || []);
        setReports(data.reports || []);
      }
    } finally {
      setLoading(false);
    }
  }, [clinicId, encounterId]);

  useEffect(() => {
    void loadBrief();
  }, [loadBrief]);

  const handleSignQuantifiedRx = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!encounterId || !brandName.trim()) return;
    setSignBusy(true);
    setSignError(null);
    setSignNotice(null);
    try {
      const res = await fetch("/api/doctor/brief", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clinicId,
          encounterId,
          signedBy: "Dr. Vikram Menon",
          lines: [
            {
              brandName: brandName.trim(),
              unit,
              directions: directions.trim(),
              quantityPrescribed: Number(quantity),
            },
          ],
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Could not sign quantified Rx");
      }
      const unresolved = (data.lines || []).filter(
        (l: { price_resolved?: boolean }) => !l.price_resolved
      ).length;
      setSignNotice(
        `Signed Rx v${data.rxVersion?.version_number} (${brandName.trim()} × ${quantity} ${unit}s) handed off to Pharmacy.${
          unresolved > 0 ? " Note: item price is marked UNRESOLVED." : ""
        }`
      );
      await loadBrief();
    } catch (err) {
      setSignError(err instanceof Error ? err.message : "Sign-off failed");
    } finally {
      setSignBusy(false);
    }
  };

  if (!encounterId) return null;

  return (
    <section
      aria-label="Structured pre-consult doctor brief"
      className="mb-5 rounded-2xl border border-teal-300 bg-white p-5 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
        <div>
          <h2 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
            <FileText className="h-5 w-5 text-teal-700" />
            <span>Pre-Consult Doctor Brief &amp; Source Provenance</span>
          </h2>
          <p className="text-xs text-slate-600">
            Patient statements, self-corrections, and uploaded reports are labeled separately from clinician conclusions.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {brief ? (
            <span className="rounded-full bg-teal-50 border border-teal-300 px-2.5 py-0.5 text-xs font-bold text-teal-900">
              Intake {brief.completenessPercent}% Complete ({turns.length} turn
              {turns.length === 1 ? "" : "s"})
            </span>
          ) : null}
          <Link
            href="/pharmacy"
            className="rounded-xl border border-violet-300 bg-violet-50 px-3 py-1.5 text-xs font-bold text-violet-900 hover:bg-violet-100"
          >
            Open Pharmacy Inbox →
          </Link>
        </div>
      </div>

      {loading ? (
        <p className="mt-3 text-xs text-slate-500">Loading doctor brief...</p>
      ) : brief ? (
        <div className="mt-4 grid gap-4 lg:grid-cols-3">
          {/* Patient-Stated Summary & Corrections */}
          <div className="space-y-3 lg:col-span-2">
            <div className="grid gap-2.5 sm:grid-cols-2 text-xs">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <p className="font-extrabold uppercase text-slate-500">
                  Patient-Stated Concern
                </p>
                <p dir="auto" className="mt-1 text-sm font-bold text-slate-900">
                  {brief.statedConcern || "No intake turns recorded yet"}
                </p>
                {brief.circumstance ? (
                  <p className="mt-1 text-slate-700">
                    <strong>Event:</strong> {brief.circumstance}
                  </p>
                ) : null}
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <p className="font-extrabold uppercase text-slate-500">
                  Safety &amp; Missing Info
                </p>
                <p
                  className={`mt-1 font-bold ${
                    brief.allergiesStatus.includes("missing")
                      ? "text-amber-800"
                      : "text-emerald-800"
                  }`}
                >
                  Allergies: {brief.allergiesStatus}
                </p>
                <p className="mt-0.5 text-slate-700">
                  Severity: {brief.severity}
                </p>
                {brief.deniedFindings.length > 0 ? (
                  <p className="mt-0.5 text-slate-600">
                    Denied: {brief.deniedFindings.join("; ")}
                  </p>
                ) : null}
              </div>
            </div>

            {brief.corrections.length > 0 ? (
              <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs">
                <p className="flex items-center gap-1.5 font-extrabold text-amber-950">
                  <ShieldAlert className="h-4 w-4 text-amber-700" />
                  <span>Patient Corrections Linked to Source Turns</span>
                </p>
                <ul className="mt-1.5 space-y-1 text-amber-950">
                  {brief.corrections.map((c, idx) => (
                    <li key={idx}>
                      <strong>{c.summary}:</strong>{" "}
                      <span dir="auto">&ldquo;{c.rawText}&rdquo;</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {brief.urgentAlerts.length > 0 ? (
              <div className="rounded-xl border border-red-400 bg-red-50 p-3 text-xs text-red-900">
                <p className="flex items-center gap-1.5 font-extrabold">
                  <AlertTriangle className="h-4 w-4" />
                  <span>Urgent Escalation Triggered:</span>
                </p>
                <p className="mt-1">{brief.urgentAlerts.join(" • ")}</p>
              </div>
            ) : null}

            {reports.length > 0 ? (
              <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-3 text-xs">
                <p className="font-extrabold text-indigo-950">
                  Earlier Uploaded Reports ({reports.length})
                </p>
                <ul className="mt-1.5 space-y-1">
                  {reports.map((r) => (
                    <li key={r.id} className="text-indigo-950">
                      <strong>{r.file_name}</strong> ({r.ocr_status})
                      {r.extracted_results_json?.length > 0
                        ? ` — ${r.extracted_results_json
                            .map((x) => `${x.testName}: ${x.value} ${x.unit}`)
                            .join(", ")}`
                        : r.ocr_notes
                        ? ` — ${r.ocr_notes}`
                        : ""}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>

          {/* Direct Quantified Rx Sign-Off to Pharmacy */}
          <form
            onSubmit={handleSignQuantifiedRx}
            className="space-y-2.5 rounded-xl border border-violet-200 bg-violet-50/50 p-3.5 text-xs"
          >
            <p className="flex items-center gap-1.5 text-sm font-extrabold text-violet-950">
              <Pill className="h-4 w-4 text-violet-700" />
              <span>Sign Quantified Rx to Pharmacy</span>
            </p>
            <div>
              <label className="block font-bold text-slate-700">Medicine</label>
              <input
                type="text"
                required
                value={brandName}
                onChange={(e) => setBrandName(e.target.value)}
                className="mt-0.5 min-h-[36px] w-full rounded-lg border border-slate-300 bg-white px-2.5"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block font-bold text-slate-700">Qty *</label>
                <input
                  type="number"
                  min={1}
                  required
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                  className="mt-0.5 min-h-[36px] w-full rounded-lg border border-slate-300 bg-white px-2.5"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700">Unit</label>
                <input
                  type="text"
                  value={unit}
                  onChange={(e) => setUnit(e.target.value)}
                  className="mt-0.5 min-h-[36px] w-full rounded-lg border border-slate-300 bg-white px-2.5"
                />
              </div>
            </div>
            <div>
              <label className="block font-bold text-slate-700">Directions</label>
              <input
                type="text"
                value={directions}
                onChange={(e) => setDirections(e.target.value)}
                className="mt-0.5 min-h-[36px] w-full rounded-lg border border-slate-300 bg-white px-2.5"
              />
            </div>

            {signError ? (
              <p className="font-bold text-red-700">{signError}</p>
            ) : null}
            {signNotice ? (
              <p className="flex items-start gap-1 font-bold text-emerald-800">
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{signNotice}</span>
              </p>
            ) : null}

            <button
              type="submit"
              disabled={signBusy}
              className="inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-xl bg-violet-700 font-bold text-white hover:bg-violet-800 disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" />
              <span>{signBusy ? "Signing..." : "Sign & Send to Pharmacy"}</span>
            </button>
          </form>
        </div>
      ) : null}
    </section>
  );
}
