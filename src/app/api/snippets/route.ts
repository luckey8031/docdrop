import { z } from "zod";
import {
  createSnippet,
  listSnippets,
  type VoicePortalCategory,
} from "../../../lib/clinicStore.ts";

export const dynamic = "force-dynamic";

const createSnippetSchema = z.object({
  trigger: z.string().trim().min(1, "Trigger phrase is required.").max(80),
  expansion: z.string().trim().min(1, "Expansion text is required.").max(1000),
  category: z
    .enum(["reception", "doctor", "patient", "pharmacy", "general"])
    .default("general"),
});

export async function GET(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const category = url.searchParams.get("category") || undefined;
  return Response.json({ ok: true, snippets: listSnippets(category) });
}

export async function POST(req: Request): Promise<Response> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return Response.json({ ok: false, error: "Invalid JSON" }, { status: 400 });
  }
  const parsed = createSnippetSchema.safeParse(raw);
  if (!parsed.success) {
    return Response.json(
      { ok: false, error: parsed.error.issues[0]?.message || "Invalid snippet" },
      { status: 400 }
    );
  }
  const snippet = createSnippet({
    trigger: parsed.data.trigger,
    expansion: parsed.data.expansion,
    category: parsed.data.category as VoicePortalCategory,
  });
  return Response.json({ ok: true, snippet }, { status: 201 });
}
