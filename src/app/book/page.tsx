"use client";

import React, { useEffect, useState } from "react";
import { CheckCircle2 } from "lucide-react";
import { PortalShell } from "@/components/PortalShell";
import { DEFAULT_CLINIC_ID, formatLocalTime } from "@/hooks/useWisprOmniBar";

interface SlotItem {
  id: string;
  doctor_name: string;
  slot_start: string;
  capacity: number;
  booked_count: number;
}

export default function PatientSelfBookPage() {
  const [slots, setSlots] = useState<SlotItem[]>([]);
  const [slotId, setSlotId] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [consent, setConsent] = useState(true);
  const [done, setDone] = useState(false);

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

  const handleConfirm = async () => {
    if (!slotId || !name.trim() || !phone.trim() || !consent) return;
    const res = await fetch("/api/bookings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "create_booking",
        clinicId: DEFAULT_CLINIC_ID,
        slotId,
        patientName: name.trim(),
        phone: phone.trim(),
        intakeMode: "prebooked_call",
        callPermission: true,
        whatsappOptIn: true,
      }),
    });
    if (res.ok) setDone(true);
  };

  return (
    <PortalShell
      roleLabel="Book Visit"
      bottomAction={
        !done ? (
          <button
            type="button"
            disabled={!name.trim() || !phone.trim() || !consent}
            onClick={() => void handleConfirm()}
            className="sf-btn-primary min-h-[48px] px-7 text-sm font-medium disabled:opacity-40"
          >
            Confirm Booking
          </button>
        ) : undefined
      }
    >
      {done ? (
        <div className="sf-card-strong p-8 text-center space-y-3">
          <CheckCircle2 className="mx-auto h-10 w-10 text-[#1D4225]" />
          <h1 className="text-2xl font-light">Appointment Confirmed</h1>
          <p className="text-sm text-[#5A6B4F]">
            You will receive a pre-visit automated call 3 hours before your slot to record your symptoms.
          </p>
        </div>
      ) : (
        <div className="sf-card-strong p-6 space-y-4">
          <h1 className="text-2xl font-light tracking-[-0.02em]">
            Choose Your Appointment Slot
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
              placeholder="Your full name *"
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
              I consent to a pre-visit automated symptom intake call and WhatsApp appointment reminders.
            </span>
          </label>
        </div>
      )}
    </PortalShell>
  );
}
