"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { PortalShell } from "@/components/PortalShell";
import { WisprVoiceCapture } from "@/components/WisprVoiceCapture";
import { DEFAULT_CLINIC_ID } from "@/hooks/useWisprOmniBar";
import {
  extractPharmacyVoiceDraft,
  type PharmacyDispenseDraft,
} from "@/lib/pharmacyVoiceExtractor";

interface RxLineDetail {
  id: string;
  rx_version_id: string;
  inventory_item_id: string | null;
  brand_name: string;
  directions: string;
  unit: string;
  quantity_prescribed: number;
  quantity_dispensed: number;
  unit_price: number | null;
  price_resolved: boolean;
  status: string;
}

interface BatchBrief {
  inventory_item_id: string;
  batch_number: string;
  expiry_date: string;
  quantity_on_hand: number;
  is_expired: boolean;
}

export default function PharmacyFillRxPage({
  params,
}: {
  params: { id: string };
}) {
  const rxId = params.id;
  const [patientFirst, setPatientFirst] = useState("Patient");
  const [tokenNo, setTokenNo] = useState<number | null>(null);
  const [lines, setLines] = useState<RxLineDetail[]>([]);
  const [batches, setBatches] = useState<BatchBrief[]>([]);
  const [partialOpenId, setPartialOpenId] = useState<string | null>(null);
  const [partialQty, setPartialQty] = useState<Record<string, number>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [voiceTranscript, setVoiceTranscript] = useState("");
  const [voiceDraft, setVoiceDraft] = useState<PharmacyDispenseDraft | null>(null);
  const [voiceAppliedKey, setVoiceAppliedKey] = useState<string | null>(null);
  const [voiceStatus, setVoiceStatus] = useState<string | null>(null);

  const loadRx = useCallback(async () => {
    const res = await fetch(`/api/pharmacy/inbox?clinicId=${DEFAULT_CLINIC_ID}`, {
      cache: "no-store",
    });
    const d = await res.json();
    if (res.ok && d.ok) {
      const ver = (d.rxVersions || []).find((v: { id: string }) => v.id === rxId);
      if (ver) {
        setPatientFirst(String(ver.patient_name || "Patient").split(" ")[0]);
        setTokenNo(ver.token_number);
      }
      setLines((d.rxLines || []).filter((l: RxLineDetail) => l.rx_version_id === rxId));
      setBatches(d.batches || []);
    }
  }, [rxId]);

  useEffect(() => {
    void loadRx();
  }, [loadRx]);

  const handleFill = async (line: RxLineDetail, qty: number) => {
    setBusyId(line.id);
    setError(null);
    try {
      const res = await fetch("/api/pharmacy/stock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "fill_line",
          clinicId: DEFAULT_CLINIC_ID,
          lineId: line.id,
          quantity: qty,
          idempotencyKey: `fill-${line.id}-${line.quantity_dispensed}-${qty}-${Date.now()}`,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || "Fill failed");
      setPartialOpenId(null);
      await loadRx();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not fill");
    } finally {
      setBusyId(null);
    }
  };

  const handleUnavailable = async (line: RxLineDetail) => {
    setBusyId(line.id);
    setError(null);
    try {
      await fetch("/api/pharmacy/stock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "mark_unavailable",
          clinicId: DEFAULT_CLINIC_ID,
          lineId: line.id,
          reason: "Not available at counter",
        }),
      });
      await loadRx();
    } finally {
      setBusyId(null);
    }
  };

  const navSteps = [
    { label: "To fill", active: true, href: "/pharmacy" },
    { label: "Stock", href: "/pharmacy/stock" },
    { label: "History", href: "/pharmacy/history" },
  ];

  return (
    <PortalShell
      roleLabel="Pharmacy"
      steps={navSteps}
      backHref="/pharmacy"
      backLabel="To fill"
      bottomAction={
        <Link
          href="/pharmacy"
          className="sf-btn-primary inline-flex min-h-[48px] items-center gap-2 px-7 text-sm font-medium"
        >
          <CheckCircle2 className="h-4 w-4" />
          <span>Complete</span>
        </Link>
      }
    >
      <h1 className="text-3xl font-light tracking-[-0.03em]">
        {tokenNo ? `#${tokenNo} • ` : ""}
        {patientFirst}
      </h1>

      <div className="mt-4">
        <WisprVoiceCapture
          scope={{
            role: "pharmacy",
            screen: "pharmacy_dispense",
            clinicId: DEFAULT_CLINIC_ID,
            encounterId: rxId,
          }}
          title="Pharmacy Voice Dispensing (Against Confirmed Rx)"
          placeholder='e.g. "Dolo 650 do goli partial de rahe hain" or "Augmentin 625 out of stock"'
          transcript={voiceTranscript}
          onTranscriptChange={setVoiceTranscript}
          hasDraft={Boolean(voiceDraft)}
          followUpPrompt={voiceDraft?.follow_up_question}
          statusMessage={voiceStatus}
          onFinalTranscript={(finalText) => {
            const extracted = extractPharmacyVoiceDraft(finalText, lines);
            setVoiceDraft(extracted);
            setVoiceAppliedKey(null);
            setVoiceStatus(null);
          }}
        />
      </div>

      {voiceDraft ? (
        <div className="sf-card-strong mt-4 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#5A6B4F]">
              Proposed Dispensing Change (Confirm to Apply Once)
            </p>
            {voiceDraft.confirmed ? (
              <span className="rounded-full bg-[#E8F4E2] px-3 py-0.5 text-xs font-medium text-[#1D4225]">
                Applied
              </span>
            ) : null}
          </div>

          {voiceDraft.ambiguous_matches.length > 1 ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-[#7A450A]">
                Select matching item:
              </span>
              {voiceDraft.ambiguous_matches.map((am) => (
                <button
                  key={am.id}
                  type="button"
                  onClick={() =>
                    setVoiceDraft({
                      ...voiceDraft,
                      matched_item: {
                        id: am.id,
                        brand_name: am.brand_name,
                        evidence: "Selected by pharmacist",
                      },
                      ambiguous_matches: [],
                      follow_up_question: null,
                    })
                  }
                  className="rounded-full border border-[#243B27]/30 bg-[#E8F4E2] px-3 py-1 text-xs font-medium text-[#1D4225]"
                >
                  {am.brand_name}
                </button>
              ))}
            </div>
          ) : null}

          <div className="grid gap-2 sm:grid-cols-3 text-xs">
            <div className="rounded-xl border border-[#243415]/12 bg-[#FEFBF0] p-2.5">
              <span className="text-[#5A6B4F]">Matched Item:</span>{" "}
              <strong className="text-[#243415]">
                {voiceDraft.matched_item?.brand_name || "Unmatched / Ambiguous"}
              </strong>
            </div>
            <div className="rounded-xl border border-[#243415]/12 bg-[#FEFBF0] p-2.5">
              <span className="text-[#5A6B4F]">Quantity &amp; Unit:</span>{" "}
              <strong className="text-[#243415]">
                {voiceDraft.quantity.value !== null
                  ? `${voiceDraft.quantity.value} ${voiceDraft.unit.value || "units"}`
                  : "Not stated"}
              </strong>
            </div>
            <div className="rounded-xl border border-[#243415]/12 bg-[#FEFBF0] p-2.5">
              <span className="text-[#5A6B4F]">Supply Status:</span>{" "}
              <strong className="uppercase text-[#243415]">
                {voiceDraft.supply_status.value || "Review"}
              </strong>
            </div>
          </div>

          {voiceDraft.warnings.map((w) => (
            <div
              key={w}
              className="flex items-center gap-2 rounded-xl border border-[#9A5B13]/30 bg-[#FDF6E7] px-3 py-2 text-xs text-[#7A450A]"
            >
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span>{w}</span>
            </div>
          ))}

          {voiceDraft.matched_item && !voiceDraft.confirmed ? (
            <button
              type="button"
              disabled={busyId !== null}
              onClick={async () => {
                const targetLine = lines.find(
                  (l) => l.id === voiceDraft.matched_item?.id
                );
                if (!targetLine) return;
                const applyKey = `${rxId}:${targetLine.id}:${voiceDraft.transcript}`;
                if (voiceAppliedKey === applyKey) return;
                setVoiceAppliedKey(applyKey);
                if (voiceDraft.supply_status.value === "unavailable") {
                  await handleUnavailable(targetLine);
                } else {
                  const remaining = Math.max(
                    0,
                    targetLine.quantity_prescribed - targetLine.quantity_dispensed
                  );
                  const qtyToFill =
                    voiceDraft.resolved_pack_units ??
                    (voiceDraft.unit.value !== "strip" &&
                    voiceDraft.quantity.value !== null
                      ? voiceDraft.quantity.value
                      : remaining);
                  if (qtyToFill > 0) {
                    await handleFill(targetLine, qtyToFill);
                  }
                }
                setVoiceDraft({ ...voiceDraft, confirmed: true });
                setVoiceStatus(
                  `Confirmed and applied voice dispensing update for ${targetLine.brand_name}.`
                );
              }}
              className="sf-btn-primary min-h-[42px] px-5 text-xs font-medium disabled:opacity-40"
            >
              Confirm &amp; Apply Change Once →
            </button>
          ) : null}
        </div>
      ) : null}

      {error ? (
        <div role="alert" className="mt-4 rounded-xl border border-[#9E2A2B]/35 bg-[#FDECEA] px-4 py-3 text-xs font-medium text-[#8E2424]">
          {error}
        </div>
      ) : null}

      <div className="mt-6 space-y-3">
        {lines.map((line) => {
          const remaining = line.quantity_prescribed - line.quantity_dispensed;
          const fefoBatch = batches.find(
            (b) =>
              b.inventory_item_id === line.inventory_item_id &&
              !b.is_expired &&
              b.quantity_on_hand > 0
          );
          const customQty = partialQty[line.id] ?? Math.max(1, remaining - 1);

          return (
            <div key={line.id} className="sf-card-strong p-5 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-lg font-medium text-[#243415]">
                    {line.brand_name} —{" "}
                    <span className="font-mono">
                      {line.quantity_prescribed} {line.unit}
                    </span>
                  </p>
                  <p className="mt-1 text-xs text-[#5A6B4F]">
                    {line.directions || "Take as directed"} • Dispensed:{" "}
                    <span className="font-mono">{line.quantity_dispensed}</span>
                    {fefoBatch
                      ? ` • FEFO Lot ${fefoBatch.batch_number} (Exp ${fefoBatch.expiry_date.slice(0, 10)})`
                      : ""}
                  </p>
                </div>

                {!line.price_resolved ? (
                  <span className="rounded-full border border-[#C48A1A]/40 bg-[#FEF6DE] px-3 py-1 text-xs font-medium text-[#7A4F00]">
                    PRICE UNRESOLVED
                  </span>
                ) : (
                  <span className="font-mono text-sm text-[#1D4225]">
                    ₹{Number(line.unit_price).toFixed(2)}
                  </span>
                )}
              </div>

              {remaining > 0 && line.status !== "unavailable" ? (
                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                  <button
                    type="button"
                    disabled={busyId === line.id}
                    onClick={() => void handleFill(line, remaining)}
                    className="sf-btn-primary min-h-[44px] px-6 text-sm font-medium disabled:opacity-40"
                  >
                    Fill ({remaining})
                  </button>
                  <button
                    type="button"
                    disabled={busyId === line.id}
                    onClick={() => void handleUnavailable(line)}
                    className="sf-btn-secondary min-h-[44px] px-5 text-sm font-medium"
                  >
                    Not available
                  </button>
                  {remaining > 1 ? (
                    <button
                      type="button"
                      onClick={() =>
                        setPartialOpenId(partialOpenId === line.id ? null : line.id)
                      }
                      className="text-xs font-medium text-[#5A6B4F] underline"
                    >
                      Fill less
                    </button>
                  ) : null}
                </div>
              ) : (
                <p className="text-xs font-medium uppercase text-[#1D4225]">
                  Status: {line.status}
                </p>
              )}

              {partialOpenId === line.id ? (
                <div className="flex items-center gap-2 pt-1">
                  <input
                    type="number"
                    min={1}
                    max={remaining}
                    value={customQty}
                    onChange={(e) =>
                      setPartialQty((prev) => ({
                        ...prev,
                        [line.id]: Number(e.target.value),
                      }))
                    }
                    className="sf-input min-h-[40px] w-24 px-3 font-mono text-sm"
                  />
                  <button
                    type="button"
                    onClick={() => void handleFill(line, customQty)}
                    className="sf-btn-secondary min-h-[40px] px-4 text-xs font-medium"
                  >
                    Confirm partial fill
                  </button>
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </PortalShell>
  );
}
