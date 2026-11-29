"use client";

import React, { useId, useState } from "react";
import { Globe, Languages } from "lucide-react";

export type LanguageOption = {
  code: string;
  label: string;
  nativeName?: string;
  rtl?: boolean;
};

export const RTL_BASE_LANGS = new Set(["ar", "ur", "he", "fa", "sd", "ks"]);

export const INDIAN_LANGUAGES: LanguageOption[] = [
  { code: "hinglish", label: "Hinglish (Hindi + English)" },
  { code: "hi-IN", label: "Hindi", nativeName: "हिन्दी" },
  { code: "en-IN", label: "English (India)" },
  { code: "bn-IN", label: "Bengali", nativeName: "বাংলা" },
  { code: "ta-IN", label: "Tamil", nativeName: "தமிழ்" },
  { code: "te-IN", label: "Telugu", nativeName: "తెలుగు" },
  { code: "mr-IN", label: "Marathi", nativeName: "मराठी" },
  { code: "kn-IN", label: "Kannada", nativeName: "ಕನ್ನಡ" },
  { code: "gu-IN", label: "Gujarati", nativeName: "ગુજરાતી" },
  { code: "ml-IN", label: "Malayalam", nativeName: "മലയാളം" },
  { code: "pa-IN", label: "Punjabi", nativeName: "ਪੰਜਾਬੀ" },
  { code: "or-IN", label: "Odia", nativeName: "ଓଡ଼ିଆ" },
  { code: "as-IN", label: "Assamese", nativeName: "অসমীয়া" },
  { code: "ur-IN", label: "Urdu", nativeName: "اردو", rtl: true },
  { code: "ne-IN", label: "Nepali", nativeName: "नेपाली" },
  { code: "kok-IN", label: "Konkani", nativeName: "कोंकणी" },
  { code: "mai-IN", label: "Maithili", nativeName: "मैथिली" },
  { code: "mni-IN", label: "Manipuri", nativeName: "মৈতৈলোন্" },
  { code: "doi-IN", label: "Dogri", nativeName: "डोगरी" },
  { code: "sd-IN", label: "Sindhi", nativeName: "سنڌي", rtl: true },
  { code: "ks-IN", label: "Kashmiri", nativeName: "कॉशुर / کٲشُر", rtl: true },
  { code: "sa-IN", label: "Sanskrit", nativeName: "संस्कृतम्" },
  { code: "sat-IN", label: "Santali", nativeName: "ᱥᱟᱱᱛᱟᱲᱤ" },
  { code: "brx-IN", label: "Bodo", nativeName: "बड़ो" },
];

export const GLOBAL_LANGUAGES: LanguageOption[] = [
  { code: "es-ES", label: "Spanish", nativeName: "Español" },
  { code: "fr-FR", label: "French", nativeName: "Français" },
  { code: "de-DE", label: "German", nativeName: "Deutsch" },
  { code: "pt-BR", label: "Portuguese", nativeName: "Português" },
  { code: "ar-SA", label: "Arabic", nativeName: "العربية", rtl: true },
  { code: "zh-CN", label: "Chinese (Mandarin)", nativeName: "中文" },
  { code: "ja-JP", label: "Japanese", nativeName: "日本語" },
  { code: "ko-KR", label: "Korean", nativeName: "한국어" },
  { code: "ru-RU", label: "Russian", nativeName: "Русский" },
  { code: "it-IT", label: "Italian", nativeName: "Italiano" },
  { code: "sw-KE", label: "Swahili", nativeName: "Kiswahili" },
  { code: "id-ID", label: "Indonesian", nativeName: "Bahasa Indonesia" },
  { code: "vi-VN", label: "Vietnamese", nativeName: "Tiếng Việt" },
  { code: "th-TH", label: "Thai", nativeName: "ไทย" },
  { code: "tr-TR", label: "Turkish", nativeName: "Türkçe" },
  { code: "nl-NL", label: "Dutch", nativeName: "Nederlands" },
  { code: "fa-IR", label: "Persian", nativeName: "فارسی", rtl: true },
  { code: "he-IL", label: "Hebrew", nativeName: "עברית", rtl: true },
  { code: "uk-UA", label: "Ukrainian", nativeName: "Українська" },
  { code: "bo-CN", label: "Tibetan", nativeName: "བོད་ཡིག" },
];

