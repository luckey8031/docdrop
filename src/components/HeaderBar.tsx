"use client";

import React, { useState } from "react";
import Link from "next/link";
import {
  Activity,
  Building2,
  Download,
  HeartPulse,
  KeyRound,
  LayoutGrid,
  Mic,
  NotebookPen,
  Pill,
  Search,
  ShieldCheck,
  Sparkles,
  Stethoscope,
  User,
  Users,
} from "lucide-react";
import { NativeDialog } from "./MotionProvider";
import {
  DEFAULT_CLINIC_ID,
  formatLocalTime,
  pickArray,
  pickNumber,
  pickRecord,
  pickString,
  useWisprOmniBar,
  type ClientClinic,
  type ClientHealthStatus,
} from "../hooks/useWisprOmniBar";

export interface HeaderBarProps {
  clinics: ClientClinic[];
  activeClinic: ClientClinic | null;
  clinicId: string;
  onSelectClinic: (nextClinicId: string) => void;
  health: ClientHealthStatus | null;
  onOpenWisprModal: () => void;
  activePortal?: "cockpit" | "doctor" | "patient";
}

const DEFAULT_FALLBACK_CLINICS: ClientClinic[] = [
  {
    id: DEFAULT_CLINIC_ID,
    name: "CareClinic Polyclinic (Bengaluru)",
    plan_tier: "polyclinic",
    active_seats: 6,
    monthly_voice_intakes: 148,
    wispr_dict_version: 4,
    upi_id: "careclinic@upi",
  },
  {
    id: "22222222-2222-4222-8222-222222222222",
    name: "City Pediatric & Family OPD",
    plan_tier: "solo",
    active_seats: 3,
    monthly_voice_intakes: 64,
    wispr_dict_version: 2,
    upi_id: "citypeds@upi",
  },
];

