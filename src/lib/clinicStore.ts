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

interface ClinicStoreData {
  summaries: UnifiedClinicalSummary[];
  snippets: VoiceSnippet[];
  notes: NotetakerNote[];
  pharmacy_orders: PharmacyOrderRecord[];
  contacts: ContactSubmission[];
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
