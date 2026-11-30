import { z } from "zod";
import {
  deleteUnifiedSummary,
  getUnifiedSummary,
  patchUnifiedSummary,
} from "../../../../../lib/clinicStore.ts";

export const dynamic = "force-dynamic";

const patchSchema = z.object({
  status: z.enum(["pending", "reviewed"]).optional(),
  booking_id: z.string().nullable().optional(),
});

export async function GET(
  _req: Request,
  context: { params: { id: string } }
): Promise<Response> {
  const found = getUnifiedSummary(context.params.id);
  if (!found) {
    return Response.json(
      { ok: false, error: "Clinical summary not found." },
      { status: 404 }
    );
  }
  return Response.json({ ok: true, summary: found });
}

export async function PATCH(
  req: Request,
  context: { params: { id: string } }
): Promise<Response> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return Response.json({ ok: false, error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = patchSchema.safeParse(raw);
  if (!parsed.success) {
    return Response.json(
      { ok: false, error: parsed.error.issues[0]?.message || "Invalid patch payload" },
      { status: 400 }
    );
  }

  const updated = patchUnifiedSummary(context.params.id, parsed.data);
  if (!updated) {
    return Response.json(
      { ok: false, error: "Clinical summary not found." },
      { status: 404 }
    );
  }
  return Response.json({ ok: true, summary: updated });
}

export async function DELETE(
  _req: Request,
  context: { params: { id: string } }
): Promise<Response> {
  const deleted = deleteUnifiedSummary(context.params.id);
  if (!deleted) {
    return Response.json(
      { ok: false, error: "Clinical summary not found." },
      { status: 404 }
    );
  }
  return Response.json({ ok: true, deletedId: context.params.id });
}
