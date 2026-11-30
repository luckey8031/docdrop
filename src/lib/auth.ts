import crypto from "node:crypto";
import { withClinicContext, resolveClinicId } from "./db.ts";

export type StaffRole =
  | "receptionist"
  | "nurse"
  | "doctor"
  | "pharmacist"
  | "admin";

export interface StaffSession {
  kind: "staff";
  staffId: string;
  clinicId: string;
  email: string;
  fullName: string;
  role: StaffRole;
  exp: number;
}

export interface PatientSessionTokenPayload {
  kind: "patient";
  sessionId: string;
  clinicId: string;
  patientId: string;
  encounterId: string;
  exp: number;
}

export const STAFF_COOKIE_NAME = "swasthya_staff_session";
export const PATIENT_COOKIE_NAME = "swasthya_patient_session";

function getSigningSecret(): string {
  return (
    process.env.SESSION_SECRET ||
    "swasthyaflow-local-dev-secret-change-in-production"
  );
}

function base64UrlEncode(input: string): string {
  return Buffer.from(input, "utf8").toString("base64url");
}

function base64UrlDecode(input: string): string {
  return Buffer.from(input, "base64url").toString("utf8");
}

export function signPayload<T extends object>(payload: T): string {
  const encoded = base64UrlEncode(JSON.stringify(payload));
  const sig = crypto
    .createHmac("sha256", getSigningSecret())
    .update(encoded)
    .digest("base64url");
  return `${encoded}.${sig}`;
}

export function verifySignedPayload<T extends { exp?: number }>(
  token: string | undefined | null
): T | null {
  if (!token || !token.includes(".")) return null;
  const [encoded, sig] = token.split(".");
  if (!encoded || !sig) return null;

  const expected = crypto
    .createHmac("sha256", getSigningSecret())
    .update(encoded)
    .digest("base64url");

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (
    sigBuf.length !== expBuf.length ||
    !crypto.timingSafeEqual(sigBuf, expBuf)
  ) {
    return null;
  }

  try {
    const parsed = JSON.parse(base64UrlDecode(encoded)) as T;
    if (parsed.exp && Date.now() > parsed.exp) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function hashRawToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

export function parseCookieHeader(
  cookieHeader: string | null
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = decodeURIComponent(part.slice(idx + 1).trim());
    out[key] = val;
  }
  return out;
}

export function readStaffSession(req: Request): StaffSession | null {
  const cookies = parseCookieHeader(req.headers.get("cookie"));
  const payload = verifySignedPayload<StaffSession>(cookies[STAFF_COOKIE_NAME]);
  if (!payload || payload.kind !== "staff") return null;
  return payload;
}

export function readPatientSessionCookie(
  req: Request
): PatientSessionTokenPayload | null {
  const cookies = parseCookieHeader(req.headers.get("cookie"));
  const payload = verifySignedPayload<PatientSessionTokenPayload>(
    cookies[PATIENT_COOKIE_NAME]
  );
  if (!payload || payload.kind !== "patient") return null;
  return payload;
}

export function buildSetCookieHeader(
  name: string,
  value: string,
  maxAgeSeconds = 60 * 60 * 12
): string {
  return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}`;
}

export function buildClearCookieHeader(name: string): string {
  return `${name}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}

export async function createEncounterPatientInvite(
  clinicIdRaw: string,
  patientId: string,
  encounterId: string,
  ttlMinutes = 240
): Promise<{ rawToken: string; expiresAt: string; sessionId: string }> {
  const clinicId = resolveClinicId(clinicIdRaw);
  const rawToken = crypto.randomBytes(24).toString("base64url");
  const tokenHash = hashRawToken(rawToken);
  const tokenPreview = `${rawToken.slice(0, 6)}...${rawToken.slice(-4)}`;
  const expiresAt = new Date(Date.now() + ttlMinutes * 60 * 1000).toISOString();

  const row = await withClinicContext(clinicId, async (client) => {
    const res = await client.query<{ id: string }>(
      `INSERT INTO patient_sessions (
         token_hash, token_preview, clinic_id, patient_id, encounter_id, expires_at
       ) VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id`,
      [tokenHash, tokenPreview, clinicId, patientId, encounterId, expiresAt]
    );
    return res.rows[0];
  });

  return { rawToken, expiresAt, sessionId: row.id };
}

export async function resolvePatientInviteToken(rawToken: string): Promise<{
  sessionId: string;
  clinicId: string;
  patientId: string;
  encounterId: string;
  expiresAt: string;
} | null> {
  if (!rawToken || rawToken.trim().length < 12) return null;
  const tokenHash = hashRawToken(rawToken.trim());

  // Use default clinic context only to query patient_sessions (which is keyed by unique token_hash)
  const defaultClinic = resolveClinicId(null);
  return withClinicContext(defaultClinic, async (client) => {
    const res = await client.query<{
      id: string;
      clinic_id: string;
      patient_id: string;
      encounter_id: string;
      expires_at: string;
      revoked_at: string | null;
    }>(
      `SELECT id, clinic_id, patient_id, encounter_id, expires_at, revoked_at
       FROM patient_sessions
       WHERE token_hash = $1
       LIMIT 1`,
      [tokenHash]
    );
    const row = res.rows[0];
    if (!row || row.revoked_at) return null;
    if (new Date(row.expires_at).getTime() < Date.now()) return null;
    return {
      sessionId: row.id,
      clinicId: row.clinic_id,
      patientId: row.patient_id,
      encounterId: row.encounter_id,
      expiresAt: row.expires_at,
    };
  });
}
