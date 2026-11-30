import { clearAllDemoSummaries } from "../../../../lib/clinicStore.ts";

export const dynamic = "force-dynamic";

export async function POST(): Promise<Response> {
  const cleared = clearAllDemoSummaries();
  return Response.json({
    ok: true,
    cleared,
    message: `Cleared ${cleared} stored clinical summary record(s).`,
  });
}
