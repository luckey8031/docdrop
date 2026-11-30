/**
 * Shared persistent store for post-call English Clinical Handover Summaries.
 * Persists to `.data/doctor_summaries.json` (gitignored) so both the `/ws/call`
 * WebSocket handler and `GET /api/doctor/summaries` share the exact same records.
 */

import fs from "node:fs";
import path from "node:path";
import type { ClinicalCallSummary } from "./voiceCallEngine.ts";

const STORE_DIR = path.resolve(process.cwd(), ".data");
const STORE_FILE = path.join(STORE_DIR, "doctor_summaries.json");

function ensureStoreFile(): void {
  if (!fs.existsSync(STORE_DIR)) {
    fs.mkdirSync(STORE_DIR, { recursive: true });
  }
  if (!fs.existsSync(STORE_FILE)) {
    fs.writeFileSync(STORE_FILE, "[]", "utf8");
  }
}

export function listDoctorSummaries(limit = 50): ClinicalCallSummary[] {
  try {
    ensureStoreFile();
    const raw = fs.readFileSync(STORE_FILE, "utf8");
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return (parsed as ClinicalCallSummary[]).slice(0, limit);
  } catch {
    return [];
  }
}

export function getDoctorSummaryById(
  summaryId: string
): ClinicalCallSummary | null {
  return (
    listDoctorSummaries(200).find((s) => s.call_summary_id === summaryId) ?? null
  );
}

export function saveDoctorSummary(summary: ClinicalCallSummary): void {
  ensureStoreFile();
  const existing = listDoctorSummaries(200).filter(
    (s) => s.call_summary_id !== summary.call_summary_id
  );
  const next = [summary, ...existing].slice(0, 200);
  fs.writeFileSync(STORE_FILE, JSON.stringify(next, null, 2), "utf8");
}
