"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  History,
  Package,
  PackagePlus,
  Pill,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { DEFAULT_CLINIC_ID, formatLocalTime } from "../hooks/useWisprOmniBar";

interface RxVersionRow {
  id: string;
  encounter_id: string;
  version_number: number;
  status: string;
  signed_by: string;
  amendment_reason: string | null;
  created_at: string;
  token_number: number;
  patient_name: string;
  patient_age: number;
  patient_gender: string;
}

interface RxLineRow {
  id: string;
  rx_version_id: string;
  inventory_item_id: string | null;
  brand_name: string;
  generic_salt: string;
  strength: string;
  form: string;
  unit: string;
  directions: string;
  quantity_prescribed: number;
  quantity_dispensed: number;
  unit_price: string | number | null;
  price_resolved: boolean;
  status: "pending" | "partial" | "dispensed" | "unavailable";
}

interface InventoryRow {
  id: string;
  brand_name: string;
  generic_salt: string;
  unit_price: number;
  current_stock: number;
  reorder_threshold: number;
}

interface BatchRow {
  id: string;
  inventory_item_id: string;
  brand_name: string;
  batch_number: string;
  expiry_date: string;
  quantity_on_hand: number;
  quarantined: boolean;
  is_expired: boolean;
}

interface MovementRow {
  id: string;
  brand_name: string;
  batch_number: string | null;
  movement_type: string;
  quantity_delta: number;
  reason: string;
  actor_role: string;
  created_at: string;
}

const CLINICS = [
  { id: DEFAULT_CLINIC_ID, name: "CareClinic Polyclinic (Bengaluru)" },
  {
    id: "22222222-2222-4222-8222-222222222222",
    name: "City Pediatric & Family OPD",
  },
];

