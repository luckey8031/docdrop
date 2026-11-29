"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { RxItem, SafetyWarning, TriagePriority } from "../lib/engines";
import type { AutomationRuleDsl, GoogleHealthIdentityResult, ParserMode } from "../lib/parser";
import type {
  WisprMcpVerificationResult,
  WisprMeetingItem,
  WisprScratchpadNote,
  WisprUpcomingMeeting,
} from "../lib/wisprMcp";

// ---------------------------------------------------------------------------
// Client-Safe Snake/Camel Adapters & Formatting Helpers (zero server imports)
// ---------------------------------------------------------------------------

export function pick<T = unknown>(
  obj: unknown,
  ...keys: string[]
): T | undefined {
  if (!obj || typeof obj !== "object") return undefined;
  const rec = obj as Record<string, unknown>;
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(rec, key) && rec[key] !== undefined) {
      return rec[key] as T;
    }
  }
  return undefined;
}

export function pickString(obj: unknown, ...keys: string[]): string {
  const val = pick(obj, ...keys);
  if (typeof val === "string") return val;
  if (typeof val === "number" || typeof val === "boolean") return String(val);
  return "";
}

export function pickNumber(obj: unknown, ...keys: string[]): number | undefined {
  const val = pick(obj, ...keys);
  if (typeof val === "number" && Number.isFinite(val)) return val;
  if (typeof val === "string" && val.trim() !== "") {
    const n = Number(val);
    if (Number.isFinite(n)) return n;
  }
  return undefined;
}

export function pickBool(obj: unknown, ...keys: string[]): boolean {
  const val = pick(obj, ...keys);
  return Boolean(val);
}

export function pickArray<T = unknown>(obj: unknown, ...keys: string[]): T[] {
  const val = pick(obj, ...keys);
  if (Array.isArray(val)) return val as T[];
  if (typeof val === "string" && val.trim().startsWith("[")) {
    try {
      const parsed = JSON.parse(val);
      return Array.isArray(parsed) ? (parsed as T[]) : [];
    } catch {
      return [];
    }
  }
  return [];
}

export function pickRecord(
  obj: unknown,
  ...keys: string[]
): Record<string, unknown> {
  const val = pick(obj, ...keys);
  if (val && typeof val === "object" && !Array.isArray(val)) {
    return val as Record<string, unknown>;
  }
  if (typeof val === "string" && val.trim().startsWith("{")) {
    try {
      const parsed = JSON.parse(val);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return {};
    }
  }
  return {};
}

export function formatLocalTime(iso?: string | Date | null): string {
  if (!iso) return "—";
  try {
    const dt = iso instanceof Date ? iso : new Date(iso);
    if (Number.isNaN(dt.getTime())) return String(iso);
    return new Intl.DateTimeFormat("en-IN", {
      timeZone: "Asia/Kolkata",
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    }).format(dt);
  } catch {
    return String(iso);
  }
}

// ---------------------------------------------------------------------------
// Shared Client State Types (aligned with db/init.sql + M3 route contracts)
// ---------------------------------------------------------------------------

export const DEFAULT_CLINIC_ID = "11111111-1111-4111-8111-111111111111";
export const CLINIC_2_ID = "22222222-2222-4222-8222-222222222222";

export type ClientClinic = {
  id: string;
  name: string;
  plan_tier?: string;
  planTier?: string;
  active_seats?: number;
  activeSeats?: number;
  monthly_voice_intakes?: number;
  monthlyVoiceIntakes?: number;
  wispr_dict_version?: number;
  wisprDictVersion?: number;
  upi_id?: string;
  upiId?: string;
};

export type ClientPatient = {
  id: string;
  clinic_id?: string;
  clinicId?: string;
  abha_id?: string | null;
  abhaId?: string | null;
  phone: string;
  full_name?: string;
  fullName?: string;
  age: number;
  gender: string;
  weight_kg?: number | string | null;
  weightKg?: number | string | null;
  preferred_lang?: string;
  preferredLang?: string;
  allergies?: string[];
  chronic_conditions?: string[];
  chronicConditions?: string[];
  regular_meds?: string[];
  regularMeds?: string[];
  vaccination_notes?: string | null;
  vaccinationNotes?: string | null;
};

