"use client";

import React, { useEffect, useState } from "react";
import { Download, RotateCw, X, ZoomIn, ZoomOut } from "lucide-react";

export interface FileViewerTarget {
  id: string;
  fileName: string;
  mimeType: string;
  ocrStatus?: string;
  extractedResults?: Array<{
    testName: string;
    value: string;
    unit: string;
    referenceRange?: string;
  }>;
}

export interface FileViewerProps {
  file: FileViewerTarget | null;
  onClose: () => void;
}

/**
 * WP1: Shared full-screen secure <FileViewer /> sheet.
 * Supports image zoom/rotate, inline PDF rendering, download, and Esc close.
 */
export function FileViewer({ file, onClose }: FileViewerProps) {
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);

  useEffect(() => {
    setZoom(1);
    setRotation(0);
  }, [file?.id]);

  useEffect(() => {
    if (!file) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [file, onClose]);

  if (!file) return null;

  const streamUrl = `/api/files/${encodeURIComponent(file.id)}`;
  const downloadUrl = `${streamUrl}?download=1`;
  const isImage = file.mimeType.startsWith("image/");
  const isPdf = file.mimeType === "application/pdf";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Viewing ${file.fileName}`}
      className="fixed inset-0 z-50 flex flex-col bg-[#1A2414]/90 backdrop-blur-md"
    >
      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/15 bg-[#243415] px-4 py-3 text-[#EDF4EC]">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{file.fileName}</p>
          {file.ocrStatus ? (
            <p className="text-[11px] text-[#C2D0B1]">
              Extraction status: {file.ocrStatus}
            </p>
          ) : null}
        </div>

        <div className="flex items-center gap-2">
          {isImage ? (
            <>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.5, z - 0.25))}
                className="inline-flex min-h-[40px] items-center rounded-full border border-white/20 px-3 text-xs hover:bg-white/10"
                aria-label="Zoom out"
              >
                <ZoomOut className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(3, z + 0.25))}
                className="inline-flex min-h-[40px] items-center rounded-full border border-white/20 px-3 text-xs hover:bg-white/10"
                aria-label="Zoom in"
              >
                <ZoomIn className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setRotation((r) => (r + 90) % 360)}
                className="inline-flex min-h-[40px] items-center rounded-full border border-white/20 px-3 text-xs hover:bg-white/10"
                aria-label="Rotate 90 degrees"
              >
                <RotateCw className="h-4 w-4" />
              </button>
            </>
          ) : null}

          <a
            href={downloadUrl}
            download={file.fileName}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-white/20 px-3.5 text-xs font-medium hover:bg-white/10"
          >
            <Download className="h-4 w-4" />
            <span>Download</span>
          </a>

          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-[40px] items-center gap-1 rounded-full bg-white/15 px-3.5 text-xs font-medium hover:bg-white/25"
            aria-label="Close viewer"
          >
            <X className="h-4 w-4" />
            <span>Close</span>
          </button>
        </div>
      </div>

      {/* Main Content + Extracted Key Values Sidebar */}
      <div className="flex flex-1 flex-col overflow-hidden lg:flex-row">
        <div className="flex flex-1 items-center justify-center overflow-auto p-4">
          {isImage ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={streamUrl}
              alt={`Uploaded patient medical report: ${file.fileName}`}
              loading="lazy"
              style={{
                transform: `scale(${zoom}) rotate(${rotation}deg)`,
                transition: "transform 160ms ease",
              }}
              className="max-h-full max-w-full rounded-lg object-contain shadow-lg"
            />
          ) : isPdf ? (
            <iframe
              src={streamUrl}
              title={file.fileName}
              className="h-full w-full rounded-xl bg-white"
            />
          ) : (
            <div className="rounded-2xl bg-[#FEFBF0] p-6 text-center text-sm text-[#243415]">
              <p className="font-medium">Preview unavailable for {file.mimeType}.</p>
              <a
                href={downloadUrl}
                className="sf-btn-primary mt-4 inline-flex min-h-[44px] items-center gap-2 px-5 text-xs font-medium"
              >
                <Download className="h-4 w-4" />
                <span>Download {file.fileName}</span>
              </a>
            </div>
          )}
        </div>

        {file.extractedResults && file.extractedResults.length > 0 ? (
          <aside className="w-full border-t border-white/15 bg-[#FCF8E5] p-4 text-xs text-[#243415] lg:w-72 lg:border-l lg:border-t-0">
            <p className="text-[10px] font-medium uppercase tracking-[0.14em] text-[#5A6B4F]">
              Extracted Values (Verify)
            </p>
            <ul className="mt-3 space-y-2">
              {file.extractedResults.map((row, idx) => (
                <li
                  key={idx}
                  className="rounded-xl border border-[#243415]/14 bg-white/80 p-2.5"
                >
                  <p className="font-medium text-[#243415]">{row.testName}</p>
                  <p className="font-mono text-sm font-medium text-[#1D4225]">
                    {row.value} {row.unit}
                  </p>
                  {row.referenceRange ? (
                    <p className="text-[11px] text-[#5A6B4F]">
                      Ref: {row.referenceRange}
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
          </aside>
        ) : null}
      </div>
    </div>
  );
}