export const ALL_LANGUAGE_OPTIONS: LanguageOption[] = [
  ...INDIAN_LANGUAGES,
  ...GLOBAL_LANGUAGES,
];

export function isRtlLanguage(lang?: string | null): boolean {
  if (!lang) return false;
  const base = lang.trim().toLowerCase().split(/[-_]/)[0];
  return RTL_BASE_LANGS.has(base);
}

export function normalizeClientBcp47(raw?: string): string {
  const trimmed = (raw || "").trim();
  if (!trimmed) return "auto";
  const lower = trimmed.toLowerCase();
  if (lower === "auto") return "auto";
  if (lower === "hinglish") return "hinglish";

  // Check exact match in curated options
  const exact = ALL_LANGUAGE_OPTIONS.find(
    (opt) => opt.code.toLowerCase() === lower
  );
  if (exact) return exact.code;

  // Format valid BCP-47 subtags: ll[-Script][-REGION]
  const parts = trimmed.replace(/_/g, "-").split("-").filter(Boolean);
  if (parts.length === 0) return "auto";
  return parts
    .map((part, idx) => {
      if (idx === 0) return part.toLowerCase();
      if (part.length === 4) {
        return part.charAt(0).toUpperCase() + part.slice(1).toLowerCase();
      }
      if (part.length === 2 || part.length === 3) {
        return part.toUpperCase();
      }
      return part.toLowerCase();
    })
    .join("-");
}

export function detectClientScriptLanguage(text: string): string {
  if (!text) return "hinglish";
  if (/[\u0600-\u06FF]/.test(text)) return "ar-SA";
  if (/[\u0590-\u05FF]/.test(text)) return "he-IL";
  if (/[\u0B80-\u0BFF]/.test(text)) return "ta-IN";
  if (/[\u0C00-\u0C7F]/.test(text)) return "te-IN";
  if (/[\u0C80-\u0CFF]/.test(text)) return "kn-IN";
  if (/[\u0D00-\u0D7F]/.test(text)) return "ml-IN";
  if (/[\u0980-\u09FF]/.test(text)) return "bn-IN";
  if (/[\u0A80-\u0AFF]/.test(text)) return "gu-IN";
  if (/[\u0A00-\u0A7F]/.test(text)) return "pa-IN";
  if (/[\u0B00-\u0B7F]/.test(text)) return "or-IN";
  if (/[\u0900-\u097F]/.test(text)) return "hi-IN";
  if (/[\u4E00-\u9FFF]/.test(text)) return "zh-CN";
  if (/[\u3040-\u30FF]/.test(text)) return "ja-JP";
  if (/[\uAC00-\uD7AF]/.test(text)) return "ko-KR";
  if (/[\u0400-\u04FF]/.test(text)) return "ru-RU";
  return "hinglish";
}

export function getClientLanguageName(lang?: string): string {
  if (!lang || lang === "auto") return "Auto-Detect (Wispr / Voice)";
  const normalized = normalizeClientBcp47(lang);
  const found = ALL_LANGUAGE_OPTIONS.find(
    (opt) => opt.code.toLowerCase() === normalized.toLowerCase()
  );
  if (found) {
    return found.nativeName ? `${found.label} (${found.nativeName})` : found.label;
  }
  try {
    const dn = new Intl.DisplayNames(["en"], { type: "language" });
    const display = dn.of(normalized);
    if (display && display !== normalized) return `${display} (${normalized})`;
  } catch {
    // ignore invalid tag for DisplayNames
  }
  return normalized;
}

export interface LanguageSelectorProps {
  id: string;
  label: string;
  value: string;
  onChange: (bcp47: string) => void;
  includeAutoDetect?: boolean;
  compact?: boolean;
  hint?: string;
}