export type ClientEncounter = {
  id: string;
  clinic_id?: string;
  clinicId?: string;
  patient_id?: string;
  patientId?: string;
  patient_name?: string;
  patientName?: string;
  full_name?: string;
  phone?: string;
  age?: number;
  gender?: string;
  preferred_lang?: string;
  preferredLang?: string;
  department?: string;
  token_number?: number;
  tokenNumber?: number;
  channel?: "qr_web" | "senior_callback" | string;
  triage_priority?: TriagePriority;
  triagePriority?: TriagePriority;
  triage_reasons?: string[];
  triageReasons?: string[];
  status?: string;
  chief_complaint?: string;
  chiefComplaint?: string;
  intake_json?: Record<string, unknown>;
  intakeJson?: Record<string, unknown>;
  intake_confirmed?: boolean;
  intakeConfirmed?: boolean;
  vitals_json?: Record<string, unknown>;
  vitalsJson?: Record<string, unknown>;
  clinical_notes?: string;
  clinicalNotes?: string;
  prescription_json?: RxItem[];
  prescriptionJson?: RxItem[];
  lab_tests_json?: string[];
  labTestsJson?: string[];
  safety_override_reason?: string | null;
  safetyOverrideReason?: string | null;
  pill_guide_script?: string | null;
  pillGuideScript?: string | null;
  created_at?: string;
  createdAt?: string;
  finalized_at?: string | null;
  finalizedAt?: string | null;
};

export type ClientInventoryItem = {
  id: string;
  clinic_id?: string;
  brand_name?: string;
  brandName?: string;
  generic_salt?: string;
  genericSalt?: string;
  salt_class?: string;
  saltClass?: string;
  pediatric_safe?: boolean;
  pediatricSafe?: boolean;
  max_single_mg?: number;
  maxSingleMg?: number;
  unit_price?: number | string;
  unitPrice?: number | string;
  current_stock?: number;
  currentStock?: number;
  reorder_threshold?: number;
  reorderThreshold?: number;
};

export type ClientOrderAndBill = {
  id: string;
  clinic_id?: string;
  encounter_id?: string;
  encounterId?: string;
  patient_name?: string;
  patientName?: string;
  token_number?: number;
  tokenNumber?: number;
  pharmacy_status?: "pending" | "dispensed" | string;
  pharmacyStatus?: string;
  lab_status?: "pending" | "sample_collected" | "completed" | string;
  labStatus?: string;
  consult_fee?: number | string;
  consultFee?: number | string;
  pharmacy_total?: number | string;
  pharmacyTotal?: number | string;
  gst_amount?: number | string;
  gstAmount?: number | string;
  grand_total?: number | string;
  grandTotal?: number | string;
  upi_uri?: string;
  upiUri?: string;
  followup_due_at?: string;
  followupDueAt?: string;
  referral_note?: string | null;
  referralNote?: string | null;
  created_at?: string;
};

export type ClientAuditLog = {
  id: number | string;
  clinic_id?: string;
  actor_role?: string;
  actorRole?: string;
  action_type?: string;
  actionType?: string;
  entity_id?: string;
  entityId?: string;
  prev_hash?: string;
  prevHash?: string;
  payload_hash?: string;
  payloadHash?: string;
  metadata?: Record<string, unknown>;
  created_at?: string;
  createdAt?: string;
};

export type ClientAutomationRule = {
  id: string;
  clinic_id?: string;
  spoken_rule?: string;
  spokenRule?: string;
  rule_dsl?: AutomationRuleDsl;
  ruleDsl?: AutomationRuleDsl;
  updated_at?: string;
  updatedAt?: string;
};

export type ClientHealthStatus = {
  ok: boolean;
  dbConnected: boolean;
  geminiConfigured: boolean;
  googleHealthConfigured: boolean;
  firebaseConfigured: boolean;
  wisprMcpConfigured: boolean;
  wisprMcpUrl?: string;
  allLanguagesSupported?: boolean;
  mode: ParserMode;
};

export type ClientRoiMetrics = {
  totalVisits?: number;
  completedVisits?: number;
  activeQueueCount?: number;
  totalEncounters?: number;
  completedEncounters?: number;
  redFlagCount?: number;
  voiceIntakeAdoptedPct?: number;
  avgWaitSavedMins?: number;
  timeSavedMinutes?: number;
  consultsPerHour?: number;
  guardrailEnforcementPct?: number;
  totalRevenue?: number;
  lowStockCount?: number;
  estimatedMonthlySavingsInr?: number;
};

