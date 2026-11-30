import { signPayload, verifySignedPayload } from "./auth.ts";

export interface SignedFileTokenPayload {
  kind: "file_access";
  reportId: string;
  clinicId: string;
  actorRole: string;
  actorId: string;
  exp: number;
}

export function createSignedFileUrl(params: {
  reportId: string;
  clinicId: string;
  actorRole: string;
  actorId: string;
  ttlSeconds?: number;
}): string {
  const payload: SignedFileTokenPayload = {
    kind: "file_access",
    reportId: params.reportId,
    clinicId: params.clinicId,
    actorRole: params.actorRole,
    actorId: params.actorId,
    exp: Date.now() + (params.ttlSeconds ?? 300) * 1000,
  };
  const sig = signPayload(payload);
  return `/api/files/${encodeURIComponent(params.reportId)}?sig=${encodeURIComponent(sig)}`;
}

export function verifySignedFileToken(
  sig: string | null,
  reportId: string
): SignedFileTokenPayload | null {
  const verified = verifySignedPayload<SignedFileTokenPayload>(sig);
  if (!verified || verified.kind !== "file_access" || verified.reportId !== reportId) {
    return null;
  }
  return verified;
}
