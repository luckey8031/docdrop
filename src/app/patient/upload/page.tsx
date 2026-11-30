"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { Camera, CheckCircle2, FileText, Upload } from "lucide-react";
import { PortalShell } from "@/components/PortalShell";
import { FileViewer, type FileViewerTarget } from "@/components/FileViewer";

async function compressImageIfNeeded(file: File): Promise<File> {
  if (!file.type.startsWith("image/") || file.size <= 1.2 * 1024 * 1024) {
    return file;
  }
  return new Promise((resolve) => {
    const img = new Image();
    const objectUrl = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      const maxDim = 1600;
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      const ctx = canvas.getContext("2d");
      if (!ctx) return resolve(file);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      canvas.toBlob(
        (blob) => {
          if (!blob) return resolve(file);
          resolve(
            new File([blob], file.name.replace(/\.[^.]+$/, ".jpg"), {
              type: "image/jpeg",
            })
          );
        },
        "image/jpeg",
        0.82
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(file);
    };
    img.src = objectUrl;
  });
}

export default function PatientUploadPage() {
  const [verified, setVerified] = useState(false);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reports, setReports] = useState<FileViewerTarget[]>([]);
  const [activeFile, setActiveFile] = useState<FileViewerTarget | null>(null);

  const loadSession = async (token?: string | null) => {
    setLoading(true);
    try {
      const qs = token ? `?token=${encodeURIComponent(token)}` : "";
      const res = await fetch(`/api/patient/session${qs}`, { cache: "no-store" });
      const data = await res.json();
      if (res.ok && data.ok) {
        setVerified(true);
        setReports(
          (data.reports || []).map((r: Record<string, unknown>) => ({
            id: String(r.id),
            fileName: String(r.file_name),
            mimeType: String(r.mime_type),
            ocrStatus: String(r.ocr_status || ""),
            extractedResults: Array.isArray(r.extracted_results_json)
              ? (r.extracted_results_json as FileViewerTarget["extractedResults"])
              : [],
          }))
        );
      } else {
        setVerified(false);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const token =
      typeof window !== "undefined"
        ? new URLSearchParams(window.location.search).get("token")
        : null;
    void loadSession(token);
  }, []);

  const handleFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setUploading(true);
    setError(null);
    try {
      for (const rawFile of Array.from(fileList)) {
        const prepared = await compressImageIfNeeded(rawFile);
        const fd = new FormData();
        fd.append("file", prepared);
        const res = await fetch("/api/patient/reports", {
          method: "POST",
          body: fd,
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          throw new Error(data.error || `Failed to upload ${rawFile.name}`);
        }
      }
      await loadSession(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed. Please retry.");
    } finally {
      setUploading(false);
    }
  };

  return (
    <PortalShell
      roleLabel="Upload Reports"
      backHref="/patient"
      backLabel="My Visit"
      bottomAction={
        <Link
          href="/patient"
          className="sf-btn-primary inline-flex min-h-[48px] items-center px-7 text-sm font-medium"
        >
          Done — Back to Visit
        </Link>
      }
    >
      <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-[#5A6B4F]">
        PRIVATE REPORT UPLOAD
      </p>
      <h1 className="mt-1 text-3xl font-light tracking-[-0.03em]">
        Add Earlier Reports
      </h1>

      {loading ? (
        <div className="sf-card mt-6 p-6 text-sm text-[#5A6B4F]">
          Checking your visit link...
        </div>
      ) : !verified ? (
        <div className="sf-card-strong mt-6 p-6 text-sm text-[#5A6B4F]">
          Please open your verified clinic link from{" "}
          <Link href="/patient" className="font-medium text-[#243415] underline">
            Patient Portal
          </Link>{" "}
          before uploading reports.
        </div>
      ) : (
        <div className="mt-6 space-y-4">
          {error ? (
            <div role="alert" className="rounded-xl border border-[#9E2A2B]/35 bg-[#FDECEA] px-4 py-3 text-xs font-medium text-[#8E2424]">
              {error}
            </div>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="sf-card-strong flex min-h-[120px] cursor-pointer flex-col items-center justify-center gap-2 p-5 text-center hover:border-[#243B27]">
              <Camera className="h-6 w-6 text-[#243B27]" />
              <span className="text-sm font-medium text-[#243415]">
                {uploading ? "Uploading..." : "Take Photo of Report"}
              </span>
              <span className="text-xs text-[#5A6B4F]">Camera capture</span>
              <input
                type="file"
                accept="image/*"
                capture="environment"
                disabled={uploading}
                onChange={(e) => void handleFiles(e.target.files)}
                className="sr-only"
              />
            </label>

            <label className="sf-card-strong flex min-h-[120px] cursor-pointer flex-col items-center justify-center gap-2 p-5 text-center hover:border-[#243B27]">
              <Upload className="h-6 w-6 text-[#243B27]" />
              <span className="text-sm font-medium text-[#243415]">
                {uploading ? "Uploading..." : "Choose PDF or Photos"}
              </span>
              <span className="text-xs text-[#5A6B4F]">
                PDF, PNG, JPEG, WEBP (max 5 MB)
              </span>
              <input
                type="file"
                multiple
                accept=".pdf,.png,.jpg,.jpeg,.webp,.txt"
                disabled={uploading}
                onChange={(e) => void handleFiles(e.target.files)}
                className="sr-only"
              />
            </label>
          </div>

          {reports.length > 0 ? (
            <div className="sf-card-strong p-4 space-y-2">
              <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-[#5A6B4F]">
                Uploaded ({reports.length}) — Tap to View
              </p>
              {reports.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setActiveFile(r)}
                  className="flex w-full items-center justify-between rounded-xl border border-[#243415]/12 bg-[#FEFBF0]/80 px-3.5 py-3 text-left text-sm hover:border-[#243B27]"
                >
                  <span className="flex items-center gap-2 truncate font-medium">
                    <FileText className="h-4 w-4 shrink-0 text-[#6E8F52]" />
                    <span className="truncate">{r.fileName}</span>
                  </span>
                  <span className="inline-flex items-center gap-1 text-xs text-[#1D4225]">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>Open</span>
                  </span>
                </button>
              ))}
            </div>
          ) : null}
        </div>
      )}

      <FileViewer file={activeFile} onClose={() => setActiveFile(null)} />
    </PortalShell>
  );
}
