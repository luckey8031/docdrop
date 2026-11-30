"use client";

import {
  WISPR_DEFAULT_PACKET_DURATION_SEC,
  WisprPacketizer,
  type WisprAudioPacket,
} from "./wisprAudio";

export type WisprInputLanguageMode = "en" | "hi-en";

export interface WisprStreamOptions {
  languageMode: WisprInputLanguageMode;
  beforeText?: string;
  onPartial?: (partialText: string) => void;
  onStatus?: (status: string) => void;
  onError?: (message: string, details?: { missingKey?: boolean }) => void;
}

export interface WisprStreamFinalResult {
  text: string;
  detectedLanguage: string | null;
  totalPackets: number;
}

interface WisprWsServerMessage {
  type?: string;
  status?: string;
  text?: string;
  transcript?: string;
  body?: { text?: string; detected_language?: string };
  final?: boolean;
  is_final?: boolean;
  detected_language?: string;
  language?: string;
  error?: string;
  message?: string;
}

/**
 * Single unified browser Wispr Flow WebSocket streaming client.
 *
 * Protocol:
 * 1. Fetch short-lived client token from backend `POST /api/speech/token` (permanent WISPR_API_KEY stays on server).
 * 2. Connect to `wss://platform-api.wisprflow.ai/api/v1/dash/client_ws?client_key=Bearer%20<token>`.
 * 3. Send `auth` message with `languages` (`["en"]` or `["hi","en"]`) and clinic `dictionary_context`.
 * 4. Stream mono 16 kHz 16-bit PCM WAV packets of consistent duration (`1.0s`) via `append` messages with sequential `position`.
 * 5. Emit partial text previews as Wispr streams updates.
 * 6. On `stop()`, flush remaining buffered audio, send final `append`, send `commit` with exact `total_packets`,
 *    and wait for the `final` result before closing the socket (preserving end-of-recording speech such as phone numbers).
 */
export class WisprWebSocketSession {
  private ws: WebSocket | null = null;
  private stream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private processorNode: ScriptProcessorNode | null = null;
  private packetizer = new WisprPacketizer({
    packetDurationSec: WISPR_DEFAULT_PACKET_DURATION_SEC,
  });