export type ClientStatePayload = {
  ok: boolean;
  clinics: ClientClinic[];
  activeClinic: ClientClinic | null;
  queue: ClientEncounter[];
  completedEncounters?: ClientEncounter[];
  allEncounters?: ClientEncounter[];
  patients: ClientPatient[];
  inventory: ClientInventoryItem[];
  ordersAndBills: ClientOrderAndBill[];
  auditLogs: ClientAuditLog[];
  chainVerified: boolean;
  automationRules: ClientAutomationRule[];
  roiMetrics: ClientRoiMetrics;
};

export type ClientSafetyState = {
  blocked: boolean;
  warnings: SafetyWarning[];
};

export type ClientWisprItem =
  | WisprScratchpadNote
  | WisprMeetingItem
  | WisprUpcomingMeeting;

export type ClientWisprStatus = WisprMcpVerificationResult;
export type ClientGoogleHealthStatus = GoogleHealthIdentityResult;

// ---------------------------------------------------------------------------
// useWisprOmniBar Hook (F3, F20): Auto-Focus, IME/Paste-Safe, Action Interceptor
// ---------------------------------------------------------------------------

export type OmniBarTokenEvent =
  | {
      kind: "protocol";
      token: string;
      rawToken: string;
      strippedText: string;
    }
  | {
      kind: "action";
      token: string;
      rawToken: string;
      strippedText: string;
    }
  | {
      kind: "share_link";
      url: string;
      strippedText: string;
    };

export interface UseWisprOmniBarOptions<
  T extends HTMLInputElement | HTMLTextAreaElement = HTMLTextAreaElement
> {
  initialValue?: string;
  autoFocus?: boolean;
  debounceMs?: number;
  onTokenDetected?: (event: OmniBarTokenEvent) => void;
  onDebouncedChange?: (cleanText: string) => void;
  onSubmit?: (cleanText: string) => void;
  submitOnEnter?: boolean;
  ref?: React.RefObject<T | null>;
}

