# DocDrop (Clinic Voice OS / SwasthyaFlow) — Complete Progress & Feature Report

**Last Updated:** 30 November 2026  
**Repository:** `/Users/luckysharma/untitled folder 2/docdrop`  
**Stack:** Next.js 14 (App Router), TypeScript (strict), Tailwind CSS, Zod, PostgreSQL 16 (with Row-Level Security), Docker Compose

---

## 1. Executive Summary & Live Local URLs

The application is built, migrated, verified, and running locally against PostgreSQL 16.

| Portal / View | Live URL | Audience & Purpose |
|---|---|---|
| **Reception Desk** | https://docdrop-bay.vercel.app/reception | Register visits, assign tokens, generate short-lived verified `/patient?token=...` invite links, and manage real callback/WhatsApp lifecycle jobs. |
| **Verified Patient Portal** | https://docdrop-bay.vercel.app/patient | Strictly encounter-scoped patient portal (zero clinic directory leak). Supports 7-question versioned intake, inline corrections, private PDF/image report uploads, granular consent/opt-out, and doctor-signed Rx + UPI payment QR. |
| **Doctor Portal** | https://docdrop-bay.vercel.app/doctor | Live priority queue strip (red flags first), **Pre-Consult Doctor Brief** with source-turn provenance & self-correction tracking, earlier uploaded reports, full voice Consultation Cabin, and **Sign & Release Quantified Rx to Pharmacy**. |
| **Pharmacy Portal** | https://docdrop-bay.vercel.app/pharmacy | Scoped pharmacist inbox (excludes call transcripts & unrelated reports). Signed Rx versions, explicit quantities/units, visible `PRICE UNRESOLVED` badges, idempotent partial/complete **FEFO** batch fills, stock receiving, signed adjustments with mandatory reason, and full stock movement ledger. |
| **Clinic Cockpit (All-in-One)** | https://docdrop-bay.vercel.app | Full 4-tab staff operations cockpit (`Reception`, `Intake & Nurse`, `Doctor Cabin`, `Dispatch & Admin`) with cross-portal header navigation. |
| **Mobile QR Intake** | `https://docdrop-bay.vercel.app/intake/<encounter-id>` | Direct QR pre-consult intake route for individual encounters. |

---

## 2. Milestone & Increment Progress

### Original Clinic Voice OS Milestones (M1–M5)
| Milestone | Scope | Status |
|---|---|---|
| **M1 — Foundation & DB** | `Dockerfile`, `docker-compose.yml`, 7-table Postgres 16 schema with `clinic_app` RLS, seeded clinics/patients/inventory, SHA-256 genesis audit row, 3 Wispr CSV packs, `src/lib/db.ts` | **Done** |
| **M2 — Deterministic Engines & Parsers** | `dataQuality.ts`, `engines.ts` (triage, Rx safety, SHA-256 audit chain), `parser.ts` (universal all-language BCP-47/Hinglish/Unicode), `wisprMcp.ts` (16 read-only MCP tools) | **Done** |
| **M3 — Core Backend APIs** | 12 multi-tenant REST API routes (`/api/health` through `/api/wispr`) and idempotent 6-in-1 finalize/dispatch pipeline | **Done** |
| **M4 — Cockpit UI, Motion & Docs** | 4-tab cockpit, mobile QR intake route, GSAP + Lenis motion, `useWisprOmniBar`, `README.md`, `docs/PITCH_DECK.md` | **Done** |
| **M5 — Dedicated Role Portals** | Dedicated `/doctor`, `/patient`, `/reception`, and `/pharmacy` routes with cross-portal header navigation | **Done** |

