import { listNotetakerNotes } from "../../../../lib/clinicStore.ts";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  return Response.json({ ok: true, notes: listNotetakerNotes(100) });
}
