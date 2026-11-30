"use client";

import React, { useEffect, useState } from "react";
import { PortalShell } from "@/components/PortalShell";
import { DEFAULT_CLINIC_ID, formatLocalTime } from "@/hooks/useWisprOmniBar";

interface MovementItem {
  id: string;
  brand_name: string;
  batch_number: string | null;
  movement_type: string;
  quantity_delta: number;
  reason: string;
  actor_role: string;
  created_at: string;
}

export default function PharmacyHistoryPage() {
  const [movements, setMovements] = useState<MovementItem[]>([]);

  useEffect(() => {
    fetch(`/api/pharmacy/inbox?clinicId=${DEFAULT_CLINIC_ID}`, {
      cache: "no-store",
    })
      .then((r) => r.json())
      .then((d) => {
        if (d.ok) setMovements(d.movements || []);
      });
  }, []);

  const navSteps = [
    { label: "To fill", href: "/pharmacy" },
    { label: "Stock", href: "/pharmacy/stock" },
    { label: "History", active: true, href: "/pharmacy/history" },
  ];

  return (
    <PortalShell roleLabel="Pharmacy" steps={navSteps}>
      <h1 className="text-3xl font-light tracking-[-0.03em]">Stock History</h1>
      <div className="mt-6 space-y-2">
        {movements.map((m) => (
          <div
            key={m.id}
            className="sf-card-strong flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm"
          >
            <div>
              <p className="font-medium text-[#243415]">
                {m.brand_name}{" "}
                <span className="font-mono text-xs text-[#5A6B4F]">
                  ({m.batch_number || "—"})
                </span>
              </p>
              <p className="text-xs text-[#5A6B4F]">
                {m.reason} • {m.actor_role} • {formatLocalTime(m.created_at)}
              </p>
            </div>
            <span
              className={`font-mono text-base font-medium ${
                m.quantity_delta >= 0 ? "text-[#1D4225]" : "text-[#8E2424]"
              }`}
            >
              {m.quantity_delta > 0 ? `+${m.quantity_delta}` : m.quantity_delta}
            </span>
          </div>
        ))}
      </div>
    </PortalShell>
  );
}
