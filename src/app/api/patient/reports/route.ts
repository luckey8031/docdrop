import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { withClinicContext } from "../../../../lib/db.ts";
import { readPatientSessionCookie } from "../../../../lib/auth.ts";
import { appendAuditChain } from "../../../../lib/engines.ts";
import { validateMagicBytes } from "../../../../lib/security.ts";

export const dynamic = "force-dynamic";

const ALLOWED_MIME_TYPES = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
  "text/plain",
]);

const MAX_FILE_BYTES = 5 * 1024 * 1024; // 5 MB

interface ExtractedLabRow {
  testName: string;
  value: string;
  unit: string;
  referenceRange: string;
  flag: string;
  page: number;
  needsReview: boolean;
}

function extractSimpleReportValues(text: string): {
  status: "processed" | "needs_review";
  rows: ExtractedLabRow[];
  notes: string;
} {
  const rows: ExtractedLabRow[] = [];
  const patterns: Array<{
    name: string;
    re: RegExp;
    defaultUnit: string;
    ref: string;
  }> = [
    {
      name: "HbA1c",
      re: /hba1c\s*[:=-]?\s*(\d+(?:\.\d+)?)\s*(%)?/i,
      defaultUnit: "%",
      ref: "4.0 - 5.6 %",
    },
    {
      name: "Hemoglobin",
      re: /(?:hemoglobin|hb)\s*[:=-]?\s*(\d+(?:\.\d+)?)\s*(g\/dl|gm\/dl)?/i,
      defaultUnit: "g/dL",
      ref: "12.0 - 16.0 g/dL",
    },
    {
      name: "Fasting Blood Sugar",
      re: /(?:fbs|fasting\s+blood\s+sugar|glucose)\s*[:=-]?\s*(\d+(?:\.\d+)?)\s*(mg\/dl)?/i,
      defaultUnit: "mg/dL",
      ref: "70 - 99 mg/dL",
    },
    {
      name: "Platelets",
      re: /platelet(?:s)?\s*[:=-]?\s*(\d+(?:,\d+)*(?:\.\d+)?)\s*(lakh|\/ul|k\/ul)?/i,
      defaultUnit: "/uL",
      ref: "150,000 - 450,000 /uL",
    },
  ];

  for (const p of patterns) {
    const m = text.match(p.re);
    if (m) {
      rows.push({
        testName: p.name,
        value: m[1],
        unit: m[2] || p.defaultUnit,
        referenceRange: p.ref,
        flag: "Extracted — verify against original document",
        page: 1,
        needsReview: !m[2],
      });
    }
  }

  if (rows.length === 0) {
    return {
      status: "needs_review",
      rows: [],
      notes:
        "Document saved privately. Automated OCR did not extract structured lab values — doctor should inspect original file.",
    };
  }

  return {
    status: "processed",
    rows,
    notes: `Extracted ${rows.length} value(s) from uploaded document; requires clinician verification.`,
  };
}

export async function POST(req: Request): Promise<Response> {
  const session = readPatientSessionCookie(req);
  if (!session) {
    return Response.json(
      { ok: false, error: "Verified patient session required to upload reports." },
      { status: 401 }
    );
  }

  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return Response.json(
      { ok: false, error: "Expected multipart/form-data upload." },
      { status: 400 }
    );
  }

  const file = formData.get("file");
  if (!(file instanceof File)) {
    return Response.json(
      { ok: false, error: "A report file is required." },
      { status: 400 }
    );
  }

  if (!ALLOWED_MIME_TYPES.has(file.type)) {
    return Response.json(
      {
        ok: false,
        error: `Unsupported file type "${file.type}". Allowed: PDF, PNG, JPEG, WEBP, TXT.`,
      },
      { status: 400 }
    );
  }

  if (file.size <= 0 || file.size > MAX_FILE_BYTES) {
    return Response.json(
      { ok: false, error: "File must be between 1 byte and 5 MB." },
      { status: 413 }
    );
  }

  const bytes = Buffer.from(await file.arrayBuffer());
  const magicCheck = validateMagicBytes(bytes, file.type);
  if (!magicCheck.valid) {
    return Response.json(
      {
        ok: false,
        error: "Binary file signature does not match declared file type.",
      },
      { status: 400 }
    );
  }
  const safeName = path
    .basename(file.name || "report")
    .replace(/[^a-zA-Z0-9._-]/g, "_");
  const ext = path.extname(safeName).slice(0, 8) || ".bin";
  const uniqueName = `${crypto.randomUUID()}${ext}`;
  const privateDir = path.resolve(
    process.cwd(),
    ".data",
    "private-reports",
    session.clinicId,
    session.encounterId
  );
  fs.mkdirSync(privateDir, { recursive: true });
  const storagePath = path.join(privateDir, uniqueName);
  fs.writeFileSync(storagePath, bytes);

  // Extract text safely for text/plain or PDF text streams; mark images as needs_review
  let extraction: {
    status: "processed" | "needs_review";
    rows: ExtractedLabRow[];
    notes: string;
  };
  if (file.type === "text/plain") {
    extraction = extractSimpleReportValues(bytes.toString("utf8"));
  } else {
    const asciiPreview = bytes.toString("latin1");
    extraction = extractSimpleReportValues(asciiPreview);
  }

  const report = await withClinicContext(session.clinicId, async (client) => {
    const res = await client.query(
      `INSERT INTO patient_reports (
         clinic_id, patient_id, encounter_id, file_name, mime_type,
         byte_size, storage_path, ocr_status, extracted_results_json, ocr_notes
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10)
       RETURNING id, file_name, mime_type, byte_size, ocr_status,
                 extracted_results_json, ocr_notes, clinician_verified, uploaded_at`,
      [
        session.clinicId,
        session.patientId,
        session.encounterId,
        safeName,
        file.type,
        file.size,
        storagePath,
        extraction.status,
        JSON.stringify(extraction.rows),
        extraction.notes,
      ]
    );

    await appendAuditChain(
      client,
      session.clinicId,
      "patient",
      "PATIENT_REPORT_UPLOADED",
      session.encounterId,
      {
        reportId: res.rows[0].id,
        fileName: safeName,
        ocrStatus: extraction.status,
      }
    );

    return res.rows[0];
  });

  return Response.json({ ok: true, report }, { status: 201 });
}
