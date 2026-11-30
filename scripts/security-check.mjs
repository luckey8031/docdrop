/**
 * Automated 20-Point Pre-Deploy Security Verification Script (Phase 8).
 * Validates static config invariants + live HTTP security controls when BASE_URL is set.
 */

import fs from "node:fs";
import path from "node:path";

let failed = 0;
function check(name, pass, detail = "") {
  console.log(`[${pass ? "PASS" : "FAIL"}] ${name}${detail ? ` — ${detail}` : ""}`);
  if (!pass) failed++;
}

// 1. Source maps disabled in next.config.mjs (#18)
const nextCfg = fs.readFileSync(path.resolve("next.config.mjs"), "utf8");
check("#18 Production source maps disabled", nextCfg.includes("productionBrowserSourceMaps: false"));

// 2. Zero secret keys in NEXT_PUBLIC_ (#13)
const srcFiles = [];
function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (/\.(ts|tsx|js|mjs)$/.test(entry.name)) srcFiles.push(full);
  }
}
walk(path.resolve("src"));

let exposedSecrets = 0;
let localStorageAuth = 0;
for (const f of srcFiles) {
  const txt = fs.readFileSync(f, "utf8");
  if (/NEXT_PUBLIC_.*(?:SECRET|API_KEY|TOKEN|PASSWORD)/i.test(txt)) exposedSecrets++;
  if (/localStorage\.(?:setItem|getItem)\([^)]*(?:token|jwt|session|auth)/i.test(txt)) {
    localStorageAuth++;
  }
}
check("#13 Zero secret keys in NEXT_PUBLIC_ client prefixes", exposedSecrets === 0);
check("#14 Zero auth tokens in localStorage", localStorageAuth === 0);

// 3. Middleware security headers & CSRF present (#02, #03, #16)
const mw = fs.readFileSync(path.resolve("src/middleware.ts"), "utf8");
check("#02 Global CSP + security headers middleware", mw.includes("Content-Security-Policy") && mw.includes("X-Frame-Options"));
check("#03 CSRF Origin validation in middleware", mw.includes("CSRF check failed"));
check("#16 Strict ALLOWED_ORIGINS CORS allowlist", mw.includes("ALLOWED_ORIGINS"));

// 4. Live HTTP checks if BASE_URL provided
const baseUrl = process.env.BASE_URL;
if (baseUrl) {
  const homeRes = await fetch(baseUrl);
  check("#02 Live CSP header returned", Boolean(homeRes.headers.get("content-security-policy")));
  check("#02 Live X-Content-Type-Options: nosniff", homeRes.headers.get("x-content-type-options") === "nosniff");

  const unauthPatient = await fetch(`${baseUrl}/api/patient/session`);
  check("#06 Unauthenticated /api/patient/session returns 401", unauthPatient.status === 401);

  const badWebhook = await fetch(`${baseUrl}/api/webhooks/whatsapp`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-hub-signature-256": "sha256=invalid" },
    body: JSON.stringify({ entry: [] }),
  });
  check("#17 Invalid WhatsApp webhook HMAC rejected with 401", badWebhook.status === 401);

  const csrfRes = await fetch(`${baseUrl}/api/reception`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "https://evil.example.com" },
    body: JSON.stringify({ utterance: "test" }),
  });
  check("#03 Cross-origin CSRF POST rejected with 403", csrfRes.status === 403);
}

console.log(`\nSecurity check finished with ${failed} failure(s).`);
if (failed > 0) process.exit(1);
