import { deleteNotetakerNote } from "../../../../../lib/clinicStore.ts";

export const dynamic = "force-dynamic";

export async function DELETE(
  _req: Request,
  context: { params: { id: string } }
): Promise<Response> {
  const ok = deleteNotetakerNote(context.params.id);
  if (!ok) {
    return Response.json({ ok: false, error: "Note not found." }, { status: 404 });
  }
  return Response.json({ ok: true, deletedId: context.params.id });
}