export function LanguageSelector({
  id,
  label,
  value,
  onChange,
  includeAutoDetect = true,
  compact = false,
  hint,
}: LanguageSelectorProps) {
  const hintId = useId();
  const datalistId = `${id}-bcp47-list`;
  const [customDraft, setCustomDraft] = useState("");
  const [showCustom, setShowCustom] = useState(false);

  const isPreset =
    value === "auto" ||
    ALL_LANGUAGE_OPTIONS.some(
      (opt) => opt.code.toLowerCase() === value.toLowerCase()
    );
  const rtlActive = isRtlLanguage(value);
  const displayName = getClientLanguageName(value);

  const handleSelectChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const next = e.target.value;
    if (next === "__custom__") {
      setShowCustom(true);
      return;
    }
    setShowCustom(false);
    onChange(next);
  };

  const applyCustomTag = () => {
    const normalized = normalizeClientBcp47(customDraft);
    if (normalized && normalized !== "auto") {
      onChange(normalized);
    }
  };

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label
          htmlFor={id}
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-800"
        >
          <Languages className="h-4 w-4 text-teal-700" aria-hidden="true" />
          <span>{label}</span>
        </label>
        <div className="flex flex-wrap items-center gap-1.5">
          {rtlActive ? (
            <span className="inline-flex items-center rounded-full border border-indigo-300 bg-indigo-50 px-2 py-0.5 text-xs font-semibold text-indigo-800">
              RTL Script
            </span>
          ) : null}
          <span className="inline-flex items-center gap-1 rounded-full border border-slate-300 bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700">
            <Globe className="h-3 w-3 text-teal-700" aria-hidden="true" />
            <span>{displayName}</span>
          </span>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <select
          id={id}
          value={isPreset ? value : "__custom__"}
          onChange={handleSelectChange}
          aria-describedby={hint ? hintId : undefined}
          className={`min-h-[48px] flex-1 rounded-xl border border-slate-300 bg-white px-3 text-sm font-medium text-slate-900 shadow-sm focus:border-teal-700 ${
            compact ? "min-w-[180px]" : "min-w-[220px]"
          }`}
        >
          {includeAutoDetect ? (
            <option value="auto">Auto-Detect (Wispr / Voice Script)</option>
          ) : null}
          <optgroup label="22 Indian Scheduled Languages + Hinglish">
            {INDIAN_LANGUAGES.map((opt) => (
              <option key={opt.code} value={opt.code}>
                {opt.label}
                {opt.nativeName ? ` — ${opt.nativeName}` : ""} ({opt.code})
              </option>
            ))}
          </optgroup>
          <optgroup label="Global Languages (Any BCP-47)">
            {GLOBAL_LANGUAGES.map((opt) => (
              <option key={opt.code} value={opt.code}>
                {opt.label}
                {opt.nativeName ? ` — ${opt.nativeName}` : ""} ({opt.code})
              </option>
            ))}
          </optgroup>
          <option value="__custom__">Custom BCP-47 Tag (e.g. kok-Deva-IN)...</option>
        </select>

        <button
          type="button"
          onClick={() => setShowCustom((prev) => !prev)}
          className="inline-flex min-h-[48px] items-center rounded-xl border border-slate-300 bg-slate-100 px-3 text-xs font-semibold text-slate-800 hover:bg-slate-200"
        >
          {showCustom || !isPreset ? "Hide Custom BCP-47" : "Custom BCP-47"}
        </button>
      </div>

      {showCustom || !isPreset ? (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 p-2.5">
          <label htmlFor={`${id}-custom-input`} className="sr-only">
            Custom BCP-47 language tag
          </label>
          <input
            id={`${id}-custom-input`}
            type="text"
            list={datalistId}
            value={customDraft || (!isPreset ? value : "")}
            onChange={(e) => setCustomDraft(e.target.value)}
            placeholder="Type any BCP-47 tag (e.g. te-IN, es-ES, ar-SA, kok-Deva-IN)"
            className="min-h-[48px] flex-1 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900"
          />
          <datalist id={datalistId}>
            {ALL_LANGUAGE_OPTIONS.map((opt) => (
              <option key={opt.code} value={opt.code}>
                {opt.label}
              </option>
            ))}
            <option value="kok-Deva-IN">Konkani (Devanagari, India)</option>
            <option value="zh-Hans-CN">Chinese Simplified</option>
            <option value="en-GB">English (UK)</option>
          </datalist>
          <button
            type="button"
            onClick={applyCustomTag}
            className="inline-flex min-h-[48px] items-center rounded-lg bg-teal-700 px-4 text-sm font-semibold text-white hover:bg-teal-800"
          >
            Apply Tag
          </button>
        </div>
      ) : null}

      {hint ? (
        <p id={hintId} className="text-xs text-slate-600">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
