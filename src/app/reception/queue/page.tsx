"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ExternalLink, PhoneCall, RefreshCw } from "lucide-react";
import { PortalShell } from "@/components/PortalShell";
import { GeminiLiveCallModal } from "@/components/GeminiLiveCallModal";
import { DEFAULT_CLINIC_ID } from "@/hooks/useWisprOmniBar";

interface QueueItem {
  id: string;
  patient_id: string;
  token_number: number;
  full_name: string;
  phone: string;
  triage_priority: string;
  status: string;
  channel: string;
  intake_confirmed: boolean;
}

export default function ReceptionQueuePage() {
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [inviteMap, setInviteMap] = useState<Record<string, string>>({});
  const [activeCallItem, setActiveCallItem] = useState<QueueItem | null>(null);

  const loadQueue = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(
        `/api/reception/callback?clinicId=${DEFAULT_CLINIC_ID}`,
        { cache: "no-store" }
      );
      const data = await res.json();
      if (res.ok && data.ok) setQueue(data.queue || []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadQueue();
    const timer = setInterval(() => void loadQueue(), 5_000);
    return () => clearInterval(timer);
  }, [loadQueue]);

  const handleCallPatient = async (item: QueueItem) => {
    await fetch("/api/reception/callback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "update_queue_status",
        clinicId: DEFAULT_CLINIC_ID,
        encounterId: item.id,
        status: "called",
        actorRole: "receptionist",
      }),
    });
    await loadQueue();
  };

  const getStatusChip = (item: QueueItem) => {
    if (item.status === "completed") {
      return {
        label: "Completed",
        cls: "border-[#243415]/15 bg-[#EEF2EA] text-[#5A6B4F]",
      };
    }
    if (item.status === "in_consult") {
      return {
        label: "In consultation",
        cls: "border-[#4E7D3A]/40 bg-[#E8F4E2] text-[#1D4225]",
      };
    }
    if (item.status === "called") {
      return {
        label: "Called",
        cls: "border-[#C48A1A]/45 bg-[#FEF6DE] text-[#7A4F00]",
      };
    }
    if (item.triage_priority === "red_flag") {
      return {
        label: "Red flag",
        cls: "border-[#9E2A2B]/35 bg-[#FDECEA] text-[#8E2424]",
      };
    }
    if (item.intake_confirmed || item.status === "intake_confirmed") {
      return {
        label: "Intake Submitted",
        cls: "border-[#4E7D3A]/35 bg-[#E8F4E2] text-[#1D4225]",
      };
    }
    return {
      label: "Waiting",
      cls: "border-[#243415]/15 bg-[#FEFBF0] text-[#5A6B4F]",
    };
  };

  const handleOpenLink = async (item: QueueItem) => {
    const res = await fetch("/api/reception/callback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "create_invite",
        clinicId: DEFAULT_CLINIC_ID,
        patientId: item.patient_id,
        encounterId: item.id,
      }),
    });
    const data = await res.json();
    if (data.invitePath) {
      setInviteMap((prev) => ({ ...prev, [item.id]: data.invitePath }));
    }
  };

  return (
    <PortalShell
      roleLabel="Reception"
      backHref="/reception"
      backLabel="Today"
      bottomAction={
        <Link
          href="/reception/register"
          className="sf-btn-primary inline-flex min-h-[48px] items-center px-7 text-sm font-medium"
        >
          + Register New Patient
        </Link>
      }
    >
      <div className="flex items-center justify-between">
        <div>
          <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-[#5A6B4F]">
            LIVE QUEUE
          </p>
          <h1 className="mt-1 text-3xl font-light tracking-[-0.03em]">
            Today&apos;s Queue ({queue.length})
          </h1>
        </div>
        <button
          type="button"
          onClick={() => void loadQueue()}
          className="sf-btn-secondary inline-flex min-h-[40px] items-center gap-1.5 px-4 text-xs font-medium"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          <span>Refresh</span>
        </button>
      </div>

      <div className="mt-6 space-y-2.5">
        {queue.length === 0 ? (
          <div className="sf-card p-8 text-center text-sm text-[#5A6B4F]">
            No waiting patients right now.
          </div>
        ) : (
          queue.map((item) => {
            const chip = getStatusChip(item);
            const invite = inviteMap[item.id];
            return (
              <div
                key={item.id}
                className="sf-card-strong flex flex-wrap items-center justify-between gap-3 p-4"
              >
                <div className="flex flex-wrap items-center gap-3">
                  <span className="font-mono text-sm font-medium text-[#243415]">
                    #{item.token_number}
                  </span>
                  <div>
                    <p className="text-sm font-medium text-[#243415]">
                      {item.full_name}
                    </p>
                    <p className="font-mono text-xs text-[#5A6B4F]">
                      {item.phone} • {item.channel}
                    </p>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${chip.cls}`}
                  >
                    {item.triage_priority === "red_flag" ? (
                      <AlertTriangle className="h-3 w-3" />
                    ) : null}
                    <span>{chip.label}</span>
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setActiveCallItem(item)}
                    className="sf-btn-primary inline-flex min-h-[38px] items-center gap-1.5 px-4 text-xs font-medium"
                  >
                    <PhoneCall className="h-3.5 w-3.5" />
                    <span>AI Voice Call</span>
                  </button>
                  {item.status !== "called" &&
                  item.status !== "in_consult" &&
                  item.status !== "completed" ? (
                    <button
                      type="button"
                      onClick={() => void handleCallPatient(item)}
                      className="sf-btn-secondary min-h-[38px] px-4 text-xs font-medium"
                    >
                      Call to Cabin
                    </button>
                  ) : null}
                  {invite ? (
                    <a
                      href={invite}
                      className="sf-btn-primary inline-flex min-h-[38px] items-center gap-1.5 px-4 text-xs font-medium"
                    >
                      <span>Open Patient Link</span>
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleOpenLink(item)}
                      className="sf-btn-secondary min-h-[38px] px-4 text-xs font-medium"
                    >
                      Issue Intake Link
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      <GeminiLiveCallModal
        open={Boolean(activeCallItem)}
        onClose={() => setActiveCallItem(null)}
        mode="standalone"
        customContext={
          activeCallItem
            ? `Outbound AI intake call initiated by Reception Queue for Patient ${activeCallItem.full_name} (Token #${activeCallItem.token_number}, Phone: ${activeCallItem.phone}, Triage: ${activeCallItem.triage_priority}). Address the patient by name and collect disease-specific symptom details.`
            : undefined
        }
        onComplete={() => {
          setActiveCallItem(null);
          void loadQueue();
        }}
      />
    </PortalShell>
  );
}
