import { z } from "zod";
import { resolveClinicId, withClinicContext } from "../../../lib/db.ts";
import { appendAuditChain } from "../../../lib/engines.ts";
import {
  normalizeWisprInput,
  parseEhrSearchQuery,
} from "../../../lib/parser.ts";

export const dynamic = "force-dynamic";

const searchBodySchema = z.object({
  clinicId: z.string().optional(),
  query: z.string().trim().min(1, "query is required"),
});

function buildSearchTerms(
  rawQuery: string,
  parsed: Awaited<ReturnType<typeof parseEhrSearchQuery>>
): string[] {
  const seen = new Set<string>();
  const terms: string[] = [];

  const addTerm = (val?: string) => {
    if (!val) return;
    const cleaned = val.normalize("NFC").trim();
    const key = cleaned.toLowerCase();
    if (cleaned.length > 0 && !seen.has(key)) {
      seen.add(key);
      terms.push(cleaned);
    }
  };

  addTerm(parsed.patientName);
  addTerm(parsed.phone);
  addTerm(parsed.topic);
  for (const kw of parsed.keywords ?? []) {
    addTerm(kw);
  }
  addTerm(normalizeWisprInput(rawQuery));

  return terms;
}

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

  const validated = searchBodySchema.safeParse(rawBody);
  if (!validated.success) {
    return Response.json(
      {
        ok: false,
        error:
          validated.error.issues[0]?.message ||
          "Invalid search request payload",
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

  const rawQuery = validated.data.query;
  const parsed = await parseEhrSearchQuery(rawQuery);
  const terms = buildSearchTerms(rawQuery, parsed);
  const normalizedFull = normalizeWisprInput(rawQuery).toLowerCase();

  try {
    const result = await withClinicContext(clinicId, async (client) => {
      const clinicRes = await client.query(
        `SELECT id FROM clinics WHERE id = $1`,
        [clinicId]
      );
      if (clinicRes.rows.length === 0) {
        return null;
      }

      let matchedPatients: Array<Record<string, unknown>> = [];

      if (terms.length > 0) {
        const patterns = terms.map((t) => `%${t}%`);
        const conditions = patterns
          .map(
            (_, idx) => `
              (
                p.full_name ILIKE $${idx + 2}
                OR p.phone ILIKE $${idx + 2}
                OR COALESCE(p.abha_id, '') ILIKE $${idx + 2}
                OR p.allergies::text ILIKE $${idx + 2}
                OR p.chronic_conditions::text ILIKE $${idx + 2}
                OR p.regular_meds::text ILIKE $${idx + 2}
                OR COALESCE(p.vaccination_notes, '') ILIKE $${idx + 2}
                OR COALESCE(e.chief_complaint, '') ILIKE $${idx + 2}
                OR COALESCE(e.clinical_notes, '') ILIKE $${idx + 2}
                OR COALESCE(e.intake_json::text, '') ILIKE $${idx + 2}
                OR COALESCE(e.vitals_json::text, '') ILIKE $${idx + 2}
                OR COALESCE(e.prescription_json::text, '') ILIKE $${idx + 2}
                OR COALESCE(e.lab_tests_json::text, '') ILIKE $${idx + 2}
              )
            `
          )
          .join(" OR ");

        const rowsRes = await client.query(
          `SELECT
             p.id AS patient_id,
             p.clinic_id,
             p.abha_id,
             p.phone,
             p.full_name,
             p.age,
             p.gender,
             p.weight_kg,
             p.preferred_lang,
             p.allergies,
             p.chronic_conditions,
             p.regular_meds,
             p.vaccination_notes,
             e.id AS encounter_id,
             e.department,
             e.token_number,
             e.channel,
             e.triage_priority,
             e.triage_reasons,
             e.status,
             e.chief_complaint,
             e.intake_json,
             e.intake_confirmed,
             e.vitals_json,
             e.clinical_notes,
             e.prescription_json,
             e.lab_tests_json,
             e.pill_guide_script,
             e.created_at,
             e.finalized_at
           FROM patients p
           LEFT JOIN encounters e
             ON e.patient_id = p.id AND e.clinic_id = p.clinic_id
           WHERE p.clinic_id = $1 AND (${conditions})
           ORDER BY e.created_at DESC NULLS LAST`,
          [clinicId, ...patterns]
        );

        const byPatient = new Map<
          string,
          {
            patient: Record<string, unknown>;
            encounters: Array<Record<string, unknown>>;
            seenEncounterIds: Set<string>;
            corpus: string;
          }
        >();

        for (const r of rowsRes.rows) {
          const pid = String(r.patient_id);
          let entry = byPatient.get(pid);
          if (!entry) {
            entry = {
              patient: {
                id: pid,
                clinic_id: r.clinic_id,
                abha_id: r.abha_id,
                phone: r.phone,
                full_name: r.full_name,
                age: Number(r.age ?? 0),
                gender: r.gender,
                weight_kg:
                  r.weight_kg !== null && r.weight_kg !== undefined
                    ? Number(r.weight_kg)
                    : null,
                preferred_lang: r.preferred_lang,
                allergies: r.allergies ?? [],
                chronic_conditions: r.chronic_conditions ?? [],
                regular_meds: r.regular_meds ?? [],
                vaccination_notes: r.vaccination_notes ?? null,
              },
              encounters: [],
              seenEncounterIds: new Set<string>(),
              corpus: [
                r.full_name,
                r.phone,
                r.abha_id,
                JSON.stringify(r.allergies ?? []),
                JSON.stringify(r.chronic_conditions ?? []),
                JSON.stringify(r.regular_meds ?? []),
                r.vaccination_notes,
              ]
                .filter(Boolean)
                .join(" ")
                .normalize("NFC")
                .toLowerCase(),
            };
            byPatient.set(pid, entry);
          }

          if (r.encounter_id && !entry.seenEncounterIds.has(String(r.encounter_id))) {
            entry.seenEncounterIds.add(String(r.encounter_id));
            const enc = {
              id: r.encounter_id,
              department: r.department,
              token_number: Number(r.token_number ?? 0),
              channel: r.channel,
              triage_priority: r.triage_priority,
              triage_reasons: r.triage_reasons ?? [],
              status: r.status,
              chief_complaint: r.chief_complaint,
              intake_json: r.intake_json ?? {},
              intake_confirmed: Boolean(r.intake_confirmed),
              vitals_json: r.vitals_json ?? {},
              clinical_notes: r.clinical_notes ?? "",
              prescription_json: r.prescription_json ?? [],
              lab_tests_json: r.lab_tests_json ?? [],
              pill_guide_script: r.pill_guide_script ?? null,
              created_at: r.created_at,
              finalized_at: r.finalized_at,
            };
            entry.encounters.push(enc);
            entry.corpus +=
              " " +
              [
                r.chief_complaint,
                r.clinical_notes,
                JSON.stringify(r.intake_json ?? {}),
                JSON.stringify(r.vitals_json ?? {}),
                JSON.stringify(r.prescription_json ?? {}),
                JSON.stringify(r.lab_tests_json ?? {}),
              ]
                .filter(Boolean)
                .join(" ")
                .normalize("NFC")
                .toLowerCase();
          }
        }

        const scored = Array.from(byPatient.values()).map((entry) => {
          let score = 0;
          const nameLower = String(entry.patient.full_name ?? "")
            .normalize("NFC")
            .toLowerCase();
          const phoneStr = String(entry.patient.phone ?? "");

          const matchesName =
            Boolean(parsed.patientName) &&
            nameLower.includes(parsed.patientName!.normalize("NFC").toLowerCase());
          const matchesPhone =
            Boolean(parsed.phone) && phoneStr.includes(parsed.phone!);

          if (matchesName) score += 20;
          if (matchesPhone) score += 20;
          if (normalizedFull && entry.corpus.includes(normalizedFull)) {
            score += 12;
          }
          for (const kw of parsed.keywords ?? []) {
            if (entry.corpus.includes(kw.normalize("NFC").toLowerCase())) {
              score += 3;
            }
          }

          return {
            ...entry.patient,
            encounters: entry.encounters.slice(0, parsed.limit),
            totalEncounters: entry.encounters.length,
            _score: score,
            _matchesIdentity: matchesName || matchesPhone,
          };
        });

        const hasIdentityMatches = scored.some((s) => s._matchesIdentity);
        const filtered = hasIdentityMatches
          ? scored.filter((s) => s._matchesIdentity)
          : scored;

        filtered.sort((a, b) => b._score - a._score);
        matchedPatients = filtered.map(
          ({ _score: _s, _matchesIdentity: _m, ...rest }) => rest
        );
      }

      await appendAuditChain(
        client,
        clinicId,
        "doctor",
        "EHR_SEARCHED",
        clinicId,
        {
          query: rawQuery,
          resultCount: matchedPatients.length,
          topic: parsed.topic ?? null,
        }
      );

      return matchedPatients;
    });

    if (result === null) {
      return Response.json(
        { ok: false, error: "Clinic not found" },
        { status: 404 }
      );
    }

    return Response.json(
      {
        ok: true,
        parsed,
        results: result,
        patients: result,
        mode: parsed.mode,
        ...(parsed.keyNotice ? { keyNotice: parsed.keyNotice } : {}),
      },
      { status: 200 }
    );
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to search EHR";
    return Response.json({ ok: false, error: message }, { status: 500 });
  }
}
