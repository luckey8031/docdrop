import { z } from "zod";
import { resolveClinicId, withClinicContext } from "../../../lib/db.ts";
import { appendAuditChain } from "../../../lib/engines.ts";
import {
  compileAutomationRule,
  generateNightlyBriefing,
} from "../../../lib/parser.ts";

export const dynamic = "force-dynamic";

const automationBodySchema = z.object({
  clinicId: z.string().optional(),
  action: z.enum(["compile", "command_edit", "briefing"]),
  spokenRule: z.string().optional(),
  ruleId: z.string().uuid("ruleId must be a valid UUID").optional(),
  instruction: z.string().optional(),
});

export async function POST(req: Request): Promise<Response> {
  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return Response.json(
      { ok: false, error: "Invalid JSON request body" },
      { status: 400 }
    );
  }

  const validated = automationBodySchema.safeParse(rawBody);
  if (!validated.success) {
    return Response.json(
      {
        ok: false,
        error:
          validated.error.issues[0]?.message ||
          "Invalid automation request payload",
      },
      { status: 400 }
    );
  }

  let clinicId: string;
  try {
    clinicId = resolveClinicId(validated.data.clinicId);
  } catch {
    return Response.json(
      { ok: false, error: "Invalid clinicId UUID" },
      { status: 400 }
    );
  }

  const { action, spokenRule, ruleId, instruction } = validated.data;

  if (action === "compile" && (!spokenRule || !spokenRule.trim())) {
    return Response.json(
      { ok: false, error: "spokenRule is required for compile action" },
      { status: 400 }
    );
  }

  if (
    action === "command_edit" &&
    (!ruleId || !instruction || !instruction.trim())
  ) {
    return Response.json(
      {
        ok: false,
        error: "ruleId and instruction are required for command_edit action",
      },
      { status: 400 }
    );
  }

  try {
    const outcome = await withClinicContext(clinicId, async (client) => {
      const clinicRes = await client.query(
        `SELECT * FROM clinics WHERE id = $1`,
        [clinicId]
      );
      if (clinicRes.rows.length === 0) {
        return { kind: "not_found" as const, error: "Clinic not found" };
      }
      const clinic = clinicRes.rows[0];

      if (action === "compile") {
        const compiled = await compileAutomationRule(spokenRule!.trim());
        const inserted = await client.query(
          `INSERT INTO automation_rules (clinic_id, spoken_rule, rule_dsl)
           VALUES ($1, $2, $3::jsonb)
           RETURNING *`,
          [
            clinicId,
            compiled.spoken_rule,
            JSON.stringify(compiled.rule_dsl),
          ]
        );
        const rule = inserted.rows[0];

        await appendAuditChain(
          client,
          clinicId,
          "admin",
          "AUTOMATION_RULE_COMPILED",
          String(rule.id),
          {
            cron: compiled.rule_dsl.trigger_cron,
            channels: compiled.rule_dsl.channels,
          }
        );

        return {
          kind: "compile" as const,
          rule,
          compiled,
        };
      }

      if (action === "command_edit") {
        const existingRes = await client.query(
          `SELECT * FROM automation_rules WHERE id = $1 AND clinic_id = $2 FOR UPDATE`,
          [ruleId, clinicId]
        );
        if (existingRes.rows.length === 0) {
          return {
            kind: "not_found" as const,
            error: "Automation rule not found for clinic",
          };
        }
        const existing = existingRes.rows[0];
        const compiled = await compileAutomationRule(
          String(existing.spoken_rule),
          (existing.rule_dsl as Record<string, unknown>) ?? {},
          instruction!.trim()
        );

        const updatedRes = await client.query(
          `UPDATE automation_rules
           SET rule_dsl = $1::jsonb, updated_at = NOW()
           WHERE id = $2 AND clinic_id = $3
           RETURNING *`,
          [JSON.stringify(compiled.rule_dsl), ruleId, clinicId]
        );
        const rule = updatedRes.rows[0];

        await appendAuditChain(
          client,
          clinicId,
          "admin",
          "AUTOMATION_RULE_EDITED",
          String(rule.id),
          {
            instruction: instruction!.trim(),
            cron: compiled.rule_dsl.trigger_cron,
          }
        );

        return {
          kind: "command_edit" as const,
          rule,
          compiled,
        };
      }

      // action === "briefing"
      const visitAggRes = await client.query(
        `SELECT
           COUNT(*)::int AS total_visits,
           COUNT(*) FILTER (WHERE status = 'completed')::int AS completed_visits,
           COUNT(*) FILTER (WHERE triage_priority = 'red_flag')::int AS red_flags
         FROM encounters
         WHERE clinic_id = $1`,
        [clinicId]
      );
      const orderAggRes = await client.query(
        `SELECT
           COUNT(*) FILTER (WHERE lab_status <> 'completed')::int AS pending_labs,
           COUNT(*) FILTER (WHERE pharmacy_status <> 'dispensed')::int AS unpaid_bills,
           COALESCE(SUM(grand_total), 0) AS total_revenue
         FROM orders_and_bills
         WHERE clinic_id = $1`,
        [clinicId]
      );
      const lowStockRes = await client.query(
        `SELECT brand_name
         FROM pharmacy_inventory
         WHERE clinic_id = $1 AND current_stock <= reorder_threshold
         ORDER BY brand_name ASC`,
        [clinicId]
      );

      const vAgg = visitAggRes.rows[0] ?? {};
      const oAgg = orderAggRes.rows[0] ?? {};
      const lowStockItems = lowStockRes.rows.map((r) => String(r.brand_name));

      const metrics = {
        totalVisits: Number(vAgg.total_visits ?? 0),
        completedVisits: Number(vAgg.completed_visits ?? 0),
        pendingLabs: Number(oAgg.pending_labs ?? 0),
        unpaidBills: Number(oAgg.unpaid_bills ?? 0),
        lowStockItems,
        redFlags: Number(vAgg.red_flags ?? 0),
        totalRevenue: Math.round(Number(oAgg.total_revenue ?? 0) * 100) / 100,
      };

      const briefing = await generateNightlyBriefing({
        clinicName: String(clinic.name || "Clinic Voice OS"),
        ...metrics,
      });

      await appendAuditChain(
        client,
        clinicId,
        "admin",
        "NIGHTLY_BRIEFING_GENERATED",
        clinicId,
        metrics
      );

      return {
        kind: "briefing" as const,
        briefing,
        metrics,
      };
    });

    if (outcome.kind === "not_found") {
      return Response.json(
        { ok: false, error: outcome.error },
        { status: 404 }
      );
    }

    if (outcome.kind === "briefing") {
      return Response.json(
        {
          ok: true,
          script: outcome.briefing.script,
          highlights: outcome.briefing.highlights,
          metrics: outcome.metrics,
          ttsModel: outcome.briefing.ttsModel,
          mode: outcome.briefing.mode,
          ...(outcome.briefing.keyNotice
            ? { keyNotice: outcome.briefing.keyNotice }
            : {}),
        },
        { status: 200 }
      );
    }

    return Response.json(
      {
        ok: true,
        rule: outcome.rule,
        compiled: outcome.compiled,
        mode: outcome.compiled.mode,
        ...(outcome.compiled.keyNotice
          ? { keyNotice: outcome.compiled.keyNotice }
          : {}),
      },
      { status: 200 }
    );
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to run automation action";
    return Response.json({ ok: false, error: message }, { status: 500 });
  }
}
