/**
 * Pure Mono 16 kHz 16-bit PCM WAV encoder & fixed-duration packetizer
 * for the official Wispr Flow WebSocket API (`wss://platform-api.wisprflow.ai/api/v1/dash/client_ws`).
 *
 * Works identically in the browser (Web Audio API) and Node.js (reproducible unit tests).
 */

export const WISPR_TARGET_SAMPLE_RATE = 16_000;
export const WISPR_TARGET_CHANNELS = 1;
export const WISPR_BITS_PER_SAMPLE = 16;
export const WISPR_DEFAULT_PACKET_DURATION_SEC = 1.0;

export interface ParsedWavHeader {
  valid: boolean;
  riff: string;
  wave: string;
  audioFormat: number;
  numChannels: number;
  sampleRate: number;
  byteRate: number;
  blockAlign: number;
  bitsPerSample: number;
  dataBytes: number;
  sampleCount: number;
  durationSec: number;
}

export interface WisprAudioPacket {
  position: number;
  wavBytes: Uint8Array;
  base64Wav: string;
  volume: number;
  packetDurationSec: number;
  sampleCount: number;
}

/**
 * Downsample Float32 mono audio from any browser AudioContext sample rate
 * (typically 44.1 kHz or 48 kHz) to 16 kHz signed 16-bit PCM using linear interpolation.
 */
export function downsampleTo16kHz(
  input: Float32Array,
  sourceSampleRate: number,
  targetSampleRate: number = WISPR_TARGET_SAMPLE_RATE
): Int16Array {
  if (input.length === 0) return new Int16Array(0);
  if (sourceSampleRate <= 0) {
    throw new Error("sourceSampleRate must be positive");
  }

  if (sourceSampleRate === targetSampleRate) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i += 1) {
      const clamped = Math.max(-1, Math.min(1, input[i]));
      out[i] = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
    }
    return out;
  }

  const ratio = sourceSampleRate / targetSampleRate;
  const outputLength = Math.max(1, Math.floor(input.length / ratio));
  const out = new Int16Array(outputLength);

  for (let i = 0; i < outputLength; i += 1) {
    const srcIdx = i * ratio;
    const idx0 = Math.floor(srcIdx);
    const idx1 = Math.min(input.length - 1, idx0 + 1);
    const frac = srcIdx - idx0;
    const sample = input[idx0] * (1 - frac) + input[idx1] * frac;
    const clamped = Math.max(-1, Math.min(1, sample));
    out[i] = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
  }

  return out;
}

/**
 * Encode mono 16-bit signed PCM samples into a canonical 44-byte RIFF/WAVE container.
 */
export function encodePcm16ToWav(
  pcm16: Int16Array,
  sampleRate: number = WISPR_TARGET_SAMPLE_RATE
): Uint8Array {
  const numChannels = WISPR_TARGET_CHANNELS;
  const bitsPerSample = WISPR_BITS_PER_SAMPLE;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const byteRate = sampleRate * blockAlign;
  const dataBytes = pcm16.length * 2;
  const totalBytes = 44 + dataBytes;

  const buffer = new ArrayBuffer(totalBytes);
  const view = new DataView(buffer);

  // RIFF chunk descriptor
  writeAscii(view, 0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(view, 8, "WAVE");

  // fmt sub-chunk
  writeAscii(view, 12, "fmt ");
  view.setUint32(16, 16, true); // PCM fmt chunk size
  view.setUint16(20, 1, true); // AudioFormat = 1 (PCM)
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);

  // data sub-chunk
  writeAscii(view, 36, "data");
  view.setUint32(40, dataBytes, true);

  let offset = 44;
  for (let i = 0; i < pcm16.length; i += 1) {
    view.setInt16(offset, pcm16[i], true);
    offset += 2;
  }

  return new Uint8Array(buffer);
}

/**
 * Verify a WAV buffer's RIFF/WAVE header and audio parameters.
 */
