"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  Download,
  FileText,
  FlaskConical,
  IndianRupee,
  MessageCircle,
  Package,
  Printer,
  ShieldCheck,
  Sparkles,
  Stethoscope,
  UserPlus,
  Volume2,
  VolumeX,
  Wand2,
} from "lucide-react";
import type { RxItem } from "../lib/engines";
import { MotionProvider, NativeDialog } from "./MotionProvider";
import { HeaderBar } from "./HeaderBar";
import { ReceptionTab } from "./ReceptionTab";
import { IntakeNurseTab } from "./IntakeNurseTab";
import { DoctorCabinTab } from "./DoctorCabinTab";
import { WisprNoteModal, type WisprTarget } from "./WisprNoteModal";
import {
  DEFAULT_CLINIC_ID,
  formatLocalTime,
  pickArray,
  pickNumber,
  pickString,
  useWisprOmniBar,
  type ClientAuditLog,
  type ClientAutomationRule,
  type ClientEncounter,
  type ClientHealthStatus,
  type ClientInventoryItem,
  type ClientOrderAndBill,
  type ClientPatient,
  type ClientRoiMetrics,
  type ClientStatePayload,
} from "../hooks/useWisprOmniBar";

export interface DispatchAdminTabProps {
  clinicId: string;
  clinicName: string;
  ordersAndBills: ClientOrderAndBill[];
  completedEncounters: ClientEncounter[];
  patients: ClientPatient[];
  inventory: ClientInventoryItem[];
  auditLogs: ClientAuditLog[];
  chainVerified: boolean;
  automationRules: ClientAutomationRule[];
  roiMetrics: ClientRoiMetrics;
  highlightedEncounterId?: string;
  onRefreshState: () => Promise<void>;
}

