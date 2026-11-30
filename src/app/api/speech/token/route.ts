import { generateWisprClientToken } from "../../../../lib/engines/wisprHosted.ts";
import { checkRateLimit } from "../../../../lib/security.ts";

export const dynamic = "force-dynamic";

/**
 * POST /api/speech/token
 * Issues a short-lived Wispr Flow client JWT for direct browser WebSocket streaming
 * (`wss://platform-api.wisprflow.ai/api/v1/dash/client_ws`) so the permanent
 * `WISPR_API_KEY` remains strictly on the backend.
 */
export async function POST(req: Request): Promise<Response> {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  const rl = checkRateLimit(`speech-token:${ip}`, 30, 60_000);
  if (!rl.allowed) {
    return Response.json(
      { ok: false, error: "Too many voice token requests. Please wait." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } }
    );
  }

  let body: { clientId?: string; userName?: string } = {};
  try {
    body = (await req.json()) as { clientId?: string; userName?: string };
  } catch {
    // empty body is fine
  }

  const tokenResult = await generateWisprClientToken({
    clientId: body.clientId,
    durationSecs: 600,
    userName: body.userName,
  });

  if (!tokenResult.ok) {
    return Response.json(
      {
        ok: false,
        missingKey: Boolean(tokenResult.missingKey),
        error: tokenResult.message,
        dictionaryContext: tokenResult.dictionaryContext,
      },
      { status: tokenResult.missingKey ? 503 : 502 }
    );
  }

  return Response.json({
    ok: true,
    accessToken: tokenResult.accessToken,
    expiresIn: tokenResult.expiresIn,
    wsUrl: tokenResult.wsUrl,
    dictionaryContext: tokenResult.dictionaryContext,
  });
}
