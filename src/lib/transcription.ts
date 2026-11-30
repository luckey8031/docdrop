/**
 * Unified internal transcription interface for SwasthyaFlow / DocDrop.
 * ALL in-app speech recognition routes through the official Wispr Flow Voice Interface API
 * (`https://platform-api.wisprflow.ai/api/v1/dash/client_ws` via short-lived client token
 * and `https://platform-api.wisprflow.ai/api/v1/dash/api` for server-side audio uploads).
 *
 * No browser SpeechRecognition, no mock responses, and no alternate speech provider
 * are used for live microphone actions.
 */

import { type WisprLocalSegment } from "./engines/wisprLocal.ts";
import {
  isHostedWisprEnabled,
  transcribeWithWisprHosted,
} from "./engines/wisprHosted.ts";

export type TranscriptionEngineState = "available" | "unavailable" | "failed";

export interface UnifiedTranscribeOutput {
  text: string;
  lang: string;
  segments: WisprLocalSegment[];
  engine: string;
  status: "connected" | "not_connected" | "failed";
  message?: string;
}

export interface TranscriptionRequest {
  channel: "web_mic" | "telephony";
  audioBytes?: Uint8Array;
  mimeType?: string;
  languageHint?: string;
  /** Explicit dev/test synthetic fixture — never treated as live audio */
  syntheticFixtureText?: string;
  syntheticFixtureLang?: string;
}

export interface TranscriptionResult {
  ok: boolean;
  text: string;
  detectedLanguage: string | null;
  engineState: TranscriptionEngineState;
  engineName: string;
  externalEgressDisabled: boolean;
  isSyntheticFixture: boolean;
  message: string;
  segments?: WisprLocalSegment[];
}

export interface TranscriptionEngineStatus {
  state: TranscriptionEngineState;
  connected: boolean;
  missingKey: boolean;
  label: "Connected" | "Not connected";
  engineName: string;
  externalEgressDisabled: boolean;
  vendorContact: string;
  supportedLanguages: string[];
  message: string;
}

export function getTranscriptionEngineStatus(): TranscriptionEngineStatus {
  if (isHostedWisprEnabled()) {
    return {
      state: "available",
      connected: true,
      missingKey: false,
      label: "Connected",
      engineName: "wisprFlowAPI",
      externalEgressDisabled: false,
      vendorContact: "enterprise@wisprflow.ai",
      supportedLanguages: ["en", "hi-en", "hi", "en-IN", "hi-IN", "hinglish"],
      message:
        "Official Wispr Flow Voice Interface API connected (WebSocket client streaming + clinic vocabulary).",
    };
  }

  return {
    state: "unavailable",
    connected: false,
    missingKey: true,
    label: "Not connected",
    engineName: "wisprFlowAPI (missing WISPR_API_KEY)",
    externalEgressDisabled: true,
    vendorContact: "enterprise@wisprflow.ai",
    supportedLanguages: ["en", "hi-en"],
    message:
      "Wispr Flow voice intake is unavailable: WISPR_API_KEY is not configured on the server. Add WISPR_API_KEY (from platform.wisprflow.ai) to .env.local and restart, or enter details manually.",
  };
}

/**
 * Primary unified server-side transcription entry point:
 * Routes exclusively to the official Wispr Flow Voice Interface API.
 */
export async function transcribe(
  input: Uint8Array | Buffer,
  opts?: { langHint?: string; mimeType?: string; beforeText?: string }
): Promise<UnifiedTranscribeOutput> {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);

  if (!isHostedWisprEnabled()) {
    return {
      text: "",
      lang: opts?.langHint || "hi-en",
      segments: [],
      engine: "wisprFlowAPI",
      status: "not_connected",
      message: getTranscriptionEngineStatus().message,
    };
  }

  const hosted = await transcribeWithWisprHosted(bytes, {
    langHint: opts?.langHint,
    beforeText: opts?.beforeText,
  });

  if (hosted.status === "connected" && hosted.text) {
    return {
      text: hosted.text,
      lang: hosted.lang,
      segments: [{ t0: 0, t1: 0, text: hosted.text, conf: 0.98 }],
      engine: "wisprFlowAPI",
      status: "connected",
      message: hosted.message,
    };
  }

  return {
    text: "",
    lang: hosted.lang,
    segments: [],
    engine: "wisprFlowAPI",
    status: hosted.status,
    message: hosted.message,
  };
}

/**
 * Backward-compatible turn wrapper used by tests and turn controllers.
 */
export async function transcribeAudioTurn(
  req: TranscriptionRequest
): Promise<TranscriptionResult> {
  if (req.syntheticFixtureText !== undefined) {
    const clean = req.syntheticFixtureText.trim();
    if (!clean) {
      return {
        ok: false,
        text: "",
        detectedLanguage: null,
        engineState: "failed",
        engineName: "synthetic-fixture",
        externalEgressDisabled: true,
        isSyntheticFixture: true,
        message: "Empty synthetic audio turn — silence never confirms symptoms.",
      };
    }
    return {
      ok: true,
      text: clean,
      detectedLanguage: req.syntheticFixtureLang || req.languageHint || "hinglish",
      engineState: "available",
      engineName: "synthetic-fixture",
      externalEgressDisabled: true,
      isSyntheticFixture: true,
      message: "Transcribed from explicitly marked synthetic test fixture.",
      segments: [{ t0: 0, t1: 2.5, text: clean, conf: 0.99 }],
    };
  }

  const out = await transcribe(req.audioBytes || new Uint8Array(), {
    langHint: req.languageHint,
    mimeType: req.mimeType,
  });

  return {
    ok: out.status === "connected" && Boolean(out.text),
    text: out.text,
    detectedLanguage: out.lang || null,
    engineState:
      out.status === "connected"
        ? "available"
        : out.status === "not_connected"
        ? "unavailable"
        : "failed",
    engineName: out.engine,
    externalEgressDisabled: !isHostedWisprEnabled(),
    isSyntheticFixture: false,
    message:
      out.status === "connected"
        ? "Transcribed via official Wispr Flow Voice Interface API."
        : out.message || getTranscriptionEngineStatus().message,
    segments: out.segments,
  };
}
