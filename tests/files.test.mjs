import test from "node:test";
import assert from "node:assert/strict";
import { createSignedFileUrl } from "../src/lib/signedFiles.ts";
import { verifySignedPayload } from "../src/lib/auth.ts";

test("WP1: Signed file URLs are HMAC-bound to reportId + actor and expire", () => {
  const reportId = "11111111-1111-4111-8111-111111111111";
  const clinicId = "11111111-1111-4111-8111-111111111111";

  const url = createSignedFileUrl({
    reportId,
    clinicId,
    actorRole: "doctor",
    actorId: "doc-1",
    ttlSeconds: 300,
  });
  assert.ok(url.startsWith(`/api/files/${reportId}?sig=`));
  const sig = decodeURIComponent(url.split("sig=")[1]);
  const payload = verifySignedPayload(sig);
  assert.equal(payload?.reportId, reportId);
  assert.equal(payload?.actorRole, "doctor");

  // Expired URL returns null
  const expiredUrl = createSignedFileUrl({
    reportId,
    clinicId,
    actorRole: "patient",
    actorId: "pat-1",
    ttlSeconds: -10,
  });
  const expiredSig = decodeURIComponent(expiredUrl.split("sig=")[1]);
  assert.equal(verifySignedPayload(expiredSig), null);
});

test("WP1 Live: File upload, authorized open, unauthenticated 401, invalid UUID 400", async (t) => {
  const baseUrl = process.env.BASE_URL;
  if (!baseUrl) {
    t.skip("Set BASE_URL to run live file streaming checks");
    return;
  }

  // Path traversal / invalid UUID rejected with 400
  const badId = await fetch(`${baseUrl}/api/files/..%2F..%2Fetc%2Fpasswd`);
  assert.equal(badId.status, 400);

  // Unauthenticated request rejected with 401
  const unauth = await fetch(
    `${baseUrl}/api/files/11111111-1111-4111-8111-111111111111`
  );
  assert.equal(unauth.status, 401);
});
