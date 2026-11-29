export type ClampedVitals = {
  bp_sys?: number;
  bp_dia?: number;
  pulse?: number;
  spo2?: number;
  temp_f?: number;
  weight_kg?: number;
};

const FALLBACK_PHONE = "9999900000";

const LOCALIZED_DIGIT_BLOCK_STARTS = [
  0x0660, // Arabic-Indic
  0x06f0, // Extended Arabic-Indic
  0x0966, // Devanagari
  0x09e6, // Bengali
  0x0a66, // Gurmukhi
  0x0ae6, // Gujarati
  0x0b66, // Odia
  0x0be6, // Tamil
  0x0c66, // Telugu
  0x0ce6, // Kannada
  0x0d66, // Malayalam
  0x0e50, // Thai
  0xff10, // Fullwidth
];

function toAsciiDigits(input: string): string {
  return input.replace(
    /[\u0660-\u0669\u06F0-\u06F9\u0966-\u096F\u09E6-\u09EF\u0A66-\u0A6F\u0AE6-\u0AEF\u0B66-\u0B6F\u0BE6-\u0BEF\u0C66-\u0C6F\u0CE6-\u0CEF\u0D66-\u0D6F\u0E50-\u0E59\uFF10-\uFF19]/g,
    (ch) => {
      const code = ch.charCodeAt(0);
      for (const base of LOCALIZED_DIGIT_BLOCK_STARTS) {
        if (code >= base && code <= base + 9) {
          return String(code - base);
        }
      }
      return ch;
    }
  );
}

/**
 * Strips all non-digit characters from a phone input (normalizing localized
 * Unicode decimal digits to ASCII first).
 * If fewer than 6 digits remain (or non-string/empty), returns '9999900000'.
 * Otherwise returns the trailing 10 digits (strips country code / leading 0).
 */
export function sanitizePhone(raw: string): string {
  if (typeof raw !== "string") {
    return FALLBACK_PHONE;
  }
  const digits = toAsciiDigits(raw).replace(/\D/g, "");
  if (digits.length < 6) {
    return FALLBACK_PHONE;
  }
  return digits.slice(-10);
}

function parseFiniteVital(value: unknown): number | undefined {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : undefined;
  }
  if (typeof value === "string") {
    const trimmed = toAsciiDigits(value).trim();
    if (trimmed === "") {
      return undefined;
    }
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function clampInt(value: number, min: number, max: number): number {
  return Math.round(Math.min(max, Math.max(min, value)));
}

function clampOneDecimal(value: number, min: number, max: number): number {
  const clamped = Math.min(max, Math.max(min, value));
  return Math.round(clamped * 10) / 10;
}

/**
 * Parses finite numbers (or numeric strings) from raw vitals input and clamps
 * each field to safe physiological bounds. Drops missing/non-finite fields
 * cleanly (never coerces null, empty string, or booleans to 0).
 */
export function clampVitals(raw: Record<string, unknown>): ClampedVitals {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }

  const out: ClampedVitals = {};

  const bpSys = parseFiniteVital(raw.bp_sys);
  if (bpSys !== undefined) {
    out.bp_sys = clampInt(bpSys, 50, 260);
  }

  const bpDia = parseFiniteVital(raw.bp_dia);
  if (bpDia !== undefined) {
    out.bp_dia = clampInt(bpDia, 30, 160);
  }

  const pulse = parseFiniteVital(raw.pulse);
  if (pulse !== undefined) {
    out.pulse = clampInt(pulse, 30, 220);
  }

  const spo2 = parseFiniteVital(raw.spo2);
  if (spo2 !== undefined) {
    out.spo2 = clampInt(spo2, 50, 100);
  }

  const tempF = parseFiniteVital(raw.temp_f);
  if (tempF !== undefined) {
    out.temp_f = clampOneDecimal(tempF, 94, 108);
  }

  const weightKg = parseFiniteVital(raw.weight_kg);
  if (weightKg !== undefined) {
    out.weight_kg = clampOneDecimal(weightKg, 2, 250);
  }

  return out;
}

/**
 * Splits multi-salt pharmaceutical strings on '+', '/', or ',', trims whitespace,
 * collapses internal whitespace, lowercases, filters empties, and deduplicates
 * while preserving first-seen order.
 */
export function normalizeSalt(salt: string): string[] {
  if (typeof salt !== "string") {
    return [];
  }
  const seen = new Set<string>();
  const result: string[] = [];

  for (const part of salt.split(/[+/,]/)) {
    const normalized = part.trim().replace(/\s+/g, " ").toLowerCase();
    if (normalized.length > 0 && !seen.has(normalized)) {
      seen.add(normalized);
      result.push(normalized);
    }
  }

  return result;
}
