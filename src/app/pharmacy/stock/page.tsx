"use client";

import React, { useCallback, useEffect, useState } from "react";
import { AlertTriangle, X } from "lucide-react";
import { PortalShell } from "@/components/PortalShell";
import { DEFAULT_CLINIC_ID } from "@/hooks/useWisprOmniBar";

interface StockItem {
  id: string;
  brand_name: string;
  current_stock: number;
  reorder_threshold: number;
}

interface BatchItem {
  id: string;
  brand_name: string;
  batch_number: string;
  expiry_date: string;
  quantity_on_hand: number;
}

export default function PharmacyStockPage() {
  const [inventory, setInventory] = useState<StockItem[]>([]);
  const [batches, setBatches] = useState<BatchItem[]>([]);
  const [sheet, setSheet] = useState<"receive" | "adjust" | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [itemId, setItemId] = useState("");
  const [batchNo, setBatchNo] = useState("LOT-2027-B1");
  const [expiry, setExpiry] = useState("2027-12-31");
  const [qty, setQty] = useState("10");

  const [batchId, setBatchId] = useState("");
  const [delta, setDelta] = useState("-1");
  const [reason, setReason] = useState("");

  const loadStock = useCallback(async () => {
    const res = await fetch(`/api/pharmacy/inbox?clinicId=${DEFAULT_CLINIC_ID}`, {
      cache: "no-store",
    });
    const d = await res.json();
    if (res.ok && d.ok) {
      const sorted = [...(d.inventory || [])].sort(
        (a: StockItem, b: StockItem) => a.current_stock - b.current_stock
      );
      setInventory(sorted);
      setBatches(d.batches || []);
      if (!itemId && sorted.length) setItemId(sorted[0].id);
      if (!batchId && d.batches?.length) setBatchId(d.batches[0].id);
    }
  }, [itemId, batchId]);

  useEffect(() => {
    void loadStock();
  }, [loadStock]);

  const handleReceive = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch("/api/pharmacy/stock", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "receive_batch",
        clinicId: DEFAULT_CLINIC_ID,
        inventoryItemId: itemId,
        batchNumber: batchNo.trim(),
        expiryDate: expiry,
        quantity: Number(qty),
      }),
    });
    if (res.ok) {
      setSheet(null);
      setNotice(`Received ${qty} units into batch ${batchNo}.`);
      await loadStock();
    }
  };

  const handleAdjust = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason.trim()) return;
    const res = await fetch("/api/pharmacy/stock", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "adjust_stock",
        clinicId: DEFAULT_CLINIC_ID,
        batchId,
        delta: Number(delta),
        reason: reason.trim(),
      }),
    });
    if (res.ok) {
      setSheet(null);
      setReason("");
      setNotice(`Stock adjusted (${delta}).`);
      await loadStock();
    }
  };

  const navSteps = [
    { label: "To fill", href: "/pharmacy" },
    { label: "Stock", active: true, href: "/pharmacy/stock" },
    { label: "History", href: "/pharmacy/history" },
  ];

  return (
    <PortalShell
      roleLabel="Pharmacy"
      steps={navSteps}
      bottomAction={
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setSheet("adjust")}
            className="sf-btn-secondary min-h-[46px] px-5 text-sm font-medium"
          >
            Adjust
          </button>
          <button
            type="button"
            onClick={() => setSheet("receive")}
            className="sf-btn-primary min-h-[46px] px-6 text-sm font-medium"
          >
            Receive stock
          </button>
        </div>
      }
    >
      <h1 className="text-3xl font-light tracking-[-0.03em]">
        Stock (Low First)
      </h1>

      {notice ? (
        <p className="mt-4 rounded-xl border border-[#4E7D3A]/35 bg-[#E8F4E2] px-4 py-2.5 text-xs font-medium text-[#1D4225]">
          {notice}
        </p>
      ) : null}

      <div className="mt-6 space-y-2.5">
        {inventory.map((item) => {
          const isLow = item.current_stock <= item.reorder_threshold;
          return (
            <div
              key={item.id}
              className={`sf-card-strong flex items-center justify-between p-4 ${
                isLow ? "border-[#C48A1A]/45 bg-[#FEF6DE]/80" : ""
              }`}
            >
              <div className="flex items-center gap-2.5">
                {isLow ? (
                  <AlertTriangle className="h-4 w-4 text-[#7A4F00]" />
                ) : null}
                <span className="text-base font-medium text-[#243415]">
                  {item.brand_name}
                </span>
              </div>
              <span className="font-mono text-base font-medium text-[#243415]">
                {item.current_stock}
              </span>
            </div>
          );
        })}
      </div>

      {/* Side Sheet for Receive / Adjust */}
      {sheet ? (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex justify-end bg-[#1A2414]/60"
        >
          <div className="h-full w-full max-w-md bg-[#FCF8E5] p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-xl font-light">
                {sheet === "receive" ? "Receive Stock" : "Adjust Stock"}
              </h2>
              <button type="button" onClick={() => setSheet(null)}>
                <X className="h-5 w-5" />
              </button>
            </div>

            {sheet === "receive" ? (
              <form onSubmit={handleReceive} className="space-y-3">
                <select
                  value={itemId}
                  onChange={(e) => setItemId(e.target.value)}
                  className="sf-input min-h-[46px] w-full px-3 text-sm"
                >
                  {inventory.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.brand_name}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  required
                  value={batchNo}
                  onChange={(e) => setBatchNo(e.target.value)}
                  placeholder="Batch number"
                  className="sf-input min-h-[46px] w-full px-3 text-sm"
                />
                <input
                  type="date"
                  required
                  value={expiry}
                  onChange={(e) => setExpiry(e.target.value)}
                  className="sf-input min-h-[46px] w-full px-3 text-sm"
                />
                <input
                  type="number"
                  min={1}
                  required
                  value={qty}
                  onChange={(e) => setQty(e.target.value)}
                  placeholder="Quantity"
                  className="sf-input min-h-[46px] w-full px-3 font-mono text-sm"
                />
                <button
                  type="submit"
                  className="sf-btn-primary min-h-[48px] w-full text-sm font-medium"
                >
                  Save Received Batch
                </button>
              </form>
            ) : (
              <form onSubmit={handleAdjust} className="space-y-3">
                <select
                  value={batchId}
                  onChange={(e) => setBatchId(e.target.value)}
                  className="sf-input min-h-[46px] w-full px-3 text-sm"
                >
                  {batches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.brand_name} • {b.batch_number} ({b.quantity_on_hand})
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  required
                  value={delta}
                  onChange={(e) => setDelta(e.target.value)}
                  placeholder="Delta (e.g. -2 or +5)"
                  className="sf-input min-h-[46px] w-full px-3 font-mono text-sm"
                />
                <input
                  type="text"
                  required
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Mandatory reason *"
                  className="sf-input min-h-[46px] w-full px-3 text-sm"
                />
                <button
                  type="submit"
                  className="sf-btn-primary min-h-[48px] w-full text-sm font-medium"
                >
                  Record Signed Adjustment
                </button>
              </form>
            )}
          </div>
        </div>
      ) : null}
    </PortalShell>
  );
}
