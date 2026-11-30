"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2 } from "lucide-react";
import { PortalShell } from "@/components/PortalShell";
import { DEFAULT_CLINIC_ID } from "@/hooks/useWisprOmniBar";

export default function DoctorSignPage({
  params,
}: {
  params: { encounterId: string };
}) {
  const router = useRouter();
  const encounterId = params.encounterId;
  const [plainDiagnosis, setPlainDiagnosis] = useState("");
  const [advice, setAdvice] = useState(
    "Rest, apply ice pack for 15 minutes twice daily, and complete prescribed doses."
  );
  const [followupDays, setFollowupDays] = useState("5");
  const [redFlags, setRedFlags] = useState(
    "Return immediately if swelling worsens rapidly, numbness develops, or fever exceeds 101°F."
  );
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
        if (json.ok && json.encounter) {
          setPlainDiagnosis(
            json.encounter.plain_diagnosis || json.encounter.chief_complaint || ""
          );
        }
      });
  }, [encounterId]);

  const handleSignAndSend = async () => {
    if (!plainDiagnosis.trim()) {
      setError("Plain-language diagnosis is required before signing.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/dispatch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "sign_and_send",
          clinicId: DEFAULT_CLINIC_ID,
          encounterId,
          plainDiagnosis: plainDiagnosis.trim(),
          advice: advice.trim(),
          followupDays: Number(followupDays) || 5,
          redFlagWarnings: redFlags.trim(),
          signedBy: "Dr. Vikram Menon",
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Sign & Send failed");
      }
      router.push("/doctor");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not sign");
    } finally {
      setBusy(false);
    }
  };

  const steps = [
    { label: "Brief", done: true, href: `/doctor/${encounterId}/brief` },
    { label: "Consult", done: true, href: `/doctor/${encounterId}/consult` },
    { label: "Prescription", done: true, href: `/doctor/${encounterId}/rx` },
    { label: "Sign & Send", active: true, href: `/doctor/${encounterId}/sign` },
  ];

  return (
    <PortalShell
      roleLabel="Doctor"
      steps={steps}
      backHref={`/doctor/${encounterId}/rx`}
      backLabel="Prescription"
      bottomAction={
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleSignAndSend()}
          className="sf-btn-primary inline-flex min-h-[48px] items-center gap-2 px-8 text-sm font-medium disabled:opacity-40"
        >
          <CheckCircle2 className="h-4 w-4" />
          <span>{busy ? "Signing..." : "Sign & Send"}</span>
        </button>
      }
    >
      <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-[#5A6B4F]">
        STEP 4 OF 4 • IMMUTABLE AFTER SIGNING
      </p>
      <h1 className="mt-1 text-3xl font-light tracking-[-0.03em]">
        Review &amp; Sign Summary
      </h1>

      {error ? (
        <div className="mt-4 rounded-xl border border-[#9E2A2B]/35 bg-[#FDECEA] px-4 py-3 text-xs font-medium text-[#8E2424]">
          {error}
        </div>
      ) : null}

      <div className="sf-card-strong mt-6 space-y-4 p-6">
        <div>
          <label className="block text-[11px] font-medium uppercase tracking-[0.14em] text-[#5A6B4F]">
            Plain-Language Diagnosis (Shown to Patient) *
          </label>
          <input
            type="text"
            value={plainDiagnosis}
            onChange={(e) => setPlainDiagnosis(e.target.value)}
            className="sf-input mt-1 min-h-[46px] w-full px-3.5 text-sm"
          />
        </div>

        <div>
          <label className="block text-[11px] font-medium uppercase tracking-[0.14em] text-[#5A6B4F]">
            Patient Advice &amp; Home Care
          </label>
          <textarea
            rows={2}
            value={advice}
            onChange={(e) => setAdvice(e.target.value)}
            className="sf-input mt-1 w-full px-3.5 py-2.5 text-sm"
          />
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <label className="block text-[11px] font-medium uppercase tracking-[0.14em] text-[#5A6B4F]">
              Follow-Up In (Days)
            </label>
            <input
              type="number"
              min={1}
              max={180}
              value={followupDays}
              onChange={(e) => setFollowupDays(e.target.value)}
              className="sf-input mt-1 min-h-[46px] w-full px-3.5 font-mono text-sm"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-[11px] font-medium uppercase tracking-[0.14em] text-[#5A6B4F]">
              Red-Flag &ldquo;Come Back Immediately If…&rdquo;
            </label>
            <input
              type="text"
              value={redFlags}
              onChange={(e) => setRedFlags(e.target.value)}
              className="sf-input mt-1 min-h-[46px] w-full px-3.5 text-sm"
            />
          </div>
        </div>

        <p className="rounded-xl border border-[#4E7D3A]/30 bg-[#E8F4E2]/80 px-4 py-3 text-xs text-[#1D4225]">
          Clicking <strong>Sign &amp; Send</strong> automatically attaches medicine-specific precautions (timing, food, side effects), releases the signed Rx to Pharmacy, and queues the patient summary in Reception After-Visit Dispatch.
        </p>
      </div>
    </PortalShell>
  );
}
