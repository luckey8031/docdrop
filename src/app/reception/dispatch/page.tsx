"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Printer, Send } from "lucide-react";
import { PortalShell } from "@/components/PortalShell";
import { DEFAULT_CLINIC_ID, formatLocalTime } from "@/hooks/useWisprOmniBar";

interface SummaryRow {
  id: string;
  token_number: number;
  patient_name: string;
  patient_phone: string;
  plain_diagnosis: string;
  delivery_status: string;
  signed_at: string;
}

export default function ReceptionDispatchPage() {
  const [summaries, setSummaries] = useState<SummaryRow[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Record<string, { msg: string; link: string }>>({});

  const loadSummaries = useCallback(async () => {
    const res = await fetch(`/api/dispatch?clinicId=${DEFAULT_CLINIC_ID}`, {
      cache: "no-store",
    });
    const data = await res.json();
    if (res.ok && data.ok) setSummaries(data.summaries || []);
  }, []);

  useEffect(() => {
    void loadSummaries();
  }, [loadSummaries]);

  const handleSend = async (summaryId: string) => {
    setBusyId(summaryId);
    try {
      const res = await fetch("/api/dispatch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "send_to_patient",
          clinicId: DEFAULT_CLINIC_ID,
          summaryId,
        }),
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        setFeedback((prev) => ({
          ...prev,
          [summaryId]: {
            msg: data.whatsappMessage || `Status: ${data.deliveryStatus}`,
            link: data.patientLinkPath || "",
          },
        }));
        await loadSummaries();
      }
    } finally {
      setBusyId(null);
    }
  };

  return (
    <PortalShell roleLabel="Reception" backHref="/reception" backLabel="Today">
      <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-[#5A6B4F]">
        AFTER VISIT
      </p>
      <h1 className="mt-1 text-3xl font-light tracking-[-0.03em]">
        Signed Summaries ({summaries.length})
      </h1>

      <div className="mt-6 space-y-3">
        {summaries.length === 0 ? (
          <div className="sf-card p-8 text-center text-sm text-[#5A6B4F]">
            No doctor-signed visit summaries waiting yet.
          </div>
        ) : (
          summaries.map((row) => {
            const fb = feedback[row.id];
            return (
              <div key={row.id} className="sf-card-strong p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-medium text-[#243415]">
                      <span className="font-mono">#{row.token_number}</span> •{" "}
                      {row.patient_name} ({row.patient_phone})
                    </p>
                    <p className="text-xs text-[#5A6B4F]">
                      {row.plain_diagnosis} • Signed {formatLocalTime(row.signed_at)}
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <span
                      className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium uppercase ${
                        row.delivery_status === "sent" ||
                        row.delivery_status === "delivered" ||
                        row.delivery_status === "read"
                          ? "border-[#4E7D3A]/35 bg-[#E8F4E2] text-[#1D4225]"
                          : row.delivery_status === "failed"
                          ? "border-[#9E2A2B]/35 bg-[#FDECEA] text-[#8E2424]"
                          : "border-[#C48A1A]/40 bg-[#FEF6DE] text-[#7A4F00]"
                      }`}
                    >
                      {row.delivery_status}
                    </span>

                    <button
                      type="button"
                      disabled={busyId === row.id}
                      onClick={() => void handleSend(row.id)}
                      className="sf-btn-primary inline-flex min-h-[40px] items-center gap-1.5 px-4 text-xs font-medium"
                    >
                      <Send className="h-3.5 w-3.5" />
                      <span>
                        {busyId === row.id
                          ? "Sending..."
                          : row.delivery_status === "failed"
                          ? "Resend"
                          : "Send to patient"}
                      </span>
                    </button>

                    {row.delivery_status === "failed" ? (
                      <button
                        type="button"
                        onClick={() => window.print()}
                        className="sf-btn-secondary inline-flex min-h-[40px] items-center gap-1 px-3 text-xs font-medium"
                      >
                        <Printer className="h-3.5 w-3.5" />
                        <span>Print</span>
                      </button>
                    ) : null}
                  </div>
                </div>

                {fb ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#243415]/14 bg-[#FEFBF0] px-3 py-2 text-xs">
                    <span className="text-[#5A6B4F]">{fb.msg}</span>
                    {fb.link ? (
                      <a
                        href={fb.link}
                        className="font-medium text-[#1D4225] underline"
                      >
                        Open patient summary link →
                      </a>
                    ) : null}
                  </div>
                ) : null}
              </div>
            );
          })
        )}
      </div>
    </PortalShell>
  );
}
