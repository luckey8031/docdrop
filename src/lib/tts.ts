/**
 * WP4: Local Self-Hosted Indic-Capable TTS Adapter (Zero External Egress).
 * Wispr Flow provides speech-to-text only; speech output uses a separate local
 * TTS sidecar configured via TTS_RUNTIME_URL.
 */

export interface TtsStatus {
  connected: boolean;
  label: "Connected" | "Not connected";
  engine: string;
  externalEgressDisabled: true;
  message: string;
}

export interface TtsResult {
  ok: boolean;
  audioBytes: Uint8Array | null;
  mimeType: string;
  status: "connected" | "not_connected" | "failed";
  message: string;
}

function isInternalHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return (
    h === "localhost" ||
    h === "127.0.0.1" ||
    h === "::1" ||
    h === "tts-sidecar" ||
    h.endsWith(".local") ||
    h.endsWith(".internal")
  );
}

export function getTtsStatus(): TtsStatus {
  const url = process.env.TTS_RUNTIME_URL?.trim();
  if (url) {
    return {
      connected: true,
      label: "Connected",
      engine: "local-indic-tts",
      externalEgressDisabled: true,
      message: `Local TTS sidecar configured at ${url}.`,
    };
  }
  return {
    connected: false,
    label: "Not connected",
    engine: "none",
    externalEgressDisabled: true,
    message:
      "Local TTS sidecar not connected. Set TTS_RUNTIME_URL to enable spoken prompts.",
  };
}

export async function synthesizeSpeech(
  text: string,
  lang = "hi-IN"
): Promise<TtsResult> {
  const runtimeUrl = process.env.TTS_RUNTIME_URL?.trim();
  if (!runtimeUrl) {
    return {
      ok: false,
      audioBytes: null,
      mimeType: "audio/wav",
      status: "not_connected",
      message: getTtsStatus().message,
    };
  }

  try {
    const parsed = new URL(runtimeUrl);
    if (!isInternalHost(parsed.hostname)) {
      return {
        ok: false,
        audioBytes: null,
        mimeType: "audio/wav",
        status: "failed",
        message: `Blocked external TTS egress to "${parsed.hostname}".`,
      };
    }

    const res = await fetch(`${runtimeUrl.replace(/\/$/, "")}/v1/speak`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, lang }),
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) {
      return {
        ok: false,
        audioBytes: null,
        mimeType: "audio/wav",
        status: "failed",
        message: `Local TTS sidecar HTTP ${res.status}`,
      };
    }
    const buf = new Uint8Array(await res.arrayBuffer());
    return {
      ok: true,
      audioBytes: buf,
      mimeType: res.headers.get("content-type") || "audio/wav",
      status: "connected",
      message: "Synthesized locally.",
    };
  } catch (err) {
    return {
      ok: false,
      audioBytes: null,
      mimeType: "audio/wav",
      status: "failed",
      message: err instanceof Error ? err.message : "Local TTS unreachable.",
    };
  }
}
