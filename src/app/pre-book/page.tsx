"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { CheckCircle2 } from "lucide-react";
import { PortalShell } from "@/components/PortalShell";
import { VoiceIntakeCall } from "@/components/VoiceIntakeCall";
import { Breadcrumbs } from "@/components/Breadcrumbs";
import { DEFAULT_CLINIC_ID, formatLocalTime } from "@/hooks/useWisprOmniBar";
import type { ClinicalCallSummary } from "@/lib/voiceCallEngine";

interface SlotItem {
  id: string;
  doctor_name: string;
  slot_start: string;
  capacity: number;
  booked_count: number;
}

export default function PreBookAppointmentPage() {
  const [slots, setSlots] = useState<SlotItem[]>([]);
  const [slotId, setSlotId] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [consent, setConsent] = useState(true);
  const [callSummary, setCallSummary] = useState<ClinicalCallSummary | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState<{
    doctorName: string;
    slotTime: string;
    hasSummary: boolean;
  } | null>(null);

  useEffect(() => {
    fetch(`/api/bookings?clinicId=${DEFAULT_CLINIC_ID}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        if (d.ok && d.slots?.length) {
          setSlots(d.slots);
          setSlotId(d.slots[0].id);
        }
      });
  }, []);

  const selectedSlot = slots.find((s) => s.id === slotId) ?? null;

  const handleConfirm = async () => {
    if (!slotId || !name.trim() || !phone.trim() || !consent) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/bookings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create_booking",
          clinicId: DEFAULT_CLINIC_ID,
          slotId,
          patientName: name.trim(),
          phone: phone.trim(),
          age: callSummary?.patient_info?.age ?? 35,
          language: callSummary?.detected_language || "en-IN",
          intakeMode: "prebooked_call",
          callPermission: true,
          whatsappOptIn: true,
          callSummaryId: callSummary?.call_summary_id,
          doctorBrief: callSummary?.doctor_brief,
          detectedLanguage: callSummary?.locked_language_label,
          chiefComplaint: callSummary?.chief_complaint,
          redFlags: Array.isArray(callSummary?.red_flags)
            ? callSummary.red_flags
            : [],
          notes: callSummary
            ? `Pre-visit AI voice summary (${callSummary.locked_language_label}): ${callSummary.chief_complaint}`
            : undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error || "Booking failed");
      }
      setConfirmed({
        doctorName: selectedSlot?.doctor_name || "Doctor",
        slotTime: selectedSlot ? formatLocalTime(selectedSlot.slot_start) : "",
        hasSummary: Boolean(callSummary),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not confirm booking.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <PortalShell
      roleLabel="Pre-Booking"
      backHref="/"
      backLabel="Home"
      bottomAction={
        !confirmed ? (
          <button
            type="button"
            disabled={busy || !name.trim() || !phone.trim() || !consent}
            onClick={() => void handleConfirm()}
            className="sf-btn-primary min-h-[48px] px-7 text-sm font-medium disabled:opacity-40"
          >
            {busy ? "Confirming..." : "Confirm Appointment Slot →"}
          </button>
        ) : (
          <Link
            href="/doctor"
            className="sf-btn-primary inline-flex min-h-[48px] items-center px-7 text-sm font-medium"
          >
            View on Doctor Queue →
          </Link>
        )
      }
    >
      {error ? (
        <div
          role="alert"
          className="mb-4 rounded-xl border border-[#9E2A2B]/35 bg-[#FDECEA] px-4 py-3 text-xs font-medium text-[#8E2424]"
        >
          {error}
        </div>
      ) : null}

      <Breadcrumbs
        items={[
          { label: "Home", href: "/" },
          { label: "Pre-Book Appointment", href: "/pre-book" },
        ]}
      />

      {confirmed ? (
        <div className="sf-card-strong p-8 text-center space-y-4">
          <CheckCircle2 className="mx-auto h-10 w-10 text-[#1D4225]" />
          <h1 className="text-2xl font-light">Appointment Confirmed</h1>
          <p className="text-sm text-[#5A6B4F]">
            Slot: <strong className="text-[#243415]">{confirmed.slotTime}</strong> with{" "}
            <strong className="text-[#243415]">{confirmed.doctorName}</strong>
          </p>
          {confirmed.hasSummary ? (
            <div className="mx-auto inline-flex items-center gap-2 rounded-full border border-[#4E7D3A]/40 bg-[#E8F4E2] px-4 py-1.5 text-xs font-medium text-[#1D4225]">
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>Pre-visit summary attached for {confirmed.doctorName}</span>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="space-y-5">
          <div className="sf-card-strong p-6 space-y-4">
            <h1 className="text-2xl font-light tracking-[-0.02em]">
              1. Choose Doctor &amp; Appointment Slot
            </h1>
            <div className="space-y-2">
              {slots.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setSlotId(s.id)}
                  className={`flex w-full items-center justify-between rounded-xl border p-3.5 text-left text-sm ${
                    slotId === s.id
                      ? "border-[#243B27] bg-[#E8F4E2]/80"
                      : "border-[#243415]/14 bg-[#FEFBF0]/70"
                  }`}
                >
                  <span className="font-medium">{formatLocalTime(s.slot_start)}</span>
                  <span className="text-xs text-[#5A6B4F]">{s.doctor_name}</span>
                </button>
              ))}
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <input
                type="text"
                placeholder="Patient full name *"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="sf-input min-h-[46px] px-3.5 text-sm"
              />
              <input
                type="tel"
                placeholder="10-digit mobile number *"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="sf-input min-h-[46px] px-3.5 text-sm"
              />
            </div>

            <label className="flex items-start gap-2.5 text-xs text-[#5A6B4F]">
              <input
                type="checkbox"
                checked={consent}
                onChange={(e) => setConsent(e.target.checked)}
                className="mt-0.5 accent-[#243B27]"
              />
              <span>
                I consent to share my pre-visit symptom summary with the doctor and receive appointment reminders.
              </span>
            </label>
          </div>

          {/* Embedded Auto-Language-Locked AI Voice Intake */}
          <VoiceIntakeCall
            mode="prebooking"
            doctorName={selectedSlot?.doctor_name ?? null}
            slotTime={selectedSlot ? formatLocalTime(selectedSlot.slot_start) : null}
            onComplete={(summary) => {
              setCallSummary(summary);
              const extractedName =
                summary.patient_info?.name ||
                (summary as unknown as { patient_name?: string }).patient_name ||
                "";
              if (!name.trim() && extractedName && extractedName !== "Walk-in Voice Patient") {
                setName(extractedName);
              }
            }}
          />

          {callSummary ? (
            <div className="inline-flex items-center gap-2 rounded-full border border-[#4E7D3A]/40 bg-[#E8F4E2] px-4 py-1.5 text-xs font-medium text-[#1D4225]">
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>
                Pre-visit summary attached for{" "}
                {selectedSlot?.doctor_name || "Doctor"}
              </span>
            </div>
          ) : null}
        </div>
      )}
    </PortalShell>
  );
}
