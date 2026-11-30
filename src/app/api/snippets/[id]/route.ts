import { z } from "zod";
import { deleteSnippet, updateSnippet } from "../../../../lib/clinicStore.ts";

export const dynamic = "force-dynamic";

const putSnippetSchema = z.object({
  trigger: z.string().trim().min(1).max(80).optional(),
  expansion: z.string().trim().min(1).max(1000).optional(),
  category: z
    .enum(["reception", "doctor", "patient", "pharmacy", "general"])
    .optional(),
});

export async function PUT(
  req: Request,
  context: { params: { id: string } }
): Promise<Response> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return Response.json({ ok: false, error: "Invalid JSON" }, { status: 400 });
  }
  const parsed = putSnippetSchema.safeParse(raw);
  if (!parsed.success) {
    return Response.json(
      { ok: false, error: parsed.error.issues[0]?.message || "Invalid update" },
      { status: 400 }
    );
  }
  const updated = updateSnippet(context.params.id, parsed.data);
  if (!updated) {
    return Response.json({ ok: false, error: "Snippet not found." }, { status: 404 });
  }
  return Response.json({ ok: true, snippet: updated });
}

export async function DELETE(
  _req: Request,
  context: { params: { id: string } }
): Promise<Response> {
  const ok = deleteSnippet(context.params.id);
  if (!ok) {
    return Response.json({ ok: false, error: "Snippet not found." }, { status: 404 });
  }
  return Response.json({ ok: true, deletedId: context.params.id });
}
