/**
 * Unified Atomic Clinic Store (`.data/clinic_store.json`, gitignored).
 *
 * - Zero hardcoded/mock seed data re-insertion on startup or GET.
 * - Starts 100% empty (`[]`) across all collections.
 * - Atomic temp-file + rename writes so concurrent requests never corrupt state.
 * - Shared by `/ws/call`, `/api/doctor/summaries`, `/api/snippets`,
 *   `/api/notetaker/*`, `/api/pharmacy/orders`, `/api/bookings`, and `/api/contact`.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";

export type VoicePortalCategory =
  | "reception"
  | "doctor"
  | "patient"
  | "pharmacy"
  | "general";

export interface UnifiedTranscriptEntry {
  turn: number;
  speaker: "assistant" | "patient";
  text: string;
  english_translation?: string;
  timestamp: string;
}

export interface UnifiedClinicalSummary {
  id: string;
  call_summary_id: string;
  booking_id: string | null;
  patient_name: string;
  patient_age: number | null;
  detected_language: string;
  locked_language_label: string;
  tts_voice: string;
  chief_complaint: string;
  history_of_present_illness: string;
  symptoms: string[];
  red_flags: boolean;
  red_flag_details: string[];
  medications_and_allergies: string;
  doctor_brief: string;
  transcript: UnifiedTranscriptEntry[];
  status: "pending" | "reviewed";
  created_at: string;
}

export interface VoiceSnippet {
  id: string;
  trigger: string;
  expansion: string;
  category: VoicePortalCategory;
  created_at: string;
}

export interface NotetakerNote {
  id: string;
  title: string;
  portal: VoicePortalCategory;
  detected_languages: string[];
  raw_transcript: string;
  clean_notes_markdown: string;
  key_points: string[];
  action_items: string[];
  clinical_tags: string[];
  duration_sec: number;
  created_at: string;
}

export interface PharmacyOrderRecord {
  id: string;
  summary_id: string | null;
  patient_name: string;
  detected_language: string;
  medications: string[];
  instructions: string;
  dispensing_notes: string;
  status: "pending" | "partial" | "dispensed";
  created_at: string;
}

export interface ContactSubmission {
  id: string;
  name: string;
  email: string;
  phone: string;
  subject: string;
  message: string;
  created_at: string;
}

export interface QueueTokenRecord {
  id: string;
  token_number: number;
  patient_name: string;
  phone: string;
  doctor_name: string;
  source: "online" | "walk_in";
  status: "waiting" | "serving" | "completed" | "no_show";
  turn_near_alert_sent: boolean;
  follow_up_date: string | null;
  notes: string;
  created_at: string;
}

export interface ClinicDoctorConfig {
  id: string;
  name: string;
  specialty: string;
  fee_inr: number;
  timings: string;
  daily_token_limit: number;
  on_leave: boolean;
}

export interface WhatsAppAutomationLog {
  id: string;
  event_type: "booking_confirmation" | "turn_near_alert" | "follow_up_reminder";
  patient_name: string;
  phone: string;
  token_number: number | null;
  message: string;
  wa_me_url: string;
  delivery_mode: "meta_cloud_api" | "wa_me_ready";
  created_at: string;
}

interface ClinicStoreData {
  summaries: UnifiedClinicalSummary[];
  snippets: VoiceSnippet[];
  notes: NotetakerNote[];
  pharmacy_orders: PharmacyOrderRecord[];
  contacts: ContactSubmission[];
  queue_tokens: QueueTokenRecord[];
  clinic_doctors: ClinicDoctorConfig[];
  whatsapp_logs: WhatsAppAutomationLog[];
}

const STORE_DIR =
  process.env.VERCEL === "1"
    ? path.join(os.tmpdir(), "docdrop-data")
    : path.resolve(process.cwd(), ".data");
const STORE_FILE = path.join(STORE_DIR, "clinic_store.json");

function emptyStore(): ClinicStoreData {
  return {
    summaries: [],
    snippets: [],
    notes: [],
    pharmacy_orders: [],
    contacts: [],
    queue_tokens: [],
    clinic_doctors: [],
    whatsapp_logs: [],
  };
}

function readStore(): ClinicStoreData {
  try {
    if (!fs.existsSync(STORE_DIR)) {
      fs.mkdirSync(STORE_DIR, { recursive: true });
    }
    if (!fs.existsSync(STORE_FILE)) {
      const empty = emptyStore();
      writeStore(empty);
      return empty;
    }
    const raw = fs.readFileSync(STORE_FILE, "utf8");
    const parsed = JSON.parse(raw) as Partial<ClinicStoreData>;
    return {
      summaries: Array.isArray(parsed.summaries) ? parsed.summaries : [],
      snippets: Array.isArray(parsed.snippets) ? parsed.snippets : [],
      notes: Array.isArray(parsed.notes) ? parsed.notes : [],
      pharmacy_orders: Array.isArray(parsed.pharmacy_orders)
        ? parsed.pharmacy_orders
        : [],
      contacts: Array.isArray(parsed.contacts) ? parsed.contacts : [],
      queue_tokens: Array.isArray(parsed.queue_tokens) ? parsed.queue_tokens : [],
      clinic_doctors: Array.isArray(parsed.clinic_doctors)
        ? parsed.clinic_doctors
        : [],
      whatsapp_logs: Array.isArray(parsed.whatsapp_logs)
        ? parsed.whatsapp_logs
        : [],
    };
  } catch {
    return emptyStore();
  }
}

function writeStore(data: ClinicStoreData): void {
  if (!fs.existsSync(STORE_DIR)) {
    fs.mkdirSync(STORE_DIR, { recursive: true });
  }
  const tmpFile = `${STORE_FILE}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(data, null, 2), "utf8");
  fs.renameSync(tmpFile, STORE_FILE);
}

// --- Summaries ---
export function listUnifiedSummaries(limit = 100): UnifiedClinicalSummary[] {
  return readStore().summaries.slice(0, limit);
}

export function getUnifiedSummary(id: string): UnifiedClinicalSummary | null {
  return (
    readStore().summaries.find(
      (s) => s.id === id || s.call_summary_id === id
    ) ?? null
  );
}

export function upsertUnifiedSummary(
  summary: UnifiedClinicalSummary
): UnifiedClinicalSummary {
  const store = readStore();
  const normalized: UnifiedClinicalSummary = {
    ...summary,
    id: summary.id || summary.call_summary_id || crypto.randomUUID(),
    call_summary_id: summary.call_summary_id || summary.id || crypto.randomUUID(),
    status: summary.status === "reviewed" ? "reviewed" : "pending",
    created_at: summary.created_at || new Date().toISOString(),
  };
  const filtered = store.summaries.filter(
    (s) => s.id !== normalized.id && s.call_summary_id !== normalized.call_summary_id
  );
  store.summaries = [normalized, ...filtered].slice(0, 500);
  writeStore(store);
  return normalized;
}

export function patchUnifiedSummary(
  id: string,
  updates: Partial<Pick<UnifiedClinicalSummary, "status" | "booking_id">>
): UnifiedClinicalSummary | null {
  const store = readStore();
  const idx = store.summaries.findIndex(
    (s) => s.id === id || s.call_summary_id === id
  );
  if (idx < 0) return null;
  const next: UnifiedClinicalSummary = {
    ...store.summaries[idx],
    ...(updates.status ? { status: updates.status } : {}),
    ...(updates.booking_id !== undefined ? { booking_id: updates.booking_id } : {}),
  };
  store.summaries[idx] = next;
  writeStore(store);
  return next;
}

export function deleteUnifiedSummary(id: string): boolean {
  const store = readStore();
  const before = store.summaries.length;
  store.summaries = store.summaries.filter(
    (s) => s.id !== id && s.call_summary_id !== id
  );
  if (store.summaries.length === before) return false;
  writeStore(store);
  return true;
}

export function clearAllDemoSummaries(): number {
  const store = readStore();
  const count = store.summaries.length + store.pharmacy_orders.length + store.notes.length;
  store.summaries = [];
  store.pharmacy_orders = [];
  store.notes = [];
  store.snippets = [];
  writeStore(store);
  return count;
}

// --- Snippets ---
export function listSnippets(category?: string): VoiceSnippet[] {
  const all = readStore().snippets;
  if (!category || category === "all") return all;
  return all.filter((s) => s.category === category || s.category === "general");
}

export function createSnippet(
  input: Omit<VoiceSnippet, "id" | "created_at">
): VoiceSnippet {
  const store = readStore();
  const item: VoiceSnippet = {
    id: crypto.randomUUID(),
    trigger: input.trigger.trim(),
    expansion: input.expansion.trim(),
    category: input.category || "general",
    created_at: new Date().toISOString(),
  };
  store.snippets = [item, ...store.snippets].slice(0, 500);
  writeStore(store);
  return item;
}

export function updateSnippet(
  id: string,
  updates: Partial<Pick<VoiceSnippet, "trigger" | "expansion" | "category">>
): VoiceSnippet | null {
  const store = readStore();
  const idx = store.snippets.findIndex((s) => s.id === id);
  if (idx < 0) return null;
  const next: VoiceSnippet = {
    ...store.snippets[idx],
    ...(updates.trigger !== undefined ? { trigger: updates.trigger.trim() } : {}),
    ...(updates.expansion !== undefined ? { expansion: updates.expansion.trim() } : {}),
    ...(updates.category ? { category: updates.category } : {}),
  };
  store.snippets[idx] = next;
  writeStore(store);
  return next;
}

export function deleteSnippet(id: string): boolean {
  const store = readStore();
  const before = store.snippets.length;
  store.snippets = store.snippets.filter((s) => s.id !== id);
  if (store.snippets.length === before) return false;
  writeStore(store);
  return true;
}

export function expandSnippetsInText(
  text: string,
  portal?: VoicePortalCategory
): { final_text: string; matched_snippets: Array<{ trigger: string; expansion: string }> } {
  const snippets = listSnippets(portal);
  let out = text;
  const matched: Array<{ trigger: string; expansion: string }> = [];

  for (const s of snippets) {
    if (!s.trigger) continue;
    const escaped = s.trigger.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`\\b${escaped}\\b`, "gi");
    if (re.test(out)) {
      out = out.replace(re, s.expansion);
      matched.push({ trigger: s.trigger, expansion: s.expansion });
    }
  }
  return { final_text: out, matched_snippets: matched };
}

// --- Notetaker Notes ---
export interface NotetakerSession {
  id: string;
  portal: string;
  startedAt: number;
  segments: Array<{ timestamp: string; text: string; language: string }>;
}

const gNotetaker = globalThis as unknown as {
  __swasthyaNotetakerSessions?: Map<string, NotetakerSession>;
};

export function getNotetakerSessionStore(): Map<string, NotetakerSession> {
  if (!gNotetaker.__swasthyaNotetakerSessions) {
    gNotetaker.__swasthyaNotetakerSessions = new Map();
  }
  return gNotetaker.__swasthyaNotetakerSessions;
}

export function listNotetakerNotes(limit = 100): NotetakerNote[] {
  return readStore().notes.slice(0, limit);
}

export function saveNotetakerNote(
  input: Omit<NotetakerNote, "id" | "created_at">
): NotetakerNote {
  const store = readStore();
  const note: NotetakerNote = {
    id: crypto.randomUUID(),
    ...input,
    created_at: new Date().toISOString(),
  };
  store.notes = [note, ...store.notes].slice(0, 300);
  writeStore(store);
  return note;
}

export function deleteNotetakerNote(id: string): boolean {
  const store = readStore();
  const before = store.notes.length;
  store.notes = store.notes.filter((n) => n.id !== id);
  if (store.notes.length === before) return false;
  writeStore(store);
  return true;
}

// --- Pharmacy Orders ---
export function listPharmacyOrders(limit = 100): PharmacyOrderRecord[] {
  return readStore().pharmacy_orders.slice(0, limit);
}

export function createPharmacyOrder(
  input: Omit<PharmacyOrderRecord, "id" | "created_at" | "status" | "dispensing_notes"> & {
    status?: "pending" | "partial" | "dispensed";
    dispensing_notes?: string;
  }
): PharmacyOrderRecord {
  const store = readStore();
  const order: PharmacyOrderRecord = {
    id: crypto.randomUUID(),
    summary_id: input.summary_id ?? null,
    patient_name: input.patient_name.trim(),
    detected_language: input.detected_language || "en",
    medications: input.medications,
    instructions: input.instructions.trim(),
    dispensing_notes: input.dispensing_notes?.trim() || "",
    status: input.status || "pending",
    created_at: new Date().toISOString(),
  };
  store.pharmacy_orders = [order, ...store.pharmacy_orders].slice(0, 500);
  writeStore(store);
  return order;
}

export function patchPharmacyOrder(
  id: string,
  updates: Partial<Pick<PharmacyOrderRecord, "status" | "dispensing_notes" | "instructions">>
): PharmacyOrderRecord | null {
  const store = readStore();
  const idx = store.pharmacy_orders.findIndex((o) => o.id === id);
  if (idx < 0) return null;
  const next: PharmacyOrderRecord = {
    ...store.pharmacy_orders[idx],
    ...(updates.status ? { status: updates.status } : {}),
    ...(updates.dispensing_notes !== undefined
      ? { dispensing_notes: updates.dispensing_notes }
      : {}),
    ...(updates.instructions !== undefined
      ? { instructions: updates.instructions }
      : {}),
  };
  store.pharmacy_orders[idx] = next;
  writeStore(store);
  return next;
}

export function deletePharmacyOrder(id: string): boolean {
  const store = readStore();
  const before = store.pharmacy_orders.length;
  store.pharmacy_orders = store.pharmacy_orders.filter((o) => o.id !== id);
  if (store.pharmacy_orders.length === before) return false;
  writeStore(store);
  return true;
}

// --- Contact Submissions ---
export function saveContactSubmission(
  input: Omit<ContactSubmission, "id" | "created_at">
): ContactSubmission {
  const store = readStore();
  const entry: ContactSubmission = {
    id: crypto.randomUUID(),
    ...input,
    created_at: new Date().toISOString(),
  };
  store.contacts = [entry, ...store.contacts].slice(0, 500);
  writeStore(store);
  return entry;
}

export function listContactSubmissions(limit = 50): ContactSubmission[] {
  return readStore().contacts.slice(0, limit);
}

// --- Live Queue Automation, Clinic Doctors & WhatsApp Alert Logs ---

function buildWaMeLink(phone: string, message: string): string {
  const digits = phone.replace(/\D/g, "");
  const e164 = digits.length === 10 ? `91${digits}` : digits;
  return `https://wa.me/${e164}?text=${encodeURIComponent(message)}`;
}

export function listQueueTokens(): QueueTokenRecord[] {
  return readStore().queue_tokens;
}

export function issueQueueToken(input: {
  patient_name: string;
  phone: string;
  doctor_name: string;
  source: "online" | "walk_in";
  notes?: string;
  siteUrl?: string;
}): { token: QueueTokenRecord; wa_log: WhatsAppAutomationLog } {
  const store = readStore();
  const maxNum = store.queue_tokens.reduce(
    (acc, t) => Math.max(acc, t.token_number),
    0
  );
  const nextNum = maxNum + 1;
  const token: QueueTokenRecord = {
    id: crypto.randomUUID(),
    token_number: nextNum,
    patient_name: input.patient_name.trim(),
    phone: input.phone.trim(),
    doctor_name: input.doctor_name.trim() || "Duty Doctor",
    source: input.source,
    status: "waiting",
    turn_near_alert_sent: false,
    follow_up_date: null,
    notes: (input.notes || "").trim(),
    created_at: new Date().toISOString(),
  };
  store.queue_tokens = [...store.queue_tokens, token].slice(-500);

  const baseUrl = (
    input.siteUrl ||
    process.env.NEXT_PUBLIC_SITE_URL ||
    "https://docdrop-sooty.vercel.app"
  ).replace(/\/$/, "");
  const queueUrl = `${baseUrl}/queue?token=${nextNum}`;
  const msg = `Namaste ${token.patient_name}! Your DocDrop OPD Token #${nextNum} with ${token.doctor_name} is confirmed. Track live queue here: ${queueUrl}`;
  const wa_log: WhatsAppAutomationLog = {
    id: crypto.randomUUID(),
    event_type: "booking_confirmation",
    patient_name: token.patient_name,
    phone: token.phone,
    token_number: nextNum,
    message: msg,
    wa_me_url: buildWaMeLink(token.phone, msg),
    delivery_mode:
      process.env.META_WHATSAPP_TOKEN?.trim() &&
      process.env.META_WHATSAPP_PHONE_ID?.trim()
        ? "meta_cloud_api"
        : "wa_me_ready",
    created_at: new Date().toISOString(),
  };
  store.whatsapp_logs = [wa_log, ...store.whatsapp_logs].slice(0, 300);
  writeStore(store);
  return { token, wa_log };
}

export function advanceQueueNext(siteUrl?: string): {
  now_serving: QueueTokenRecord | null;
  near_alerts: WhatsAppAutomationLog[];
} {
  const store = readStore();
  // Mark any currently serving token as completed
  for (const t of store.queue_tokens) {
    if (t.status === "serving") t.status = "completed";
  }
  const nextWaiting = store.queue_tokens.find((t) => t.status === "waiting") || null;
  if (nextWaiting) {
    nextWaiting.status = "serving";
  }

  // Trigger "Your turn is near" alert for waiting patients <= 3 tokens away
  const remainingWaiting = store.queue_tokens.filter((t) => t.status === "waiting");
  const baseUrl = (
    siteUrl ||
    process.env.NEXT_PUBLIC_SITE_URL ||
    "https://docdrop-sooty.vercel.app"
  ).replace(/\/$/, "");
  const near_alerts: WhatsAppAutomationLog[] = [];

  remainingWaiting.slice(0, 3).forEach((t, idx) => {
    if (!t.turn_near_alert_sent) {
      t.turn_near_alert_sent = true;
      const ahead = idx + 1;
      const msg = `Hi ${t.patient_name}, your turn is near! Token #${t.token_number} (${ahead} token${ahead === 1 ? "" : "s"} ahead). Please reach the clinic now. Live status: ${baseUrl}/queue?token=${t.token_number}`;
      const log: WhatsAppAutomationLog = {
        id: crypto.randomUUID(),
        event_type: "turn_near_alert",
        patient_name: t.patient_name,
        phone: t.phone,
        token_number: t.token_number,
        message: msg,
        wa_me_url: buildWaMeLink(t.phone, msg),
        delivery_mode:
          process.env.META_WHATSAPP_TOKEN?.trim() &&
          process.env.META_WHATSAPP_PHONE_ID?.trim()
            ? "meta_cloud_api"
            : "wa_me_ready",
        created_at: new Date().toISOString(),
      };
      near_alerts.push(log);
      store.whatsapp_logs = [log, ...store.whatsapp_logs].slice(0, 300);
    }
  });

  writeStore(store);
  return { now_serving: nextWaiting, near_alerts };
}

export function updateQueueTokenStatus(
  id: string,
  updates: {
    status?: QueueTokenRecord["status"];
    follow_up_date?: string | null;
  }
): { token: QueueTokenRecord | null; wa_log: WhatsAppAutomationLog | null } {
  const store = readStore();
  const token = store.queue_tokens.find((t) => t.id === id) || null;
  if (!token) return { token: null, wa_log: null };

  if (updates.status) token.status = updates.status;
  let wa_log: WhatsAppAutomationLog | null = null;
  if (updates.follow_up_date !== undefined) {
    token.follow_up_date = updates.follow_up_date;
    if (updates.follow_up_date) {
      const msg = `Thank you for visiting DocDrop Clinic, ${token.patient_name}! Your follow-up with ${token.doctor_name} is scheduled for ${updates.follow_up_date}. We will send a reminder 1 day before.`;
      wa_log = {
        id: crypto.randomUUID(),
        event_type: "follow_up_reminder",
        patient_name: token.patient_name,
        phone: token.phone,
        token_number: token.token_number,
        message: msg,
        wa_me_url: buildWaMeLink(token.phone, msg),
        delivery_mode:
          process.env.META_WHATSAPP_TOKEN?.trim() &&
          process.env.META_WHATSAPP_PHONE_ID?.trim()
            ? "meta_cloud_api"
            : "wa_me_ready",
        created_at: new Date().toISOString(),
      };
      store.whatsapp_logs = [wa_log, ...store.whatsapp_logs].slice(0, 300);
    }
  }

  writeStore(store);
  return { token, wa_log };
}

export function listClinicDoctors(): ClinicDoctorConfig[] {
  return readStore().clinic_doctors;
}

export function upsertClinicDoctor(
  doc: Omit<ClinicDoctorConfig, "id"> & { id?: string }
): ClinicDoctorConfig {
  const store = readStore();
  const id = doc.id || crypto.randomUUID();
  const entry: ClinicDoctorConfig = {
    id,
    name: doc.name.trim(),
    specialty: doc.specialty.trim() || "General Medicine",
    fee_inr: Math.max(0, Number(doc.fee_inr) || 500),
    timings: doc.timings.trim() || "10:00 AM - 7:00 PM",
    daily_token_limit: Math.max(1, Number(doc.daily_token_limit) || 40),
    on_leave: Boolean(doc.on_leave),
  };
  const idx = store.clinic_doctors.findIndex((d) => d.id === id);
  if (idx >= 0) store.clinic_doctors[idx] = entry;
  else store.clinic_doctors.push(entry);
  writeStore(store);
  return entry;
}

export function deleteClinicDoctor(id: string): boolean {
  const store = readStore();
  const before = store.clinic_doctors.length;
  store.clinic_doctors = store.clinic_doctors.filter((d) => d.id !== id);
  if (store.clinic_doctors.length === before) return false;
  writeStore(store);
  return true;
}

export function listWhatsAppLogs(limit = 50): WhatsAppAutomationLog[] {
  return readStore().whatsapp_logs.slice(0, limit);
}
