"use client";

import React, { useEffect, useState } from "react";
import { Link2, NotebookPen, RefreshCw, X } from "lucide-react";

export interface WisprMcpSheetProps {
  open: boolean;
  onClose: () => void;
  clinicId: string;
  encounterId?: string;
  onInsertText: (text: string) => void;
}

interface McpNoteItem {
  id: string;
  title: string;
  content: string;
  modifiedAtLocal?: string;
}

/**
 * Clean Botanical-styled Wispr Flow MCP Sheet (`https://api.wisprflow.ai/connect/mcp`).
 * Zero old sample-preset clutter; connects directly to /api/wispr.
 */
export function WisprMcpSheet({
  open,
  onClose,
  clinicId,
  encounterId,
  onInsertText,
}: WisprMcpSheetProps) {
  const [mcpConnected, setMcpConnected] = useState(false);
  const [mcpUrl, setMcpUrl] = useState("https://api.wisprflow.ai/connect/mcp");
  const [notes, setNotes] = useState<McpNoteItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [shareUrl, setShareUrl] = useState("");
  const [pasteText, setPasteText] = useState("");
  const [error, setError] = useState<string | null>(null);

  const loadNotes = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/wispr?clinicId=${encodeURIComponent(clinicId)}&source=scratchpad`,
        { cache: "no-store" }
      );
      const data = await res.json();
      setMcpConnected(Boolean(data?.mcp?.connected));
      if (data?.mcp?.serverUrl) setMcpUrl(String(data.mcp.serverUrl));
      // Only show real MCP items when connected (never fake sample clutter)
      if (data?.mcp?.connected && Array.isArray(data.items)) {
        setNotes(data.items);
      } else {
        setNotes([]);
      }
    } catch {
      setError("Could not reach /api/wispr.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) void loadNotes();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;

  const handleResolveShare = async () => {
    if (!shareUrl.trim()) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/wispr", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clinicId,
          encounterId,
          shareUrl: shareUrl.trim(),
          target: "intake",
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Could not resolve Wispr share link.");
      }
      if (data.rawText) {
        onInsertText(String(data.rawText));
        onClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Share link failed.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Wispr Flow MCP"
      className="fixed inset-0 z-50 flex items-end justify-center bg-[#1A2414]/60 p-4 backdrop-blur-sm sm:items-center"
    >
      <div className="sf-card-strong w-full max-w-lg p-6 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-[10px] font-medium uppercase tracking-[0.16em] text-[#5A6B4F]">
              WISPR FLOW MCP
            </p>
            <h2 className="mt-0.5 flex items-center gap-2 text-xl font-light text-[#243415]">
              <NotebookPen className="h-5 w-5 text-[#243B27]" />
              <span>Import Note or Transcript</span>
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-full p-2 text-[#5A6B4F] hover:bg-[#243415]/10"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Truthful MCP Connection Status */}
        <div className="flex items-center justify-between gap-2 rounded-xl border border-[#243415]/12 bg-[#FEFBF0]/80 px-3.5 py-2.5 text-xs">
          <div className="min-w-0">
            <p className="font-medium text-[#243415]">
              {mcpConnected ? "Connected to Wispr Flow MCP" : "MCP Token Not Set"}
            </p>
            <p className="truncate font-mono text-[11px] text-[#5A6B4F]">
              {mcpUrl}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadNotes()}
            disabled={loading}
            className="sf-btn-secondary inline-flex min-h-[34px] items-center gap-1 px-3 text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>Sync</span>
          </button>
        </div>

        {error ? (
          <p role="alert" className="rounded-xl border border-[#9E2A2B]/35 bg-[#FDECEA] px-3.5 py-2 text-xs font-medium text-[#8E2424]">
            {error}
          </p>
        ) : null}

        {/* Live MCP Scratchpad Notes */}
        {mcpConnected ? (
          <div className="space-y-2 max-h-48 overflow-y-auto">
            {notes.length === 0 ? (
              <p className="text-xs text-[#5A6B4F]">No recent Wispr notes found.</p>
            ) : (
              notes.map((n) => (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => {
                    onInsertText(n.content);
                    onClose();
                  }}
                  className="w-full rounded-xl border border-[#243415]/14 bg-[#FEFBF0] p-3 text-left text-xs hover:border-[#243B27]"
                >
                  <p className="font-medium text-[#243415]">{n.title}</p>
                  <p className="mt-0.5 line-clamp-2 text-[#5A6B4F]">{n.content}</p>
                </button>
              ))
            )}
          </div>
        ) : (
          <p className="text-xs text-[#5A6B4F]">
            To pull live Scratchpad notes from <code className="font-mono">{mcpUrl}</code>, add{" "}
            <code className="font-mono">WISPR_FLOW_MCP_TOKEN</code> to <code className="font-mono">.env.local</code> and restart.
          </p>
        )}

        {/* Wispr Share Link */}
        <div className="flex gap-2">
          <div className="relative flex-1">
            <Link2 className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#5A6B4F]" />
            <input
              type="url"
              value={shareUrl}
              onChange={(e) => setShareUrl(e.target.value)}
              placeholder="Paste notes.wisprflow.ai/shared/... link"
              className="sf-input min-h-[42px] w-full pl-9 pr-3 text-xs"
            />
          </div>
          <button
            type="button"
            disabled={!shareUrl.trim() || loading}
            onClick={() => void handleResolveShare()}
            className="sf-btn-secondary min-h-[42px] px-4 text-xs font-medium disabled:opacity-40"
          >
            Fetch
          </button>
        </div>

        {/* Direct Wispr Dictate / Paste */}
        <div className="space-y-2 border-t border-[#243415]/12 pt-3">
          <textarea
            rows={3}
            dir="auto"
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            placeholder="Dictate with Wispr Flow desktop (Fn) or paste note text here..."
            className="sf-input w-full p-3 text-sm"
          />
          <button
            type="button"
            disabled={!pasteText.trim()}
            onClick={() => {
              onInsertText(pasteText.trim());
              setPasteText("");
              onClose();
            }}
            className="sf-btn-primary min-h-[44px] w-full text-sm font-medium disabled:opacity-40"
          >
            Insert into Field
          </button>
        </div>
      </div>
    </div>
  );
}
