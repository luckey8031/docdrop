# Clinic Voice OS (`wisprflow scaler`)

**India Runs on Voice — Healthcare Track**  
**Live App:** https://docdrop-sooty.vercel.app  
A voice-first, multi-tenant outpatient clinic operating system built with **Next.js 14**, **PostgreSQL 16 (with Row-Level Security)**, **Wispr Flow (`@[plugin:wispr-flow]`)**, **universal all-language BCP-47/Unicode voice parsing**, and **100% deterministic clinical safety & SHA-256 audit engines**.

---

## 1. One-Command Zero-Key Docker Boot

Run the entire 2-container stack (`db` + `app`) with **zero `.env` file**, **zero API keys**, and **no login wall**:

```bash
docker compose up --build
```

Open **https://docdrop-sooty.vercel.app** (or `http://localhost:3000` locally) to access the 4-Tab Clinical Cockpit (`Reception`, `Intake & Nurse`, `Doctor Cabin`, `Dispatch & Admin`) immediately.

### Seeded Multi-Tenant Clinics & Patients (`db/init.sql`)
- **Clinic 1**: `CareClinic Polyclinic (Bengaluru)` (`polyclinic`, 6 seats, 148 monthly voice intakes, `careclinic@upi`)
  - `Ramesh Verma` (54M, `9876543210`, `hi-IN`, **Penicillin allergy**, Type 2 Diabetes & Hypertension, 2 prior longitudinal visits)
  - `Aarav Sharma` (4M, `15.0 kg`, `9876500001`, `hi-IN`, Seasonal Wheeze, `DTP Booster #2 due next month`)
  - 13 Indian pharmacy items (`Augmentin 625`, `Azithral 500` at stock `6` / reorder `5`, `Dolo 650`, `Ultracet`, `Calpol Pediatric Syrup`, etc.)
- **Clinic 2**: `City Pediatric & Family OPD` (`solo`, 3 seats, 64 monthly voice intakes, `citypeds@upi`)
  - `Meera Nair` (7F, `22.0 kg`, `9845012345`, `kn-IN`, Sulfa allergy)

---

## 2. Optional API Keys & Graceful `"KEY_NOT_SET"` Fallbacks

All keys in `.env.example` are **strictly optional**. Never commit real credentials.

| Variable | Purpose | Behavior When Unset (`KEY_NOT_SET`) |
|---|---|---|
| `GEMINI_API_KEY` | Optional `@google/genai` (`gemini-4-hydrogen`) voice NLP & TTS upgrade | Automatically activates the **Local Hinglish & Universal Unicode NLP Engine** (`mode: "local_fallback"`) + browser `speechSynthesis` |
| `WISPR_FLOW_MCP_TOKEN` | Optional remote Wispr Flow MCP JSON-RPC 2.0 client (`https://api.wisprflow.ai/connect/mcp`) | OS-wide Wispr Flow dictation, CSV packs, and local Scratchpad/Transcript/File ingestion remain 100% active with sample clinical presets |
| `GOOGLE_HEALTH_ACCESS_TOKEN` | Optional Google Health API v4 (`health.googleapis.com/v4/users/me/identity`) wearable sync (Google Fit APIs are deprecated) | Returns `KEY_NOT_SET` status with canonical docs link; Nurse Voice Vitals run locally |
| `CLINIC_UPI_ID` | Clinic UPI VPA for dynamic payment QR codes | Defaults to `careclinic@upi` / `citypeds@upi` |
| `NEXT_PUBLIC_FIREBASE_PROJECT_ID` | Optional client telemetry/notification config | Disabled gracefully |

---

## 3. Wispr Flow Integration (`@[plugin:wispr-flow]`)

Clinic Voice OS integrates **Wispr Flow** at both the zero-key OS layer and the optional remote MCP layer:

### A. Always-Active OS Dictation, IME/RTL Omni-Bar & CSV Packs
1. **Download & Import the 3 CSV Packs** (available from the Header `Wispr CSV Pack` menu or `public/wispr_pack/`):
   - `wispr_dictionary.csv` — 35 Indian pharma brands (`Augmentin 625`, `Azithral 500`, `Dolo 650`, `Calpol`), generic salts, lab tests, and clinical terms.
   - `wispr_snippets.csv` — 4 core instant tokens:
     - `[PROTOCOL:DENGUE]`
     - `[PROTOCOL:DIABETES]`
     - `[ACTION:FINALIZE]`
     - `[ACTION:DISPENSE]`
   - `wispr_multilingual_cues.csv` — 34 multilingual clinical cues across Indian & global BCP-47 languages.