export function PharmacyPortal() {
  const [clinicId, setClinicId] = useState<string>(DEFAULT_CLINIC_ID);
  const [rxVersions, setRxVersions] = useState<RxVersionRow[]>([]);
  const [rxLines, setRxLines] = useState<RxLineRow[]>([]);
  const [inventory, setInventory] = useState<InventoryRow[]>([]);
  const [batches, setBatches] = useState<BatchRow[]>([]);
  const [movements, setMovements] = useState<MovementRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Per-line fill quantities
  const [fillQtyMap, setFillQtyMap] = useState<Record<string, number>>({});
  const [busyLineId, setBusyLineId] = useState<string | null>(null);

  // Receive batch form
  const [rxItemId, setRxItemId] = useState("");
  const [batchNo, setBatchNo] = useState("LOT-2027-A1");
  const [expiryDate, setExpiryDate] = useState("2027-12-31");
  const [receiveQty, setReceiveQty] = useState("10");
  const [receiveBusy, setReceiveBusy] = useState(false);

  // Adjust stock form
  const [adjustBatchId, setAdjustBatchId] = useState("");
  const [adjustDelta, setAdjustDelta] = useState("-1");
  const [adjustReason, setAdjustReason] = useState("");
  const [adjustBusy, setAdjustBusy] = useState(false);

  const loadInbox = useCallback(
    async (targetClinic = clinicId) => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(
          `/api/pharmacy/inbox?clinicId=${encodeURIComponent(targetClinic)}`,
          { cache: "no-store" }
        );
        const data = await res.json();
        if (!res.ok || !data.ok) {
          throw new Error(data.error || "Failed to load pharmacy inbox");
        }
        setRxVersions(data.rxVersions || []);
        setRxLines(data.rxLines || []);
        setInventory(data.inventory || []);
        setBatches(data.batches || []);
        setMovements(data.movements || []);
        if (!rxItemId && data.inventory?.length > 0) {
          setRxItemId(data.inventory[0].id);
        }
        if (!adjustBatchId && data.batches?.length > 0) {
          setAdjustBatchId(data.batches[0].id);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load inbox");
      } finally {
        setLoading(false);
      }
    },
    [clinicId, rxItemId, adjustBatchId]
  );

  useEffect(() => {
    void loadInbox(clinicId);
  }, [clinicId, loadInbox]);

  const handleFillLine = async (line: RxLineRow) => {
    const remaining = line.quantity_prescribed - line.quantity_dispensed;
    const qty = fillQtyMap[line.id] ?? remaining;
    if (qty <= 0 || qty > remaining) {
      setError(`Enter a fill quantity between 1 and ${remaining}.`);
      return;
    }
    setBusyLineId(line.id);
    setError(null);
    setNotice(null);
    try {
      const idempotencyKey = `fill-${line.id}-${line.quantity_dispensed}-${qty}-${Date.now()}`;
      const res = await fetch("/api/pharmacy/stock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "fill_line",
          clinicId,
          lineId: line.id,
          quantity: qty,
          idempotencyKey,
          actorRole: "pharmacist",
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Fill failed");
      }
      setNotice(
        `Filled ${qty} ${line.unit}(s) of ${line.brand_name}. Status: ${data.line?.status}.`
      );
      await loadInbox(clinicId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Fill failed");
    } finally {
      setBusyLineId(null);
    }
  };

  const handleMarkUnavailable = async (line: RxLineRow) => {
    setBusyLineId(line.id);
    setError(null);
    try {
      const res = await fetch("/api/pharmacy/stock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "mark_unavailable",
          clinicId,
          lineId: line.id,
          reason: "Out of stock at pharmacy counter",
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Failed to update line");
      }
      setNotice(`Marked ${line.brand_name} as unavailable.`);
      await loadInbox(clinicId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update line");
    } finally {
      setBusyLineId(null);
    }
  };

  const handleReceiveBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rxItemId || !batchNo.trim()) return;
    setReceiveBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/pharmacy/stock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "receive_batch",
          clinicId,
          inventoryItemId: rxItemId,
          batchNumber: batchNo.trim(),
          expiryDate,
          quantity: Number(receiveQty),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Receive batch failed");
      }
      setNotice(`Received ${receiveQty} units into batch ${batchNo.trim()}.`);
      await loadInbox(clinicId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Receive batch failed");
    } finally {
      setReceiveBusy(false);
    }
  };

  const handleAdjustStock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustBatchId || !adjustReason.trim()) {
      setError("A written reason is required for every stock adjustment.");
      return;
    }
    setAdjustBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/pharmacy/stock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "adjust_stock",
          clinicId,
          batchId: adjustBatchId,
          delta: Number(adjustDelta),
          reason: adjustReason.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Adjustment failed");
      }
      setNotice(`Stock adjusted by ${adjustDelta} (${adjustReason.trim()}).`);
      setAdjustReason("");
      await loadInbox(clinicId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Adjustment failed");
    } finally {
      setAdjustBusy(false);
    }
  };

  const lowStockItems = inventory.filter(
    (i) => i.current_stock <= i.reorder_threshold
  );

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-300 bg-white shadow-sm">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-violet-700 text-white shadow-sm">
              <Pill className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h1 className="text-xl font-extrabold tracking-tight text-slate-900">
                SwasthyaFlow — Pharmacy Portal
              </h1>
              <p className="text-xs font-medium text-slate-600">
                Signed Prescriptions • FEFO Batch Dispensing • Transactional Stock Ledger
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5 rounded-xl border border-slate-300 bg-slate-50 px-2.5 py-1">
              <Building2 className="h-4 w-4 text-violet-700" aria-hidden="true" />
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
                href="/reception"
                className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-slate-700 hover:bg-slate-100"
              >
                Reception
              </Link>
              <Link
                href="/doctor"
                className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-slate-700 hover:bg-slate-100"
              >
                Doctor
              </Link>
              <Link
                href="/patient"
                className="rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 text-emerald-900 hover:bg-emerald-100"
              >
                Patient
              </Link>
            </nav>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6">
        {/* Privacy Boundary Banner */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-violet-300 bg-violet-50 px-4 py-2.5 text-xs font-bold text-violet-950">
          <span className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-violet-700" />
            Scoped Pharmacy View: Displays only doctor-signed prescription lines &amp; stock ledger. Full call transcripts and unrelated medical reports are excluded.
          </span>
          <button
            type="button"
            onClick={() => void loadInbox(clinicId)}
            disabled={loading}
            className="inline-flex items-center gap-1 rounded-lg border border-violet-300 bg-white px-2.5 py-1 text-xs font-bold text-violet-900"
          >
            <RefreshCw className={`h-3 w-3 ${loading ? "animate-spin" : ""}`} />
            <span>Sync</span>
          </button>
        </div>

        {error ? (
          <div role="alert" className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-xs font-bold text-red-900">
            {error}
          </div>
        ) : null}

        {notice ? (
          <div role="status" className="rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-xs font-bold text-emerald-900">
            {notice}
          </div>
        ) : null}

        {/* Low Stock Alert Bar */}
        {lowStockItems.length > 0 ? (
          <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950">
            <div className="flex items-center gap-1.5 font-extrabold">
              <AlertTriangle className="h-4 w-4 text-amber-700" />
              <span>Low Stock Alerts ({lowStockItems.length} items at or below reorder threshold):</span>
            </div>
            <div className="mt-1.5 flex flex-wrap gap-2">
              {lowStockItems.map((item) => (
                <span
                  key={item.id}
                  className="rounded-full border border-amber-400 bg-white px-2.5 py-0.5 font-bold"
                >
                  {item.brand_name}: {item.current_stock} left (min {item.reorder_threshold})
                </span>
              ))}
            </div>
          </div>
        ) : null}

        {/* Signed Prescriptions Inbox */}
        <section className="rounded-2xl border border-slate-300 bg-white p-5 shadow-sm">
          <h2 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
            <ClipboardCheck className="h-5 w-5 text-violet-700" />
            <span>Signed Prescriptions Inbox ({rxVersions.length})</span>
          </h2>
          <p className="mt-0.5 text-xs text-slate-600">
            Supports partial &amp; complete fills with FEFO (earliest-expiry-first) batch deduction, idempotency protection, and visible unresolved-price flags.
          </p>

          <div className="mt-4 space-y-4">
            {rxVersions.length === 0 ? (
              <p className="rounded-xl border border-slate-200 bg-slate-50 p-5 text-center text-xs text-slate-500">
                No signed prescriptions yet. Open the{" "}
                <Link href="/doctor" className="font-bold text-violet-700 underline">
                  Doctor Portal
                </Link>{" "}
                and sign a quantified prescription to see it here.
              </p>
            ) : (
              rxVersions.map((ver) => {
                const lines = rxLines.filter((l) => l.rx_version_id === ver.id);
                return (
                  <div
                    key={ver.id}
                    className={`rounded-xl border p-4 ${
                      ver.status === "superseded"
                        ? "border-slate-200 bg-slate-100/70 opacity-75"
                        : "border-violet-200 bg-white"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-lg bg-slate-900 px-2 py-0.5 text-xs font-extrabold text-white">
                          Token #{ver.token_number}
                        </span>
                        <span className="text-sm font-extrabold text-slate-900">
                          {ver.patient_name} ({ver.patient_age}y {ver.patient_gender})
                        </span>
                        <span className="rounded-full bg-violet-100 px-2.5 py-0.5 text-[11px] font-extrabold text-violet-900">
                          Rx v{ver.version_number} • {ver.status.toUpperCase()}
                        </span>
                      </div>
                      <span className="text-xs text-slate-500">
                        Signed by {ver.signed_by} • {formatLocalTime(ver.created_at)}
                      </span>
                    </div>

                    <div className="mt-3 space-y-2.5">
                      {lines.map((line) => {
                        const remaining =
                          line.quantity_prescribed - line.quantity_dispensed;
                        const fillVal = fillQtyMap[line.id] ?? remaining;
                        return (
                          <div
                            key={line.id}
                            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs"
                          >
                            <div>
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-sm font-extrabold text-slate-900">
                                  {line.brand_name}
                                </span>
                                <span className="text-slate-600">
                                  {line.strength} {line.form} ({line.generic_salt})
                                </span>
                                <span
                                  className={`rounded-full px-2 py-0.5 text-[11px] font-extrabold uppercase ${
                                    line.status === "dispensed"
                                      ? "bg-emerald-100 text-emerald-900"
                                      : line.status === "partial"
                                      ? "bg-amber-100 text-amber-950"
                                      : line.status === "unavailable"
                                      ? "bg-red-100 text-red-900"
                                      : "bg-slate-200 text-slate-800"
                                  }`}
                                >
                                  {line.status}
                                </span>
                                {!line.price_resolved ? (
                                  <span className="rounded-full border border-red-400 bg-red-50 px-2 py-0.5 text-[11px] font-extrabold text-red-800">
                                    PRICE UNRESOLVED
                                  </span>
                                ) : (
                                  <span className="font-bold text-slate-700">
                                    ₹{Number(line.unit_price).toFixed(2)}/{line.unit}
                                  </span>
                                )}
                              </div>
                              <p className="mt-1 text-slate-700">
                                <strong>Prescribed:</strong> {line.quantity_prescribed}{" "}
                                {line.unit}(s) • <strong>Dispensed:</strong>{" "}
                                {line.quantity_dispensed} • <strong>Owed:</strong>{" "}
                                <span className="font-extrabold text-violet-900">
                                  {remaining}
                                </span>
                                {line.directions ? ` • ${line.directions}` : ""}
                              </p>
                            </div>

                            {ver.status === "signed" &&
                            remaining > 0 &&
                            line.status !== "unavailable" ? (
                              <div className="flex flex-wrap items-center gap-2">
                                <input
                                  type="number"
                                  min={1}
                                  max={remaining}
                                  value={fillVal}
                                  onChange={(e) =>
                                    setFillQtyMap((prev) => ({
                                      ...prev,
                                      [line.id]: Number(e.target.value),
                                    }))
                                  }
                                  aria-label={`Fill quantity for ${line.brand_name}`}
                                  className="min-h-[38px] w-20 rounded-lg border border-slate-300 bg-white px-2 text-center font-bold"
                                />
                                <button
                                  type="button"
                                  disabled={busyLineId === line.id}
                                  onClick={() => void handleFillLine(line)}
                                  className="inline-flex min-h-[38px] items-center gap-1 rounded-xl bg-violet-700 px-3 font-bold text-white hover:bg-violet-800 disabled:opacity-50"
                                >
                                  <CheckCircle2 className="h-3.5 w-3.5" />
                                  <span>Fill {fillVal}</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={busyLineId === line.id}
                                  onClick={() => void handleMarkUnavailable(line)}
                                  className="min-h-[38px] rounded-xl border border-red-300 bg-red-50 px-2.5 font-bold text-red-900 hover:bg-red-100"
                                >
                                  Unavailable
                                </button>
                              </div>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>

        {/* Receive Stock Batch + Signed Adjustment */}
        <div className="grid gap-5 lg:grid-cols-2">
          <section className="rounded-2xl border border-slate-300 bg-white p-5 shadow-sm">
            <h2 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
              <PackagePlus className="h-5 w-5 text-emerald-700" />
              <span>Receive Stock Batch (Expiry-Tracked)</span>
            </h2>
            <form onSubmit={handleReceiveBatch} className="mt-3 space-y-3">
              <div>
                <label className="block text-xs font-bold text-slate-700">
                  Medicine
                </label>
                <select
                  value={rxItemId}
                  onChange={(e) => setRxItemId(e.target.value)}
                  className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-300 px-3 text-sm"
                >
                  {inventory.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.brand_name} (Current: {i.current_stock})
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-xs font-bold text-slate-700">
                    Batch #
                  </label>
                  <input
                    type="text"
                    required
                    value={batchNo}
                    onChange={(e) => setBatchNo(e.target.value)}
                    className="mt-1 min-h-[40px] w-full rounded-xl border border-slate-300 px-2.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700">
                    Expiry Date
                  </label>
                  <input
                    type="date"
                    required
                    value={expiryDate}
                    onChange={(e) => setExpiryDate(e.target.value)}
                    className="mt-1 min-h-[40px] w-full rounded-xl border border-slate-300 px-2.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700">
                    Quantity
                  </label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={receiveQty}
                    onChange={(e) => setReceiveQty(e.target.value)}
                    className="mt-1 min-h-[40px] w-full rounded-xl border border-slate-300 px-2.5 text-xs"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={receiveBusy}
                className="min-h-[42px] w-full rounded-xl bg-emerald-700 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-50"
              >
                {receiveBusy ? "Receiving..." : "Receive Lot into Ledger"}
              </button>
            </form>
          </section>

          <section className="rounded-2xl border border-slate-300 bg-white p-5 shadow-sm">
            <h2 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
              <Package className="h-5 w-5 text-amber-700" />
              <span>Signed Stock Count Adjustment</span>
            </h2>
            <form onSubmit={handleAdjustStock} className="mt-3 space-y-3">
              <div>
                <label className="block text-xs font-bold text-slate-700">
                  Batch
                </label>
                <select
                  value={adjustBatchId}
                  onChange={(e) => setAdjustBatchId(e.target.value)}
                  className="mt-1 min-h-[42px] w-full rounded-xl border border-slate-300 px-3 text-sm"
                >
                  {batches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.brand_name} • {b.batch_number} (Exp {b.expiry_date.slice(0, 10)} • Qty {b.quantity_on_hand})
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-xs font-bold text-slate-700">
                    Delta (+/-)
                  </label>
                  <input
                    type="number"
                    required
                    value={adjustDelta}
                    onChange={(e) => setAdjustDelta(e.target.value)}
                    className="mt-1 min-h-[40px] w-full rounded-xl border border-slate-300 px-2.5 text-xs"
                  />
                </div>
                <div className="col-span-2">
                  <label className="block text-xs font-bold text-slate-700">
                    Mandatory Reason *
                  </label>
                  <input
                    type="text"
                    required
                    value={adjustReason}
                    onChange={(e) => setAdjustReason(e.target.value)}
                    placeholder="e.g. Damaged blister pack / Physical count reconciliation"
                    className="mt-1 min-h-[40px] w-full rounded-xl border border-slate-300 px-2.5 text-xs"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={adjustBusy}
                className="min-h-[42px] w-full rounded-xl bg-amber-700 text-xs font-bold text-white hover:bg-amber-800 disabled:opacity-50"
              >
                {adjustBusy ? "Recording..." : "Record Signed Adjustment"}
              </button>
            </form>
          </section>
        </div>

        {/* Stock Movement Ledger */}
        <section className="rounded-2xl border border-slate-300 bg-white p-5 shadow-sm">
          <h2 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
            <History className="h-5 w-5 text-slate-700" />
            <span>Transactional Stock Movement Ledger (Latest {movements.length})</span>
          </h2>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3">Time</th>
                  <th className="py-2 pr-3">Medicine</th>
                  <th className="py-2 pr-3">Batch</th>
                  <th className="py-2 pr-3">Type</th>
                  <th className="py-2 pr-3">Delta</th>
                  <th className="py-2 pr-3">Actor</th>
                  <th className="py-2">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {movements.map((m) => (
                  <tr key={m.id}>
                    <td className="py-2 pr-3 text-slate-500">
                      {formatLocalTime(m.created_at)}
                    </td>
                    <td className="py-2 pr-3 font-bold text-slate-900">
                      {m.brand_name}
                    </td>
                    <td className="py-2 pr-3 font-mono text-slate-600">
                      {m.batch_number || "—"}
                    </td>
                    <td className="py-2 pr-3 uppercase font-semibold text-slate-700">
                      {m.movement_type}
                    </td>
                    <td
                      className={`py-2 pr-3 font-extrabold ${
                        m.quantity_delta >= 0
                          ? "text-emerald-700"
                          : "text-red-700"
                      }`}
                    >
                      {m.quantity_delta > 0 ? `+${m.quantity_delta}` : m.quantity_delta}
                    </td>
                    <td className="py-2 pr-3 text-slate-600">{m.actor_role}</td>
                    <td className="py-2 text-slate-700">{m.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </main>
    </div>
  );
}