const PROTOCOL_ACTION_RE = /\[(PROTOCOL|ACTION):([A-Z0-9_]+)\]/i;
const WISPR_SHARE_LINK_RE = /https?:\/\/notes\.wisprflow\.ai\/shared\/[^\s<>"]+/i;

export function useWisprOmniBar<
  T extends HTMLInputElement | HTMLTextAreaElement = HTMLTextAreaElement
>(options: UseWisprOmniBarOptions<T> = {}) {
  const {
    initialValue = "",
    autoFocus = false,
    debounceMs = 600,
    onTokenDetected,
    onDebouncedChange,
    onSubmit,
    submitOnEnter = false,
  } = options;

  const [value, setValueState] = useState<string>(initialValue);
  const [isComposing, setIsComposing] = useState<boolean>(false);
  const [lastTokenDetected, setLastTokenDetected] =
    useState<OmniBarTokenEvent | null>(null);
  const [detectedShareUrl, setDetectedShareUrl] = useState<string | null>(null);
  const [isPasteBurst, setIsPasteBurst] = useState<boolean>(false);

  const internalRef = useRef<T | null>(null);
  const inputRef = (options.ref ?? internalRef) as React.MutableRefObject<T | null>;
  const valueRef = useRef<string>(initialValue);
  const isComposingRef = useRef<boolean>(false);
  const lastCompositionEndTsRef = useRef<number | null>(null);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pasteBurstTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const onTokenRef = useRef(onTokenDetected);
  const onDebouncedRef = useRef(onDebouncedChange);
  const onSubmitRef = useRef(onSubmit);

  useEffect(() => {
    onTokenRef.current = onTokenDetected;
  }, [onTokenDetected]);

  useEffect(() => {
    onDebouncedRef.current = onDebouncedChange;
  }, [onDebouncedChange]);

  useEffect(() => {
    onSubmitRef.current = onSubmit;
  }, [onSubmit]);

  // Auto-focus when activated
  useEffect(() => {
    if (!autoFocus) return;
    const rafId = requestAnimationFrame(() => {
      const el = inputRef.current;
      if (el && document.activeElement !== el) {
        el.focus({ preventScroll: true });
      }
    });
    return () => cancelAnimationFrame(rafId);
  }, [autoFocus, inputRef]);

  // Cleanup timers on unmount
  useEffect(() => {
    return () => {
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
      if (pasteBurstTimerRef.current) clearTimeout(pasteBurstTimerRef.current);
    };
  }, []);

  const scheduleDebounced = useCallback(
    (nextText: string) => {
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
      if (isComposingRef.current) return;
      if (!nextText.trim()) return;
      debounceTimerRef.current = setTimeout(() => {
        if (!isComposingRef.current && valueRef.current.trim()) {
          onDebouncedRef.current?.(valueRef.current);
        }
      }, debounceMs);
    },
    [debounceMs]
  );

  const inspectAndEmit = useCallback(
    (rawText: string): string => {
      if (isComposingRef.current) return rawText;

      // 1. Intercept [PROTOCOL:*] / [ACTION:*] immediately
      const tokenMatch = rawText.match(PROTOCOL_ACTION_RE);
      if (tokenMatch) {
        const rawToken = tokenMatch[0];
        const kind =
          tokenMatch[1].toUpperCase() === "PROTOCOL" ? "protocol" : "action";
        const token = tokenMatch[2].toUpperCase();
        const strippedText = rawText
          .replace(new RegExp(`\\[${tokenMatch[1]}:${tokenMatch[2]}\\]`, "ig"), "")
          .replace(/\s{2,}/g, " ")
          .trim();

        if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
        const evt: OmniBarTokenEvent = {
          kind,
          token,
          rawToken,
          strippedText,
        };
        setLastTokenDetected(evt);
        onTokenRef.current?.(evt);
        return strippedText;
      }

      // 2. Detect Wispr Flow share URL (notes.wisprflow.ai/shared/...)
      const shareMatch = rawText.match(WISPR_SHARE_LINK_RE);
      if (shareMatch) {
        const url = shareMatch[0];
        setDetectedShareUrl(url);
        const strippedText = rawText.replace(url, "").trim();
        const evt: OmniBarTokenEvent = {
          kind: "share_link",
          url,
          strippedText,
        };
        setLastTokenDetected(evt);
        onTokenRef.current?.(evt);
      } else {
        setDetectedShareUrl(null);
      }

      return rawText;
    },
    []
  );

  const setValue = useCallback(
    (next: string) => {
      valueRef.current = next;
      setValueState(next);
    },
    []
  );

  const clear = useCallback(() => {
    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    valueRef.current = "";
    setValueState("");
    setDetectedShareUrl(null);
    setLastTokenDetected(null);
  }, []);

  const handleChange = useCallback(
    (e: React.ChangeEvent<T>) => {
      const next = e.target.value;
      if (isComposingRef.current) {
        valueRef.current = next;
        setValueState(next);
        return;
      }
      const processed = inspectAndEmit(next);
      valueRef.current = processed;
      setValueState(processed);
      scheduleDebounced(processed);
    },
    [inspectAndEmit, scheduleDebounced]
  );

  const handleCompositionStart = useCallback(() => {
    isComposingRef.current = true;
    setIsComposing(true);
    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
  }, []);

  const handleCompositionEnd = useCallback(
    (e: React.CompositionEvent<T>) => {
      isComposingRef.current = false;
      setIsComposing(false);
      lastCompositionEndTsRef.current = e.timeStamp;
      const composed = e.currentTarget.value;
      const processed = inspectAndEmit(composed);
      valueRef.current = processed;
      setValueState(processed);
      scheduleDebounced(processed);
    },
    [inspectAndEmit, scheduleDebounced]
  );

  const handlePaste = useCallback(() => {
    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    setIsPasteBurst(true);
    if (pasteBurstTimerRef.current) clearTimeout(pasteBurstTimerRef.current);
    pasteBurstTimerRef.current = setTimeout(() => {
      setIsPasteBurst(false);
    }, 150);
  }, []);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<T>) => {
      if (!submitOnEnter) return;
      if (e.key !== "Enter" || e.shiftKey) return;

      // IME-Safe Enter Submit (including Safari WebKit bug 165004 50ms guard)
      const nativeEvt = e.nativeEvent as KeyboardEvent;
      if (
        nativeEvt.isComposing ||
        e.keyCode === 229 ||
        isComposingRef.current ||
        (lastCompositionEndTsRef.current !== null &&
          Math.abs(e.timeStamp - lastCompositionEndTsRef.current) < 50)
      ) {
        return;
      }

      e.preventDefault();
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
      const clean = valueRef.current.trim();
      if (clean) {
        onSubmitRef.current?.(clean);
      }
    },
    [submitOnEnter]
  );

  return {
    value,
    setValue,
    clear,
    inputRef,
    isComposing,
    isPasteBurst,
    lastTokenDetected,
    detectedShareUrl,
    inputProps: {
      ref: inputRef,
      value,
      dir: "auto" as const,
      onChange: handleChange,
      onCompositionStart: handleCompositionStart,
      onCompositionEnd: handleCompositionEnd,
      onPaste: handlePaste,
      onKeyDown: handleKeyDown,
    },
  };
}