export function parseWavHeader(bytes: Uint8Array): ParsedWavHeader {
  if (bytes.byteLength < 44) {
    return {
      valid: false,
      riff: "",
      wave: "",
      audioFormat: 0,
      numChannels: 0,
      sampleRate: 0,
      byteRate: 0,
      blockAlign: 0,
      bitsPerSample: 0,
      dataBytes: 0,
      sampleCount: 0,
      durationSec: 0,
    };
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const riff = readAscii(view, 0, 4);
  const wave = readAscii(view, 8, 4);
  const audioFormat = view.getUint16(20, true);
  const numChannels = view.getUint16(22, true);
  const sampleRate = view.getUint32(24, true);
  const byteRate = view.getUint32(28, true);
  const blockAlign = view.getUint16(32, true);
  const bitsPerSample = view.getUint16(34, true);
  const dataBytes = view.getUint32(40, true);
  const sampleCount = blockAlign > 0 ? Math.floor(dataBytes / blockAlign) : 0;
  const durationSec = sampleRate > 0 ? sampleCount / sampleRate : 0;

  const valid =
    riff === "RIFF" &&
    wave === "WAVE" &&
    audioFormat === 1 &&
    numChannels === WISPR_TARGET_CHANNELS &&
    sampleRate === WISPR_TARGET_SAMPLE_RATE &&
    bitsPerSample === WISPR_BITS_PER_SAMPLE &&
    bytes.byteLength >= 44 + dataBytes;

  return {
    valid,
    riff,
    wave,
    audioFormat,
    numChannels,
    sampleRate,
    byteRate,
    blockAlign,
    bitsPerSample,
    dataBytes,
    sampleCount,
    durationSec,
  };
}

/**
 * Compute normalized RMS volume in [0, 1] for Wispr Flow's `volumes` array.
 */
export function computeRmsVolume(pcm16: Int16Array): number {
  if (pcm16.length === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < pcm16.length; i += 1) {
    const norm = pcm16[i] / 32768;
    sumSq += norm * norm;
  }
  return Math.min(1, Math.sqrt(sumSq / pcm16.length));
}

export function uint8ToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString(
      "base64"
    );
  }
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

/**
 * Fixed-duration mono 16 kHz 16-bit PCM WAV packetizer for Wispr Flow WebSocket streaming.
 *
 * Guarantees:
 * - Strict monotonic packet positions (0, 1, 2, ...)
 * - Consistent packet_duration across all packets
 * - Trailing speech is padded and flushed on Stop so end-of-recording speech (e.g. phone numbers)
 *   is NEVER truncated before `commit`.
 * - Exact `totalPackets` count matching all emitted packets.
 */
export class WisprPacketizer {
  private readonly sampleRate: number;
  private readonly packetDurationSec: number;
  private readonly samplesPerPacket: number;
  private pending: Int16Array = new Int16Array(0);
  private nextPosition = 0;

  constructor(options?: {
    sampleRate?: number;
    packetDurationSec?: number;
  }) {
    this.sampleRate = options?.sampleRate ?? WISPR_TARGET_SAMPLE_RATE;
    this.packetDurationSec =
      options?.packetDurationSec ?? WISPR_DEFAULT_PACKET_DURATION_SEC;
    this.samplesPerPacket = Math.max(
      1600,
      Math.round(this.sampleRate * this.packetDurationSec)
    );
  }

  get totalPackets(): number {
    return this.nextPosition;
  }

  get pendingSampleCount(): number {
    return this.pending.length;
  }

  /**
   * Push Float32 samples from an AudioContext and receive 0..N complete WAV packets.
   */
  pushFloat32(
    samples: Float32Array,
    sourceSampleRate: number
  ): WisprAudioPacket[] {
    const pcm16 = downsampleTo16kHz(samples, sourceSampleRate, this.sampleRate);
    return this.pushPcm16(pcm16);
  }

  /**
   * Push mono 16 kHz Int16 PCM samples and receive 0..N complete WAV packets.
   */
  pushPcm16(pcm16: Int16Array): WisprAudioPacket[] {
    if (pcm16.length === 0) return [];
    const merged = new Int16Array(this.pending.length + pcm16.length);
    merged.set(this.pending, 0);
    merged.set(pcm16, this.pending.length);

    const emitted: WisprAudioPacket[] = [];
    let offset = 0;
    while (merged.length - offset >= this.samplesPerPacket) {
      const slice = merged.subarray(offset, offset + this.samplesPerPacket);
      emitted.push(this.buildPacket(slice));
      offset += this.samplesPerPacket;
    }
    this.pending = merged.subarray(offset);
    return emitted;
  }

  /**
   * Flush any remaining buffered speech at Stop.
   * Zero-pads the tail to `samplesPerPacket` so packet_duration stays consistent
   * and final spoken words (e.g. a phone number at the end) are transmitted intact.
   */
  flush(): WisprAudioPacket | null {
    if (this.pending.length === 0) return null;
    const padded = new Int16Array(this.samplesPerPacket);
    padded.set(this.pending, 0);
    this.pending = new Int16Array(0);
    return this.buildPacket(padded);
  }

  private buildPacket(pcm16: Int16Array): WisprAudioPacket {
    const wavBytes = encodePcm16ToWav(pcm16, this.sampleRate);
    const position = this.nextPosition;
    this.nextPosition += 1;
    return {
      position,
      wavBytes,
      base64Wav: uint8ToBase64(wavBytes),
      volume: computeRmsVolume(pcm16),
      packetDurationSec: this.packetDurationSec,
      sampleCount: pcm16.length,
    };
  }
}

function writeAscii(view: DataView, offset: number, text: string): void {
  for (let i = 0; i < text.length; i += 1) {
    view.setUint8(offset + i, text.charCodeAt(i));
  }
}

function readAscii(view: DataView, offset: number, len: number): string {
  let out = "";
  for (let i = 0; i < len; i += 1) {
    out += String.fromCharCode(view.getUint8(offset + i));
  }
  return out;
}
