"use client";

import React, { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Clock } from "lucide-react";
import { PortalShell } from "@/components/PortalShell";
import { DEFAULT_CLINIC_ID, formatLocalTime } from "@/hooks/useWisprOmniBar";

interface SlotRow {
  id: string;
  doctor_name: string;
  slot_start: string;
  slot_end: string;
  capacity: number;
  booked_count: number;
}

interface BookingRow {
  id: string;
  patient_name: string;
  patient_phone: string;
  doctor_name: string;
  slot_start: string;
  status: string;
  token_number: number | null;
}

export default function ReceptionBookingsPage() {
  const [slots, setSlots] = useState<SlotRow[]>([]);
  const [bookings, setBookings] = useState<BookingRow[]>([]);
  const [selectedSlotId, setSelectedSlotId] = useState("");
  const [patientName, setPatientName] = useState("");
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const loadBookings = useCallback(async () => {
    const res = await fetch(`/api/bookings?clinicId=${DEFAULT_CLINIC_ID}`, {
      cache: "no-store",
    });
    const data = await res.json();
    if (res.ok && data.ok) {
      setSlots(data.slots || []);
      setBookings(data.bookings || []);
      if (!selectedSlotId && data.slots?.length > 0) {
        setSelectedSlotId(data.slots[0].id);
      }
    }
  }, [selectedSlotId]);

  useEffect(() => {
    void loadBookings();
  }, [loadBookings]);

  const handleBook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSlotId || !patientName.trim() || !phone.trim()) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch("/api/bookings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create_booking",
          clinicId: DEFAULT_CLINIC_ID,
          slotId: selectedSlotId,
          patientName: patientName.trim(),
          phone: phone.trim(),
          intakeMode: "prebooked_call",
        }),
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        setNotice(
          `Booked ${patientName.trim()}. Self-booking link: ${data.selfBookPath}`
        );
        setPatientName("");
        setPhone("");
        await loadBookings();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleArrived = async (bookingId: string) => {
    const res = await fetch("/api/bookings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "mark_arrived",
        clinicId: DEFAULT_CLINIC_ID,
        bookingId,
      }),
    });
    const data = await res.json();
    if (res.ok && data.ok) {
      setNotice(`Patient arrived — Token #${data.tokenNumber} added to Doctor Queue.`);
      await loadBookings();
    }
  };

  return (
    <PortalShell roleLabel="Reception" backHref="/reception" backLabel="Today">
      <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-[#5A6B4F]">
        PRE-BOOKINGS &amp; AUTOMATED CALLS
      </p>
      <h1 className="mt-1 text-3xl font-light tracking-[-0.03em]">
        Appointment Slots
      </h1>

      {notice ? (
        <div className="mt-4 rounded-xl border border-[#4E7D3A]/35 bg-[#E8F4E2] px-4 py-3 text-xs font-medium text-[#1D4225]">
          {notice}
        </div>
      ) : null}

      {/* Quick Book into Slot */}
      <form
        onSubmit={handleBook}
        className="sf-card-strong mt-6 grid gap-3 p-5 sm:grid-cols-4"
      >
        <div className="sm:col-span-2">
          <label className="block text-[11px] font-medium uppercase tracking-[0.14em] text-[#5A6B4F]">
            Slot
          </label>
          <select
            value={selectedSlotId}
            onChange={(e) => setSelectedSlotId(e.target.value)}
            className="sf-input mt-1 min-h-[44px] w-full px-3 text-xs"
          >
            {slots.map((s) => (
              <option key={s.id} value={s.id}>
                {formatLocalTime(s.slot_start)} • {s.doctor_name} ({s.booked_count}/
                {s.capacity})
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-[11px] font-medium uppercase tracking-[0.14em] text-[#5A6B4F]">
            Patient Name
          </label>
          <input
            type="text"
            required
            value={patientName}
            onChange={(e) => setPatientName(e.target.value)}
            placeholder="Full name"
            className="sf-input mt-1 min-h-[44px] w-full px-3 text-sm"
          />
        </div>
        <div>
          <label className="block text-[11px] font-medium uppercase tracking-[0.14em] text-[#5A6B4F]">
            Phone
          </label>
          <input
            type="tel"
            required
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="10-digit mobile"
            className="sf-input mt-1 min-h-[44px] w-full px-3 text-sm"
          />
        </div>
        <div className="sm:col-span-4 flex justify-end">
          <button
            type="submit"
            disabled={busy}
            className="sf-btn-primary min-h-[44px] px-6 text-xs font-medium"
          >
            {busy ? "Booking..." : "Book Slot"}
          </button>
        </div>
      </form>

      {/* Booked Patients List */}
      <div className="mt-6 space-y-2.5">
        {bookings.length === 0 ? (
          <div className="sf-card p-6 text-center text-sm text-[#5A6B4F]">
            No pre-booked visits yet.
          </div>
        ) : (
          bookings.map((b) => (
            <div
              key={b.id}
              className="sf-card-strong flex flex-wrap items-center justify-between gap-3 p-4"
            >
              <div>
                <p className="text-sm font-medium text-[#243415]">
                  {b.patient_name}{" "}
                  <span className="font-mono text-xs text-[#5A6B4F]">
                    ({b.patient_phone})
                  </span>
                </p>
                <p className="mt-0.5 flex items-center gap-1.5 text-xs text-[#5A6B4F]">
                  <Clock className="h-3.5 w-3.5" />
                  <span>
                    {formatLocalTime(b.slot_start)} • {b.doctor_name} •{" "}
                    <strong className="uppercase">{b.status}</strong>
                    {b.token_number ? ` • Token #${b.token_number}` : ""}
                  </span>
                </p>
              </div>
              {b.status === "booked" || b.status === "intake_done" ? (
                <button
                  type="button"
                  onClick={() => void handleArrived(b.id)}
                  className="sf-btn-primary inline-flex min-h-[40px] items-center gap-1.5 px-4 text-xs font-medium"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>Arrived</span>
                </button>
              ) : null}
            </div>
          ))
        )}
      </div>
    </PortalShell>
  );
}