export function HeaderBar({
  clinics,
  activeClinic,
  clinicId,
  onSelectClinic,
  health,
  onOpenWisprModal,
  activePortal = "cockpit",
}: HeaderBarProps) {
  const [packMenuOpen, setPackMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchResults, setSearchResults] = useState<{
    patients: Array<Record<string, unknown>>;
    encounters: Array<Record<string, unknown>>;
    mode?: string;
    parsed?: Record<string, unknown>;
  } | null>(null);

  const clinicList = clinics.length > 0 ? clinics : DEFAULT_FALLBACK_CLINICS;
  const currentClinic =
    activeClinic ||
    clinicList.find((c) => c.id === clinicId) ||
    clinicList[0];

  const planTier = pickString(currentClinic, "plan_tier", "planTier") || "polyclinic";
  const activeSeats = pickNumber(currentClinic, "active_seats", "activeSeats") ?? 6;
  const monthlyIntakes =
    pickNumber(currentClinic, "monthly_voice_intakes", "monthlyVoiceIntakes") ??
    148;
  const dictVersion =
    pickNumber(currentClinic, "wispr_dict_version", "wisprDictVersion") ?? 4;

  const runSearch = async (queryText: string) => {
    const clean = queryText.trim();
    if (!clean) return;
    setSearchLoading(true);
    setSearchError(null);
    try {
      const res = await fetch("/api/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clinicId, query: clean }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "EHR search failed");
      }
      const patients = pickArray<Record<string, unknown>>(
        data,
        "patients",
        "results",
        "matches"
      );
      const topEncounters = pickArray<Record<string, unknown>>(
        data,
        "encounters",
        "timelines"
      );
      const encounters =
        topEncounters.length > 0
          ? topEncounters
          : patients.flatMap((p) =>
              pickArray<Record<string, unknown>>(p, "encounters")
            );
      setSearchResults({
        patients,
        encounters,
        mode: data.mode,
        parsed: data.parsed,
      });
    } catch (err) {
      setSearchError(
        err instanceof Error ? err.message : "Failed to query EHR history"
      );
    } finally {
      setSearchLoading(false);
    }
  };

  const searchOmni = useWisprOmniBar<HTMLInputElement>({
    autoFocus: searchOpen,
    submitOnEnter: true,
    onSubmit: (q) => void runSearch(q),
  });

  const geminiReady = Boolean(health?.geminiConfigured);
  const healthV4Ready = Boolean(health?.googleHealthConfigured);
  const wisprMcpReady = Boolean(health?.wisprMcpConfigured);

  return (
    <header className="border-b border-slate-300 bg-white shadow-sm">
      <div className="mx-auto max-w-7xl px-4 py-3 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Brand Title + Main Heading */}
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-teal-700 text-white shadow-sm">
              <HeartPulse className="h-6 w-6" aria-hidden="true" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1
                  id="main-heading"
                  tabIndex={-1}
                  className="text-xl font-extrabold tracking-tight text-slate-900 sm:text-2xl"
                >
                  Clinic Voice OS
                </h1>
                <span className="inline-flex items-center gap-1 rounded-full border border-teal-300 bg-teal-50 px-2.5 py-0.5 text-xs font-bold text-teal-800">
                  <Sparkles className="h-3 w-3" aria-hidden="true" />
                  India Runs on Voice
                </span>
              </div>
              <p className="text-xs font-medium text-slate-600">
                Voice-First OPD Operating System • All Languages + Wispr Flow + Deterministic Safety
              </p>
            </div>
          </div>

          {/* Right Operational Actions */}
          <div className="flex flex-wrap items-center gap-2">
            {/* Clinic Switcher */}
            <div className="flex items-center gap-2 rounded-xl border border-slate-300 bg-slate-50 px-2.5 py-1">
              <Building2 className="h-4 w-4 text-teal-700" aria-hidden="true" />
              <label htmlFor="clinic-select" className="sr-only">
                Active Clinic Workspace
              </label>
              <select
                id="clinic-select"
                value={clinicId}
                onChange={(e) => onSelectClinic(e.target.value)}
                className="min-h-[48px] bg-transparent pr-2 text-sm font-semibold text-slate-900 focus:outline-none"
              >
                {clinicList.map((clinic) => (
                  <option key={clinic.id} value={clinic.id}>
                    {clinic.name}
                  </option>
                ))}
              </select>
            </div>

            {/* Global Voice EHR Search Trigger */}
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className="inline-flex min-h-[48px] items-center gap-2 rounded-xl border border-slate-300 bg-white px-3.5 text-sm font-semibold text-slate-800 hover:bg-slate-100"
            >
              <Search className="h-4 w-4 text-teal-700" aria-hidden="true" />
              <span>Voice EHR Search</span>
            </button>

            {/* Wispr Note / MCP Bridge Trigger */}
            <button
              type="button"
              onClick={onOpenWisprModal}
              className="inline-flex min-h-[48px] items-center gap-2 rounded-xl bg-indigo-700 px-3.5 text-sm font-semibold text-white hover:bg-indigo-800"
            >
              <NotebookPen className="h-4 w-4" aria-hidden="true" />
              <span>Wispr Notes &amp; MCP</span>
            </button>

            {/* Wispr CSV Pack Menu */}
            <div className="relative">
              <button
                type="button"
                aria-expanded={packMenuOpen}
                onClick={() => setPackMenuOpen((prev) => !prev)}
                className="inline-flex min-h-[48px] items-center gap-2 rounded-xl border border-teal-700 bg-teal-50 px-3.5 text-sm font-semibold text-teal-900 hover:bg-teal-100"
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                <span>Wispr CSV Pack</span>
              </button>
              {packMenuOpen ? (
                <div className="absolute right-0 z-30 mt-2 w-80 rounded-2xl border border-slate-300 bg-white p-3 shadow-xl">
                  <p className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-600">
                    Import into Wispr Flow Desktop (v{dictVersion})
                  </p>
                  <div className="space-y-1.5">
                    <a
                      href="/wispr_pack/wispr_dictionary.csv"
                      download="wispr_dictionary.csv"
                      className="flex min-h-[48px] items-center justify-between rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                    >
                      <span>wispr_dictionary.csv (Indian Brands &amp; Salts)</span>
                      <Download className="h-4 w-4 text-teal-700" aria-hidden="true" />
                    </a>
                    <a
                      href="/wispr_pack/wispr_snippets.csv"
                      download="wispr_snippets.csv"
                      className="flex min-h-[48px] items-center justify-between rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                    >
                      <span>wispr_snippets.csv ([PROTOCOL]/[ACTION])</span>
                      <Download className="h-4 w-4 text-teal-700" aria-hidden="true" />
                    </a>
                    <a
                      href="/wispr_pack/wispr_multilingual_cues.csv"
                      download="wispr_multilingual_cues.csv"
                      className="flex min-h-[48px] items-center justify-between rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                    >
                      <span>wispr_multilingual_cues.csv (All Languages)</span>
                      <Download className="h-4 w-4 text-teal-700" aria-hidden="true" />
                    </a>
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        </div>

        {/* Status Bar: Seat Meter + Zero-Key Status Pills + Guardrail + Direct SSR CSV Links */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            {/* SaaS Seat & Voice Meter */}
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-100 px-2.5 py-1 font-semibold text-slate-800">
              <Activity className="h-3.5 w-3.5 text-teal-700" aria-hidden="true" />
              <span>
                Plan: <strong className="uppercase">{planTier}</strong> •{" "}
                {activeSeats} seats • {monthlyIntakes} voice intakes/mo
              </span>
            </span>

            {/* Zero-Key / Engine Status Pill */}
            <span
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-semibold ${
                geminiReady
                  ? "border-emerald-300 bg-emerald-50 text-emerald-900"
                  : "border-amber-300 bg-amber-50 text-amber-950"
              }`}
            >
              <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {geminiReady
                  ? "Gemini 4 Connected"
                  : "Key Not Set — Local Hinglish NLP Active"}
              </span>
            </span>

            <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1 font-medium text-slate-700">
              <Mic className="h-3.5 w-3.5 text-indigo-700" aria-hidden="true" />
              <span>
                Wispr Flow:{" "}
                {wisprMcpReady
                  ? "MCP Connected"
                  : "OS Dictation Ready (MCP Key Not Set)"}
              </span>
            </span>

            <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1 font-medium text-slate-700">
              <span>
                Google Health v4: {healthV4Ready ? "Connected" : "Key Not Set"}
              </span>
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Dedicated Portal Links */}
            <nav
              aria-label="Portal switcher"
              className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-slate-300 bg-slate-100 p-1"
            >
              <Link
                href="/"
                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-bold transition-colors ${
                  activePortal === "cockpit"
                    ? "bg-teal-700 text-white shadow-sm"
                    : "text-slate-700 hover:bg-white"
                }`}
              >
                <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Cockpit</span>
              </Link>
              <Link
                href="/reception"
                className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-bold text-slate-700 transition-colors hover:bg-white"
              >
                <Users className="h-3.5 w-3.5 text-sky-700" aria-hidden="true" />
                <span>Reception</span>
              </Link>
              <Link
                href="/doctor"
                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-bold transition-colors ${
                  activePortal === "doctor"
                    ? "bg-teal-700 text-white shadow-sm"
                    : "text-slate-700 hover:bg-white"
                }`}
              >
                <Stethoscope className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Doctor</span>
              </Link>
              <Link
                href="/pharmacy"
                className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-bold text-slate-700 transition-colors hover:bg-white"
              >
                <Pill className="h-3.5 w-3.5 text-violet-700" aria-hidden="true" />
                <span>Pharmacy</span>
              </Link>
              <Link
                href="/patient"
                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-bold transition-colors ${
                  activePortal === "patient"
                    ? "bg-emerald-700 text-white shadow-sm"
                    : "text-slate-700 hover:bg-white"
                }`}
              >
                <User className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Patient</span>
              </Link>
            </nav>

            <span className="inline-flex items-center gap-1 rounded-lg border border-teal-300 bg-teal-50 px-2.5 py-1 font-semibold text-teal-900">
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                Clinical Guardrail Active: Context Only — No Diagnosis / No Rx
              </span>
            </span>
            <span className="sr-only">
              Wispr packs: wispr_dictionary.csv, wispr_snippets.csv,
              wispr_multilingual_cues.csv
            </span>
          </div>
        </div>
      </div>

      {/* Global Voice EHR Search Native <dialog> */}
      <NativeDialog
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        title="Global Voice EHR Search"
        subtitle="Query longitudinal patient timelines in English, Hinglish, or native Unicode scripts (Devanagari, Tamil, Arabic, etc.)."
        maxWidthClass="max-w-4xl"
      >
        <div className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void runSearch(searchOmni.value);
            }}
            className="flex flex-wrap gap-2"
          >
            <label htmlFor="global-ehr-search-input" className="sr-only">
              Voice EHR search query
            </label>
            <input
              id="global-ehr-search-input"
              type="text"
              {...searchOmni.inputProps}
              placeholder="e.g. Show Ramesh Verma's last 3 blood sugar visits or सीने में दर्द"
              className="min-h-[48px] flex-1 rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900"
            />
            <button
              type="submit"
              disabled={searchLoading}
              className="inline-flex min-h-[48px] items-center gap-2 rounded-xl bg-teal-700 px-5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
            >
              <Search className="h-4 w-4" aria-hidden="true" />
              <span>{searchLoading ? "Searching..." : "Search EHR"}</span>
            </button>
          </form>

          <div className="flex flex-wrap gap-2">
            {[
              "Show Ramesh Verma's last 3 blood sugar visits",
              "रमेश वर्मा",
              "सीने में दर्द",
              "Aarav Sharma vaccination",
            ].map((sample) => (
              <button
                key={sample}
                type="button"
                onClick={() => {
                  searchOmni.setValue(sample);
                  void runSearch(sample);
                }}
                className="inline-flex min-h-[48px] items-center rounded-xl border border-slate-300 bg-slate-50 px-3 text-xs font-semibold text-slate-800 hover:bg-slate-100"
              >
                {sample}
              </button>
            ))}
          </div>

          {searchError ? (
            <p
              role="alert"
              className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800"
            >
              {searchError}
            </p>
          ) : null}

          {searchResults ? (
            <div className="space-y-4">
              <p className="text-xs font-semibold text-slate-600">
                Matched {searchResults.patients.length} patient(s) and{" "}
                {searchResults.encounters.length} encounter(s) • Engine:{" "}
                {searchResults.mode || "local_fallback"}
              </p>

              {searchResults.patients.length === 0 &&
              searchResults.encounters.length === 0 ? (
                <p className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">
                  No matching patient records found for that query in the active clinic.
                </p>
              ) : null}

              {searchResults.patients.map((p, idx) => {
                const pid = pickString(p, "id") || String(idx);
                const name = pickString(p, "full_name", "fullName") || "Patient";
                const phone = pickString(p, "phone");
                const lang = pickString(p, "preferred_lang", "preferredLang");
                const allergies = pickArray<string>(p, "allergies");
                const chronic = pickArray<string>(
                  p,
                  "chronic_conditions",
                  "chronicConditions"
                );
                return (
                  <div
                    key={pid}
                    className="rounded-xl border border-slate-300 bg-slate-50 p-3.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h2 dir="auto" className="text-base font-bold text-slate-900">
                        {name} ({pickNumber(p, "age") ?? "?"}y{" "}
                        {pickString(p, "gender")})
                      </h2>
                      <span className="rounded-full border border-slate-300 bg-white px-2.5 py-0.5 text-xs font-semibold text-slate-700">
                        {phone} • {lang || "hi-IN"}
                      </span>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-2 text-xs">
                      {allergies.length > 0 ? (
                        <span className="rounded-lg border border-red-300 bg-red-50 px-2 py-0.5 font-semibold text-red-800">
                          Allergies: {allergies.join(", ")}
                        </span>
                      ) : null}
                      {chronic.length > 0 ? (
                        <span className="rounded-lg border border-slate-300 bg-white px-2 py-0.5 text-slate-700">
                          Chronic: {chronic.join(", ")}
                        </span>
                      ) : null}
                    </div>
                  </div>
                );
              })}

              {searchResults.encounters.length > 0 ? (
                <div className="space-y-2">
                  <h2 className="text-sm font-bold text-slate-800">
                    Longitudinal Encounter Timeline
                  </h2>
                  {searchResults.encounters.map((enc, idx) => {
                    const vitals = pickRecord(enc, "vitals_json", "vitalsJson");
                    const rx = pickArray<Record<string, unknown>>(
                      enc,
                      "prescription_json",
                      "prescriptionJson"
                    );
                    const labs = pickArray<string>(
                      enc,
                      "lab_tests_json",
                      "labTestsJson"
                    );
                    return (
                      <div
                        key={pickString(enc, "id") || String(idx)}
                        className="rounded-xl border border-slate-200 bg-white p-3 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 font-semibold text-slate-800">
                          <span dir="auto">
                            Token #{pickNumber(enc, "token_number", "tokenNumber") ?? "—"} •{" "}
                            {pickString(enc, "chief_complaint", "chiefComplaint")}
                          </span>
                          <span className="text-slate-500">
                            {formatLocalTime(
                              pickString(enc, "created_at", "createdAt")
                            )}
                          </span>
                        </div>
                        <p className="mt-1 text-slate-600">
                          Vitals: {Object.keys(vitals).length ? JSON.stringify(vitals) : "—"}
                        </p>
                        {rx.length > 0 ? (
                          <p className="mt-0.5 text-slate-700">
                            Rx:{" "}
                            {rx
                              .map((r) => `${pickString(r, "brand")} (${pickString(r, "freq")})`)
                              .join(", ")}
                          </p>
                        ) : null}
                        {labs.length > 0 ? (
                          <p className="mt-0.5 text-teal-800">
                            Labs: {labs.join(", ")}
                          </p>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </NativeDialog>
    </header>
  );
}