2. **IME & Burst-Paste Safe `useWisprOmniBar` (`src/hooks/useWisprOmniBar.ts`)**:
   - Auto-focuses active stage inputs, respects IME `compositionstart`/`compositionend` (including Safari WebKit 50ms Enter guard), preserves multiline burst pastes, sets `dir="auto"` for RTL scripts (`ar`, `ur`, `he`, `fa`, `sd`, `ks`), detects `notes.wisprflow.ai/shared/...` links, and intercepts `[PROTOCOL:*]` / `[ACTION:*]` tokens instantly.
3. **Wispr Command Mode**:
   - In **Doctor Cabin**, clinicians can dictate or issue live edits (e.g., *"Swap antibiotic for penicillin allergy: Azithral 500 1-0-0 for 3 days"* or *"Translate patient instructions to Tamil"*) via `POST /api/rx`.
   - In **Dispatch & Admin**, admins can edit automation DSL rules in-place via `POST /api/automation`.

### B. Optional Wispr Flow MCP & Note Bridge (`src/lib/wisprMcp.ts` + `/api/wispr` + `WisprNoteModal`)
- Supports all **16 read-only Wispr Flow MCP tools** (`search_scratchpad_notes`, `get_scratchpad_note`, `search_meetings`, `get_meeting`, `resolve_share_link`, `list_upcoming_meetings`, etc.) with `Asia/Kolkata` local timestamp conversion and `sharedBy` attribution.
- In zero-key environments, `WisprNoteModal` lets clinicians browse local clinical presets, paste transcripts/markdown notes, or upload `.md` / `.txt` / `.json` files and route them into Reception, Intake, Vitals, Rx, or EHR Search (audited as `WISPR_NOTE_IMPORTED`).

---

## 4. Universal All-Language Dictation Guide

Clinic Voice OS imposes **zero artificial language allowlists**:
- **Universal `LanguageSelector`**: Choose `Auto-Detect (Wispr / Voice Script)`, `Hinglish`, any of the **22 Indian Eighth Schedule languages** (`hi-IN`, `ta-IN`, `kn-IN`, `mr-IN`, `bn-IN`, `te-IN`, `ml-IN`, `gu-IN`, `pa-IN`, `or-IN`, `as-IN`, `ur-IN`, `ne-IN`, `kok-IN`, `mai-IN`, `mni-IN`, `doi-IN`, `sd-IN`, `ks-IN`, `sa-IN`, `sat-IN`, `brx-IN`), major global languages (`es-ES`, `fr-FR`, `de-DE`, `pt-BR`, `ar-SA`, `zh-CN`, `ja-JP`, `ko-KR`, `ru-RU`, etc.), or enter **any custom BCP-47 tag** (e.g. `kok-Deva-IN`).
- **Unicode & Localized Digits**: Automatically detects Unicode scripts, preserves UTF-8 in `patients.preferred_lang VARCHAR(32)` and EHR search, normalizes localized numerals (Devanagari `१२८`, Arabic-Indic `٩١`), and triggers deterministic red-flag triage across native-script complaints (`सीने में दर्द`, `நெஞ்சு வலி`, `ألم في الصدر`).
- **Graceful Browser STT/TTS Fallbacks**: When browser `SpeechRecognition` or `speechSynthesis` lacks a locale voice (such as headless browsers or rare regional tags), the UI smoothly falls back to Wispr Flow OS dictation (`Fn+Ctrl`) and displays the mother-tongue visual script.

---

## 5. Architecture & API Overview

- **Deterministic Clinical Engines (`src/lib/engines.ts`) — Zero LLM Hallucination**:
  - `evaluateTriage()`: Pins `red_flag` to Rank #1 on acute symptoms (chest pain/tightness, breathlessness, unconsciousness/seizure) or critical vitals (`SpO2 < 92`, `BP >= 180/120`, infant high fever).
  - `checkPrescriptionSafety()`: Blocks Penicillin/Sulfa allergy cross-reactivity, duplicate active salts (`Dolo 650` + `Ultracet`), and unsafe pediatric `mg/kg` dosing (`4y / 15kg`), requiring either Command Mode swap or an audited `SAFETY_OVERRIDE`.
  - `appendAuditChain()` / `verifyAuditChain()`: SHA-256 tamper-evident hash chain across all 12 workflow actions.
- **12 API Routes (`src/app/api/*`)**:
  - `GET /api/health`, `GET /api/state`, `POST /api/reception`, `POST /api/intake`, `POST /api/vitals`, `POST /api/rx`, `POST /api/finalize`, `POST /api/dispense`, `GET /api/export`, `POST /api/search`, `POST /api/automation`, `GET|POST /api/wispr`.

---

## 6. Local Development & Verification

```bash
# Typecheck
npx tsc --noEmit

# Unit & API tests (against running Postgres/app)
npm test

# End-to-End Smoke Test
node scripts/smoke-test.mjs
```
