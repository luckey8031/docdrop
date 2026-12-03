"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  BellRing,
  CalendarPlus,
  CheckCircle2,
  MessageCircle,
  PhoneCall,
  Play,
  Plus,
  Trash2,
  UserX,
} from "lucide-react";
import { PortalShell } from "@/components/PortalShell";
import { Breadcrumbs } from "@/components/Breadcrumbs";
import { GeminiLiveCallModal } from "@/components/GeminiLiveCallModal";
import type {
  ClinicDoctorConfig,
  QueueTokenRecord,
  WhatsAppAutomationLog,
} from "@/lib/clinicStore";

interface AdminQueueResponse {
  ok: boolean;
  now_serving: QueueTokenRecord | null;
  stats: {
    total_today: number;
    waiting: number;
    completed: number;
    no_shows: number;
  };
  tokens: QueueTokenRecord[];
  doctors: ClinicDoctorConfig[];
  whatsapp_logs: WhatsAppAutomationLog[];
}

export default function ClinicAdminPanelPage() {
  const [data, setData] = useState<AdminQueueResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  // Walk-in token form
  const [walkName, setWalkName] = useState("");
  const [walkPhone, setWalkPhone] = useState("");
  const [walkDoctor, setWalkDoctor] = useState("Dr. Meera Kulkarni");

  // Doctor config form
  const [docName, setDocName] = useState("");
  const [docSpec, setDocSpec] = useState("General Medicine");
  const [docFee, setDocFee] = useState("500");
  const [docTimings, setDocTimings] = useState("10:00 AM - 7:00 PM");
  const [docLimit, setDocLimit] = useState("40");

  // Follow-up date per token
  const [followUpDrafts, setFollowUpDrafts] = useState<Record<string, string>>({});
  const [activeCallToken, setActiveCallToken] = useState<QueueTokenRecord | null>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/queue/live", { cache: "no-store" });
    const json = (await res.json()) as AdminQueueResponse;
    if (json.ok) setData(json);
  }, []);

  useEffect(() => {
    void load();
    const id = setInterval(() => void load(), 6000);
    return () => clearInterval(id);
  }, [load]);

  const callAction = async (payload: Record<string, unknown>, successMsg: string) => {
    setBusy(true);
    setToast(null);
    try {
      const res = await fetch("/api/queue/live", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setToast(json.error || "Action failed.");
        return;
      }
      setToast(successMsg);
      await load();
    } finally {
      setBusy(false);
    }
  };

  return (
    <PortalShell
      roleLabel="Clinic Admin"
      backHref="/"
      backLabel="Home"
      bottomAction={
        <Link
          href="/queue"
          className="sf-btn-primary inline-flex min-h-[48px] items-center px-7 text-sm font-medium"
        >
          Open Public Live Queue →
        </Link>
      }
    >
      <Breadcrumbs
        items={[
          { label: "Home", href: "/" },
          { label: "Clinic Admin Panel", href: "/admin" },
        ]}
      />

      {toast ? (
        <div className="mb-4 rounded-xl border border-[#4E7D3A]/40 bg-[#E8F4E2] px-4 py-3 text-xs font-medium text-[#1D4225]">
          {toast}
        </div>
      ) : null}

      <div className="space-y-6">
        {/* Daily Report KPIs */}
        <div className="grid gap-3 sm:grid-cols-4">
          <div className="sf-card-strong p-4">
            <p className="text-[11px] uppercase tracking-[0.12em] text-[#5A6B4F]">
              Total Today
            </p>
            <p className="mt-1 font-mono text-3xl font-semibold text-[#243415]">
              {data?.stats.total_today ?? 0}
            </p>
          </div>
          <div className="sf-card-strong p-4">
            <p className="text-[11px] uppercase tracking-[0.12em] text-[#5A6B4F]">
              Waiting
            </p>
            <p className="mt-1 font-mono text-3xl font-semibold text-[#243415]">
              {data?.stats.waiting ?? 0}
            </p>
          </div>
          <div className="sf-card-strong p-4">
            <p className="text-[11px] uppercase tracking-[0.12em] text-[#5A6B4F]">
              Completed
            </p>
            <p className="mt-1 font-mono text-3xl font-semibold text-[#1D4225]">
              {data?.stats.completed ?? 0}
            </p>
          </div>
          <div className="sf-card-strong p-4">
            <p className="text-[11px] uppercase tracking-[0.12em] text-[#5A6B4F]">
              No-Shows
            </p>
            <p className="mt-1 font-mono text-3xl font-semibold text-[#9E2A2B]">
              {data?.stats.no_shows ?? 0}
            </p>
          </div>
        </div>

        {/* Live Queue Controller */}
        <div className="sf-card-strong p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#5A6B4F]">
                Live Queue Control
              </p>
              <h1 className="text-xl font-light">
                Now Serving:{" "}
                <strong className="font-mono font-semibold text-[#243B27]">
                  {data?.now_serving
                    ? `#${data.now_serving.token_number} (${data.now_serving.patient_name})`
                    : "None"}
                </strong>
              </h1>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void callAction(
                  { action: "next" },
                  "Advanced queue to next token & triggered 'Your turn is near' alerts (<= 3 tokens away)."
                )
              }
              className="sf-btn-primary inline-flex min-h-[44px] items-center gap-2 px-5 text-xs font-medium disabled:opacity-40"
            >
              <Play className="h-3.5 w-3.5" />
              <span>Call Next Token</span>
            </button>
          </div>

          {/* Add Walk-In Token */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!walkName.trim() || !walkPhone.trim()) return;
              void callAction(
                {
                  action: "issue",
                  patient_name: walkName.trim(),
                  phone: walkPhone.trim(),
                  doctor_name: walkDoctor.trim() || "Duty Doctor",
                  source: "walk_in",
                },
                `Issued walk-in token for ${walkName.trim()} + queued WhatsApp confirmation.`
              );
              setWalkName("");
              setWalkPhone("");
            }}
            className="grid gap-2.5 sm:grid-cols-4 pt-2"
          >
            <input
              type="text"
              placeholder="Walk-in patient full name"
              value={walkName}
              onChange={(e) => setWalkName(e.target.value)}
              className="sf-input min-h-[42px] px-3 text-xs"
            />
            <input
              type="tel"
              placeholder="10-digit WhatsApp mobile"
              value={walkPhone}
              onChange={(e) => setWalkPhone(e.target.value)}
              className="sf-input min-h-[42px] px-3 text-xs"
            />
            <input
              type="text"
              placeholder="Doctor name"
              value={walkDoctor}
              onChange={(e) => setWalkDoctor(e.target.value)}
              className="sf-input min-h-[42px] px-3 text-xs"
            />
            <button
              type="submit"
              disabled={busy || !walkName.trim() || !walkPhone.trim()}
              className="sf-btn-secondary inline-flex min-h-[42px] items-center justify-center gap-1.5 px-4 text-xs font-medium disabled:opacity-40"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add Walk-In Token</span>
            </button>
          </form>

          {/* Token List */}
          <div className="space-y-2 pt-2">
            {(data?.tokens || []).length === 0 ? (
              <p className="text-xs text-[#5A6B4F]">
                No tokens issued yet today. Issue a walk-in token above or book online at{" "}
                <Link href="/pre-book" className="underline">
                  /pre-book
                </Link>
                .
              </p>
            ) : (
              (data?.tokens || []).map((t) => (
                <div
                  key={t.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#243415]/12 bg-[#FEFBF0]/80 p-3.5 text-xs"
                >
                  <div>
                    <p className="font-medium text-[#243415]">
                      <span className="font-mono font-bold">#{t.token_number}</span> ·{" "}
                      {t.patient_name}{" "}
                      <span className="text-[#5A6B4F]">({t.phone})</span>
                    </p>
                    <p className="text-[11px] text-[#5A6B4F]">
                      {t.doctor_name} • {t.source === "online" ? "Online" : "Walk-In"} •{" "}
                      <strong className="uppercase">{t.status}</strong>
                      {t.turn_near_alert_sent ? " • Turn-Near Alert Sent" : ""}
                      {t.follow_up_date ? ` • Follow-up: ${t.follow_up_date}` : ""}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setActiveCallToken(t)}
                      className="inline-flex items-center gap-1 rounded-lg bg-[#243B27] px-2.5 py-1.5 text-[11px] font-medium text-[#F7F4E8]"
                    >
                      <PhoneCall className="h-3 w-3" />
                      <span>AI Call</span>
                    </button>
                    {t.status !== "completed" ? (
                      <button
                        type="button"
                        onClick={() =>
                          void callAction(
                            { action: "status", id: t.id, status: "completed" },
                            `Marked Token #${t.token_number} completed.`
                          )
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-[#4E7D3A]/40 bg-[#E8F4E2] px-2.5 py-1.5 text-[11px] font-medium text-[#1D4225]"
                      >
                        <CheckCircle2 className="h-3 w-3" />
                        <span>Done</span>
                      </button>
                    ) : null}
                    {t.status === "waiting" ? (
                      <button
                        type="button"
                        onClick={() =>
                          void callAction(
                            { action: "status", id: t.id, status: "no_show" },
                            `Marked Token #${t.token_number} as No-Show.`
                          )
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-[#9E2A2B]/30 bg-[#FDECEA] px-2.5 py-1.5 text-[11px] font-medium text-[#8E2424]"
                      >
                        <UserX className="h-3 w-3" />
                        <span>No-Show</span>
                      </button>
                    ) : null}

                    <input
                      type="date"
                      value={followUpDrafts[t.id] ?? t.follow_up_date ?? ""}
                      onChange={(e) =>
                        setFollowUpDrafts((prev) => ({
                          ...prev,
                          [t.id]: e.target.value,
                        }))
                      }
                      className="rounded-lg border border-[#243415]/20 bg-white px-2 py-1 text-[11px]"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const dt = followUpDrafts[t.id];
                        if (!dt) return;
                        void callAction(
                          { action: "status", id: t.id, follow_up_date: dt },
                          `Scheduled follow-up (${dt}) & queued Day-1 WhatsApp reminder for ${t.patient_name}.`
                        );
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#243415]/20 bg-white px-2.5 py-1.5 text-[11px] font-medium text-[#243415]"
                    >
                      <CalendarPlus className="h-3 w-3" />
                      <span>Set Follow-Up</span>
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Doctors, Fees, Timings & Daily Token Limits */}
        <div className="sf-card-strong p-6 space-y-4">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#5A6B4F]">
            Doctors, Fees, Timings &amp; Leave Days
          </p>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!docName.trim()) return;
              void callAction(
                {
                  action: "upsert_doctor",
                  name: docName.trim(),
                  specialty: docSpec.trim(),
                  fee_inr: Number(docFee) || 500,
                  timings: docTimings.trim(),
                  daily_token_limit: Number(docLimit) || 40,
                  on_leave: false,
                },
                `Saved doctor profile: ${docName.trim()}.`
              );
              setDocName("");
            }}
            className="grid gap-2.5 sm:grid-cols-6"
          >
            <input
              type="text"
              placeholder="Doctor name *"
              value={docName}
              onChange={(e) => setDocName(e.target.value)}
              className="sf-input min-h-[40px] px-3 text-xs sm:col-span-2"
            />
            <input
              type="text"
              placeholder="Specialty"
              value={docSpec}
              onChange={(e) => setDocSpec(e.target.value)}
              className="sf-input min-h-[40px] px-3 text-xs"
            />
            <input
              type="number"
              placeholder="Fee (₹)"
              value={docFee}
              onChange={(e) => setDocFee(e.target.value)}
              className="sf-input min-h-[40px] px-3 text-xs"
            />
            <input
              type="text"
              placeholder="OPD Timings"
              value={docTimings}
              onChange={(e) => setDocTimings(e.target.value)}
              className="sf-input min-h-[40px] px-3 text-xs"
            />
            <button
              type="submit"
              disabled={busy || !docName.trim()}
              className="sf-btn-primary min-h-[40px] px-4 text-xs font-medium disabled:opacity-40"
            >
              Add Doctor
            </button>
          </form>

          <div className="space-y-2">
            {(data?.doctors || []).map((d) => (
              <div
                key={d.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#243415]/12 bg-[#FEFBF0]/80 p-3 text-xs"
              >
                <div>
                  <p className="font-medium text-[#243415]">
                    {d.name} <span className="text-[#5A6B4F]">· {d.specialty}</span>
                  </p>
                  <p className="text-[11px] text-[#5A6B4F]">
                    Fee: ₹{d.fee_inr} • {d.timings} • Daily Limit: {d.daily_token_limit} tokens
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      void callAction(
                        {
                          action: "upsert_doctor",
                          ...d,
                          on_leave: !d.on_leave,
                        },
                        `${d.name} marked ${!d.on_leave ? "On Leave" : "Available"}.`
                      )
                    }
                    className={`rounded-full px-3 py-1 text-[11px] font-medium ${
                      d.on_leave
                        ? "bg-[#FDECEA] text-[#8E2424]"
                        : "bg-[#E8F4E2] text-[#1D4225]"
                    }`}
                  >
                    {d.on_leave ? "On Leave" : "Available"}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void callAction(
                        { action: "delete_doctor", id: d.id },
                        `Removed ${d.name}.`
                      )
                    }
                    className="rounded-lg p-1.5 text-[#9E2A2B] hover:bg-[#FDECEA]"
                    aria-label={`Remove ${d.name}`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Automated WhatsApp Alerts & Reminders Log */}
        <div className="sf-card-strong p-6 space-y-3">
          <div className="flex items-center gap-2">
            <BellRing className="h-4 w-4 text-[#243B27]" />
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#5A6B4F]">
              WhatsApp Automation Log (Confirmations, Turn-Near Alerts &amp; Follow-Ups)
            </p>
          </div>
          {(data?.whatsapp_logs || []).length === 0 ? (
            <p className="text-xs text-[#5A6B4F]">
              WhatsApp confirmations, &ldquo;Your turn is near&rdquo; alerts, and follow-up reminders will appear here as tokens move.
            </p>
          ) : (
            <div className="space-y-2">
              {(data?.whatsapp_logs || []).slice(0, 10).map((log) => (
                <div
                  key={log.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#243415]/12 bg-white p-3 text-xs"
                >
                  <div className="max-w-2xl">
                    <p className="font-medium text-[#243415]">
                      {log.event_type.replace(/_/g, " ").toUpperCase()} · {log.patient_name} ({log.phone})
                    </p>
                    <p className="mt-0.5 text-[11px] text-[#5A6B4F]">{log.message}</p>
                  </div>
                  <a
                    href={log.wa_me_url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-full border border-[#4E7D3A]/40 bg-[#E8F4E2] px-3 py-1.5 text-[11px] font-medium text-[#1D4225]"
                  >
                    <MessageCircle className="h-3.5 w-3.5" />
                    <span>Send via WhatsApp</span>
                  </a>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <GeminiLiveCallModal
        open={Boolean(activeCallToken)}
        onClose={() => setActiveCallToken(null)}
        mode="standalone"
        doctorName={activeCallToken?.doctor_name || null}
        customContext={
          activeCallToken
            ? `Outbound AI voice intake call from Clinic Admin Panel for Patient ${activeCallToken.patient_name} (Token #${activeCallToken.token_number}, Phone: ${activeCallToken.phone}, Doctor: ${activeCallToken.doctor_name}, Notes: ${activeCallToken.notes || "none"}). Greet by name and conduct disease-adaptive symptom intake.`
            : undefined
        }
        onComplete={() => {
          setActiveCallToken(null);
          void load();
        }}
      />
    </PortalShell>
  );
}