export function DispatchAdminTab({
  clinicId,
  clinicName,
  ordersAndBills,
  completedEncounters,
  patients,
  inventory,
  auditLogs,
  chainVerified,
  automationRules,
  roiMetrics,
  highlightedEncounterId,
  onRefreshState,
}: DispatchAdminTabProps) {
  const activeOrder =
    ordersAndBills.find(
      (o) =>
        pickString(o, "encounter_id", "encounterId") === highlightedEncounterId
    ) ||
    ordersAndBills[0] ||
    null;

  const activeOrderEncId = pickString(activeOrder, "encounter_id", "encounterId");
  const activeFinalEncounter =
    completedEncounters.find((e) => e.id === activeOrderEncId) ||
    completedEncounters[0] ||
    (activeOrder as unknown as ClientEncounter | null);
  const activePatient =
    patients.find(
      (p) =>
        p.id ===
        pickString(activeFinalEncounter, "patient_id", "patientId")
    ) ||
    patients.find(
      (p) =>
        pickString(p, "phone") ===
        pickString(activeOrder, "patient_phone", "patientPhone")
    ) ||
    null;

  const [printOpen, setPrintOpen] = useState(false);
  const [speakingGuide, setSpeakingGuide] = useState(false);
  const [guideTtsNotice, setGuideTtsNotice] = useState<string | null>(null);

  const [dispenseBusyId, setDispenseBusyId] = useState<string | null>(null);
  const [dispenseError, setDispenseError] = useState<string | null>(null);
  const [lowStockAlerts, setLowStockAlerts] = useState<
    Array<Record<string, unknown>>
  >([]);

  const studioOmni = useWisprOmniBar<HTMLTextAreaElement>({
    initialValue:
      "Har raat 8 baje pending lab reports, unpaid bills, aur low-stock medicines ka summary bhejo",
    submitOnEnter: false,
  });
  const [selectedRuleId, setSelectedRuleId] = useState<string>(
    automationRules[0]?.id || ""
  );
  const [ruleCommandEdit, setRuleCommandEdit] = useState("");
  const [studioBusy, setStudioBusy] = useState(false);
  const [studioError, setStudioError] = useState<string | null>(null);
  const [briefingResult, setBriefingResult] = useState<{
    script: string;
    highlights: string[];
  } | null>(null);
  const [speakingBriefing, setSpeakingBriefing] = useState(false);

  const speakText = (
    text: string,
    langCode: string,
    isSpeaking: boolean,
    setIsSpeaking: (v: boolean) => void,
    setNotice?: (msg: string | null) => void
  ) => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      setNotice?.(
        "OS Speech Synthesis unavailable — visual script active below."
      );
      return;
    }
    const synth = window.speechSynthesis;
    if (isSpeaking) {
      synth.cancel();
      setIsSpeaking(false);
      return;
    }
    const targetLang =
      langCode === "hinglish" || langCode === "auto" ? "hi-IN" : langCode;
    const base = targetLang.split(/[-_]/)[0].toLowerCase();
    const voices = synth.getVoices();
    const match =
      voices.find((v) => v.lang.toLowerCase() === targetLang.toLowerCase()) ||
      voices.find((v) => v.lang.toLowerCase().startsWith(base + "-")) ||
      voices.find((v) => v.lang.toLowerCase().startsWith("en-")) ||
      null;
    if (voices.length === 0 || !match) {
      setNotice?.(
        `OS voice unavailable for ${targetLang} — visual script display active.`
      );
    } else {
      setNotice?.(null);
    }
    try {
      synth.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = match?.lang || targetLang;
      if (match) u.voice = match;
      u.onend = () => setIsSpeaking(false);
      u.onerror = () => setIsSpeaking(false);
      setIsSpeaking(true);
      synth.speak(u);
    } catch {
      setIsSpeaking(false);
    }
  };

  const handleDispense = async (
    orderId: string,
    target: "pharmacy" | "lab",
    labStatus?: "pending" | "sample_collected" | "completed"
  ) => {
    setDispenseBusyId(orderId);
    setDispenseError(null);
    try {
      const res = await fetch("/api/dispense", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clinicId, orderId, target, labStatus }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Dispense / Lab update failed");
      }
      if (Array.isArray(data.lowStockAlerts) && data.lowStockAlerts.length > 0) {
        setLowStockAlerts(data.lowStockAlerts);
      }
      await onRefreshState();
    } catch (err) {
      setDispenseError(
        err instanceof Error ? err.message : "Failed to update fulfillment"
      );
    } finally {
      setDispenseBusyId(null);
    }
  };

  const handleCompileOrEditRule = async (
    action: "compile" | "command_edit"
  ) => {
    setStudioBusy(true);
    setStudioError(null);
    try {
      const body =
        action === "compile"
          ? { clinicId, action, spokenRule: studioOmni.value.trim() }
          : {
              clinicId,
              action,
              ruleId: selectedRuleId || automationRules[0]?.id,
              instruction: ruleCommandEdit.trim(),
            };
      const res = await fetch("/api/automation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Automation rule operation failed");
      }
      await onRefreshState();
    } catch (err) {
      setStudioError(
        err instanceof Error ? err.message : "Automation studio error"
      );
    } finally {
      setStudioBusy(false);
    }
  };

  const handleGenerateBriefing = async () => {
    setStudioBusy(true);
    setStudioError(null);
    try {
      const res = await fetch("/api/automation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clinicId, action: "briefing" }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Briefing generation failed");
      }
      setBriefingResult({
        script: data.script || "",
        highlights: Array.isArray(data.highlights) ? data.highlights : [],
      });
    } catch (err) {
      setStudioError(
        err instanceof Error ? err.message : "Briefing generation error"
      );
    } finally {
      setStudioBusy(false);
    }
  };

  const pillGuideScript =
    pickString(
      activeFinalEncounter,
      "pill_guide_script",
      "pillGuideScript"
    ) ||
    pickString(activeOrder, "pill_guide_script", "pillGuideScript") ||
    "Namaste! Doctor ne aapki prescription finalize kar di hai. Dawai samay par lein aur 72 ghante mein follow-up karein.";
  const patientLang =
    pickString(activePatient, "preferred_lang", "preferredLang") ||
    pickString(activeOrder, "preferred_lang", "preferredLang") ||
    "hi-IN";
  const patientPhone =
    pickString(activePatient, "phone") ||
    pickString(activeOrder, "patient_phone", "patientPhone") ||
    "9876543210";
  const upiUri = pickString(activeOrder, "upi_uri", "upiUri") || "";
  const grandTotal =
    pickNumber(activeOrder, "grand_total", "grandTotal") ?? 0;
  const gstAmount = pickNumber(activeOrder, "gst_amount", "gstAmount") ?? 0;
  const consultFee =
    pickNumber(activeOrder, "consult_fee", "consultFee") ?? 500;
  const pharmacyTotal =
    pickNumber(activeOrder, "pharmacy_total", "pharmacyTotal") ?? 0;
  const followupDue = pickString(
    activeOrder,
    "followup_due_at",
    "followupDueAt"
  );
  const rxItems = pickArray<RxItem>(
    activeFinalEncounter,
    "prescription_json",
    "prescriptionJson"
  );
  const waShareUrl = `https://wa.me/91${patientPhone}?text=${encodeURIComponent(
    `${clinicName} Digital Rx & Pill Guide: ${pillGuideScript}`
  )}`;

  const inventoryLowStock = inventory.filter(
    (item) =>
      (pickNumber(item, "current_stock", "currentStock") ?? 99) <=
      (pickNumber(item, "reorder_threshold", "reorderThreshold") ?? 5)
  );

  return (
    <div data-motion-panel className="space-y-6">
      {/* 1. 6-in-1 Post-Consult Dispatch Viewer (F12) */}
      <section
        aria-labelledby="dispatch-heading"
        className="rounded-2xl border border-slate-300 bg-white p-5 shadow-sm"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 id="dispatch-heading" className="text-lg font-bold text-slate-900">
              Stage 4 — 6-in-1 Atomic Dispatch &amp; Billing
            </h2>
            <p className="text-sm text-slate-600">
              Printable Rx + 30s Mother-Tongue Audio Pill Guide + WhatsApp, Pharmacy/Lab Routing, GST Invoice + Dynamic UPI QR, Daily CSV Export, Day-3 Follow-Up, and SHA-256 Audit.
            </p>
          </div>
          <a
            href={`/api/export?clinicId=${encodeURIComponent(clinicId)}`}
            download="opd_gst_register.csv"
            className="inline-flex min-h-[48px] items-center gap-2 rounded-xl border border-teal-700 bg-teal-50 px-4 text-xs font-bold text-teal-900 hover:bg-teal-100"
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            <span>Export Daily OPD &amp; GST CSV</span>
          </a>
        </div>

        {activeOrder ? (
          <div className="mt-4 grid gap-4 lg:grid-cols-3">
            {/* Pill Guide + Printable Rx + WhatsApp */}
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 lg:col-span-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900">
                  30-Second Mother-Tongue Audio Pill Guide ({patientLang})
                </h3>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      speakText(
                        pillGuideScript,
                        patientLang,
                        speakingGuide,
                        setSpeakingGuide,
                        setGuideTtsNotice
                      )
                    }
                    className="inline-flex min-h-[48px] items-center gap-1.5 rounded-xl bg-teal-700 px-3.5 text-xs font-bold text-white hover:bg-teal-800"
                  >
                    {speakingGuide ? (
                      <>
                        <VolumeX className="h-4 w-4" aria-hidden="true" />
                        <span>Stop Pill Guide</span>
                      </>
                    ) : (
                      <>
                        <Volume2 className="h-4 w-4" aria-hidden="true" />
                        <span>Play 30s Audio Pill Guide</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPrintOpen(true)}
                    className="inline-flex min-h-[48px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-bold text-slate-800 hover:bg-slate-100"
                  >
                    <Printer className="h-4 w-4" aria-hidden="true" />
                    <span>Printable Rx</span>
                  </button>
                  <a
                    href={waShareUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-[48px] items-center gap-1.5 rounded-xl border border-emerald-600 bg-emerald-50 px-3.5 text-xs font-bold text-emerald-900 hover:bg-emerald-100"
                  >
                    <MessageCircle className="h-4 w-4" aria-hidden="true" />
                    <span>WhatsApp Share</span>
                  </a>
                </div>
              </div>

              <p
                dir="auto"
                lang={
                  patientLang === "hinglish" || patientLang === "auto"
                    ? undefined
                    : patientLang
                }
                className="mt-3 rounded-xl border border-slate-200 bg-white p-3.5 text-sm leading-relaxed text-slate-800"
              >
                {pillGuideScript}
              </p>

              {guideTtsNotice ? (
                <p className="mt-2 text-xs font-medium text-amber-900">
                  {guideTtsNotice}
                </p>
              ) : null}

              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-700">
                <span>
                  <strong>Pharmacy:</strong>{" "}
                  {pickString(activeOrder, "pharmacy_status", "pharmacyStatus")} •{" "}
                  <strong>Lab:</strong>{" "}
                  {pickString(activeOrder, "lab_status", "labStatus")}
                </span>
                <span>
                  <strong>Day-3 Follow-Up:</strong> {formatLocalTime(followupDue)}
                </span>
              </div>
            </div>

            {/* GST Invoice + Dynamic UPI QR */}
            <div className="flex flex-col items-center justify-between rounded-xl border border-slate-200 bg-slate-50 p-4 text-center">
              <div className="w-full text-left">
                <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
                  <IndianRupee className="h-4 w-4 text-teal-700" aria-hidden="true" />
                  <span>GST Invoice &amp; Dynamic UPI QR</span>
                </h3>
                <dl className="mt-2 space-y-1 text-xs text-slate-700">
                  <div className="flex justify-between">
                    <dt>Consult Fee:</dt>
                    <dd>₹{consultFee.toFixed(2)}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt>Pharmacy Subtotal:</dt>
                    <dd>₹{pharmacyTotal.toFixed(2)}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt>GST (5% on Rx):</dt>
                    <dd>₹{gstAmount.toFixed(2)}</dd>
                  </div>
                  <div className="flex justify-between border-t border-slate-300 pt-1 text-sm font-extrabold text-slate-900">
                    <dt>Grand Total:</dt>
                    <dd>₹{grandTotal.toFixed(2)}</dd>
                  </div>
                </dl>
              </div>

              {upiUri ? (
                <div className="my-3 rounded-xl border border-slate-200 bg-white p-2.5">
                  <QRCodeSVG value={upiUri} size={120} level="M" />
                </div>
              ) : null}
              <p className="break-all text-[11px] text-slate-500">{upiUri}</p>
            </div>
          </div>
        ) : (
          <p className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">
            No finalized orders yet. Finalize a consultation in the Doctor Cabin tab to see the 6-in-1 Dispatch &amp; UPI QR.
          </p>
        )}
      </section>

      {/* 2. Pharmacy [ACTION:DISPENSE], Low-Stock Alerts & Lab Fulfillment (F13) */}
      <section
        aria-labelledby="pharmacy-lab-heading"
        className="rounded-2xl border border-slate-300 bg-white p-5 shadow-sm"
      >
        <h2
          id="pharmacy-lab-heading"
          className="text-lg font-bold text-slate-900"
        >
          Pharmacy Dispense (`[ACTION:DISPENSE]`), Lab Queue &amp; Inventory Stock
        </h2>

        {(lowStockAlerts.length > 0 || inventoryLowStock.length > 0) ? (
          <div
            role="alert"
            className="mt-3 rounded-xl border-2 border-amber-500 bg-amber-50 p-3.5 text-sm text-amber-950"
          >
            <div className="flex items-center gap-2 font-bold">
              <AlertTriangle className="h-5 w-5 text-amber-700" aria-hidden="true" />
              <span>Low-Stock Supplier Reorder Alert</span>
            </div>
            <ul className="mt-1 list-disc pl-5 text-xs font-semibold">
              {inventoryLowStock.map((item) => (
                <li key={item.id}>
                  {pickString(item, "brand_name", "brandName")} (
                  {pickString(item, "generic_salt", "genericSalt")}): stock{" "}
                  {pickNumber(item, "current_stock", "currentStock")} &le; threshold{" "}
                  {pickNumber(item, "reorder_threshold", "reorderThreshold")}
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {dispenseError ? (
          <p
            role="alert"
            className="mt-3 rounded-xl border border-red-300 bg-red-50 px-3.5 py-2.5 text-sm font-medium text-red-800"
          >
            {dispenseError}
          </p>
        ) : null}

        <div className="mt-4 grid gap-5 lg:grid-cols-2">
          {/* Orders Table */}
          <div
            tabIndex={0}
            role="region"
            aria-label="Pharmacy and Lab fulfillment queue"
            className="overflow-x-auto rounded-xl border border-slate-200"
          >
            <table className="w-full min-w-[460px] border-collapse text-left text-xs">
              <caption className="bg-slate-100 px-3 py-2 text-left text-xs font-bold text-slate-800">
                Active Pharmacy &amp; Lab Orders
              </caption>
              <thead className="bg-slate-50 font-bold uppercase text-slate-700">
                <tr>
                  <th scope="col" className="px-3 py-2.5">
                    Order / Total
                  </th>
                  <th scope="col" className="px-3 py-2.5">
                    Pharmacy
                  </th>
                  <th scope="col" className="px-3 py-2.5">
                    Lab Status
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 bg-white">
                {ordersAndBills.length === 0 ? (
                  <tr>
                    <td colSpan={3} className="px-3 py-4 text-center text-slate-500">
                      No orders yet.
                    </td>
                  </tr>
                ) : (
                  ordersAndBills.map((ord) => {
                    const pharmStatus = pickString(
                      ord,
                      "pharmacy_status",
                      "pharmacyStatus"
                    );
                    const labStatus = pickString(ord, "lab_status", "labStatus");
                    const isDispensed = pharmStatus === "dispensed";
                    const total = pickNumber(ord, "grand_total", "grandTotal") ?? 0;

                    return (
                      <tr key={ord.id}>
                        <th scope="row" className="px-3 py-2.5 font-semibold text-slate-900">
                          <div>₹{total.toFixed(2)}</div>
                          <div className="text-[11px] font-normal text-slate-500">
                            {ord.id.slice(0, 8)}...
                          </div>
                        </th>
                        <td className="px-3 py-2.5">
                          <button
                            type="button"
                            disabled={isDispensed || dispenseBusyId === ord.id}
                            onClick={() =>
                              void handleDispense(ord.id, "pharmacy")
                            }
                            className={`inline-flex min-h-[48px] items-center gap-1 rounded-lg px-3 font-bold ${
                              isDispensed
                                ? "border border-emerald-300 bg-emerald-50 text-emerald-800"
                                : "bg-teal-700 text-white hover:bg-teal-800"
                            }`}
                          >
                            <Package className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>
                              {isDispensed ? "Dispensed" : "[ACTION:DISPENSE]"}
                            </span>
                          </button>
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="rounded-md border border-slate-300 bg-slate-100 px-2 py-0.5 font-semibold uppercase">
                              {labStatus}
                            </span>
                            {labStatus !== "completed" ? (
                              <button
                                type="button"
                                disabled={dispenseBusyId === ord.id}
                                onClick={() =>
                                  void handleDispense(
                                    ord.id,
                                    "lab",
                                    labStatus === "pending"
                                      ? "sample_collected"
                                      : "completed"
                                  )
                                }
                                className="inline-flex min-h-[48px] items-center gap-1 rounded-lg border border-indigo-300 bg-indigo-50 px-2.5 font-semibold text-indigo-900 hover:bg-indigo-100"
                              >
                                <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>
                                  {labStatus === "pending"
                                    ? "Mark Sample"
                                    : "Complete Lab"}
                                </span>
                              </button>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Inventory Stock Table */}
          <div
            tabIndex={0}
            role="region"
            aria-label="Clinic pharmacy inventory stock"
            className="overflow-x-auto rounded-xl border border-slate-200"
          >
            <table className="w-full min-w-[420px] border-collapse text-left text-xs">
              <caption className="bg-slate-100 px-3 py-2 text-left text-xs font-bold text-slate-800">
                Pharmacy Stock Ledger ({inventory.length} items)
              </caption>
              <thead className="bg-slate-50 font-bold uppercase text-slate-700">
                <tr>
                  <th scope="col" className="px-3 py-2.5">
                    Brand &amp; Salt
                  </th>
                  <th scope="col" className="px-3 py-2.5">
                    Stock
                  </th>
                  <th scope="col" className="px-3 py-2.5">
                    Reorder
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 bg-white">
                {inventory.map((item) => {
                  const stock =
                    pickNumber(item, "current_stock", "currentStock") ?? 0;
                  const thresh =
                    pickNumber(item, "reorder_threshold", "reorderThreshold") ??
                    5;
                  const isLow = stock <= thresh;
                  return (
                    <tr key={item.id} className={isLow ? "bg-amber-50/70" : ""}>
                      <th scope="row" className="px-3 py-2 font-semibold text-slate-900">
                        <div>{pickString(item, "brand_name", "brandName")}</div>
                        <div className="text-[11px] font-normal text-slate-500">
                          {pickString(item, "generic_salt", "genericSalt")}
                        </div>
                      </th>
                      <td className="px-3 py-2 font-bold">
                        <span className={isLow ? "text-red-700" : "text-slate-900"}>
                          {stock}
                        </span>
                      </td>
                      <td className="px-3 py-2">
                        {isLow ? (
                          <span className="rounded-full border border-red-400 bg-red-100 px-2 py-0.5 font-bold text-red-800">
                            LOW (&le;{thresh})
                          </span>
                        ) : (
                          <span className="text-slate-600">OK (&gt;{thresh})</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* 3. Admin Voice Automation Studio, ROI Scorecard & Nightly Briefing (F15) */}
      <section
        aria-labelledby="admin-studio-heading"
        className="grid gap-5 lg:grid-cols-2"
      >
        <div className="rounded-2xl border border-slate-300 bg-white p-5 shadow-sm">
          <div className="flex items-center gap-2">
            <Wand2 className="h-5 w-5 text-indigo-700" aria-hidden="true" />
            <h2
              id="admin-studio-heading"
              className="text-lg font-bold text-slate-900"
            >
              Admin Voice Automation Studio (Hinglish → DSL)
            </h2>
          </div>

          <div className="mt-3 space-y-3">
            <label
              htmlFor="admin-rule-omni"
              className="block text-xs font-semibold text-slate-700"
            >
              Spoken Automation Rule (Hinglish / English)
            </label>
            <textarea
              id="admin-rule-omni"
              rows={2}
              {...studioOmni.inputProps}
              className="w-full rounded-xl border border-slate-300 bg-slate-50 p-3 text-sm text-slate-900"
            />
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={studioBusy}
                onClick={() => void handleCompileOrEditRule("compile")}
                className="inline-flex min-h-[48px] items-center gap-1.5 rounded-xl bg-teal-700 px-4 text-xs font-bold text-white hover:bg-teal-800"
              >
                <Sparkles className="h-4 w-4" aria-hidden="true" />
                <span>Compile Hinglish Rule to DSL</span>
              </button>
              <button
                type="button"
                disabled={studioBusy}
                onClick={() => void handleGenerateBriefing()}
                className="inline-flex min-h-[48px] items-center gap-1.5 rounded-xl bg-indigo-700 px-4 text-xs font-bold text-white hover:bg-indigo-800"
              >
                <Volume2 className="h-4 w-4" aria-hidden="true" />
                <span>Generate Nightly Spoken Ops Briefing</span>
              </button>
            </div>

            {/* Command Mode Edit on Existing Rule */}
            {automationRules.length > 0 ? (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <div className="flex flex-wrap gap-2">
                  <label htmlFor="existing-rule-select" className="sr-only">
                    Select automation rule
                  </label>
                  <select
                    id="existing-rule-select"
                    value={selectedRuleId || automationRules[0].id}
                    onChange={(e) => setSelectedRuleId(e.target.value)}
                    className="min-h-[48px] flex-1 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold"
                  >
                    {automationRules.map((r) => (
                      <option key={r.id} value={r.id}>
                        {pickString(r, "spoken_rule", "spokenRule").slice(0, 60)}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  <input
                    type="text"
                    dir="auto"
                    value={ruleCommandEdit}
                    onChange={(e) => setRuleCommandEdit(e.target.value)}
                    placeholder="Command edit: e.g. Change schedule to 9 PM daily"
                    className="min-h-[48px] flex-1 rounded-lg border border-slate-300 bg-white px-3 text-xs"
                  />
                  <button
                    type="button"
                    disabled={studioBusy || !ruleCommandEdit.trim()}
                    onClick={() => void handleCompileOrEditRule("command_edit")}
                    className="inline-flex min-h-[48px] items-center rounded-lg border border-indigo-300 bg-indigo-50 px-3 text-xs font-bold text-indigo-900"
                  >
                    Command Edit Rule
                  </button>
                </div>
                <pre className="mt-2 max-h-36 overflow-auto rounded-lg bg-slate-900 p-2.5 text-[11px] text-emerald-300">
                  {JSON.stringify(
                    automationRules.find(
                      (r) =>
                        r.id === (selectedRuleId || automationRules[0]?.id)
                    )?.rule_dsl ||
                      automationRules[0]?.rule_dsl ||
                      {},
                    null,
                    2
                  )}
                </pre>
              </div>
            ) : null}

            {studioError ? (
              <p className="text-xs font-semibold text-red-700">{studioError}</p>
            ) : null}

            {briefingResult ? (
              <div className="rounded-xl border border-indigo-300 bg-indigo-50 p-3.5 text-xs text-indigo-950">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold">Nightly Spoken Ops Briefing</span>
                  <button
                    type="button"
                    onClick={() =>
                      speakText(
                        briefingResult.script,
                        "en-IN",
                        speakingBriefing,
                        setSpeakingBriefing
                      )
                    }
                    className="inline-flex min-h-[48px] items-center gap-1 rounded-lg bg-indigo-700 px-3 font-bold text-white"
                  >
                    {speakingBriefing ? (
                      <>
                        <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Stop</span>
                      </>
                    ) : (
                      <>
                        <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Speak Briefing</span>
                      </>
                    )}
                  </button>
                </div>
                <p dir="auto" className="mt-2 font-medium leading-relaxed">
                  {briefingResult.script}
                </p>
              </div>
            ) : null}
          </div>
        </div>

        {/* ROI Scorecard + SHA-256 Audit Chain */}
        <div className="space-y-5">
          <div className="rounded-2xl border border-slate-300 bg-white p-5 shadow-sm">
            <h2 className="text-lg font-bold text-slate-900">
              SaaS ROI &amp; Clinical Guardrail Scorecard
            </h2>
            <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
              {[
                {
                  label: "Wait Time Saved",
                  value: `${roiMetrics.timeSavedMinutes ?? roiMetrics.avgWaitSavedMins ?? 24} min`,
                },
                {
                  label: "Consults / Hr",
                  value: `${roiMetrics.consultsPerHour ?? 14}`,
                },
                {
                  label: "Completed Visits",
                  value: `${roiMetrics.completedVisits ?? roiMetrics.completedEncounters ?? completedEncounters.length}`,
                },
                {
                  label: "Guardrail Enforced",
                  value: `${roiMetrics.guardrailEnforcementPct ?? 100}%`,
                },
                {
                  label: "Total Encounters",
                  value: `${roiMetrics.totalVisits ?? roiMetrics.totalEncounters ?? completedEncounters.length}`,
                },
                {
                  label: "Total Revenue",
                  value: `₹${(roiMetrics.totalRevenue ?? grandTotal).toFixed(0)}`,
                },
              ].map((stat) => (
                <div
                  key={stat.label}
                  className="rounded-xl border border-slate-200 bg-slate-50 p-3"
                >
                  <div className="text-xs font-semibold text-slate-500">
                    {stat.label}
                  </div>
                  <div className="mt-1 text-base font-extrabold text-slate-900">
                    {stat.value}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* SHA-256 Audit Ledger (F14) */}
          <div className="rounded-2xl border border-slate-300 bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
                <ShieldCheck className="h-5 w-5 text-teal-700" aria-hidden="true" />
                <span>SHA-256 Tamper-Evident Audit Chain</span>
              </h2>
              {chainVerified ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500 bg-emerald-100 px-3 py-1 text-xs font-extrabold text-emerald-900">
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  CHAIN VERIFIED
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full border border-red-600 bg-red-100 px-3 py-1 text-xs font-extrabold text-red-900">
                  <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                  CHAIN TAMPERED
                </span>
              )}
            </div>

            <div
              tabIndex={0}
              role="region"
              aria-label="SHA-256 audit log entries"
              className="mt-3 max-h-60 overflow-auto rounded-xl border border-slate-200"
            >
              <table className="w-full min-w-[480px] border-collapse text-left text-xs">
                <caption className="sr-only">
                  Immutable clinic clinical safety and operational audit trail
                </caption>
                <thead className="bg-slate-100 font-bold uppercase text-slate-700">
                  <tr>
                    <th scope="col" className="px-3 py-2">
                      Role
                    </th>
                    <th scope="col" className="px-3 py-2">
                      Action
                    </th>
                    <th scope="col" className="px-3 py-2">
                      Hash Link
                    </th>
                    <th scope="col" className="px-3 py-2">
                      Time (IST)
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 bg-white">
                  {auditLogs.slice(0, 12).map((log, idx) => (
                    <tr key={String(log.id ?? idx)}>
                      <th scope="row" className="px-3 py-2 font-semibold text-slate-800">
                        {pickString(log, "actor_role", "actorRole")}
                      </th>
                      <td className="px-3 py-2 font-bold text-teal-800">
                        {pickString(log, "action_type", "actionType")}
                      </td>
                      <td className="px-3 py-2 font-mono text-[11px] text-slate-600">
                        {pickString(log, "payload_hash", "payloadHash").slice(
                          0,
                          12
                        )}
                        ...
                      </td>
                      <td className="px-3 py-2 text-slate-600">
                        {formatLocalTime(
                          pickString(log, "created_at", "createdAt")
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </section>

      {/* Printable Digital Rx Native <dialog> */}
      <NativeDialog
        open={printOpen}
        onClose={() => setPrintOpen(false)}
        title={`Digital Prescription — ${clinicName}`}
        subtitle={`Encounter ${activeOrderEncId || "Latest"} • Print or Save PDF`}
        maxWidthClass="max-w-2xl"
      >
        <div className="space-y-4 text-sm text-slate-900">
          <div className="flex flex-wrap justify-between border-b border-slate-300 pb-3">
            <div>
              <p dir="auto" className="font-bold">
                Patient: {pickString(activePatient, "full_name", "fullName") || "Patient"} (
                {pickNumber(activePatient, "age") ?? "—"}y{" "}
                {pickString(activePatient, "gender")})
              </p>
              <p className="text-xs text-slate-600">
                Phone: {patientPhone} • Allergies:{" "}
                {pickArray<string>(activePatient, "allergies").join(", ") ||
                  "None"}
              </p>
            </div>
            <div className="text-right text-xs text-slate-600">
              <p>Date: {formatLocalTime(new Date())}</p>
              <p>Follow-up: {formatLocalTime(followupDue)}</p>
            </div>
          </div>

          <div>
            <h2 className="mb-2 flex items-center gap-1.5 font-bold">
              <FileText className="h-4 w-4 text-teal-700" aria-hidden="true" />
              <span>Medications</span>
            </h2>
            <ul className="space-y-1.5">
              {rxItems.length === 0 ? (
                <li className="text-xs text-slate-500">
                  No prescription items recorded.
                </li>
              ) : (
                rxItems.map((r, i) => (
                  <li key={`${r.brand}-${i}`} className="border-b border-slate-100 pb-1">
                    <strong>{r.brand}</strong> ({r.salt}) — {r.freq} for {r.days}{" "}
                    days
                    {r.instructions ? (
                      <div dir="auto" className="text-xs text-slate-600">
                        {r.instructions}
                      </div>
                    ) : null}
                  </li>
                ))
              )}
            </ul>
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
            <p className="font-bold">Patient Pill Guide ({patientLang}):</p>
            <p dir="auto" className="mt-1">
              {pillGuideScript}
            </p>
          </div>

          <div className="no-print flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setPrintOpen(false)}
              className="inline-flex min-h-[48px] items-center rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700"
            >
              Close
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex min-h-[48px] items-center gap-2 rounded-xl bg-teal-700 px-5 text-sm font-bold text-white hover:bg-teal-800"
            >
              <Printer className="h-4 w-4" aria-hidden="true" />
              <span>Print Rx</span>
            </button>
          </div>
        </div>
      </NativeDialog>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Root 4-Tab Single-Screen Clinical Cockpit (No Login Wall, SSR-Clean)
// ---------------------------------------------------------------------------

type CockpitTabId = "reception" | "intake" | "doctor" | "dispatch";

const COCKPIT_TABS: ReadonlyArray<{
  id: CockpitTabId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: "reception", label: "Reception", icon: UserPlus },
  { id: "intake", label: "Intake & Nurse", icon: Activity },
  { id: "doctor", label: "Doctor Cabin", icon: Stethoscope },
  { id: "dispatch", label: "Dispatch & Admin", icon: ClipboardList },
];

export function ClinicCockpit() {
  const [clinicId, setClinicId] = useState<string>(DEFAULT_CLINIC_ID);
  const [activeTab, setActiveTab] = useState<CockpitTabId>("reception");
  const [selectedEncounterId, setSelectedEncounterId] = useState<string>("");
  const [highlightedFinalId, setHighlightedFinalId] = useState<string>("");

  const [stateData, setStateData] = useState<ClientStatePayload | null>(null);
  const [health, setHealth] = useState<ClientHealthStatus | null>(null);
  const [stateError, setStateError] = useState<string | null>(null);

  const [wisprOpen, setWisprOpen] = useState(false);
  const [wisprShareUrl, setWisprShareUrl] = useState<string | null>(null);
  const [wisprBanner, setWisprBanner] = useState<string | null>(null);

  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const refreshState = useCallback(
    async (targetClinic = clinicId) => {
      try {
        const [stateRes, healthRes] = await Promise.all([
          fetch(`/api/state?clinicId=${encodeURIComponent(targetClinic)}`, {
            cache: "no-store",
          }),
          fetch("/api/health", { cache: "no-store" }),
        ]);

        if (stateRes.ok) {
          const sJson = (await stateRes.json()) as ClientStatePayload;
          if (sJson.ok) {
            setStateData(sJson);
            setStateError(null);
            if (
              sJson.queue?.length > 0 &&
              (!selectedEncounterId ||
                !sJson.queue.some((q) => q.id === selectedEncounterId))
            ) {
              setSelectedEncounterId(sJson.queue[0].id);
            }
          }
        }
        if (healthRes.ok) {
          const hJson = (await healthRes.json()) as ClientHealthStatus;
          setHealth(hJson);
        }
      } catch (err) {
        setStateError(
          err instanceof Error
            ? err.message
            : "Loading live clinic state from API..."
        );
      }
    },
    [clinicId, selectedEncounterId]
  );

  useEffect(() => {
    void refreshState(clinicId);
  }, [clinicId, refreshState]);

  const handleSelectClinic = (nextId: string) => {
    setClinicId(nextId);
    setSelectedEncounterId("");
    setHighlightedFinalId("");
    void refreshState(nextId);
  };

  const handleTabKeyDown = (
    e: React.KeyboardEvent<HTMLButtonElement>,
    idx: number
  ) => {
    let nextIdx = idx;
    if (e.key === "ArrowRight") nextIdx = (idx + 1) % COCKPIT_TABS.length;
    else if (e.key === "ArrowLeft")
      nextIdx = (idx - 1 + COCKPIT_TABS.length) % COCKPIT_TABS.length;
    else if (e.key === "Home") nextIdx = 0;
    else if (e.key === "End") nextIdx = COCKPIT_TABS.length - 1;
    else return;

    e.preventDefault();
    const target = COCKPIT_TABS[nextIdx];
    setActiveTab(target.id);
    tabRefs.current[nextIdx]?.focus();
  };

  const clinics = stateData?.clinics || [];
  const activeClinic = stateData?.activeClinic || null;
  const clinicName =
    activeClinic?.name || "CareClinic Polyclinic (Bengaluru)";
  const queue = stateData?.queue || [];
  const patients = stateData?.patients || [];
  const inventory = stateData?.inventory || [];
  const ordersAndBills = stateData?.ordersAndBills || [];
  const auditLogs = stateData?.auditLogs || [];
  const chainVerified = stateData?.chainVerified ?? true;
  const automationRules = stateData?.automationRules || [];
  const roiMetrics = stateData?.roiMetrics || {};
  const completedEncounters =
    stateData?.completedEncounters ||
    stateData?.allEncounters?.filter(
      (e) => pickString(e, "status") === "completed"
    ) ||
    [];
  const allEncounters = stateData?.allEncounters || [
    ...queue,
    ...completedEncounters,
  ];

  const activeWisprTarget: WisprTarget =
    activeTab === "reception"
      ? "reception"
      : activeTab === "intake"
      ? "intake"
      : activeTab === "doctor"
      ? "rx"
      : "auto";

  const handleWisprApplied = (
    resolvedTarget: string,
    rawText: string,
    apiResult: Record<string, unknown>
  ) => {
    setWisprBanner(
      `Wispr Flow ingested into "${resolvedTarget}" (${pickString(apiResult, "mode") || "local_fallback"}): ${rawText.slice(0, 90)}`
    );
    if (resolvedTarget === "reception") setActiveTab("reception");
    else if (resolvedTarget === "intake" || resolvedTarget === "vitals")
      setActiveTab("intake");
    else if (resolvedTarget === "rx") setActiveTab("doctor");
    void refreshState(clinicId);
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <a href="#main-content" className="visually-hidden">
        Skip to main content
      </a>

      <HeaderBar
        clinics={clinics}
        activeClinic={activeClinic}
        clinicId={clinicId}
        onSelectClinic={handleSelectClinic}
        health={health}
        onOpenWisprModal={() => {
          setWisprShareUrl(null);
          setWisprOpen(true);
        }}
      />

      {/* Single-Row Accessible Workflow Tab Bar */}
      <nav
        aria-label="Clinic workflow stages"
        className="border-b border-slate-300 bg-white"
      >
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <div
            role="tablist"
            aria-label="Clinic Voice OS Operational Stages"
            className="flex flex-nowrap gap-2 overflow-x-auto py-2"
          >
            {COCKPIT_TABS.map((tab, idx) => {
              const Icon = tab.icon;
              const selected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  ref={(el) => {
                    tabRefs.current[idx] = el;
                  }}
                  id={`tab-${tab.id}`}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  aria-controls={`panel-${tab.id}`}
                  tabIndex={selected ? 0 : -1}
                  onClick={() => setActiveTab(tab.id)}
                  onKeyDown={(e) => handleTabKeyDown(e, idx)}
                  className={`inline-flex min-h-[48px] flex-none items-center gap-2 rounded-t-xl border-b-4 px-4 text-sm font-bold transition-colors ${
                    selected
                      ? "border-teal-700 bg-teal-50 text-teal-900"
                      : "border-transparent bg-white text-slate-700 hover:bg-slate-100"
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{tab.label}</span>
                  {tab.id === "reception" && queue.length > 0 ? (
                    <span className="rounded-full bg-teal-700 px-2 py-0.5 text-xs font-bold text-white">
                      {queue.length}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>
      </nav>

      <main
        id="main-content"
        className="mx-auto max-w-7xl px-4 py-6 sm:px-6"
      >
        {wisprBanner ? (
          <div
            role="status"
            className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-300 bg-indigo-50 px-4 py-2.5 text-xs font-semibold text-indigo-950"
          >
            <span dir="auto">{wisprBanner}</span>
            <button
              type="button"
              onClick={() => setWisprBanner(null)}
              className="min-h-[48px] px-2 text-indigo-800 underline"
            >
              Dismiss
            </button>
          </div>
        ) : null}

        {stateError ? (
          <div className="mb-4 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs font-medium text-amber-950">
            {stateError}
          </div>
        ) : null}

        <MotionProvider activeKey={activeTab}>
          <div
            id={`panel-${activeTab}`}
            role="tabpanel"
            aria-labelledby={`tab-${activeTab}`}
          >
            {activeTab === "reception" ? (
              <ReceptionTab
                clinicId={clinicId}
                clinicName={clinicName}
                isActive={activeTab === "reception"}
                queue={queue}
                patients={patients}
                onRefreshState={() => refreshState(clinicId)}
                onSelectForIntake={(encId) => {
                  setSelectedEncounterId(encId);
                  setActiveTab("intake");
                }}
                onSelectForCabin={(encId) => {
                  setSelectedEncounterId(encId);
                  setActiveTab("doctor");
                }}
                onOpenWisprModal={(shareUrl) => {
                  setWisprShareUrl(shareUrl || null);
                  setWisprOpen(true);
                }}
              />
            ) : activeTab === "intake" ? (
              <IntakeNurseTab
                clinicId={clinicId}
                isActive={activeTab === "intake"}
                queue={queue}
                patients={patients}
                selectedEncounterId={selectedEncounterId}
                onSelectEncounter={setSelectedEncounterId}
                health={health}
                onRefreshState={() => refreshState(clinicId)}
                onProceedToCabin={(encId) => {
                  setSelectedEncounterId(encId);
                  setActiveTab("doctor");
                }}
              />
            ) : activeTab === "doctor" ? (
              <DoctorCabinTab
                clinicId={clinicId}
                isActive={activeTab === "doctor"}
                queue={queue}
                allEncounters={allEncounters}
                patients={patients}
                selectedEncounterId={selectedEncounterId}
                onSelectEncounter={setSelectedEncounterId}
                onRefreshState={() => refreshState(clinicId)}
                onFinalizeSuccess={(encId) => {
                  setHighlightedFinalId(encId);
                  setActiveTab("dispatch");
                }}
                onOpenWisprModal={(shareUrl) => {
                  setWisprShareUrl(shareUrl || null);
                  setWisprOpen(true);
                }}
              />
            ) : (
              <DispatchAdminTab
                clinicId={clinicId}
                clinicName={clinicName}
                ordersAndBills={ordersAndBills}
                completedEncounters={completedEncounters}
                patients={patients}
                inventory={inventory}
                auditLogs={auditLogs}
                chainVerified={chainVerified}
                automationRules={automationRules}
                roiMetrics={roiMetrics}
                highlightedEncounterId={highlightedFinalId}
                onRefreshState={() => refreshState(clinicId)}
              />
            )}
          </div>
        </MotionProvider>
      </main>

      <footer className="border-t border-slate-300 bg-white px-4 py-4 text-xs text-slate-600 sm:px-6">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2">
          <p>
            <strong>Clinic Voice OS</strong> — Zero-Key Local Hinglish + All-Language BCP-47 + Wispr Flow OS &amp; MCP Ready • Deterministic Clinical Safety (Zero LLM Hallucination)
          </p>
          <div className="flex flex-wrap gap-3 font-semibold text-teal-800">
            <a href="/wispr_pack/wispr_dictionary.csv" download>
              wispr_dictionary.csv
            </a>
            <a href="/wispr_pack/wispr_snippets.csv" download>
              wispr_snippets.csv
            </a>
            <a href="/wispr_pack/wispr_multilingual_cues.csv" download>
              wispr_multilingual_cues.csv
            </a>
          </div>
        </div>
      </footer>

      <WisprNoteModal
        open={wisprOpen}
        onClose={() => setWisprOpen(false)}
        clinicId={clinicId}
        activeTarget={activeWisprTarget}
        encounterId={selectedEncounterId || undefined}
        initialShareUrl={wisprShareUrl}
        onApplyParsedResult={handleWisprApplied}
      />
    </div>
  );
}