### SwasthyaFlow Roadmap Increments (0–6)
| Increment | Scope | Status |
|---|---|---|
| **Increment 0 — Baseline & Vendor Feasibility** | Recorded git diff, ran baseline unit/API/smoke tests, verified Wispr local runtime & WhatsApp/Exotel vendor requirements | **Done** |
| **Increment 1 — Identity & Scoped Data** | Applied `db/migrations/001_swasthyaflow_core.sql`, added HMAC-SHA256 HttpOnly staff & encounter-scoped patient sessions (`src/lib/auth.ts`), removed broad `/api/state` fetch from Patient Portal | **Done** |
| **Increment 2 — First Complete Visit** | Built `/reception`, upgraded `/patient` & `/doctor`, built `/pharmacy` with signed Rx versions, explicit quantities, and transactional stock ledger | **Done** |
| **Increment 3 — Shared Interview & Report Analysis** | Built 7-question `intakeController.ts` with Hinglish self-correction provenance, unified zero-egress `transcription.ts`, and private PDF/image report uploads (`/api/patient/reports`) | **Done** |
| **Increment 4 — WhatsApp & Automatic Phone Calls** | Built `callback_jobs` lifecycle, `patient_consents`, and automatic job cancellation on opt-out (`STOP`); live carrier/WhatsApp delivery awaits vendor credentials | **Partially Done (External Vendor Blocked)** |
| **Increment 5 — Pharmacy Operations** | Built FEFO (earliest-expiry-first) batch locking, idempotent partial/complete fills, expired-batch protection, stock receiving, signed adjustments with reason, and movement ledger | **Done** |
| **Increment 6 — Pilot & Recovery** | Automated acceptance & smoke tests passing locally; full browser E2E, backup/restore rehearsal, and clinical lead sign-off remain before live pilot | **Pending Pilot Readiness** |

---

## 3. Complete Feature Matrix

| Feature Area | Feature | Implemented | Live-Verified Locally | Blocked / Notes |
|---|---|---|---|---|
| **Multi-Tenancy & Security** | PostgreSQL 16 Row-Level Security (`clinic_app` non-superuser) | Yes | Yes | — |
| **Multi-Tenancy & Security** | HMAC-SHA256 HttpOnly Staff & Encounter-Scoped Patient Sessions | Yes | Yes | — |
| **Multi-Tenancy & Security** | Short-lived one-time Patient Invite Links (`/patient?token=...`) | Yes | Yes | — |
| **Multi-Tenancy & Security** | Unauthenticated `/api/patient/session` fail-closed (`401`) | Yes | Yes | — |
| **Multi-Tenancy & Security** | Tamper-evident SHA-256 Audit Hash Chain (`audit_logs`) | Yes | Yes | — |
| **Reception** | Patient registration, returning phone match & token assignment | Yes | Yes | — |
| **Reception** | Real Callback & WhatsApp job lifecycle (`scheduled` → `completed`/`handed_off`/`declined`/`cancelled`) | Yes | Yes | Live dialing/messaging blocked on Exotel & Meta WhatsApp credentials |
| **Patient Intake** | 7-question clinician-approved versioned intake controller | Yes | Yes | — |
| **Patient Intake** | Inline correction of any previous answer linked to source turn | Yes | Yes | — |
| **Patient Intake** | Hinglish self-correction extraction (e.g. *right → left ankle*, severity & allergies left unknown) | Yes | Yes | — |
| **Patient Intake** | Universal all-language BCP-47 / 22 Indian languages / RTL / localized digits | Yes | Yes | — |
| **Patient Intake** | Private PDF/image/TXT report upload (5 MB limit, MIME validation) | Yes | Yes | Full image OCR worker falls back safely to `needs_review` |
| **Patient Intake** | Granular consents & opt-out (cancels pending callback jobs) | Yes | Yes | — |
| **Speech / Wispr** | Unified zero-egress transcription interface (`src/lib/transcription.ts`) | Yes | Yes | Truthfully reports `unavailable` until licensed local Wispr runtime is obtained from `enterprise@wisprflow.ai` |
| **Speech / Wispr** | Wispr Flow OS CSV packs (Indian pharma dictionary, snippets, multilingual cues) | Yes | Yes | — |
| **Speech / Wispr** | Optional 16 read-only Wispr MCP tools & Note Modal | Yes | Yes | Zero-key fallback active |
| **Clinical Safety** | Deterministic red-flag triage (symptoms + vitals boundaries) | Yes | Yes | Zero LLM hallucination |
| **Clinical Safety** | Deterministic Rx safety (Penicillin/Sulfa allergies, duplicate salts, pediatric mg/kg) | Yes | Yes | — |
| **Doctor Portal** | Pre-Consult Doctor Brief with source-turn provenance & missing-answer alerts | Yes | Yes | — |
| **Doctor Portal** | Versioned Signed Rx (`rx_versions` + `rx_order_lines`) with explicit quantities | Yes | Yes | — |
| **Doctor Portal** | Visible `PRICE UNRESOLVED` state for unlinked medicines (no silent default price) | Yes | Yes | — |
| **Doctor Portal** | Idempotent 6-in-1 Finalize (Rx, labs, GST bill, dynamic UPI QR, 72h follow-up, mother-tongue pill guide) | Yes | Yes | — |
| **Pharmacy Portal** | Scoped inbox excluding full call transcripts & unrelated reports | Yes | Yes | — |
| **Pharmacy Portal** | Idempotent partial & complete line fills (replay-safe) | Yes | Yes | — |
| **Pharmacy Portal** | FEFO (earliest-expiry-first) batch deduction + expired-batch exclusion | Yes | Yes | — |
| **Pharmacy Portal** | Receive new stock lots with batch number & expiry date | Yes | Yes | — |
| **Pharmacy Portal** | Signed stock count adjustments with mandatory reason & actor | Yes | Yes | — |
| **Pharmacy Portal** | Transactional stock movement ledger & low-stock alerts | Yes | Yes | — |
| **Extra / Optional** | Firebase Data Connect scaffold (`dataconnect/`) | Scaffolded only | No | Still uses default starter schema; not required for app operation |

