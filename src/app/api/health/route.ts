import { getPool } from "../../../lib/db.ts";
import { DEFAULT_WISPR_FLOW_MCP_URL } from "../../../lib/wisprMcp.ts";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  let dbConnected = false;
  try {
    await getPool().query("SELECT 1");
    dbConnected = true;
  } catch {
    dbConnected = false;
  }

  const geminiConfigured = Boolean(process.env.GEMINI_API_KEY?.trim());
  const googleHealthConfigured = Boolean(
    process.env.GOOGLE_HEALTH_ACCESS_TOKEN?.trim()
  );
  const firebaseConfigured = Boolean(
    process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID?.trim()
  );
  const wisprMcpConfigured = Boolean(process.env.WISPR_FLOW_MCP_TOKEN?.trim());
  const wisprMcpUrl =
    process.env.WISPR_FLOW_MCP_URL?.trim() || DEFAULT_WISPR_FLOW_MCP_URL;
  const mode = geminiConfigured ? "gemini" : "local_fallback";

  return Response.json(
    {
      ok: true,
      dbConnected,
      geminiConfigured,
      googleHealthConfigured,
      firebaseConfigured,
      wisprMcpConfigured,
      wisprMcpUrl,
      allLanguagesSupported: true,
      mode,
    },
    { status: 200 }
  );
}
