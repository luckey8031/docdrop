"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  NotebookPen,
} from "lucide-react";
import { PortalShell } from "@/components/PortalShell";
import { VoiceField } from "@/components/VoiceField";
import { WisprMcpSheet } from "@/components/WisprMcpSheet";
import { WisprVoiceCapture } from "@/components/WisprVoiceCapture";
import { DEFAULT_CLINIC_ID } from "@/hooks/useWisprOmniBar";
import {
  applyDoctorVoiceCorrection,
  extractDoctorVoiceDraft,
  type DoctorVoiceDraft,
} from "@/lib/doctorVoiceExtractor";

export default function DoctorConsultPage({
  params,
}: {
  params: { encounterId: string };
}) {
  const router = useRouter();
  const encounterId = params.encounterId;
  const [clinicalNotes, setClinicalNotes] = useState("");
  const [examNotes, setExamNotes] = useState("");
  const [plainDiagnosis, setPlainDiagnosis] = useState("");
  const [voiceTranscript, setVoiceTranscript] = useState("");
  const [voiceDraft, setVoiceDraft] = useState<DoctorVoiceDraft | null>(null);
  const [voiceStatus, setVoiceStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [wisprOpen, setWisprOpen] = useState(false);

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
          setClinicalNotes(json.encounter.clinical_notes || "");
          setExamNotes(json.encounter.exam_notes || "");
          setPlainDiagnosis(json.encounter.plain_diagnosis || "");
        }
      });
  }, [encounterId]);

  const applyDraftToConsultFields = (d: DoctorVoiceDraft) => {
    if (d.findings.value) setExamNotes(d.findings.value);
    if (d.assessment.value) setPlainDiagnosis(d.assessment.value);
    const lines: string[] = [];
    if (d.findings.value) lines.push(`Findings: ${d.findings.value}`);
    if (d.assessment.value) lines.push(`Assessment: ${d.assessment.value}`);
    if (d.tests.length > 0) {
      lines.push(`Tests: ${d.tests.map((t) => t.name).join(", ")}`);
    }
    if (d.follow_up.value) lines.push(`Follow-up: ${d.follow_up.value}`);
    const historyMeds = d.medications.filter((m) => m.category === "history");
    if (historyMeds.length > 0) {
      lines.push(
        `Medication History: ${historyMeds.map((m) => m.evidence).join("; ")}`
      );
    }
    const proposedMeds = d.medications.filter((m) => m.category === "proposed");
    if (proposedMeds.length > 0) {
      lines.push(
        `Proposed Treatment (not ordered): ${proposedMeds
          .map((m) => m.evidence)
          .join("; ")}`
      );
    }
    if (lines.length > 0) setClinicalNotes(lines.join("\n"));
  };

  const handleConfirmOrdersForPharmacy = async () => {
    if (!voiceDraft) return;
    const orderMeds = voiceDraft.medications.filter((m) => m.category === "order");
    if (orderMeds.length === 0) return;

    setBusy(true);
    setVoiceStatus(null);
    try {
      const rxCommand = orderMeds
        .map((m) =>
          [m.name, m.strength, m.dose, m.frequency, m.duration]
            .filter(Boolean)
            .join(" ")
        )
        .join(", ");
      const res = await fetch("/api/rx", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clinicId: DEFAULT_CLINIC_ID,
          encounterId,
          command: rxCommand,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error || "Could not confirm order draft");
      }
      setVoiceDraft({ ...voiceDraft, confirmed_for_pharmacy: true });
      setVoiceStatus(
        `Confirmed ${orderMeds.length} medication order(s) into the prescription draft. Review & sign on the next step.`
      );
    } catch (err) {
      setVoiceStatus(
        err instanceof Error ? err.message : "Could not confirm orders."
      );
    } finally {
      setBusy(false);
    }
  };

  const handleSaveAndNext = async () => {
    setBusy(true);
    try {
      await fetch("/api/dispatch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "save_consult",
          clinicId: DEFAULT_CLINIC_ID,
          encounterId,
          clinicalNotes,
          examNotes,
          plainDiagnosis,
        }),
      });
      router.push(`/doctor/${encounterId}/rx`);
    } finally {
      setBusy(false);
    }
  };

  const steps = [
    { label: "Brief", done: true, href: `/doctor/${encounterId}/brief` },
    { label: "Consult", active: true, href: `/doctor/${encounterId}/consult` },
    { label: "Prescription", href: `/doctor/${encounterId}/rx` },
    { label: "Sign & Send", href: `/doctor/${encounterId}/sign` },
  ];

  const orderMeds =
    voiceDraft?.medications.filter((m) => m.category === "order") ?? [];

  return (
    <PortalShell
      roleLabel="Doctor"
      steps={steps}
      backHref={`/doctor/${encounterId}/brief`}
      backLabel="Brief"
      bottomAction={
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleSaveAndNext()}
          className="sf-btn-primary inline-flex min-h-[48px] items-center gap-2 px-7 text-sm font-medium disabled:opacity-40"
        >
          <span>{busy ? "Saving..." : "Next: Prescription"}</span>
          <ArrowRight className="h-4 w-4" />
        </button>
      }
    >
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-[#5A6B4F]">
            STEP 2 OF 4
          </p>
          <h1 className="mt-1 text-3xl font-light tracking-[-0.03em]">
            Consultation Notes &amp; Voice Orders
          </h1>
        </div>
        <button
          type="button"
          onClick={() => setWisprOpen(true)}
          className="sf-btn-secondary inline-flex min-h-[40px] items-center gap-1.5 px-4 text-xs font-medium"
        >
          <NotebookPen className="h-3.5 w-3.5 text-[#243B27]" />
          <span>Import Wispr Note (MCP)</span>
        </button>
      </div>

      <div className="mt-5">
        <WisprVoiceCapture
          scope={{
            role: "doctor",
            screen: "doctor_consult",
            clinicId: DEFAULT_CLINIC_ID,
            encounterId,
          }}
          title="Doctor Voice Notes & Orders (Wispr Flow)"
          placeholder='e.g. "Findings: throat congested, lungs clear. Already taking Metformin 500. Start Dolo 650 mg 1 tablet din mein do baar for 3 days. CBC test. Follow up in 3 days."'
          transcript={voiceTranscript}
          onTranscriptChange={setVoiceTranscript}
          hasDraft={Boolean(voiceDraft)}
          followUpPrompt={voiceDraft?.follow_up_question}
          statusMessage={voiceStatus}
          onFinalTranscript={(finalText) => {
            const extracted = extractDoctorVoiceDraft(finalText);
            setVoiceDraft(extracted);
            applyDraftToConsultFields(extracted);
          }}
          onCorrectionTranscript={(corrText) => {
            if (!voiceDraft) return;
            const patched = applyDoctorVoiceCorrection(voiceDraft, corrText);
            setVoiceDraft(patched);
            setVoiceTranscript(patched.transcript);
            applyDraftToConsultFields(patched);
            setVoiceStatus("Applied follow-up voice correction to doctor draft.");
          }}
        />
      </div>

      {voiceDraft ? (
        <div className="sf-card-strong mt-4 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[#243415]">
              Extracted Consultation Draft (Review before confirming orders)
            </h2>
            {voiceDraft.confirmed_for_pharmacy ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#E8F4E2] px-3 py-1 text-xs font-medium text-[#1D4225]">
                <CheckCircle2 className="h-3.5 w-3.5" />
                Orders Confirmed
              </span>
            ) : null}
          </div>

          {voiceDraft.warnings.length > 0 ? (
            <div className="space-y-1">
              {voiceDraft.warnings.map((w) => (
                <div
                  key={w}
                  className="flex items-center gap-2 rounded-xl border border-[#9A5B13]/30 bg-[#FDF6E7] px-3 py-2 text-xs font-medium text-[#7A450A]"
                >
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  <span>{w}</span>
                </div>
              ))}
            </div>
          ) : null}

          {voiceDraft.medications.length > 0 ? (
            <div className="space-y-2">
              <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-[#5A6B4F]">
                Medications Mentioned (History vs Proposed vs Actual Order)
              </p>
              {voiceDraft.medications.map((m, idx) => (
                <div
                  key={`${m.name}-${idx}`}
                  className="rounded-xl border border-[#243415]/15 bg-[#FEFBF0]/80 p-3 text-xs space-y-1"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-[#243415]">
                      {m.name} {m.strength ? `(${m.strength})` : ""}
                    </span>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium uppercase ${
                        m.category === "order"
                          ? "bg-[#243B27] text-white"
                          : m.category === "proposed"
                          ? "bg-[#FDF6E7] text-[#7A450A] border border-[#9A5B13]/30"
                          : "bg-[#EEF2EA] text-[#5A6B4F]"
                      }`}
                    >
                      {m.category}
                    </span>
                  </div>
                  <p className="text-[#5A6B4F]">
                    Dose: {m.dose || "—"} • Route: {m.route || "—"} • Freq:{" "}
                    {m.frequency || "—"} • Duration: {m.duration || "—"}
                  </p>
                  <p className="text-[11px] text-[#5A6B4F]">
                    From transcript: &ldquo;{m.evidence}&rdquo;
                  </p>
                </div>
              ))}

              {orderMeds.length > 0 && !voiceDraft.confirmed_for_pharmacy ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleConfirmOrdersForPharmacy()}
                  className="sf-btn-primary min-h-[42px] px-5 text-xs font-medium disabled:opacity-40"
                >
                  Confirm {orderMeds.length} Order(s) for Prescription →
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="sf-card-strong mt-5 space-y-5 p-6">
        <VoiceField
          id="consult-notes"
          label="Clinical History & Assessment"
          value={clinicalNotes}
          onChange={setClinicalNotes}
          placeholder="Concise history and clinical findings..."
          rows={3}
        />
        <VoiceField
          id="consult-exam"
          label="Physical Examination"
          value={examNotes}
          onChange={setExamNotes}
          placeholder="e.g. Mild tenderness over lateral malleolus, full neurovascular status intact..."
          rows={2}
        />
        <VoiceField
          id="consult-dx"
          label="Working Diagnosis (Plain Language)"
          value={plainDiagnosis}
          onChange={setPlainDiagnosis}
          placeholder="e.g. Left ankle sprain (mild)"
          multiline={false}
        />
      </div>

      <WisprMcpSheet
        open={wisprOpen}
        onClose={() => setWisprOpen(false)}
        clinicId={DEFAULT_CLINIC_ID}
        encounterId={encounterId}
        onInsertText={(rawText) => {
          if (rawText.trim()) {
            setClinicalNotes((prev) =>
              prev ? `${prev}\n${rawText.trim()}` : rawText.trim()
            );
          }
        }}
      />
    </PortalShell>
  );
}
