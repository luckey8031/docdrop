import {
  getUnifiedSummary,
  listUnifiedSummaries,
  upsertUnifiedSummary,
  type UnifiedClinicalSummary,
} from "../../../../lib/clinicStore.ts";

export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const id = url.searchParams.get("id");
  if (id) {
    const found = getUnifiedSummary(id);
    if (!found) {
      return Response.json(
        { ok: false, error: "Clinical summary not found." },
        { status: 404 }
      );
    }
    return Response.json({ ok: true, summary: found });
  }

  const summaries = listUnifiedSummaries(100);
  return Response.json({ ok: true, summaries });
}

export async function POST(req: Request): Promise<Response> {
  try {
    const body = (await req.json()) as { summary?: UnifiedClinicalSummary };
    if (!body?.summary) {
      return Response.json(
        { ok: false, error: "summary object is required." },
        { status: 400 }
      );
    }
    const saved = upsertUnifiedSummary(body.summary);
    return Response.json({ ok: true, summary: saved }, { status: 201 });
  } catch {
    return Response.json({ ok: false, error: "Invalid JSON" }, { status: 400 });
  }
}
