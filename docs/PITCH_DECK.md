# Clinic Voice OS — Pitch Deck & Demo Script

**Track**: Scaler × Wispr Flow "India Runs on Voice" — Healthcare Track  
**Tagline**: *10-Second Voice Reception to 6-in-1 Atomic Dispatch — Built for India's Busy OPD Clinics*

---

## Slide 1 — Title & Vision
- **Clinic Voice OS**: A multi-tenant, voice-first Outpatient Department (OPD) Operating System.
- **Mission**: Eliminate the 30–90 minute clinic waiting-room bottleneck and 3-minute rushed consultations using natural multilingual voice + Wispr Flow + deterministic clinical safety.
- **Zero-Key Clean-Room Ready**: Boots in one command (`docker compose up`) with zero `.env` keys and zero login wall.

## Slide 2 — The Problem in Indian OPDs
- **40–100+ patients/day** per independent OPD / polyclinic with handwritten paper slips and fragmented WhatsApp/Excel tracking.
- **Elderly & regional-language patients** struggle with English-only intake forms.
- **Doctors spend 60% of a 3-minute consult** re-asking chronic meds, allergies, and prior lab values instead of examining the patient.
- **Prescription errors** (penicillin cross-reactivity, duplicate paracetamol salts, pediatric mg/kg overdosing) happen when clinics rush without deterministic guardrails.

