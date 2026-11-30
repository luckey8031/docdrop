"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, CheckCircle2, Globe, Pill, RefreshCw } from "lucide-react";
import { PortalShell } from "@/components/PortalShell";
import { LocalVoiceDictation } from "@/components/LocalVoiceDictation";
import { DEFAULT_CLINIC_ID } from "@/hooks/useWisprOmniBar";
import type { PharmacyOrderRecord } from "@/lib/clinicStore";

interface RxVersionCard {
  id: string;
  token_number: number;
  patient_name: string;
  version_number: number;
  status: string;
}

interface RxLineMinimal {
  rx_version_id: string;
  status: string;
}

export default function PharmacyToFillPage() {
  const [versions, setVersions] = useState<RxVersionCard[]>([]);
  const [lines, setLines] = useState<RxLineMinimal[]>([]);
  const [orders, setOrders] = useState<PharmacyOrderRecord[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [loading, setLoading] = useState(true);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [inboxRes, ordersRes] = await Promise.all([
        fetch(`/api/pharmacy/inbox?clinicId=${DEFAULT_CLINIC_ID}`, {
          cache: "no-store",
        }),
        fetch("/api/pharmacy/orders", { cache: "no-store" }),
      ]);
      const inbox = await inboxRes.json();
      const ord = await ordersRes.json();
      if (inboxRes.ok && inbox.ok) {
        setVersions(
          (inbox.rxVersions || []).filter((v: RxVersionCard) => v.status === "signed")
        );
        setLines(inbox.rxLines || []);
      }
      if (ordersRes.ok && ord.ok) {
        setOrders(ord.orders || []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleMarkOrderStatus = async (
    order: PharmacyOrderRecord,
    status: "dispensed" | "partial"
  ) => {
    const res = await fetch(`/api/pharmacy/orders/${encodeURIComponent(order.id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    });
    if (res.ok) {
      setOrders((prev) =>
        prev.map((o) => (o.id === order.id ? { ...o, status } : o))
      );
    }
  };

  const q = searchQuery.trim().toLowerCase();
  const filteredOrders = q
    ? orders.filter(
        (o) =>
          o.patient_name.toLowerCase().includes(q) ||
          o.medications.some((m) => m.toLowerCase().includes(q))
      )
    : orders;

  const navSteps = [
    { label: "To fill", active: true, href: "/pharmacy" },
    { label: "Stock", href: "/pharmacy/stock" },
    { label: "History", href: "/pharmacy/history" },
  ];

  return (
    <PortalShell roleLabel="Pharmacy" steps={navSteps}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-light tracking-[-0.03em]">Pharmacy Queue</h1>
        <button
          type="button"
          onClick={() => void loadAll()}
          className="sf-btn-secondary inline-flex min-h-[38px] items-center gap-1.5 px-3.5 text-xs font-medium"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          <span>Sync</span>
        </button>
      </div>

      {/* 99-Language Auto-Detect Voice Search & Dispensing Bar */}
      <div className="sf-card-strong mt-4 p-4 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label
            htmlFor="pharmacy-voice-search"
            className="text-[11px] font-medium uppercase tracking-[0.14em] text-[#5A6B4F]"
          >
            Voice Search Prescriptions &amp; Medicines (99-Lang Auto-Detect)
          </label>
          <LocalVoiceDictation
            compact
            onTranscript={(res) => setSearchQuery(res.clean_text)}
          />
        </div>
        <input
          id="pharmacy-voice-search"
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Speak or type patient name or medicine (e.g. Dolo 650, Rahul)..."
          className="sf-input min-h-[42px] w-full px-3.5 text-sm"
        />
      </div>

      {/* Doctor-Dispatched Voice Orders */}
      <section className="mt-6 space-y-3">
        <h2 className="text-xs font-semibold uppercase tracking-[0.14em] text-[#5A6B4F]">
          Doctor-Dispatched Orders ({filteredOrders.length})
        </h2>
        {filteredOrders.length === 0 ? (
          <div className="sf-card p-6 text-center text-sm text-[#5A6B4F]">
            No pharmacy orders dispatched yet. Orders sent from{" "}
            <Link href="/doctor" className="underline text-[#243B27]">
              /doctor
            </Link>{" "}
            appear here immediately.
          </div>
        ) : (
          filteredOrders.map((ord) => (
            <div key={ord.id} className="sf-card-strong p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Pill className="h-4 w-4 text-[#243B27]" />
                  <span className="text-base font-medium text-[#243415]">
                    {ord.patient_name}
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-full border border-[#243415]/15 bg-[#FBF9EE] px-2.5 py-0.5 text-[11px] font-medium text-[#243415]">
                    <Globe className="h-3 w-3" />
                    <span>{ord.detected_language}</span>
                  </span>
                </div>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-xs font-medium uppercase ${
                    ord.status === "dispensed"
                      ? "bg-[#E8F4E2] text-[#1D4225]"
                      : "bg-[#FEF6DE] text-[#7A4F00]"
                  }`}
                >
                  {ord.status}
                </span>
              </div>
              <p className="text-xs text-[#243415]">
                <strong>Medications:</strong> {ord.medications.join(", ")}
              </p>
              {ord.instructions ? (
                <p className="text-xs text-[#5A6B4F]">
                  <strong>Instructions:</strong> {ord.instructions}
                </p>
              ) : null}
              {ord.status !== "dispensed" ? (
                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => void handleMarkOrderStatus(ord, "dispensed")}
                    className="sf-btn-primary inline-flex min-h-[36px] items-center gap-1.5 px-4 text-xs font-medium"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>Mark Dispensed</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleMarkOrderStatus(ord, "partial")}
                    className="sf-btn-secondary min-h-[36px] px-4 text-xs font-medium"
                  >
                    Mark Partial
                  </button>
                </div>
              ) : null}
            </div>
          ))
        )}
      </section>

      {/* Signed Clinic Rx Versions */}
      <section className="mt-8 space-y-3">
        <h2 className="text-xs font-semibold uppercase tracking-[0.14em] text-[#5A6B4F]">
          Signed Clinic Prescriptions ({versions.length})
        </h2>
        {loading ? (
          <div className="sf-card p-6 text-sm text-[#5A6B4F]">Loading...</div>
        ) : versions.length === 0 ? (
          <div className="sf-card p-8 text-center text-sm text-[#5A6B4F]">
            No signed prescriptions waiting to be filled.
          </div>
        ) : (
          versions.map((ver) => {
            const verLines = lines.filter((l) => l.rx_version_id === ver.id);
            const allDone =
              verLines.length > 0 &&
              verLines.every((l) => l.status === "dispensed" || l.status === "unavailable");
            const firstName = (ver.patient_name || "Patient").split(" ")[0];

            return (
              <Link
                key={ver.id}
                href={`/pharmacy/rx/${ver.id}`}
                className="sf-card-strong group flex items-center justify-between gap-3 p-5 transition-colors hover:border-[#243B27]"
              >
                <div className="flex items-center gap-4">
                  <span className="font-mono text-base font-medium text-[#243415]">
                    #{ver.token_number}
                  </span>
                  <div>
                    <p className="text-base font-medium text-[#243415]">
                      {firstName}
                    </p>
                    <p className="text-xs text-[#5A6B4F]">
                      {verLines.length} item{verLines.length === 1 ? "" : "s"}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <span
                    className={`rounded-full border px-3 py-1 text-xs font-medium ${
                      allDone
                        ? "border-[#4E7D3A]/35 bg-[#E8F4E2] text-[#1D4225]"
                        : "border-[#C48A1A]/40 bg-[#FEF6DE] text-[#7A4F00]"
                    }`}
                  >
                    {allDone ? "Filled" : "Pending"}
                  </span>
                  <ArrowRight className="h-4 w-4 text-[#5A6B4F] transition-transform group-hover:translate-x-1" />
                </div>
              </Link>
            );
          })
        )}
      </section>
    </PortalShell>
  );
}