---

## 4. Database Schema & Migrations

### Base Schema (`db/init.sql`) — 7 Tables
1. `clinics` — Multi-tenant clinic workspaces (`CareClinic Polyclinic`, `City Pediatric & Family OPD`).
2. `patients` — Longitudinal EHR profiles with PostgreSQL RLS (`tenant_isolation_patients`).
3. `encounters` — OPD queue, triage priority, vitals, intake JSON, clinical notes, Rx & labs.
4. `pharmacy_inventory` — Indian pharma brands, generic salts, pediatric dosing limits, unit pricing & stock.
5. `orders_and_bills` — Idempotent 6-in-1 consultation dispatch, GST, UPI URI, follow-up due date.
6. `audit_logs` — SHA-256 hash-chained audit trail with genesis row.
7. `automation_rules` — Natural-language to DSL clinic automation rules.

### Versioned Migration (`db/migrations/001_swasthyaflow_core.sql`) — 10 New Tables
1. `schema_migrations` — Tracks applied SQL migrations.
2. `staff_memberships` — Clinic-scoped staff accounts (`receptionist`, `nurse`, `doctor`, `pharmacist`, `admin`).
3. `patient_sessions` — Short-lived hashed invite tokens bound to `(clinic_id, patient_id, encounter_id)`.
4. `patient_consents` — Granular consent & withdrawal records (`whatsapp_opt_in`, `call_permission`, `intake_collection`, `audio_retention`, `pharmacy_handoff`).
5. `intake_turns` — Versioned, provenance-tracked patient intake answers and linked corrections.
6. `patient_reports` — Private uploaded report metadata, OCR status, and extracted results JSON.
7. `callback_jobs` — Real outbound call/WhatsApp lifecycle tracker.
8. `rx_versions` — Signed & superseded prescription versions per encounter.
9. `rx_order_lines` — Explicitly quantified prescription lines with `price_resolved` flag and fill tracking.
10. `stock_batches` & `stock_movements` — Expiry-tracked FEFO lots and immutable transactional stock ledger (with automatic opening-balance backfill).

