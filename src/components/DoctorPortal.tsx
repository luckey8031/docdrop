"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  RefreshCw,
  Stethoscope,
  Users,
} from "lucide-react";
import { HeaderBar } from "./HeaderBar";
import { DoctorCabinTab } from "./DoctorCabinTab";
import { DoctorBriefPanel } from "./DoctorBriefPanel";
import { DispatchAdminTab } from "./DispatchAdminTab";
import { MotionProvider } from "./MotionProvider";
import { WisprNoteModal } from "./WisprNoteModal";
import {
  DEFAULT_CLINIC_ID,
  pickArray,
  pickNumber,
  pickString,
  type ClientHealthStatus,
  type ClientStatePayload,
} from "../hooks/useWisprOmniBar";

type DoctorViewMode = "cabin" | "dispatch";

export function DoctorPortal() {
  const [clinicId, setClinicId] = useState<string>(DEFAULT_CLINIC_ID);
  const [viewMode, setViewMode] = useState<DoctorViewMode>("cabin");
  const [selectedEncounterId, setSelectedEncounterId] = useState<string>("");
  const [highlightedFinalId, setHighlightedFinalId] = useState<string>("");

  const [stateData, setStateData] = useState<ClientStatePayload | null>(null);
  const [health, setHealth] = useState<ClientHealthStatus | null>(null);
  const [stateError, setStateError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const [wisprOpen, setWisprOpen] = useState(false);
  const [wisprShareUrl, setWisprShareUrl] = useState<string | null>(null);
  const [wisprBanner, setWisprBanner] = useState<string | null>(null);

  const refreshState = useCallback(
    async (targetClinic = clinicId) => {
      setRefreshing(true);
      try {
        const [stateRes, healthRes] = await Promise.all([
          fetch(`/api/state?clinicId=${encodeURIComponent(targetClinic)}`, {
            cache: "no-store",
          }),
          fetch("/api/health", { cache: "no-store" }),
        ]);

        if (stateRes.ok) {
          const sJson = (await stateRes.json()) as ClientStatePayload;
          if (sJson.ok) {
            setStateData(sJson);
            setStateError(null);
            if (
              sJson.queue?.length > 0 &&
              (!selectedEncounterId ||
                !sJson.queue.some((q) => q.id === selectedEncounterId))
            ) {
              setSelectedEncounterId(sJson.queue[0].id);
            }
          }
        }
        if (healthRes.ok) {
          const hJson = (await healthRes.json()) as ClientHealthStatus;
          setHealth(hJson);
        }
      } catch (err) {
        setStateError(
          err instanceof Error
            ? err.message
            : "Loading live clinic state from API..."
        );
      } finally {
        setRefreshing(false);
      }
    },
    [clinicId, selectedEncounterId]
  );

  useEffect(() => {
    void refreshState(clinicId);
  }, [clinicId, refreshState]);

  const handleSelectClinic = (nextId: string) => {
    setClinicId(nextId);
    setSelectedEncounterId("");
    setHighlightedFinalId("");
    void refreshState(nextId);
  };

  const clinics = stateData?.clinics || [];
  const activeClinic = stateData?.activeClinic || null;
  const clinicName =
    activeClinic?.name || "CareClinic Polyclinic (Bengaluru)";
  const queue = stateData?.queue || [];
  const patients = stateData?.patients || [];
  const inventory = stateData?.inventory || [];
  const ordersAndBills = stateData?.ordersAndBills || [];
  const auditLogs = stateData?.auditLogs || [];
  const chainVerified = stateData?.chainVerified ?? true;
  const automationRules = stateData?.automationRules || [];
  const roiMetrics = stateData?.roiMetrics || {};
  const completedEncounters =
    stateData?.completedEncounters ||
    stateData?.allEncounters?.filter(
      (e) => pickString(e, "status") === "completed"
    ) ||
    [];
  const allEncounters = stateData?.allEncounters || [
    ...queue,
    ...completedEncounters,
  ];

  const redFlagCount = queue.filter(
    (q) => pickString(q, "triage_priority", "triagePriority") === "red_flag"
  ).length;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <a href="#main-content" className="visually-hidden">
        Skip to main content
      </a>

      <HeaderBar
        clinics={clinics}
        activeClinic={activeClinic}
        clinicId={clinicId}
        onSelectClinic={handleSelectClinic}
        health={health}
        onOpenWisprModal={() => {
          setWisprShareUrl(null);
          setWisprOpen(true);
        }}
        activePortal="doctor"
      />

      {/* Doctor Workspace Sub-Bar */}
      <div className="border-b border-slate-300 bg-teal-950 text-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-2 rounded-full bg-teal-800 px-3 py-1 text-xs font-extrabold uppercase tracking-wide text-teal-100">
              <Stethoscope className="h-4 w-4" aria-hidden="true" />
              Doctor Portal
            </span>
            <div className="flex flex-wrap items-center gap-4 text-xs font-semibold text-teal-100">
              <span className="inline-flex items-center gap-1.5">
                <Users className="h-3.5 w-3.5 text-teal-300" aria-hidden="true" />
                Waiting Queue: <strong className="text-white">{queue.length}</strong>
              </span>
              {redFlagCount > 0 ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-red-600 px-2.5 py-0.5 text-xs font-extrabold text-white">
                  <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                  {redFlagCount} Red Flag{redFlagCount > 1 ? "s" : ""}
                </span>
              ) : null}
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-300" aria-hidden="true" />
                Completed: <strong className="text-white">{completedEncounters.length}</strong>
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div
              role="tablist"
              aria-label="Doctor workspace views"
              className="inline-flex rounded-xl bg-teal-900 p-1"
            >
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === "cabin"}
                onClick={() => setViewMode("cabin")}
                className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-3.5 text-xs font-bold transition-colors ${
                  viewMode === "cabin"
                    ? "bg-white text-teal-950 shadow-sm"
                    : "text-teal-100 hover:bg-teal-800"
                }`}
              >
                <Stethoscope className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Consultation Cabin</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === "dispatch"}
                onClick={() => setViewMode("dispatch")}
                className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-3.5 text-xs font-bold transition-colors ${
                  viewMode === "dispatch"
                    ? "bg-white text-teal-950 shadow-sm"
                    : "text-teal-100 hover:bg-teal-800"
                }`}
              >
                <ClipboardList className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Finalized Rx &amp; Dispatch</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => void refreshState(clinicId)}
              disabled={refreshing}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-teal-700 bg-teal-900 px-3 text-xs font-bold text-teal-100 hover:bg-teal-800 disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              <span>Sync Queue</span>
            </button>
          </div>
        </div>
      </div>

      <main id="main-content" className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        {wisprBanner ? (
          <div
            role="status"
            className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-300 bg-indigo-50 px-4 py-2.5 text-xs font-semibold text-indigo-950"
          >
            <span dir="auto">{wisprBanner}</span>
            <button
              type="button"
              onClick={() => setWisprBanner(null)}
              className="min-h-[40px] px-2 text-indigo-800 underline"
            >
              Dismiss
            </button>
          </div>
        ) : null}

        {stateError ? (
          <div className="mb-4 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs font-medium text-amber-950">
            {stateError}
          </div>
        ) : null}

        {/* Quick Queue Strip for fast patient switching */}
        {viewMode === "cabin" && queue.length > 0 ? (
          <section
            aria-label="Active patient queue"
            className="mb-5 rounded-2xl border border-slate-300 bg-white p-4 shadow-sm"
          >
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-extrabold uppercase tracking-wide text-slate-700">
                Active OPD Queue — Click a Patient to Open Chart
              </h2>
              <Link
                href="/patient"
                className="text-xs font-bold text-teal-700 hover:underline"
              >
                Open Patient Check-In Portal →
              </Link>
            </div>
            <div className="flex flex-nowrap gap-2.5 overflow-x-auto pb-1">
              {queue.map((enc) => {
                const isSelected = enc.id === selectedEncounterId;
                const priority = pickString(
                  enc,
                  "triage_priority",
                  "triagePriority"
                );
                const tokenNum = pickNumber(enc, "token_number", "tokenNumber");
                const name = pickString(enc, "patient_name", "full_name") || "Patient";
                const complaint = pickString(
                  enc,
                  "chief_complaint",
                  "chiefComplaint"
                );
                const allergies = pickArray<string>(enc, "allergies");

                return (
                  <button
                    key={enc.id}
                    type="button"
                    onClick={() => setSelectedEncounterId(enc.id)}
                    className={`flex min-w-[240px] flex-none flex-col items-start rounded-xl border-2 p-3 text-left transition-all ${
                      isSelected
                        ? "border-teal-700 bg-teal-50 shadow-sm"
                        : priority === "red_flag"
                        ? "border-red-300 bg-red-50/70 hover:border-red-500"
                        : "border-slate-200 bg-slate-50 hover:border-slate-400"
                    }`}
                  >
                    <div className="flex w-full items-center justify-between gap-2">
                      <span className="rounded-md bg-slate-900 px-2 py-0.5 text-xs font-extrabold text-white">
                        Token #{tokenNum ?? "—"}
                      </span>
                      {priority === "red_flag" ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-red-600 px-2 py-0.5 text-[11px] font-extrabold text-white">
                          <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                          RED FLAG
                        </span>
                      ) : (
                        <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-bold uppercase text-slate-600 border border-slate-200">
                          {priority || "normal"}
                        </span>
                      )}
                    </div>
                    <p className="mt-1.5 text-sm font-extrabold text-slate-900">
                      {name}
                    </p>
                    <p
                      dir="auto"
                      className="mt-0.5 line-clamp-1 text-xs text-slate-600"
                    >
                      {complaint || "Awaiting chief complaint"}
                    </p>
                    {allergies.length > 0 ? (
                      <p className="mt-1.5 rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-bold text-amber-900">
                        Allergy: {allergies.join(", ")}
                      </p>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </section>
        ) : null}

        <MotionProvider activeKey={viewMode}>
          {viewMode === "cabin" ? (
            <>
              <DoctorBriefPanel
                clinicId={clinicId}
                encounterId={selectedEncounterId}
              />
              <DoctorCabinTab
                clinicId={clinicId}
                isActive={viewMode === "cabin"}
                queue={queue}
                allEncounters={allEncounters}
                patients={patients}
                selectedEncounterId={selectedEncounterId}
                onSelectEncounter={setSelectedEncounterId}
                onRefreshState={() => refreshState(clinicId)}
                onFinalizeSuccess={(encId) => {
                  setHighlightedFinalId(encId);
                  setViewMode("dispatch");
                }}
                onOpenWisprModal={(shareUrl) => {
                  setWisprShareUrl(shareUrl || null);
                  setWisprOpen(true);
                }}
              />
            </>
          ) : (
            <DispatchAdminTab
              clinicId={clinicId}
              clinicName={clinicName}
              ordersAndBills={ordersAndBills}
              completedEncounters={completedEncounters}
              patients={patients}
              inventory={inventory}
              auditLogs={auditLogs}
              chainVerified={chainVerified}
              automationRules={automationRules}
              roiMetrics={roiMetrics}
              highlightedEncounterId={highlightedFinalId}
              onRefreshState={() => refreshState(clinicId)}
            />
          )}
        </MotionProvider>
      </main>

      <WisprNoteModal
        open={wisprOpen}
        onClose={() => setWisprOpen(false)}
        clinicId={clinicId}
        activeTarget="rx"
        encounterId={selectedEncounterId || undefined}
        initialShareUrl={wisprShareUrl}
        onApplyParsedResult={(resolvedTarget, rawText, apiResult) => {
          setWisprBanner(
            `Wispr Flow ingested into "${resolvedTarget}" (${pickString(apiResult, "mode") || "local_fallback"}): ${rawText.slice(0, 90)}`
          );
          void refreshState(clinicId);
        }}
      />
    </div>
  );
}
