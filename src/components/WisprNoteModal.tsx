"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  CalendarClock,
  FileText,
  Link2,
  Mic,
  NotebookPen,
  Sparkles,
  Upload,
} from "lucide-react";
import { NativeDialog } from "./MotionProvider";
import { LanguageSelector } from "./LanguageSelector";
import {
  formatLocalTime,
  pickArray,
  pickBool,
  pickString,
  type ClientWisprStatus,
} from "../hooks/useWisprOmniBar";

export type WisprTarget =
  | "auto"
  | "reception"
  | "intake"
  | "vitals"
  | "rx"
  | "search";

export interface WisprNoteModalProps {
  open: boolean;
  onClose: () => void;
  clinicId: string;
  activeTarget?: WisprTarget;
  encounterId?: string;
  initialShareUrl?: string | null;
  onApplyParsedResult: (
    resolvedTarget: string,
    rawText: string,
    apiResult: Record<string, unknown>
  ) => void;
}

type ModalSourceTab = "scratchpad" | "meetings" | "upcoming" | "paste";

const LOCAL_SAMPLE_PRESETS: Array<{
  label: string;
  target: WisprTarget;
  text: string;
}> = [
  {
    label: "Wispr Note: Ramesh Vitals (SpO2 90)",
    target: "vitals",
    text: "## Wispr Flow Note\nBP 150/94, temp 99.2, pulse 94, SpO2 90, weight 74 kg",
  },
  {
    label: "Wispr Note: Hinglish Rx + ECG",
    target: "rx",
    text: "Wispr note: Azithral 500 1-0-0 for 3 days, Dolo 650 SOS. Order 12-Lead ECG.",
  },
  {
    label: "Wispr Note: Tamil Intake (நெஞ்சு வலி)",
    target: "intake",
    text: "நெஞ்சு வலி மற்றும் மூச்சு திணறல் காலை முதல் உள்ளது. Metformin எடுக்கிறேன்.",
  },
  {
    label: "Wispr Note: Arabic Reception (ألم في الصدر)",
    target: "reception",
    text: "Tariq Al-Mansoor, 48 male, 9822334455, ar-SA, General Medicine, ألم في الصدر",
  },
];

