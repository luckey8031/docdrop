"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Copy,
  ExternalLink,
  Link2,
  PhoneCall,
  RefreshCw,
  Stethoscope,
  UserPlus,
  Users,
} from "lucide-react";
import { DEFAULT_CLINIC_ID, formatLocalTime } from "../hooks/useWisprOmniBar";

interface QueueRow {
  id: string;
  patient_id: string;
  token_number: number;
  department: string;
  channel: string;
  triage_priority: string;
  status: string;
  chief_complaint: string;
  intake_confirmed: boolean;
  created_at: string;
  full_name: string;
  phone: string;
  age: number;
  gender: string;
  preferred_lang: string;
}

interface CallbackJobRow {
  id: string;
  encounter_id: string;
  patient_id: string;
  patient_name: string;
  patient_phone: string;
  token_number: number;
  channel: "phone_call" | "whatsapp";
  scheduled_for: string;
  status: string;
  attempts: number;
  notes: string;
  updated_at: string;
}

const CLINICS = [
  { id: DEFAULT_CLINIC_ID, name: "CareClinic Polyclinic (Bengaluru)" },
  {
    id: "22222222-2222-4222-8222-222222222222",
    name: "City Pediatric & Family OPD",
  },
];

export function ReceptionPortal() {
  const [clinicId, setClinicId] = useState<string>(DEFAULT_CLINIC_ID);
  const [queue, setQueue] = useState<QueueRow[]>([]);
  const [callbackJobs, setCallbackJobs] = useState<CallbackJobRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Registration form
  const [fullName, setFullName] = useState("");
  const [age, setAge] = useState("34");
  const [gender, setGender] = useState("Male");
  const [phone, setPhone] = useState("");
  const [language, setLanguage] = useState("hi-IN");
  const [complaint, setComplaint] = useState("");
  const [regBusy, setRegBusy] = useState(false);
  const [regSuccess, setRegSuccess] = useState<string | null>(null);

  // Verified patient invite link state
  const [inviteLinks, setInviteLinks] = useState<Record<string, string>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const loadData = useCallback(
    async (targetClinic = clinicId) => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(
          `/api/reception/callback?clinicId=${encodeURIComponent(targetClinic)}`,
          { cache: "no-store" }
        );
        const data = await res.json();
        if (!res.ok || !data.ok) {
          throw new Error(data.error || "Failed to load reception desk data");
        }
        setQueue(data.queue || []);
        setCallbackJobs(data.callbackJobs || []);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load queue");
      } finally {
        setLoading(false);
      }
    },
    [clinicId]
  );

  useEffect(() => {
    void loadData(clinicId);
  }, [clinicId, loadData]);

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fullName.trim() || !complaint.trim()) {
      setError("Patient name and initial complaint are required.");
      return;
    }
    setRegBusy(true);
    setError(null);
    setRegSuccess(null);
    try {
      const cleanPhone = phone.replace(/\D/g, "").slice(-10) || "9876540000";
      const utterance = `${fullName.trim()}, ${age || "30"} ${gender.toLowerCase()}, phone ${cleanPhone}, complaint ${complaint.trim()}`;
      const res = await fetch("/api/reception", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clinicId,
          utterance,
          channel: "qr_web",
          language,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Registration failed");
      }
      setRegSuccess(
        `Registered ${data.patient?.full_name || fullName} with Token #${data.encounter?.token_number ?? "—"}. Generate their verified Patient Portal link below.`
      );
      setFullName("");
      setPhone("");
      setComplaint("");
      await loadData(clinicId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Registration failed");
    } finally {
      setRegBusy(false);
    }
  };

  const handleCreateInvite = async (row: QueueRow) => {
    setError(null);
    try {
      const res = await fetch("/api/reception/callback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create_invite",
          clinicId,
          patientId: row.patient_id,
          encounterId: row.id,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Could not create invite link");
      }
      const origin =
        typeof window !== "undefined" ? window.location.origin : "";
      setInviteLinks((prev) => ({
        ...prev,
        [row.id]: `${origin}${data.invitePath}`,
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Invite failed");
    }
  };

  const handleScheduleCallback = async (
    row: QueueRow,
    channel: "phone_call" | "whatsapp"
  ) => {
    setError(null);
    try {
      const res = await fetch("/api/reception/callback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "schedule_callback",
          clinicId,
          patientId: row.patient_id,
          encounterId: row.id,
          channel,
          notes:
            channel === "whatsapp"
              ? "WhatsApp verified intake invite queued (provider sandbox pending)"
              : "Patient callback scheduled by reception desk",
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Failed to schedule callback");
      }
      await loadData(clinicId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Schedule failed");
    }
  };

  const handleUpdateJobStatus = async (jobId: string, status: string) => {
    setError(null);
    try {
      const res = await fetch("/api/reception/callback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update_status",
          clinicId,
          jobId,
          status,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Status update failed");
      }
      await loadData(clinicId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Update failed");
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-300 bg-white shadow-sm">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-sky-700 text-white shadow-sm">
              <Users className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h1 className="text-xl font-extrabold tracking-tight text-slate-900">
                SwasthyaFlow — Reception Desk
              </h1>
              <p className="text-xs font-medium text-slate-600">
                Register Visits • Verified Patient Invite Links • Real Callback &amp; Handoff Queue
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5 rounded-xl border border-slate-300 bg-slate-50 px-2.5 py-1">
              <Building2 className="h-4 w-4 text-sky-700" aria-hidden="true" />
              <select
                aria-label="Active Clinic"
                value={clinicId}
                onChange={(e) => setClinicId(e.target.value)}
                className="min-h-[38px] bg-transparent text-xs font-bold text-slate-900 focus:outline-none"
              >
                {CLINICS.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            <nav className="flex flex-wrap items-center gap-1.5 text-xs font-bold">
              <Link
                href="/"
                className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-slate-700 hover:bg-slate-100"
              >
                Cockpit
              </Link>
              <Link
                href="/doctor"
                className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-slate-700 hover:bg-slate-100"
              >
                Doctor
              </Link>
              <Link
                href="/pharmacy"
                className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-slate-700 hover:bg-slate-100"
              >
                Pharmacy
              </Link>
              <Link
                href="/patient"
                className="rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 text-emerald-900 hover:bg-emerald-100"
              >
                Patient Portal
              </Link>
            </nav>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6">
        {error ? (
          <div
            role="alert"
            className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-xs font-bold text-red-900"
          >
            {error}
          </div>
        ) : null}

        {regSuccess ? (
          <div
            role="status"
            className="rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-xs font-bold text-emerald-900"
          >
            {regSuccess}
          </div>
        ) : null}

        {/* Register Patient Visit */}
        <section className="rounded-2xl border border-slate-300 bg-white p-5 shadow-sm">
          <h2 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
            <UserPlus className="h-5 w-5 text-sky-700" aria-hidden="true" />
            <span>Register Patient &amp; Assign Token</span>
          </h2>
          <p className="mt-0.5 text-xs text-slate-600">
            Creates an encounter in PostgreSQL without fabricating symptom confirmation. Send the verified invite link or schedule a callback for intake.
          </p>

          <form onSubmit={handleRegister} className="mt-4 grid gap-3 sm:grid-cols-6">
            <div className="sm:col-span-2">
              <label className="block text-xs font-bold text-slate-700">
                Patient Name *
              </label>
              <input
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="e.g. Anjali Kulkarni"
                className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700">
                Age *
              </label>
              <input
                type="number"
                min={0}
                max={120}
                required
                value={age}
                onChange={(e) => setAge(e.target.value)}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700">
                Gender
              </label>
              <select
                value={gender}
                onChange={(e) => setGender(e.target.value)}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-300 px-3 text-sm"
              >
                <option value="Female">Female</option>
                <option value="Male">Male</option>
                <option value="Other">Other</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700">
                Phone *
              </label>
              <input
                type="tel"
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="10-digit mobile"
                className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700">
                Language
              </label>
              <select
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-300 px-3 text-sm"
              >
                <option value="hi-IN">Hindi (hi-IN)</option>
                <option value="hinglish">Hinglish</option>
                <option value="en-IN">English (en-IN)</option>
                <option value="kn-IN">Kannada (kn-IN)</option>
                <option value="ta-IN">Tamil (ta-IN)</option>
              </select>
            </div>
            <div className="sm:col-span-4">
              <label className="block text-xs font-bold text-slate-700">
                Initial Reason for Visit *
              </label>
              <input
                type="text"
                required
                value={complaint}
                onChange={(e) => setComplaint(e.target.value)}
                placeholder="e.g. Ankle pain since yesterday / Follow-up for blood pressure"
                className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>
            <div className="flex items-end sm:col-span-2">
              <button
                type="submit"
                disabled={regBusy}
                className="min-h-[42px] w-full rounded-xl bg-sky-700 px-4 text-sm font-bold text-white hover:bg-sky-800 disabled:opacity-50"
              >
                {regBusy ? "Registering..." : "Register & Assign Token"}
              </button>
            </div>
          </form>
        </section>

        {/* Active Desk Queue with Scoped Invite Links */}
        <section className="rounded-2xl border border-slate-300 bg-white p-5 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-extrabold text-slate-900">
                Active Desk Queue ({queue.length})
              </h2>
              <p className="text-xs text-slate-600">
                Only desk-level queue details are shown here. Generate a short-lived verified link so the patient can complete intake privately.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void loadData(clinicId)}
              disabled={loading}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-300 bg-slate-50 px-3 text-xs font-bold text-slate-800 hover:bg-slate-100"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              <span>Refresh</span>
            </button>
          </div>

          <div className="mt-4 space-y-3">
            {queue.length === 0 ? (
              <p className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-center text-xs text-slate-500">
                No waiting patients in this clinic.
              </p>
            ) : (
              queue.map((row) => {
                const inviteUrl = inviteLinks[row.id];
                return (
                  <div
                    key={row.id}
                    className={`rounded-xl border p-4 ${
                      row.triage_priority === "red_flag"
                        ? "border-red-300 bg-red-50/60"
                        : "border-slate-200 bg-slate-50/70"
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded-lg bg-slate-900 px-2.5 py-0.5 text-xs font-extrabold text-white">
                            Token #{row.token_number}
                          </span>
                          <span className="text-sm font-extrabold text-slate-900">
                            {row.full_name}
                          </span>
                          <span className="text-xs text-slate-600">
                            {row.age}y {row.gender} • {row.phone} • {row.preferred_lang}
                          </span>
                          {row.triage_priority === "red_flag" ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-red-600 px-2 py-0.5 text-[11px] font-extrabold text-white">
                              <AlertTriangle className="h-3 w-3" />
                              URGENT
                            </span>
                          ) : null}
                        </div>
                        <p className="mt-1 text-xs text-slate-700">
                          <strong>Desk Note:</strong> {row.chief_complaint}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void handleCreateInvite(row)}
                          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-700 px-3 text-xs font-bold text-white hover:bg-emerald-800"
                        >
                          <Link2 className="h-3.5 w-3.5" />
                          <span>Verified Patient Link</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleScheduleCallback(row, "phone_call")}
                          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-sky-700 bg-sky-50 px-3 text-xs font-bold text-sky-900 hover:bg-sky-100"
                        >
                          <PhoneCall className="h-3.5 w-3.5" />
                          <span>Schedule Call</span>
                        </button>
                        <Link
                          href="/doctor"
                          className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 hover:bg-slate-100"
                        >
                          <Stethoscope className="h-3.5 w-3.5 text-teal-700" />
                          <span>Doctor View</span>
                        </Link>
                      </div>
                    </div>

                    {inviteUrl ? (
                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs">
                        <div className="truncate font-mono text-emerald-950">
                          {inviteUrl}
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              void navigator.clipboard?.writeText(inviteUrl);
                              setCopiedId(row.id);
                              setTimeout(() => setCopiedId(null), 2000);
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-emerald-400 bg-white px-2.5 py-1 font-bold text-emerald-900"
                          >
                            <Copy className="h-3 w-3" />
                            <span>{copiedId === row.id ? "Copied" : "Copy"}</span>
                          </button>
                          <a
                            href={inviteUrl}
                            className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-2.5 py-1 font-bold text-white"
                          >
                            <span>Open as Patient</span>
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        </div>
                      </div>
                    ) : null}
                  </div>
                );
              })
            )}
          </div>
        </section>

        {/* Real Callback Lifecycle Tracker */}
        <section className="rounded-2xl border border-slate-300 bg-white p-5 shadow-sm">
          <h2 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
            <PhoneCall className="h-5 w-5 text-sky-700" aria-hidden="true" />
            <span>Callback &amp; WhatsApp Delivery Queue ({callbackJobs.length})</span>
          </h2>
          <p className="mt-0.5 text-xs text-slate-600">
            Tracks real lifecycle states (scheduled → dialing → answered → partial / handed off / completed / declined / cancelled). Completing a call never fabricates symptom confirmation.
          </p>

          <div className="mt-4 space-y-2.5">
            {callbackJobs.length === 0 ? (
              <p className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-center text-xs text-slate-500">
                No callbacks scheduled yet. Use &ldquo;Schedule Call&rdquo; on any queue patient above.
              </p>
            ) : (
              callbackJobs.map((job) => (
                <div
                  key={job.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs"
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-extrabold text-slate-900">
                        {job.patient_name} (Token #{job.token_number})
                      </span>
                      <span className="rounded-full bg-slate-200 px-2 py-0.5 font-bold uppercase text-slate-700">
                        {job.channel}
                      </span>
                      <span
                        className={`rounded-full px-2.5 py-0.5 font-extrabold uppercase ${
                          job.status === "completed"
                            ? "bg-emerald-100 text-emerald-900"
                            : job.status === "handed_off" || job.status === "partial"
                            ? "bg-amber-100 text-amber-950"
                            : job.status === "declined" || job.status === "cancelled"
                            ? "bg-red-100 text-red-900"
                            : "bg-sky-100 text-sky-900"
                        }`}
                      >
                        {job.status}
                      </span>
                      <span className="text-slate-500">
                        Attempts: {job.attempts} • Updated {formatLocalTime(job.updated_at)}
                      </span>
                    </div>
                    {job.notes ? (
                      <p className="mt-1 text-slate-600">{job.notes}</p>
                    ) : null}
                  </div>

                  {job.status !== "completed" && job.status !== "cancelled" ? (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleUpdateJobStatus(job.id, "dialing")}
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-bold text-slate-700 hover:bg-slate-100"
                      >
                        Dial
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleUpdateJobStatus(job.id, "handed_off")}
                        className="rounded-lg border border-amber-400 bg-amber-50 px-2.5 py-1.5 font-bold text-amber-950 hover:bg-amber-100"
                      >
                        Needs Staff Call
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleUpdateJobStatus(job.id, "declined")}
                        className="rounded-lg border border-red-300 bg-red-50 px-2.5 py-1.5 font-bold text-red-900 hover:bg-red-100"
                      >
                        Declined
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleUpdateJobStatus(job.id, "completed")}
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-2.5 py-1.5 font-bold text-white hover:bg-emerald-800"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>Done</span>
                      </button>
                    </div>
                  ) : null}
                </div>
              ))
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
