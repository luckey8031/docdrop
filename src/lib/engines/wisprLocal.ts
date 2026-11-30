/**
 * Phase 2: Local Clinic-Hosted Wispr Runtime Adapter (`engines/wisprLocal`).
 * Talks ONLY to a licensed Wispr runtime running inside our deployment
 * (Docker Compose sidecar on the internal network — zero public egress).
 */

export interface WisprLocalSegment {
  t0: number;
  t1: number;
  text: string;
  conf: number;
}

export interface WisprLocalOutput {
  ok: boolean;
  text: string;
  lang: string;
  segments: WisprLocalSegment[];
  engine: string;
  status: "connected" | "not_connected" | "failed";
  message: string;
}

function isInternalRuntimeHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return (
    h === "localhost" ||
    h === "127.0.0.1" ||
    h === "::1" ||
    h === "wispr-sidecar" ||
    h === "wispr-runtime" ||
    h.endsWith(".local") ||
    h.endsWith(".internal")
  );
}

export function getWisprLocalConfig(): {
  runtimeUrl: string | null;
  licensePath: string | null;
  interimEngine: string | null;
  interimUrl: string | null;
} {
  const interimEngine = process.env.SPEECH_INTERIM_ENGINE?.trim() || null;
  return {
    runtimeUrl:
      process.env.WISPR_RUNTIME_URL?.trim() ||
      process.env.LOCAL_WISPR_RUNTIME_URL?.trim() ||
      null,
    licensePath: process.env.WISPR_LICENSE_PATH?.trim() || null,
    interimEngine,
    interimUrl: interimEngine
      ? process.env.LOCAL_INTERIM_SPEECH_URL?.trim() || "http://127.0.0.1:8080"
      : null,
  };
}

export async function transcribeWithWisprLocal(
  audioBytes: Uint8Array,
  options?: { langHint?: string; mimeType?: string }
): Promise<WisprLocalOutput> {
  const cfg = getWisprLocalConfig();
  const targetUrl = cfg.runtimeUrl || cfg.interimUrl;
  const activeEngineName = cfg.runtimeUrl
    ? "wisprLocal"
    : cfg.interimEngine
    ? `interim:${cfg.interimEngine}`
    : "wisprLocal";

  if (!targetUrl) {
    return {
      ok: false,
      text: "",
      lang: options?.langHint || "en-IN",
      segments: [],
      engine: activeEngineName,
      status: "not_connected",
      message:
        "Speech engine not connected. Configure WISPR_RUNTIME_URL or SPEECH_INTERIM_ENGINE=whisper-cpp.",
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(targetUrl);
  } catch {
    return {
      ok: false,
      text: "",
      lang: options?.langHint || "en-IN",
      segments: [],
      engine: activeEngineName,
      status: "failed",
      message: "Invalid local speech runtime URL.",
    };
  }

  // Strictly block external cloud speech egress
  if (!isInternalRuntimeHost(parsed.hostname)) {
    return {
      ok: false,
      text: "",
      lang: options?.langHint || "en-IN",
      segments: [],
      engine: activeEngineName,
      status: "failed",
      message: `Blocked external speech egress to "${parsed.hostname}". Only internal deployment hosts are allowed.`,
    };
  }

  try {
    const res = await fetch(`${targetUrl.replace(/\/$/, "")}/v1/transcribe`, {
      method: "POST",
      headers: {
        "Content-Type": options?.mimeType || "audio/webm",
        ...(options?.langHint ? { "X-Lang-Hint": options.langHint } : {}),
      },
      body: Buffer.from(audioBytes),
      signal: AbortSignal.timeout(25000),
    });

    if (!res.ok) {
      return {
        ok: false,
        text: "",
        lang: options?.langHint || "en-IN",
        segments: [],
        engine: activeEngineName,
        status: "failed",
        message: `Local speech sidecar returned HTTP ${res.status}.`,
      };
    }

    const data = (await res.json()) as {
      text?: string;
      lang?: string;
      segments?: WisprLocalSegment[];
    };

    const text = (data.text || "").trim();
    return {
      ok: Boolean(text),
      text,
      lang: data.lang || options?.langHint || "en-IN",
      segments: Array.isArray(data.segments) ? data.segments : [],
      engine: activeEngineName,
      status: "connected",
      message: cfg.runtimeUrl
        ? "Transcribed via local clinic-hosted Wispr runtime."
        : `Transcribed locally via ${activeEngineName} (zero external egress).`,
    };
  } catch (err) {
    return {
      ok: false,
      text: "",
      lang: options?.langHint || "en-IN",
      segments: [],
      engine: activeEngineName,
      status: "failed",
      message:
        err instanceof Error
          ? `Local speech sidecar unreachable: ${err.message}`
          : "Local speech sidecar unreachable.",
    };
  }
}