**Apply migrations command:**
```bash
DATABASE_URL=postgres://clinic:clinicpass@localhost:5432/clinic_os node scripts/apply-migrations.mjs
```

---

## 5. Complete API Inventory (19 Routes)

### New Role-Scoped SwasthyaFlow Routes (7)
- `GET | POST | DELETE /api/auth/session` — Staff membership login, patient invite token verification, and phone + token verification.
- `GET | POST /api/patient/session` — Encounter-scoped patient visit read & granular consent/opt-out updates.
- `POST /api/patient/intake-turn` — Record or correct a versioned intake turn with deterministic extraction & urgent escalation.
- `POST /api/patient/reports` — Private multipart PDF/image/TXT report upload & structured value extraction.
- `GET | POST /api/reception/callback` — Desk queue, one-time patient invite link generation, and callback lifecycle management.
- `GET | POST /api/doctor/brief` — Pre-consult doctor brief with provenance & versioned quantified Rx sign-off.
- `GET /api/pharmacy/inbox` & `POST /api/pharmacy/stock` — Scoped pharmacy inbox, idempotent FEFO line fills, unavailable marking, batch receiving, and signed adjustments.

### Existing Clinic Voice OS Routes (12)
- `GET /api/health`, `GET /api/state`, `POST /api/reception`, `POST /api/intake`, `POST /api/vitals`, `POST /api/rx`, `POST /api/finalize`, `POST /api/dispense`, `GET /api/export`, `POST /api/search`, `POST /api/automation`, `GET | POST /api/wispr`.

---

## 6. Verification & Test Evidence

| Verification Step | Command | Result |
|---|---|---|
| **SQL Migration** | `node scripts/apply-migrations.mjs` | **PASS** (`001_swasthyaflow_core.sql` applied cleanly) |
| **TypeScript Check** | `npx tsc --noEmit` | **PASS** (0 errors) |
| **Production Build** | `npx next build` | **PASS** (all 5 portals, `/intake/[id]`, and 19 API routes) |
| **Live Portal HTTP Checks** | `GET /`, `/reception`, `/patient`, `/doctor`, `/pharmacy` | **PASS** (all returned `200 OK`) |
| **SwasthyaFlow E2E Acceptance Suite** | `BASE_URL=http://localhost:3000 node --test tests/swasthyaflow.test.mjs` | **PASS (3/3)** — 401 unauth guard, Hinglish ankle correction fixture, doctor brief, 6-tab Rx sign-off, receive lot (10) → partial fill (4) → idempotent replay → final fill (2) → `dispensed` |
| **Clinic Voice OS Smoke Suite** | `BASE_URL=http://localhost:3000 node scripts/smoke-test.mjs` | **PASS (16/16)** — zero regressions |
| **Core Unit Tests** | `node --test tests/dataQuality.test.mjs tests/engines.test.mjs tests/parser.test.mjs tests/wisprMcp.test.mjs` | **PASS (29/29)** |

---

## 7. Known Gaps & External Dependencies

1. **Embedded Local Wispr Runtime:** No redistributable/self-hosted Wispr speech runtime is bundled in this checkout. External speech API egress is disabled by policy. Contact `enterprise@wisprflow.ai` for clinic-deployable runtime confirmation.
2. **Live WhatsApp & Exotel Telephony:** Requires clinic WhatsApp Business credentials, approved templates, Exotel outbound telephony account, and a public HTTPS/WSS webhook ingress (cannot run on `localhost` alone).
3. **Docker App Image Rebuild:** Docker Hub previously returned `401 Unauthorized` when pulling `node:22-alpine`. The app is currently served via `next start` connected to the live `docdrop-db-1` Postgres 16 container; run `docker login` / refresh Docker Desktop credentials before rebuilding the Docker app image.
4. **Optional Firebase Data Connect:** Scaffolded in `dataconnect/` with the starter schema and unused by the app; can be removed or wired later if needed.
