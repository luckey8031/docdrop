"use client";

import React, { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { BellRing, Clock, Mic, RefreshCw, Users } from "lucide-react";
import { PortalShell } from "@/components/PortalShell";
import { Breadcrumbs } from "@/components/Breadcrumbs";

interface QueuePayload {
  ok: boolean;
  now_serving: {
    token_number: number;
    patient_name: string;
    doctor_name: string;
  } | null;
  stats: {
    total_today: number;
    waiting: number;
    completed: number;
    no_shows: number;
  };
  your_token: {
    token_number: number;
    patient_name: string;
    doctor_name: string;
    status: string;
    ahead: number;
    estimated_wait_min: number;
    is_near: boolean;
    follow_up_date: string | null;
  } | null;
}

function LiveQueueTrackerInner() {
  const searchParams = useSearchParams();
  const initialToken = searchParams.get("token") || "";
  const [tokenInput, setTokenInput] = useState(initialToken);
  const [activeToken, setActiveToken] = useState(initialToken);
  const [data, setData] = useState<QueuePayload | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (tok: string) => {
    try {
      const q = tok.trim() ? `?token=${encodeURIComponent(tok.trim())}` : "";
      const res = await fetch(`/api/queue/live${q}`, { cache: "no-store" });
      const json = (await res.json()) as QueuePayload;
      if (json.ok) setData(json);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(activeToken);
    const id = setInterval(() => void load(activeToken), 5000);
    return () => clearInterval(id);
  }, [activeToken, load]);

  const yt = data?.your_token ?? null;

  return (
    <PortalShell
      roleLabel="Live Queue"
      backHref="/"
      backLabel="Home"
      bottomAction={
        <Link
          href="/pre-book"
          className="sf-btn-primary inline-flex min-h-[48px] items-center px-7 text-sm font-medium"
        >
          Book Online Token →
        </Link>
      }
    >
      <Breadcrumbs
        items={[
          { label: "Home", href: "/" },
          { label: "Live Queue Tracker", href: "/queue" },
        ]}
      />

      <div className="space-y-5">
        <div className="sf-card-strong p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#5A6B4F]">
                Live Clinic Queue Status
              </p>
              <h1 className="text-2xl font-light tracking-[-0.02em]">
                Leave home at the right time
              </h1>
            </div>
            <button
              type="button"
              onClick={() => void load(activeToken)}
              className="sf-btn-secondary inline-flex min-h-[40px] items-center gap-2 px-4 text-xs"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Refresh</span>
            </button>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-2xl border border-[#243B27]/20 bg-[#243B27] p-5 text-[#F7F4E8]">
              <p className="text-[11px] uppercase tracking-[0.14em] text-[#C2D0B1]">
                Now Serving
              </p>
              <p className="mt-1 font-mono text-4xl font-semibold">
                {data?.now_serving ? `#${data.now_serving.token_number}` : "—"}
              </p>
              <p className="mt-1 text-xs text-[#C2D0B1]">
                {data?.now_serving?.doctor_name || "Waiting for clinic to call next"}
              </p>
            </div>

            <div className="rounded-2xl border border-[#243415]/14 bg-[#FEFBF0]/80 p-5">
              <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-[0.14em] text-[#5A6B4F]">
                <Users className="h-3.5 w-3.5" />
                <span>Waiting Ahead</span>
              </div>
              <p className="mt-1 font-mono text-4xl font-semibold text-[#243415]">
                {loading ? "…" : data?.stats.waiting ?? 0}
              </p>
              <p className="mt-1 text-xs text-[#5A6B4F]">
                {data?.stats.completed ?? 0} consultations completed today
              </p>
            </div>

            <div className="rounded-2xl border border-[#243415]/14 bg-[#FEFBF0]/80 p-5">
              <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-[0.14em] text-[#5A6B4F]">
                <Clock className="h-3.5 w-3.5" />
                <span>Est. Wait / Token</span>
              </div>
              <p className="mt-1 font-mono text-4xl font-semibold text-[#243415]">
                ~5 min
              </p>
              <p className="mt-1 text-xs text-[#5A6B4F]">
                Auto-refreshes every 5 seconds
              </p>
            </div>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              setActiveToken(tokenInput.trim());
            }}
            className="flex flex-wrap gap-2 pt-2"
          >
            <input
              type="number"
              min={1}
              placeholder="Enter your Token # (e.g. 4)"
              value={tokenInput}
              onChange={(e) => setTokenInput(e.target.value)}
              className="sf-input min-h-[44px] flex-1 px-3.5 text-sm"
            />
            <button
              type="submit"
              className="sf-btn-primary min-h-[44px] px-5 text-xs font-medium"
            >
              Track My Token
            </button>
          </form>
        </div>

        {yt ? (
          <div
            className={`rounded-2xl border p-6 space-y-3 ${
              yt.is_near || yt.status === "serving"
                ? "border-[#9E2A2B]/40 bg-[#FDECEA]"
                : "border-[#243415]/15 bg-[#FBF9EE]"
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {yt.is_near || yt.status === "serving" ? (
                  <BellRing className="h-5 w-5 text-[#9E2A2B]" />
                ) : null}
                <h2 className="text-lg font-medium text-[#243415]">
                  Token #{yt.token_number} — {yt.patient_name}
                </h2>
              </div>
              <span className="rounded-full bg-[#243B27] px-3 py-1 font-mono text-xs text-[#F7F4E8] uppercase">
                {yt.status}
              </span>
            </div>

            {yt.status === "serving" ? (
              <p className="text-sm font-semibold text-[#8E2424]">
                It is your turn now! Please step into {yt.doctor_name}&apos;s cabin.
              </p>
            ) : yt.is_near ? (
              <p className="text-sm font-semibold text-[#8E2424]">
                Your turn is near — only {yt.ahead} token{yt.ahead === 1 ? "" : "s"} ahead (~{yt.estimated_wait_min} min). Please reach the clinic now!
              </p>
            ) : yt.status === "waiting" ? (
              <p className="text-sm text-[#5A6B4F]">
                {yt.ahead} token{yt.ahead === 1 ? "" : "s"} ahead of you (~{yt.estimated_wait_min} min wait) with {yt.doctor_name}. We&apos;ll alert you when 3 or fewer tokens remain.
              </p>
            ) : (
              <p className="text-sm text-[#5A6B4F]">
                Visit status: {yt.status}.
                {yt.follow_up_date ? ` Next follow-up: ${yt.follow_up_date}.` : ""}
              </p>
            )}

            <div className="pt-2">
              <Link
                href="/call"
                className="sf-btn-secondary inline-flex min-h-[42px] items-center gap-2 px-4 text-xs font-medium"
              >
                <Mic className="h-3.5 w-3.5" />
                <span>Complete 2-Min Voice Symptom Check While Waiting</span>
              </Link>
            </div>
          </div>
        ) : null}
      </div>
    </PortalShell>
  );
}

export default function LiveQueuePage() {
  return (
    <Suspense fallback={<div className="p-8 text-sm text-[#5A6B4F]">Loading live queue...</div>}>
      <LiveQueueTrackerInner />
    </Suspense>
  );
}