  private latestText = "";
  private detectedLanguage: string | null = null;
  private stopped = false;
  private finalReceived = false;
  private resolveFinal: ((res: WisprStreamFinalResult) => void) | null = null;
  private rejectFinal: ((err: Error) => void) | null = null;
  private finalTimeoutId: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly options: WisprStreamOptions) {}

  async start(): Promise<void> {
    this.options.onStatus?.("Requesting Wispr Flow session...");

    const tokenRes = await fetch("/api/speech/token", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    const tokenJson = (await tokenRes.json().catch(() => ({}))) as {
      ok?: boolean;
      missingKey?: boolean;
      accessToken?: string;
      wsUrl?: string;
      dictionaryContext?: string[];
      error?: string;
    };

    if (!tokenRes.ok || !tokenJson.ok || !tokenJson.wsUrl || !tokenJson.accessToken) {
      const msg =
        tokenJson.error ||
        "Wispr Flow voice API is not configured. Add WISPR_API_KEY on the server.";
      this.options.onError?.(msg, { missingKey: Boolean(tokenJson.missingKey) });
      throw new Error(msg);
    }

    // Request microphone access before opening socket so permission denials fail cleanly
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.getUserMedia
    ) {
      const msg = "Browser microphone API (getUserMedia) is unavailable.";
      this.options.onError?.(msg);
      throw new Error(msg);
    }

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    this.stream = stream;

    const ws = new WebSocket(tokenJson.wsUrl);
    this.ws = ws;

    const languages =
      this.options.languageMode === "en" ? ["en"] : ["hi", "en"];

    await new Promise<void>((resolve, reject) => {
      let opened = false;

      ws.onopen = () => {
        opened = true;
        // Send official Wispr auth + session configuration frame
        ws.send(
          JSON.stringify({
            type: "auth",
            access_token: tokenJson.accessToken,
            languages,
            context: {
              app: {
                name: "SwasthyaFlow Reception & Clinic OS",
                type: "other",
              },
              dictionary_context: tokenJson.dictionaryContext ?? [],
              ...(this.options.beforeText
                ? {
                    textbox_contents: {
                      before_text: this.options.beforeText.slice(-400),
                      selected_text: "",
                      after_text: "",
                    },
                  }
                : {}),
            },
          })
        );
        this.options.onStatus?.("Listening via Wispr Flow...");
        this.startAudioCapture(stream);
        resolve();
      };

      ws.onmessage = (ev) => {
        this.handleServerMessage(ev.data);
      };

      ws.onerror = () => {
        const msg = "Wispr Flow WebSocket connection error.";
        if (!opened) {
          this.cleanupAudio();
          this.options.onError?.(msg);
          reject(new Error(msg));
        } else if (this.rejectFinal && !this.finalReceived) {
          this.clearFinalTimeout();
          this.rejectFinal(new Error(msg));
          this.rejectFinal = null;
          this.resolveFinal = null;
        }
      };

      ws.onclose = () => {
        this.cleanupAudio();
        if (this.resolveFinal && !this.finalReceived) {
          this.clearFinalTimeout();
          this.finalReceived = true;
          this.resolveFinal({
            text: this.latestText.trim(),
            detectedLanguage: this.detectedLanguage,
            totalPackets: this.packetizer.totalPackets,
          });
          this.resolveFinal = null;
          this.rejectFinal = null;
        }
      };
    });
  }

  /**
   * Stop recording, flush remaining audio so trailing speech (e.g. phone numbers)
   * is never truncated, send `commit` with exact `total_packets`, and wait for
   * Wispr's `final` transcript before closing the WebSocket.
   */
  async stop(): Promise<WisprStreamFinalResult> {
    if (this.stopped) {
      return {
        text: this.latestText.trim(),
        detectedLanguage: this.detectedLanguage,
        totalPackets: this.packetizer.totalPackets,
      };
    }
    this.stopped = true;
    this.options.onStatus?.("Finalizing transcript...");

    // 1. Stop microphone capture first so no new samples arrive after flush
    this.cleanupAudio();

    // 2. Flush remaining buffered PCM16 speech as a full consistent-duration WAV packet
    const tailPacket = this.packetizer.flush();
    if (tailPacket) {
      this.sendAppendPacket(tailPacket);
    }

    const totalPackets = this.packetizer.totalPackets;

    // 3. Send commit with exact packet count and wait for Wispr `final` response
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(
        JSON.stringify({
          type: "commit",
          total_packets: totalPackets,
        })
      );

      if (this.finalReceived) {
        this.closeSocket();
        return {
          text: this.latestText.trim(),
          detectedLanguage: this.detectedLanguage,
          totalPackets,
        };
      }

      return await new Promise<WisprStreamFinalResult>((resolve, reject) => {
        this.resolveFinal = resolve;
        this.rejectFinal = reject;
        this.finalTimeoutId = setTimeout(() => {
          if (!this.finalReceived) {
            this.finalReceived = true;
            this.closeSocket();
            resolve({
              text: this.latestText.trim(),
              detectedLanguage: this.detectedLanguage,
              totalPackets,
            });
            this.resolveFinal = null;
            this.rejectFinal = null;
          }
        }, 12_000);
      });
    }

    this.closeSocket();
    return {
      text: this.latestText.trim(),
      detectedLanguage: this.detectedLanguage,
      totalPackets,
    };
  }

  abort(): void {
    this.stopped = true;
    this.clearFinalTimeout();
    this.cleanupAudio();
    this.closeSocket();
  }

  private startAudioCapture(stream: MediaStream): void {
    const AudioCtxCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtxCtor) {
      throw new Error("Web Audio API AudioContext is unavailable.");
    }

    const audioCtx = new AudioCtxCtor();
    const sourceNode = audioCtx.createMediaStreamSource(stream);
    // 4096 mono frames per callback -> buffered cleanly into 1.0s 16 kHz PCM WAV packets
    const processorNode = audioCtx.createScriptProcessor(4096, 1, 1);

    processorNode.onaudioprocess = (ev) => {
      if (this.stopped) return;
      const inputChannel = ev.inputBuffer.getChannelData(0);
      const copy = new Float32Array(inputChannel.length);
      copy.set(inputChannel);

      const packets = this.packetizer.pushFloat32(copy, audioCtx.sampleRate);
      for (const pkt of packets) {
        this.sendAppendPacket(pkt);
      }
    };

    sourceNode.connect(processorNode);
    processorNode.connect(audioCtx.destination);

    this.audioCtx = audioCtx;
    this.sourceNode = sourceNode;
    this.processorNode = processorNode;
  }

  private sendAppendPacket(pkt: WisprAudioPacket): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(
      JSON.stringify({
        type: "append",
        position: pkt.position,
        audio_packets: {
          packets: [pkt.base64Wav],
          volumes: [pkt.volume],
          packet_duration: pkt.packetDurationSec,
          audio_encoding: "wav",
          byte_encoding: "base64",
        },
      })
    );
  }

  private handleServerMessage(raw: unknown): void {
    if (typeof raw !== "string") return;
    let msg: WisprWsServerMessage;
    try {
      msg = JSON.parse(raw) as WisprWsServerMessage;
    } catch {
      return;
    }

    if (msg.error || msg.status === "error") {
      const errText = msg.error || msg.message || "Wispr Flow returned an error.";
      this.options.onError?.(errText);
      if (this.rejectFinal && !this.finalReceived) {
        this.clearFinalTimeout();
        this.finalReceived = true;
        this.rejectFinal(new Error(errText));
        this.resolveFinal = null;
        this.rejectFinal = null;
        this.closeSocket();
      }
      return;
    }

    const text = (
      msg.body?.text ??
      msg.text ??
      msg.transcript ??
      ""
    ).trim();
    const lang =
      msg.body?.detected_language ?? msg.detected_language ?? msg.language ?? null;
    if (lang) this.detectedLanguage = lang;

    if (text) {
      this.latestText = text;
      this.options.onPartial?.(text);
    }

    const isFinal =
      msg.final === true ||
      msg.is_final === true ||
      msg.status === "final" ||
      msg.type === "final";

    if (isFinal) {
      this.finalReceived = true;
      this.clearFinalTimeout();
      const result: WisprStreamFinalResult = {
        text: this.latestText.trim(),
        detectedLanguage: this.detectedLanguage,
        totalPackets: this.packetizer.totalPackets,
      };
      this.closeSocket();
      if (this.resolveFinal) {
        this.resolveFinal(result);
        this.resolveFinal = null;
        this.rejectFinal = null;
      }
    }
  }

  private cleanupAudio(): void {
    try {
      this.processorNode?.disconnect();
    } catch {}
    try {
      this.sourceNode?.disconnect();
    } catch {}
    try {
      void this.audioCtx?.close();
    } catch {}
    try {
      this.stream?.getTracks().forEach((t) => t.stop());
    } catch {}
    this.processorNode = null;
    this.sourceNode = null;
    this.audioCtx = null;
    this.stream = null;
  }

  private closeSocket(): void {
    try {
      if (
        this.ws &&
        (this.ws.readyState === WebSocket.OPEN ||
          this.ws.readyState === WebSocket.CONNECTING)
      ) {
        this.ws.close();
      }
    } catch {}
    this.ws = null;
  }

  private clearFinalTimeout(): void {
    if (this.finalTimeoutId) {
      clearTimeout(this.finalTimeoutId);
      this.finalTimeoutId = null;
    }
  }
}
