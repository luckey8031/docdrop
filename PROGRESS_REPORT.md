# DocDrop (SwasthyaFlow) — Complete Progress Report

**Last Updated:** 30 November 2026  
**Repository:** `/Users/luckysharma/untitled folder 2/docdrop`  
**Stack:** Next.js 14 (App Router), TypeScript (strict), Tailwind CSS, Zod, PostgreSQL 16 (with Row-Level Security), Docker Compose  
**Live URL:** https://docdrop-bay.vercel.app

---

## 1. Phase-by-Phase Completion Status

| Phase | Scope | Status | Key Deliverables |
|---|---|---|---|
| **Phase 1 — Multi-Page Architecture** | Simple, step-by-step routed portals (one job & one primary button per screen) | **Done** | `/` role chooser, `/reception` + 4 sub-pages, `/doctor` + 4 step pages, `/pharmacy`, `/patient`, `/book`, `PortalShell.tsx` |
| **Phase 2 — Embedded Wispr Flow** | Unified zero-egress speech interface, internal sidecar adapter, reusable `<VoiceField/>` | **Done** | `src/lib/transcription.ts`, `src/lib/engines/wisprLocal.ts`, `/api/speech`, `VoiceField.tsx`, `docs/WISPR_RUNTIME_SETUP.md`, `scripts/verify-speech.mjs` |
| **Phase 3 — Per-Patient Intake Mode** | `qr_now`, `auto_call_after_registration`, `prebooked_call` writing to shared `intake_turns` | **Done** | `encounters.intake_mode` (`002_multipage_bookings_summaries.sql`), 4-step wizard in `/reception/register` |
| **Phase 4 — Pre-Booking & Worker** | Slots, bookings, self-booking `/book`, arrival linking, idempotent scheduler | **Done** | `appointment_slots` & `bookings` tables (RLS), `/api/bookings`, `/reception/bookings`, `/book`, `scripts/worker.mjs` (`FOR UPDATE SKIP LOCKED`) |
| **Phase 5 — <2 Min Doctor Brief** | One-screen deterministic brief with 7 rows, source links, self-corrections & shortcuts | **Done** | `/doctor/[encounterId]/brief`, `Enter` (Start consult) & `N` (Queue) shortcuts, `Not answered` never guessed |
| **Phase 6 — After-Visit Packaging** | Immutable `visit_summaries`, drug precautions, `/reception/dispatch` delivery tracking | **Done** | `visit_summaries` table (RLS), `src/lib/precautions.ts`, `/api/dispatch`, `/doctor/[encounterId]/sign`, `/reception/dispatch` |
| **Phase 7 — WhatsApp & Exotel** | Env-driven adapters, HMAC-verified webhooks, STOP/CANCEL opt-out, templates & go-live docs | **Done (Vendor Creds Pending)** | `whatsapp.ts`, `exotelVoice.ts`, `/api/webhooks/whatsapp`, `/api/webhooks/exotel`, `docs/WHATSAPP_TEMPLATES.md`, `docs/VENDOR_GO_LIVE.md`, `scripts/verify-vendors.mjs` |
| **Phase 8 — 20-Point Security Layer** | Full pre-deploy security hardening + AI/Voice PII protection | **Done** | `src/middleware.ts`, `src/lib/security.ts`, `next.config.mjs` (`productionBrowserSourceMaps: false`), `docs/SECURITY_SETUP.md`, `scripts/security-check.mjs`, `tests/security.test.mjs` |
| **Phase 9 — Botanical Clinical UI** | Sunlit cream-to-sage palette, frosted parchment cards, Plus Jakarta Sans + JetBrains Mono | **Done** | `src/app/layout.tsx`, `src/app/globals.css`, `src/components/PortalShell.tsx` (kept strictly uncluttered per SIMPLE rule) |
| **Phase 10 — Verification & Recovery** | Automated tests, backup/restore script, recovery runbook | **Done (Playwright Pending)** | `scripts/backup-restore.mjs`, `docs/RECOVERY.md`, 65 passing automated assertions |

---

## 2. Live Multi-Page Routes (14 Pages)

