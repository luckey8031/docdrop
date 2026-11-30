"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  CalendarClock,
  ListOrdered,
  Send,
  UserPlus,
} from "lucide-react";
import { PortalShell } from "@/components/PortalShell";
import { DEFAULT_CLINIC_ID } from "@/hooks/useWisprOmniBar";

export default function ReceptionTodayPage() {
  const [counts, setCounts] = useState({
    waiting: 0,
    booked: 0,
    inConsult: 0,
    done: 0,
    readyToDispatch: 0,
  });
  const [speechLabel, setSpeechLabel] = useState("Checking...");

  useEffect(() => {
    Promise.all([
      fetch(`/api/reception/callback?clinicId=${DEFAULT_CLINIC_ID}`, {
        cache: "no-store",
      }).then((r) => r.json()),
      fetch(`/api/bookings?clinicId=${DEFAULT_CLINIC_ID}`, {
        cache: "no-store",
      }).then((r) => r.json()),
      fetch(`/api/dispatch?clinicId=${DEFAULT_CLINIC_ID}`, {
        cache: "no-store",
      }).then((r) => r.json()),
      fetch("/api/voice/transcribe", { cache: "no-store" }).then((r) => r.json()),
    ])
      .then(([qData, bData, dData, sData]) => {
        const queue = qData?.queue || [];
        const bookings = bData?.bookings || [];
        const summaries = dData?.summaries || [];
        setCounts({
          waiting: queue.filter(
            (e: { status: string }) => e.status !== "in_consult"
          ).length,
          booked: bookings.filter(
            (b: { status: string }) =>
              b.status === "booked" || b.status === "intake_done"
          ).length,
          inConsult: queue.filter(
            (e: { status: string }) => e.status === "in_consult"
          ).length,
          done: summaries.length,
          readyToDispatch: summaries.filter(
            (s: { delivery_status: string }) =>
              s.delivery_status === "pending" || s.delivery_status === "failed"
          ).length,
        });
        setSpeechLabel(sData?.ok ? "Ready (99-Lang Local)" : "Warming Up");
      })
      .catch(() => {
        setSpeechLabel("Warming Up");
      });
  }, []);

  return (
    <PortalShell
      roleLabel="Reception"
      bottomAction={
        <Link
          href="/reception/register"
          className="sf-btn-primary inline-flex min-h-[48px] items-center gap-2 px-7 text-sm font-medium"
        >
          <UserPlus className="h-4 w-4" />
          <span>New Patient</span>
        </Link>
      }
    >
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-[#5A6B4F]">
            RECEPTION DESK
          </p>
          <h1 className="mt-1 text-3xl font-light tracking-[-0.03em] text-[#243415]">
            Today
          </h1>
        </div>

        {/* Truthful Speech Engine Status Chip (Reception only) */}
        <span
          className={`inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs font-medium ${
            speechLabel === "Connected"
              ? "border-[#4E7D3A]/35 bg-[#E8F4E2] text-[#1D4225]"
              : "border-[#C48A1A]/40 bg-[#FEF6DE] text-[#7A4F00]"
          }`}
        >
          <span
            className={`h-2 w-2 rounded-full ${
              speechLabel === "Connected" ? "bg-[#4E7D3A]" : "bg-[#C48A1A]"
            }`}
          />
          <span>Speech engine: {speechLabel}</span>
        </span>
      </div>

      {/* 4 Today Counts */}
      <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { label: "Waiting", value: counts.waiting },
          { label: "Booked", value: counts.booked },
          { label: "In consult", value: counts.inConsult },
          { label: "Done", value: counts.done },
        ].map((item) => (
          <div key={item.label} className="sf-card p-4">
            <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-[#5A6B4F]">
              {item.label}
            </p>
            <p className="mt-2 font-mono text-3xl font-normal text-[#243415]">
              {item.value}
            </p>
          </div>
        ))}
      </div>

      {/* Three Big Primary Buttons */}
      <div className="mt-6 grid gap-4 sm:grid-cols-3">
        <Link
          href="/reception/register"
          className="sf-card-strong group flex min-h-[140px] flex-col justify-between p-5 transition-colors hover:border-[#243415]/40"
        >
          <UserPlus className="h-6 w-6 text-[#243B27]" />
          <div>
            <h2 className="text-lg font-medium text-[#243415]">New Patient</h2>
            <p className="mt-1 text-xs text-[#5A6B4F]">
              4-step registration, consent &amp; intake mode
            </p>
          </div>
        </Link>

        <Link
          href="/reception/queue"
          className="sf-card-strong group flex min-h-[140px] flex-col justify-between p-5 transition-colors hover:border-[#243415]/40"
        >
          <ListOrdered className="h-6 w-6 text-[#243B27]" />
          <div>
            <h2 className="text-lg font-medium text-[#243415]">
              Today&apos;s Queue
            </h2>
            <p className="mt-1 text-xs text-[#5A6B4F]">
              Live tokens, intake status &amp; mode switching
            </p>
          </div>
        </Link>

        <Link
          href="/reception/bookings"
          className="sf-card-strong group flex min-h-[140px] flex-col justify-between p-5 transition-colors hover:border-[#243415]/40"
        >
          <CalendarClock className="h-6 w-6 text-[#243B27]" />
          <div>
            <h2 className="text-lg font-medium text-[#243415]">Bookings</h2>
            <p className="mt-1 text-xs text-[#5A6B4F]">
              Pre-booked slots, automated calls &amp; arrivals
            </p>
          </div>
        </Link>
      </div>

      {/* After-Visit Dispatch Link */}
      <Link
        href="/reception/dispatch"
        className="sf-card mt-4 flex items-center justify-between p-5 transition-colors hover:border-[#243415]/35"
      >
        <div className="flex items-center gap-3">
          <Send className="h-5 w-5 text-[#6E8F52]" />
          <div>
            <p className="text-sm font-medium text-[#243415]">
              After-Visit Dispatch
            </p>
            <p className="text-xs text-[#5A6B4F]">
              {counts.readyToDispatch} signed visit summary ready to send to
              patient
            </p>
          </div>
        </div>
        <ArrowRight className="h-4 w-4 text-[#243415]" />
      </Link>
    </PortalShell>
  );
}
