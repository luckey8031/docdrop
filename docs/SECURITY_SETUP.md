# 20-Point Pre-Deploy Production Security Checklist (DocDrop / SwasthyaFlow)

Verify automatically with: `BASE_URL=http://localhost:3000 node scripts/security-check.mjs` and `node --test tests/security.test.mjs`.

| # | Control | Severity | Status | Enforcement Location |
|---|---|---|---|---|
| 01 | SQL Injection (SQLi) Prevention | Critical | **Done** | Parameterized `$1..$N` queries + Zod validation on all API routes |
| 02 | XSS & Security Headers (CSP, X-Frame-Options, nosniff) | Critical | **Done** | `src/middleware.ts` global headers; zero `dangerouslySetInnerHTML` |
| 03 | CSRF Protection | High | **Done** | `SameSite=Lax` HttpOnly cookies (`src/lib/auth.ts`) + Origin validation (`src/middleware.ts`) |
| 04 | Server-Side File Upload Validation | High | **Done** | `validateMagicBytes()` + UUID filenames + HTTP 413 in `src/app/api/patient/reports/route.ts` & `src/app/api/speech/route.ts` |
| 05 | SSRF Prevention | High | **Done** | `safeFetch()` + private/metadata IP blocker + domain allowlist in `src/lib/security.ts`, used by WhatsApp & Exotel adapters |
| 06 | BOLA / IDOR Protection | Critical | **Done** | Encounter-scoped patient sessions (`src/app/api/patient/session/route.ts` returns 401/404); clinic-scoped RLS on DB |
| 07 | Rate Limiting | High | **Done** | Sliding-window HTTP 429 + `Retry-After` on `/api/auth/session` (`src/middleware.ts`) and `/api/speech` (`src/lib/security.ts`) |
| 08 | Secure Password Hashing | Critical | **Done** | `scrypt` (`N=16384`) + `crypto.timingSafeEqual` in `src/lib/security.ts` |
| 09 | Multi-Factor Authentication (MFA/2FA) | Medium | **Done** | RFC 6238 TOTP generator/verifier (`src/lib/security.ts`) + `staff_mfa` table (`db/migrations/002_multipage_bookings_summaries.sql`) |
| 10 | Strict Server-Side RBAC | Critical | **Done** | Centralized `requireRole()` guard in `src/lib/security.ts` |
| 11 | Database Row-Level Security (RLS) | Critical | **Done** | `ENABLE` + `FORCE ROW LEVEL SECURITY` on `patients`, `staff_mfa`, `appointment_slots`, `bookings`, `visit_summaries`, `webhook_events` |
| 12 | JWT / Session Secret Security | Critical | **Needs Prod Env** | HMAC-SHA256 signed tokens with expiry in `src/lib/auth.ts`; set 256-bit `SESSION_SECRET` before production deploy |
| 13 | Server-Side API Keys Only | Critical | **Done** | Zero secret keys in `NEXT_PUBLIC_*`; verified by `scripts/security-check.mjs` |
| 14 | Zero LocalStorage Auth Tokens | High | **Done** | Auth sessions strictly in `HttpOnly; SameSite=Lax` cookies; verified by `scripts/security-check.mjs` |
| 15 | Eliminate Default Credentials | High | **Needs Prod Action** | Replace seeded demo PINs and Postgres password in production env |
| 16 | Strict CORS Policy & HSTS | High | **Done** | Explicit `ALLOWED_ORIGINS` allowlist + production HSTS in `src/middleware.ts` |
| 17 | Webhook HMAC Signature Verification | High | **Done** | Raw-body constant-time `verifyHmacSha256Signature()` in `/api/webhooks/whatsapp` and `/api/webhooks/exotel` |
| 18 | Disable Production Source Maps | Medium | **Done** | `productionBrowserSourceMaps: false` in `next.config.mjs` |
| 19 | Clean Production Logs & Sanitized Errors | Medium | **Done** | `redactForLogs()` & `logSecure()` scrubbing tokens, phones, emails, cookies in `src/lib/security.ts` |
| 20 | Dependency Patching & AI/PII Hardening | High | **Done** | `wrapUntrustedClinicalInput()` prompt delimiter + PII scrubber in `src/lib/security.ts`; run `npm audit` before prod release |