| Portal | Route | Purpose |
|---|---|---|
| **Role Chooser** | `/` | Clean 4-role entry (`Reception`, `Doctor`, `Pharmacy`, `Patient`) |
| **Reception — Today** | `/reception` | Waiting / booked / in-consult / done counts, 3 big buttons, truthful Speech engine chip |
| **Reception — Register** | `/reception/register` | 4-step wizard: Find/Add Patient → Granular Consents → Intake Mode → Confirm + QR/Short Code |
| **Reception — Queue** | `/reception/queue` | Live tokens, status chips (`Not started` / `In progress` / `Ready` / `Red flag`), one-click invite link |
| **Reception — Bookings** | `/reception/bookings` | Day slots, book patient into slot, mark `Arrived` to generate slot-timed token |
| **Reception — Dispatch** | `/reception/dispatch` | Signed after-visit summaries, one-click `Send to patient`, delivery status, resend/print |
| **Doctor — Queue** | `/doctor` | Priority queue only (red flags pinned first) |
| **Doctor — Brief** | `/doctor/[encounterId]/brief` | 20-second structured brief with 7 rows, source turn links, allergies, vitals, reports, last 2 visits |
| **Doctor — Consult** | `/doctor/[encounterId]/consult` | Short clinical notes, exam & plain-language diagnosis with `<VoiceField/>` |
| **Doctor — Rx** | `/doctor/[encounterId]/rx` | Quantified Rx lines, inline safety checks, `PRICE UNRESOLVED` badges |
| **Doctor — Sign** | `/doctor/[encounterId]/sign` | Review plain-language summary, advice, precautions, follow-up, single `Sign & Send` |
| **Pharmacy** | `/pharmacy` | Scoped signed Rx inbox, FEFO batch fills, partial fills, stock receiving, adjustments, movement ledger |
| **Patient** | `/patient` | Encounter-scoped verified portal (zero directory leak), 7-question intake, corrections, report upload, signed summary + UPI QR |
| **Self-Booking & QR** | `/book` & `/intake/[id]` | Mobile-first self-booking slot selector and direct QR intake |

---

## 3. Database Migrations & Multi-Tenant RLS

- `db/init.sql`: 7 core tables (`clinics`, `patients` with RLS, `encounters`, `pharmacy_inventory`, `orders_and_bills`, `audit_logs` SHA-256 hash chain, `automation_rules`).
- `db/migrations/001_swasthyaflow_core.sql`: 10 tables (`schema_migrations`, `staff_memberships`, `patient_sessions`, `patient_consents`, `intake_turns`, `patient_reports`, `callback_jobs`, `rx_versions`, `rx_order_lines`, `stock_batches`, `stock_movements` + opening balance backfill).
- `db/migrations/002_multipage_bookings_summaries.sql`: `encounters.intake_mode`, `encounters.slot_time`, `staff_mfa`, `appointment_slots`, `bookings`, `visit_summaries`, `webhook_events` — **all with `ENABLE` & `FORCE ROW LEVEL SECURITY`** scoped to `clinic_id`.

---

## 4. Test & Verification Results

| Check | Command | Result |
|---|---|---|
| SQL Migrations (`001` + `002`) | `node scripts/apply-migrations.mjs` | **PASS** |
| TypeScript Strict Check | `npx tsc --noEmit` | **PASS** (0 errors) |
| Production Build | `npx next build` | **PASS** (14 pages, 24 APIs, Middleware) |
| Core Unit Tests | `node --test tests/dataQuality.test.mjs tests/engines.test.mjs tests/parser.test.mjs tests/wisprMcp.test.mjs` | **29 / 29 PASS** |
| Security Unit Tests | `node --test tests/security.test.mjs` | **6 / 6 PASS** |
| SwasthyaFlow E2E Acceptance | `BASE_URL=http://localhost:3000 node --test tests/swasthyaflow.test.mjs` | **3 / 3 PASS** |
| Clinic Voice OS Smoke Suite | `BASE_URL=http://localhost:3000 node scripts/smoke-test.mjs` | **16 / 16 PASS** |
| Automated 20-Point Security Check | `BASE_URL=http://localhost:3000 node scripts/security-check.mjs` | **11 / 11 PASS** (0 failures) |
| Live Portal HTTP Check | 10 primary routes on `http://localhost:3000` | **10 / 10 HTTP 200** |
| Background Worker Dry-Run | `node scripts/worker.mjs --once` | **PASS** |

---

## 5. Feature Matrix