## Slide 3 — The Solution: 7-Stage Voice-First Clinic OS
1. **Stage 0 (Multi-Tenant Workspace)**: Instant clinic switcher (`CareClinic Polyclinic` vs `City Pediatric & Family OPD`) with Postgres RLS isolation.
2. **Stage 1 (10-Sec Voice Reception)**: Wispr Flow Omni-Bar parses patient + chief complaint, matches returning longitudinal history, and prints a Token QR (Channel A) or triggers a 2-Min Senior Callback (Channel B).
3. **Stage 2 (All-Language Voice Intake + Nurse Vitals)**: Patient speaks in any Indian or global language (`hi-IN`, `ta-IN`, `ar-SA`, `es-ES`, `kok-Deva-IN`) under a strict **Context-Only / No-Diagnosis Guardrail**; Nurse dictates vitals (`SpO2 90` -> instant Red-Flag #1).
4. **Stage 3 (Doctor Cabin)**: 10-Second Pre-Consult Brief + Longitudinal Diff + Hinglish Rx + `[PROTOCOL:*]` snippets + Wispr Command Mode + Deterministic Safety Blocker.
5. **Stage 4–6 (6-in-1 Atomic Dispatch, Pharmacy & Admin)**: `[ACTION:FINALIZE]` generates Printable Rx, 30s Mother-Tongue Audio Pill Guide, WhatsApp link, Pharmacy/Lab routing, 5% GST Invoice + Dynamic UPI QR, OPD CSV export, and SHA-256 tamper-evident audit chain.

## Slide 4 — Target Audience & Addressable Market
- **Primary Buyers**: 1.2M+ registered doctors across independent Indian OPDs, pediatricians, and multi-doctor polyclinics (40–100+ patients/day).
- **6 Operational Roles Served**: Receptionist, Nurse, Doctor, Pharmacist (`[ACTION:DISPENSE]`), Lab Technician, Clinic Admin.
- **Patient Reach**: Elderly, chronic care, pediatric parents, and regional-language / feature-phone patients across all 22 Indian scheduled languages and global expat/medical-tourism locales.

## Slide 5 — Wispr Flow Deep Integration (`@[plugin:wispr-flow]`)
- **Layer 1 (Always-On Zero-Key OS Dictation)**:
  - `wispr_dictionary.csv` (35 Indian brands/salts/labs), `wispr_snippets.csv` (`[PROTOCOL:DENGUE]`, `[PROTOCOL:DIABETES]`, `[ACTION:FINALIZE]`, `[ACTION:DISPENSE]`), and `wispr_multilingual_cues.csv`.
  - `useWisprOmniBar`: IME composition-safe, Safari 50ms Enter guard, burst-paste safe, `dir="auto"` RTL support, instant token & `notes.wisprflow.ai/shared/...` detection.
  - **Wispr Command Mode**: Live in-place drug swap (`Augmentin 625 -> Azithral 500`) and multilingual patient instruction translation.
- **Layer 2 (Optional Remote MCP Bridge)**:
  - Connects to `https://api.wisprflow.ai/connect/mcp` (16 read-only tools) when `WISPR_FLOW_MCP_TOKEN` is set, or operates seamlessly with local scratchpad/file/paste ingestion (`WisprNoteModal`).

## Slide 6 — Deterministic Clinical Safety (Zero LLM Hallucination)
- LLMs **never** make triage, allergy, dosing, or audit decisions.
- `evaluateTriage()`: 100% deterministic TypeScript rules across native Unicode scripts & critical vitals (`SpO2 < 92%`, `BP >= 180/120`).
- `checkPrescriptionSafety()`:
  1. **Allergy Cross-Reactivity** (`Penicillin` patient + `Augmentin 625` -> HTTP 409 Blocker).
  2. **Duplicate Active Salt** (`Dolo 650` + `Ultracet` both contain Paracetamol -> Blocker).
  3. **Pediatric mg/kg Bound** (`4y / 15kg` + adult `Dolo 650` -> Blocker).
- **Tamper-Evident SHA-256 Audit Chain**: Every registration, override (`SAFETY_OVERRIDE`), dispense, and Wispr import is hash-chained (`CHAIN VERIFIED` / `CHAIN TAMPERED`).

## Slide 7 — System Architecture
- **2-Container Self-Contained Stack**: `postgres:16-alpine` (7 tables, btree indexes, `clinic_app` RLS policy) + `node:22-alpine` Next.js 14 App Router (`0.0.0.0:3000`).
- **Dual-Mode Parsers (`src/lib/parser.ts`)**: Optional `@google/genai` (`gemini-4-hydrogen`) automatically upgrades parsing when `GEMINI_API_KEY` is provided, and falls back deterministically to the Local Hinglish & Universal Unicode Engine when unset.
- **Modern Accessible Web UI**: GSAP 3 + Lenis single RAF ticker (`prefers-reduced-motion`), native `<dialog>` modals (`showModal()` + `closedby="any"`), `>= 48x48px` tap targets, and `dir="auto"` RTL support.

## Slide 8 — Third-Party Dependencies, Cost & Availability Risk Mitigation
| Dependency | Role | Risk & Mitigation |
|---|---|---|
| **Wispr Flow Desktop / MCP** | Voice dictation & optional MCP note fetch | Zero-key OS dictation + CSV packs + local `WisprNoteModal` paste/upload ensure zero downtime if MCP token is absent or offline. |
| **Google Gemini (`@google/genai`)** | Optional NLP & TTS enhancement | Cost & quota risk eliminated in demo/offline clinics via zero-key Local Hinglish & Universal Unicode NLP Engine. |
| **Google Health API v4** | Optional wearable vitals sync | Explicitly avoids deprecated Google Fit APIs; degrades cleanly (`KEY_NOT_SET`) to Nurse Voice Vitals. |
| **Browser Web Speech API** | Patient mic & Audio Pill Guide | Headless/rare-locale `language-not-supported` gracefully falls back to Wispr Flow OS dictation & visual script display. |

## Slide 9 — Go-To-Market & SaaS Unit Economics
- **Tiered SaaS Model**:
  - **Solo OPD (`₹999/mo`)**: 1 doctor + 2 staff seats, voice reception, safety blocker, UPI/GST billing.
  - **Polyclinic (`₹2,999/mo`)**: Up to 6+ seats, multi-doctor Red-Flag #1 routing, pharmacy stock alerts, Admin Voice Automation Studio.
  - **Hospital OPD (Custom)**: RLS multi-department isolation, ABHA & lab integrations.
- **ROI Scorecard**: Saves ~24 mins/visit wait time, boosts consult throughput (~14 consults/hr), enforces 100% safety guardrails.

---

## Slide 10 — <= 3-Minute YouTube Demo Script (Total: 2m 50s)

- **0:00 – 0:25 | Zero-Key Docker Boot & Header**:
  - Show `docker compose up` running cleanly on `localhost:3000` with zero `.env` and zero login wall.
  - Point out Clinic Switcher (`CareClinic Polyclinic`), Key Status Pill (`Key Not Set — Local Hinglish NLP Active`), and `Wispr CSV Pack` (`wispr_dictionary.csv`, `wispr_snippets.csv`, `wispr_multilingual_cues.csv`).
- **0:25 – 0:55 | Stage 1: 10-Sec Voice Reception + Dual-Channel Trigger**:
  - Dictate/trigger `Ramesh Verma, 54 male, 9876543210, hi-IN, General Medicine, chest tightness since morning`.
  - Show Returning Patient Match (Penicillin allergy + Metformin/Telma), Token QR (Channel A `/intake/[id]`), and Channel B 2-Min Senior Callback `<dialog>`.
- **0:55 – 1:25 | Stage 2: Multilingual Intake + Nurse Voice Vitals Red-Flag**:
  - Switch to `Intake & Nurse` (or open mobile `/intake/[id]`), show universal `LanguageSelector` (Tamil/Arabic RTL/Devanagari) and `Clinical Guardrail Active: Context Only — No Diagnosis / No Rx` badge.
  - Dictate Nurse Vitals `BP 150 by 94, temp 99.2, pulse 94, SpO2 90, weight 74 kg` -> watch triage escalate to **RED FLAG #1**.
- **1:25 – 2:05 | Stage 3: Doctor Cabin, Safety Blocker & Wispr Command Mode**:
  - Open Doctor Cabin: show 10s Pre-Consult Brief, longitudinal BP/SpO2 diff arrows, and 3 verification prompts.
  - Prescribe `Augmentin 625 1-0-1 for 5 days` -> Deterministic Safety Blocker fires (`Penicillin` cross-reactivity) and locks `[ACTION:FINALIZE]`.
  - Use **Command Mode**: *"Swap antibiotic for penicillin allergy: Azithral 500 1-0-0 for 3 days and keep 12-Lead ECG"* -> Blocker clears! Dictate `[ACTION:FINALIZE]`.
- **2:05 – 2:50 | Stage 4–6: 6-in-1 Dispatch, Pharmacy Stock Alert & Admin Studio**:
  - Show 6-in-1 Dispatch: Play 30s Mother-Tongue Audio Pill Guide, open Printable Rx & Dynamic UPI QR, download OPD/GST CSV.
  - Click `[ACTION:DISPENSE]` -> Azithral 500 decrements (`6 -> 5` / `<= 5`) and triggers **Low-Stock Supplier Reorder Alert**.
  - Open Admin Voice Automation Studio (`Har raat 8 baje...` -> DSL JSON), generate Nightly Spoken Ops Briefing, and highlight green `CHAIN VERIFIED` SHA-256 badge.