export function WisprNoteModal({
  open,
  onClose,
  clinicId,
  activeTarget = "auto",
  encounterId,
  initialShareUrl,
  onApplyParsedResult,
}: WisprNoteModalProps) {
  const [sourceTab, setSourceTab] = useState<ModalSourceTab>(
    initialShareUrl ? "paste" : "scratchpad"
  );
  const [mcpStatus, setMcpStatus] = useState<ClientWisprStatus | null>(null);
  const [mcpMode, setMcpMode] = useState<"mcp" | "local_fallback">(
    "local_fallback"
  );
  const [items, setItems] = useState<Array<Record<string, unknown>>>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");

  const [target, setTarget] = useState<WisprTarget>(activeTarget);
  const [language, setLanguage] = useState<string>("auto");
  const [shareUrl, setShareUrl] = useState<string>(initialShareUrl || "");
  const [rawText, setRawText] = useState<string>("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    setTarget(activeTarget);
  }, [activeTarget]);

  useEffect(() => {
    if (initialShareUrl) {
      setShareUrl(initialShareUrl);
      setSourceTab("paste");
    }
  }, [initialShareUrl]);

  const fetchWisprFeed = useCallback(
    async (action: "status" | "scratchpad" | "meetings" | "upcoming", q = "") => {
      setLoadingList(true);
      setListError(null);
      try {
        const qs = new URLSearchParams({
          clinicId,
          action,
        });
        if (q.trim()) qs.set("query", q.trim());
        const res = await fetch(`/api/wispr?${qs.toString()}`);
        const data = await res.json();
        if (!res.ok || !data.ok) {
          throw new Error(data.error || "Failed to load Wispr Flow feed");
        }
        if (data.mcpStatus) {
          setMcpStatus(data.mcpStatus as ClientWisprStatus);
        }
        if (data.mode === "mcp" || data.mode === "local_fallback") {
          setMcpMode(data.mode);
        }
        setItems(Array.isArray(data.items) ? data.items : []);
      } catch (err) {
        setListError(
          err instanceof Error ? err.message : "Unable to load Wispr Flow feed"
        );
      } finally {
        setLoadingList(false);
      }
    },
    [clinicId]
  );

  useEffect(() => {
    if (!open) return;
    if (sourceTab === "paste") {
      void fetchWisprFeed("status");
    } else {
      void fetchWisprFeed(sourceTab, searchQuery);
    }
  }, [open, sourceTab, fetchWisprFeed, searchQuery]);

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const content = typeof reader.result === "string" ? reader.result : "";
      setRawText(content);
      setSourceTab("paste");
    };
    reader.readAsText(file);
  };

  const handleLoadItemIntoEditor = (item: Record<string, unknown>) => {
    const title = pickString(item, "title");
    const content = pickString(item, "transcript", "content", "summary");
    const link = pickString(item, "shareLink", "share_link");
    const preread = item.preread
      ? `\n\nPre-read:\n${JSON.stringify(item.preread, null, 2)}`
      : "";
    const combined = [title ? `## ${title}` : "", content, preread]
      .filter(Boolean)
      .join("\n\n");
    setRawText(combined);
    if (link) setShareUrl(link);
    setSourceTab("paste");
  };

  const handleIngest = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);
    if (!rawText.trim() && !shareUrl.trim()) {
      setSubmitError(
        "Paste a Wispr Flow note/transcript, load an item, upload a .md/.txt/.json file, or enter a Wispr share link."
      );
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/wispr", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clinicId,
          encounterId: encounterId || undefined,
          target,
          language: language === "auto" ? undefined : language,
          rawText: rawText.trim() || undefined,
          shareUrl: shareUrl.trim() || undefined,
        }),
      });
      const data = (await res.json()) as Record<string, unknown>;
      if (!res.ok || data.ok === false) {
        const msg =
          typeof data.error === "string"
            ? data.error
            : "Wispr Flow ingestion failed";
        setSubmitError(msg);
        return;
      }

      const resolvedTarget =
        pickString(data, "resolvedTarget", "resolved_target", "target") ||
        target;
      const usedText =
        rawText.trim() ||
        pickString(data, "rawText", "extractedText", "content") ||
        shareUrl.trim();
      onApplyParsedResult(resolvedTarget, usedText, data);
      onClose();
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : "Network error during ingestion"
      );
    } finally {
      setSubmitting(false);
    }
  };

  const isMcpConnected = mcpStatus?.status === "CONNECTED";

  return (
    <NativeDialog
      open={open}
      onClose={onClose}
      title="Wispr Flow Note & MCP Bridge"
      subtitle="Import Wispr Flow Scratchpad notes, Meeting transcripts, Calendar pre-reads, Share links, or .md/.txt/.json files into any clinical stage."
      maxWidthClass="max-w-4xl"
    >
      <div className="space-y-4">
        {/* MCP Status Banner */}
        <div
          className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-3 text-sm ${
            isMcpConnected
              ? "border-emerald-300 bg-emerald-50 text-emerald-900"
              : "border-amber-300 bg-amber-50 text-amber-950"
          }`}
        >
          <div className="flex items-center gap-2">
            <Mic className="h-4 w-4 shrink-0" aria-hidden="true" />
            <div>
              <p className="font-semibold">
                {isMcpConnected
                  ? "Wispr Flow MCP Connected (16 Read-Only Tools)"
                  : "WISPR_FLOW_MCP_TOKEN Key Not Set — Local Scratchpad/Transcript & Sample Presets Active"}
              </p>
              <p className="text-xs opacity-90">
                {mcpStatus?.message ||
                  "Mode: " +
                    mcpMode +
                    " • OS-wide Wispr Flow dictation works directly in every Omni-Bar without any key."}
              </p>
            </div>
          </div>
          <span className="rounded-full border border-current px-2.5 py-0.5 text-xs font-bold uppercase">
            {mcpStatus?.status || "KEY_NOT_SET"}
          </span>
        </div>

        {/* Sub-Tabs */}
        <div
          role="tablist"
          aria-label="Wispr Flow sources"
          className="flex flex-wrap gap-2 border-b border-slate-200 pb-3"
        >
          {(
            [
              {
                id: "scratchpad",
                label: "Scratchpad Notes",
                icon: NotebookPen,
              },
              {
                id: "meetings",
                label: "Meetings & Transcripts",
                icon: FileText,
              },
              {
                id: "upcoming",
                label: "Upcoming Pre-Reads",
                icon: CalendarClock,
              },
              {
                id: "paste",
                label: "Share Link / Paste / Upload",
                icon: Upload,
              },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const selected = sourceTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setSourceTab(tab.id)}
                className={`inline-flex min-h-[48px] items-center gap-2 rounded-xl border px-3.5 text-sm font-semibold transition-colors ${
                  selected
                    ? "border-teal-700 bg-teal-700 text-white"
                    : "border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
                }`}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Feed Browser for Scratchpad / Meetings / Upcoming */}
        {sourceTab !== "paste" ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor="wispr-feed-search" className="sr-only">
                Filter Wispr items
              </label>
              <input
                id="wispr-feed-search"
                type="text"
                dir="auto"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search Wispr scratchpad notes, meetings, or patient names..."
                className="min-h-[48px] flex-1 rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900"
              />
              <button
                type="button"
                onClick={() => void fetchWisprFeed(sourceTab, searchQuery)}
                className="inline-flex min-h-[48px] items-center rounded-xl border border-slate-300 bg-slate-100 px-4 text-sm font-semibold text-slate-800 hover:bg-slate-200"
              >
                Refresh Feed
              </button>
            </div>

            {loadingList ? (
              <p className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">
                Loading Wispr Flow items...
              </p>
            ) : listError ? (
              <p className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
                {listError}
              </p>
            ) : items.length === 0 ? (
              <p className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">
                No items returned. Switch to &ldquo;Share Link / Paste / Upload&rdquo; to ingest any note directly.
              </p>
            ) : (
              <ul className="space-y-2.5">
                {items.map((item, idx) => {
                  const id = pickString(item, "id", "calendarId") || String(idx);
                  const title = pickString(item, "title") || "Wispr Note";
                  const preview =
                    pickString(item, "transcript", "summary", "content") || "";
                  const localTime =
                    pickString(item, "modifiedAtLocal", "startTimeLocal") ||
                    formatLocalTime(
                      pickString(item, "modifiedAtUtc", "startTimeUtc")
                    );
                  const shared = pickBool(item, "shared");
                  const sharedBy = pickString(item, "sharedBy");
                  const attendees = pickArray<Record<string, unknown>>(
                    item,
                    "attendees"
                  );

                  return (
                    <li
                      key={id}
                      className="rounded-xl border border-slate-200 bg-slate-50 p-3.5"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <h2
                              dir="auto"
                              className="text-sm font-bold text-slate-900"
                            >
                              {title}
                            </h2>
                            {shared ? (
                              <span className="rounded-full border border-indigo-300 bg-indigo-50 px-2 py-0.5 text-xs font-semibold text-indigo-800">
                                {sharedBy
                                  ? `Shared by ${sharedBy}`
                                  : "Shared Wispr Note"}
                              </span>
                            ) : null}
                            {attendees.length > 0 ? (
                              <span className="rounded-full border border-slate-300 bg-white px-2 py-0.5 text-xs text-slate-700">
                                {attendees.length} attendees
                              </span>
                            ) : null}
                          </div>
                          <p className="mt-0.5 text-xs text-slate-500">
                            Clinic Local Time (IST): {localTime}
                          </p>
                          {preview ? (
                            <p
                              dir="auto"
                              className="mt-1.5 line-clamp-3 whitespace-pre-wrap text-xs text-slate-700"
                            >
                              {preview}
                            </p>
                          ) : null}
                        </div>
                        <button
                          type="button"
                          onClick={() => handleLoadItemIntoEditor(item)}
                          className="inline-flex min-h-[48px] shrink-0 items-center rounded-xl bg-teal-700 px-3.5 text-xs font-semibold text-white hover:bg-teal-800"
                        >
                          Load into Editor
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        ) : null}

        {/* Paste / Upload / Share Link & Target Ingestion Form */}
        <form onSubmit={handleIngest} className="space-y-4 border-t border-slate-200 pt-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 text-xs font-semibold uppercase tracking-wide text-slate-600">
              <Sparkles className="h-3.5 w-3.5 text-indigo-600" aria-hidden="true" />
              Sample Clinical Wispr Presets:
            </span>
            {LOCAL_SAMPLE_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => {
                  setRawText(preset.text);
                  setTarget(preset.target);
                  setSourceTab("paste");
                }}
                className="inline-flex min-h-[48px] items-center rounded-xl border border-indigo-200 bg-indigo-50 px-3 text-xs font-semibold text-indigo-900 hover:bg-indigo-100"
              >
                {preset.label}
              </button>
            ))}
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            <div>
              <label
                htmlFor="wispr-share-url"
                className="mb-1 flex items-center gap-1.5 text-sm font-semibold text-slate-800"
              >
                <Link2 className="h-4 w-4 text-teal-700" aria-hidden="true" />
                <span>Wispr Share Link (Optional)</span>
              </label>
              <input
                id="wispr-share-url"
                type="url"
                value={shareUrl}
                onChange={(e) => setShareUrl(e.target.value)}
                placeholder="https://notes.wisprflow.ai/shared/..."
                className="min-h-[48px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900"
              />
              {!isMcpConnected && shareUrl.trim() ? (
                <p className="mt-1 text-xs text-amber-800">
                  MCP token not set — share web pages omit transcripts, so also paste the note text below.
                </p>
              ) : null}
            </div>

            <div>
              <label
                htmlFor="wispr-file-upload"
                className="mb-1 flex items-center gap-1.5 text-sm font-semibold text-slate-800"
              >
                <Upload className="h-4 w-4 text-teal-700" aria-hidden="true" />
                <span>Upload Note File (.md, .txt, .json)</span>
              </label>
              <input
                id="wispr-file-upload"
                type="file"
                accept=".md,.txt,.json,text/markdown,text/plain,application/json"
                onChange={handleFileUpload}
                className="min-h-[48px] w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-800 file:mr-3 file:rounded-lg file:border-0 file:bg-teal-700 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-white"
              />
            </div>
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            <div>
              <label
                htmlFor="wispr-target-select"
                className="mb-1 block text-sm font-semibold text-slate-800"
              >
                Destination Clinical Stage
              </label>
              <select
                id="wispr-target-select"
                value={target}
                onChange={(e) => setTarget(e.target.value as WisprTarget)}
                className="min-h-[48px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-medium text-slate-900"
              >
                <option value="auto">Auto-Detect Clinical Stage</option>
                <option value="reception">Stage 1: Reception Registration</option>
                <option value="intake">Stage 2a: Patient Voice Intake</option>
                <option value="vitals">Stage 2b: Nurse Vitals</option>
                <option value="rx">Stage 3: Doctor Rx & Labs</option>
                <option value="search">Global Voice EHR Search</option>
              </select>
            </div>

            <LanguageSelector
              id="wispr-modal-lang"
              label="Note Language (All Languages)"
              value={language}
              onChange={setLanguage}
              includeAutoDetect
              compact
            />
          </div>

          <div>
            <label
              htmlFor="wispr-raw-text"
              className="mb-1 block text-sm font-semibold text-slate-800"
            >
              Dictated / Pasted Wispr Flow Note or Transcript (Any Language)
            </label>
            <textarea
              id="wispr-raw-text"
              rows={5}
              dir="auto"
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              placeholder="Press Fn+Ctrl in Wispr Flow or paste markdown/transcript in Hindi, Tamil, Hinglish, Arabic, Spanish, or any language..."
              className="w-full rounded-xl border border-slate-300 bg-white p-3 text-sm text-slate-900"
            />
          </div>

          {submitError ? (
            <p
              role="alert"
              className="rounded-xl border border-red-300 bg-red-50 px-3.5 py-2.5 text-sm font-medium text-red-800"
            >
              {submitError}
            </p>
          ) : null}

          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex min-h-[48px] items-center rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-100"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex min-h-[48px] items-center gap-2 rounded-xl bg-teal-700 px-5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
            >
              <Mic className="h-4 w-4" aria-hidden="true" />
              <span>
                {submitting
                  ? "Ingesting via /api/wispr..."
                  : "Ingest & Route via /api/wispr"}
              </span>
            </button>
          </div>
        </form>
      </div>
    </NativeDialog>
  );
}