| Feature | Implemented | Verified Locally | Blocked By |
|---|---|---|---|
| Multi-page Reception, Doctor, Pharmacy, Patient & Self-Booking flows | Yes | Yes | — |
| Encounter-scoped Patient Sessions & Zero Directory Leak | Yes | Yes | — |
| 7-Question Intake Controller & Hinglish Self-Correction Provenance | Yes | Yes | — |
| Private Report Upload with Magic-Byte Validation & UUID Filenames | Yes | Yes | Full image OCR worker (uses `needs_review` safely) |
| FEFO Batch Dispensing, Idempotent Partial Fills & `PRICE UNRESOLVED` | Yes | Yes | — |
| 20-Point Security Layer (CSP, CSRF, SSRF, Rate Limit, Scrypt, TOTP, HMAC, RLS) | Yes | Yes | Production `SESSION_SECRET` & DB password rotation |
| Embedded Local Wispr Runtime (Zero Egress) | Yes | Verified `Not connected` + synthetic fixture | Licensed runtime from `enterprise@wisprflow.ai` |
| Live WhatsApp Business & Exotel Outbound Calls | Yes | Verified HMAC 401 & `Not connected` | Meta Business/Templates, Exotel/DLT, public HTTPS domain |
| Playwright Browser E2E Suite | Pending | No | Playwright package install & browser specs |

---

## 6. Needs Your Action Before Live Clinic Go-Live

1. **Wispr Flow Licence:** Contact `enterprise@wisprflow.ai` and follow `docs/WISPR_RUNTIME_SETUP.md`.
2. **Meta WhatsApp & Exotel/DLT:** Follow `docs/VENDOR_GO_LIVE.md` and submit the 5 templates in `docs/WHATSAPP_TEMPLATES.md`.
3. **Production Secrets & Domain:** Set a 256-bit `SESSION_SECRET`, `PUBLIC_APP_URL`, `ALLOWED_ORIGINS`, and rotate default DB/staff credentials.
4. **Docker Hub Login:** Run `docker login` before rebuilding the Docker app container with `docker compose up --build`.
5. **Known Operational Risks:**
   - In-memory rate limiting (`src/middleware.ts`) is designed for single-node clinic deployments; back with Redis if scaling horizontally.
   - Heavy 3D WebGL / GlassyDashboard widgets were intentionally kept off operational screens to preserve the **SIMPLE** (<2-min doctor flow) rule.

---

## 7. WP1–WP7 Completion Summary (Added 30 Nov 2026)

| Work Package | Status | Key Deliverables & Verification |
|---|---|---|
| **WP1 — Secure File Streaming & Viewer** | **Done** | `GET /api/files/[reportId]` (role/clinic/encounter scoped, 5-min HMAC signed URLs in `src/lib/signedFiles.ts`, Range support, `nosniff`, `private, no-store`, audit-logged), `<FileViewer/>`, `/patient/upload`, `tests/files.test.mjs` (2/2 PASS) |
| **WP2 — Simplified Patient Portal** | **Done** | Rebuilt `/patient` as 5-step guided flow (`Home` → `Interview` → `Reports` → `Summary` → `Pay`) with dynamic single primary CTA, per-row `Fix`, UPI deep link + QR, and footer `Privacy` sheet |
| **WP3 — Simplified Pharmacy Portal** | **Done** | Split into `/pharmacy` (`To fill`), `/pharmacy/rx/[id]` (single-Rx FEFO fill + `Fill less` + `Not available`), `/pharmacy/stock` (low-stock first + Receive/Adjust side sheets), `/pharmacy/history` |
| **WP4 — Voice Call-Conversation Agent** | **Done** | `src/lib/tts.ts` (`TTS_RUNTIME_URL`), `src/lib/callAgent.ts` (`DISCLOSURE → LANGUAGE → Q1..Q7 → READBACK → CLOSE` + emergency interrupt + opt-out), `scripts/simulate-call.mjs`, `docs/CALL_AGENT.md`, `tests/callAgent.test.mjs` (5/5 PASS) |
| **WP5 & WP6 — Grounded Clinical Context & Brief Tune-Up** | **Done** | `db/migrations/003_files_voice_summaries.sql` (`intake_summaries` with FORCE RLS), `src/lib/llm.ts`, `src/lib/clinicalContext.ts` (Zod + strict substring quote grounding + deterministic Urgent floor), `scripts/eval-extractor.mjs` (**20/20 = 100% PASS**), Doctor brief updated with `<FileViewer/>` chips & render latency badge |
| **WP7 — Docker Sidecars & Full Verification** | **Done (Playwright/Browser Pending)** | `docker-compose.yml` updated with `worker` + `ai-sidecars` profile (`wispr-sidecar`, `tts-sidecar`, `llm-sidecar`); **41 unit/security/agent/context + 5 file/E2E + 16 smoke + 11 security-check + 20/20 extractor eval = ALL PASS** |
