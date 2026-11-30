"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Plus, Trash2 } from "lucide-react";
import { PortalShell } from "@/components/PortalShell";
import { DEFAULT_CLINIC_ID } from "@/hooks/useWisprOmniBar";

interface DraftLine {
  brandName: string;
  quantityPrescribed: number;
  unit: string;
  directions: string;
}

export default function DoctorRxPage({
  params,
}: {
  params: { encounterId: string };
}) {
  const router = useRouter();
  const encounterId = params.encounterId;
  const [lines, setLines] = useState<DraftLine[]>([
    {
      brandName: "Dolo 650",
      quantityPrescribed: 6,
      unit: "tablet",
      directions: "1-0-1 after food for 3 days",
    },
  ]);
  const [savedLines, setSavedLines] = useState<
    Array<{ brand_name: string; quantity_prescribed: number; price_resolved: boolean; unit_price: number | null }>
  >([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch(
      `/api/doctor/brief?clinicId=${DEFAULT_CLINIC_ID}&encounterId=${encodeURIComponent(
        encounterId
      )}`,
      { cache: "no-store" }
    )
      .then((r) => r.json())
      .then((json) => {
        if (json.ok && json.rxLines?.length > 0) {
          setSavedLines(json.rxLines);
        }
      });
  }, [encounterId]);

  const handleSaveRxAndNext = async () => {
    const valid = lines.filter((l) => l.brandName.trim() && l.quantityPrescribed > 0);
    if (valid.length === 0) {
      setError("Add at least one medicine with a valid quantity.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/doctor/brief", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clinicId: DEFAULT_CLINIC_ID,
          encounterId,
          signedBy: "Dr. Vikram Menon",
          lines: valid,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Could not save prescription");
      }
      router.push(`/doctor/${encounterId}/sign`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Save failed");
    } finally {
      setBusy(false);
    }
  };

  const steps = [
    { label: "Brief", done: true, href: `/doctor/${encounterId}/brief` },
    { label: "Consult", done: true, href: `/doctor/${encounterId}/consult` },
    { label: "Prescription", active: true, href: `/doctor/${encounterId}/rx` },
    { label: "Sign & Send", href: `/doctor/${encounterId}/sign` },
  ];

  return (
    <PortalShell
      roleLabel="Doctor"
      steps={steps}
      backHref={`/doctor/${encounterId}/consult`}
      backLabel="Consult"
      bottomAction={
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleSaveRxAndNext()}
          className="sf-btn-primary inline-flex min-h-[48px] items-center gap-2 px-7 text-sm font-medium disabled:opacity-40"
        >
          <span>{busy ? "Saving..." : "Next: Review & Sign"}</span>
          <ArrowRight className="h-4 w-4" />
        </button>
      }
    >
      <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-[#5A6B4F]">
        STEP 3 OF 4
      </p>
      <h1 className="mt-1 text-3xl font-light tracking-[-0.03em]">
        Quantified Prescription
      </h1>

      {error ? (
        <div className="mt-4 rounded-xl border border-[#9E2A2B]/35 bg-[#FDECEA] px-4 py-3 text-xs font-medium text-[#8E2424]">
          {error}
        </div>
      ) : null}

      <div className="sf-card-strong mt-6 space-y-4 p-6">
        {lines.map((line, idx) => (
          <div
            key={idx}
            className="grid gap-3 rounded-xl border border-[#243415]/14 bg-[#FEFBF0]/70 p-4 sm:grid-cols-12"
          >
            <div className="sm:col-span-4">
              <label className="block text-[10px] font-medium uppercase tracking-[0.14em] text-[#5A6B4F]">
                Medicine
              </label>
              <input
                type="text"
                value={line.brandName}
                onChange={(e) => {
                  const next = [...lines];
                  next[idx].brandName = e.target.value;
                  setLines(next);
                }}
                className="sf-input mt-1 min-h-[42px] w-full px-3 text-sm"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-[10px] font-medium uppercase tracking-[0.14em] text-[#5A6B4F]">
                Quantity
              </label>
              <input
                type="number"
                min={1}
                value={line.quantityPrescribed}
                onChange={(e) => {
                  const next = [...lines];
                  next[idx].quantityPrescribed = Number(e.target.value);
                  setLines(next);
                }}
                className="sf-input mt-1 min-h-[42px] w-full px-3 font-mono text-sm"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-[10px] font-medium uppercase tracking-[0.14em] text-[#5A6B4F]">
                Unit
              </label>
              <input
                type="text"
                value={line.unit}
                onChange={(e) => {
                  const next = [...lines];
                  next[idx].unit = e.target.value;
                  setLines(next);
                }}
                className="sf-input mt-1 min-h-[42px] w-full px-3 text-sm"
              />
            </div>
            <div className="sm:col-span-3">
              <label className="block text-[10px] font-medium uppercase tracking-[0.14em] text-[#5A6B4F]">
                Directions
              </label>
              <input
                type="text"
                value={line.directions}
                onChange={(e) => {
                  const next = [...lines];
                  next[idx].directions = e.target.value;
                  setLines(next);
                }}
                className="sf-input mt-1 min-h-[42px] w-full px-3 text-sm"
              />
            </div>
            <div className="flex items-end justify-end sm:col-span-1">
              <button
                type="button"
                aria-label="Remove line"
                onClick={() => setLines(lines.filter((_, i) => i !== idx))}
                className="min-h-[42px] px-2 text-[#8E2424] hover:opacity-75"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          </div>
        ))}

        <button
          type="button"
          onClick={() =>
            setLines([
              ...lines,
              {
                brandName: "",
                quantityPrescribed: 5,
                unit: "tablet",
                directions: "1-0-0 after breakfast",
              },
            ])
          }
          className="sf-btn-secondary inline-flex min-h-[40px] items-center gap-1.5 px-4 text-xs font-medium"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>Add Medicine</span>
        </button>

        {savedLines.length > 0 ? (
          <div className="border-t border-[#243415]/12 pt-4 text-xs">
            <p className="text-[10px] font-medium uppercase tracking-[0.14em] text-[#5A6B4F]">
              Latest Saved Lines
            </p>
            <ul className="mt-2 space-y-1.5">
              {savedLines.map((s, i) => (
                <li key={i} className="flex items-center justify-between">
                  <span>
                    {s.brand_name} × {s.quantity_prescribed}
                  </span>
                  {s.price_resolved ? (
                    <span className="font-mono text-[#1D4225]">
                      ₹{Number(s.unit_price).toFixed(2)}
                    </span>
                  ) : (
                    <span className="rounded-full border border-[#C48A1A]/40 bg-[#FEF6DE] px-2 py-0.5 text-[10px] font-medium text-[#7A4F00]">
                      PRICE UNRESOLVED
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </PortalShell>
  );
}
