import { z } from "zod";
import {
  createPharmacyOrder,
  listPharmacyOrders,
} from "../../../../lib/clinicStore.ts";

export const dynamic = "force-dynamic";

const createOrderSchema = z.object({
  summary_id: z.string().nullable().optional(),
  patient_name: z.string().trim().min(1, "patient_name is required"),
  detected_language: z.string().trim().optional().default("en"),
  medications: z.array(z.string().trim().min(1)).min(1, "At least one medication is required"),
  instructions: z.string().trim().optional().default(""),
  dispensing_notes: z.string().trim().optional().default(""),
});

export async function GET(): Promise<Response> {
  return Response.json({ ok: true, orders: listPharmacyOrders(100) });
}

export async function POST(req: Request): Promise<Response> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return Response.json({ ok: false, error: "Invalid JSON" }, { status: 400 });
  }
  const parsed = createOrderSchema.safeParse(raw);
  if (!parsed.success) {
    return Response.json(
      { ok: false, error: parsed.error.issues[0]?.message || "Invalid pharmacy order" },
      { status: 400 }
    );
  }
  const order = createPharmacyOrder({
    ...parsed.data,
    summary_id: parsed.data.summary_id ?? null,
  });
  return Response.json({ ok: true, order }, { status: 201 });
}
