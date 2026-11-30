import { z } from "zod";
import {
  deletePharmacyOrder,
  patchPharmacyOrder,
} from "../../../../../lib/clinicStore.ts";

export const dynamic = "force-dynamic";

const patchOrderSchema = z.object({
  status: z.enum(["pending", "partial", "dispensed"]).optional(),
  dispensing_notes: z.string().max(1000).optional(),
  instructions: z.string().max(1000).optional(),
});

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
  const parsed = patchOrderSchema.safeParse(raw);
  if (!parsed.success) {
    return Response.json(
      { ok: false, error: parsed.error.issues[0]?.message || "Invalid update" },
      { status: 400 }
    );
  }
  const updated = patchPharmacyOrder(context.params.id, parsed.data);
  if (!updated) {
    return Response.json({ ok: false, error: "Order not found." }, { status: 404 });
  }
  return Response.json({ ok: true, order: updated });
}

export async function DELETE(
  _req: Request,
  context: { params: { id: string } }
): Promise<Response> {
  const ok = deletePharmacyOrder(context.params.id);
  if (!ok) {
    return Response.json({ ok: false, error: "Order not found." }, { status: 404 });
  }
  return Response.json({ ok: true, deletedId: context.params.id });
}
