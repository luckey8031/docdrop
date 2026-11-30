import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { withClinicContext } from "../../../../lib/db.ts";
import {
  readPatientSessionCookie,
  readStaffSession,
} from "../../../../lib/auth.ts";
import { verifySignedFileToken } from "../../../../lib/signedFiles.ts";
import { appendAuditChain } from "../../../../lib/engines.ts";
import { validateMagicBytes } from "../../../../lib/security.ts";

export const dynamic = "force-dynamic";

/**
 * WP1: Secure authenticated & encounter/clinic-scoped file streaming endpoint.
 * - Patient: own encounter only
 * - Doctor / Reception / Admin / Nurse: encounters in own clinic
 * - Pharmacist: ONLY reports flagged `pharmacy_relevant = true`
 * - Supports 5-min HMAC-signed URL (?sig=...) bound to user + file
 * - Supports HTTP Range requests for PDFs, magic-byte Content-Type, nosniff, private no-store
 * - Audit-logs every file open into audit_logs
 */
export async function GET(
  req: Request,
  context: { params: { reportId: string } }
): Promise<Response> {
  const reportId = context.params?.reportId || "";
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      reportId
    )
  ) {
    return Response.json({ ok: false, error: "Invalid report ID." }, { status: 400 });
  }

  const url = new URL(req.url);
  const sigParam = url.searchParams.get("sig");
  const downloadMode = url.searchParams.get("download") === "1";

  let clinicId: string | null = null;
  let actorRole: string | null = null;
  let patientEncounterScope: string | null = null;

  if (sigParam) {
    const verified = verifySignedFileToken(sigParam, reportId);
    if (!verified) {
      return Response.json(
        { ok: false, error: "Signed file URL is invalid or expired." },
        { status: 401 }
      );
    }
    clinicId = verified.clinicId;
    actorRole = verified.actorRole;
  } else {
    const staff = readStaffSession(req);
    const patient = readPatientSessionCookie(req);
    if (staff) {
      clinicId = staff.clinicId;
      actorRole = staff.role;
    } else if (patient) {
      clinicId = patient.clinicId;
      actorRole = "patient";
      patientEncounterScope = patient.encounterId;
    } else {
      return Response.json(
        { ok: false, error: "Authentication required to open files." },
        { status: 401 }
      );
    }
  }

  const record = await withClinicContext(clinicId, async (client) => {
    const res = await client.query<{
      id: string;
      clinic_id: string;
      encounter_id: string;
      file_name: string;
      mime_type: string;
      storage_path: string;
      pharmacy_relevant: boolean;
    }>(
      `SELECT id, clinic_id, encounter_id, file_name, mime_type, storage_path, pharmacy_relevant
       FROM patient_reports
       WHERE clinic_id = $1 AND id = $2
       LIMIT 1`,
      [clinicId, reportId]
    );
    return res.rows[0] || null;
  });

  if (!record) {
    return Response.json({ ok: false, error: "Report not found." }, { status: 404 });
  }

  // Enforce strict per-role scope
  if (actorRole === "patient" && patientEncounterScope && record.encounter_id !== patientEncounterScope) {
    return Response.json(
      { ok: false, error: "Forbidden: report belongs to another encounter." },
      { status: 403 }
    );
  }
  if (actorRole === "pharmacist" && !record.pharmacy_relevant) {
    return Response.json(
      { ok: false, error: "Forbidden: report is not marked pharmacy-relevant." },
      { status: 403 }
    );
  }

  // Prevent path traversal outside .data/private-reports
  const privateRoot = path.resolve(process.cwd(), ".data", "private-reports");
  const resolvedPath = path.resolve(record.storage_path);
  if (!resolvedPath.startsWith(privateRoot + path.sep) || !fs.existsSync(resolvedPath)) {
    return Response.json(
      { ok: false, error: "File unavailable in private storage." },
      { status: 404 }
    );
  }

  const fileBytes = fs.readFileSync(resolvedPath);
  const magic = validateMagicBytes(fileBytes, record.mime_type);
  const contentType = magic.detectedType || "application/octet-stream";
  const isInlineSafe =
    !downloadMode &&
    (contentType === "application/pdf" ||
      contentType === "image/png" ||
      contentType === "image/jpeg" ||
      contentType === "image/webp");

  const safeDownloadName = path
    .basename(record.file_name || "report")
    .replace(/[^a-zA-Z0-9._-]/g, "_");

  // Audit-log every file open
  await withClinicContext(clinicId, async (client) => {
    await appendAuditChain(
      client,
      clinicId!,
      actorRole || "unknown",
      "PATIENT_REPORT_OPENED",
      record.id,
      {
        encounterId: record.encounter_id,
        fileName: safeDownloadName,
        contentType,
        viaSignedUrl: Boolean(sigParam),
        etag: crypto.createHash("sha256").update(fileBytes).digest("hex").slice(0, 12),
      }
    );
  });

  const headers = new Headers({
    "Content-Type": contentType,
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "private, no-store",
    "Content-Disposition": `${isInlineSafe ? "inline" : "attachment"}; filename="${safeDownloadName}"`,
    "Accept-Ranges": "bytes",
  });

  // HTTP Range support for PDFs
  const rangeHeader = req.headers.get("range");
  if (rangeHeader && rangeHeader.startsWith("bytes=")) {
    const [startStr, endStr] = rangeHeader.replace("bytes=", "").split("-");
    const start = Number(startStr);
    const end = endStr ? Math.min(Number(endStr), fileBytes.length - 1) : fileBytes.length - 1;
    if (
      Number.isInteger(start) &&
      Number.isInteger(end) &&
      start >= 0 &&
      end >= start &&
      start < fileBytes.length
    ) {
      const slice = fileBytes.subarray(start, end + 1);
      headers.set("Content-Range", `bytes ${start}-${end}/${fileBytes.length}`);
      headers.set("Content-Length", String(slice.length));
      return new Response(slice, { status: 206, headers });
    }
  }

  headers.set("Content-Length", String(fileBytes.length));
  return new Response(fileBytes, { status: 200, headers });
}
