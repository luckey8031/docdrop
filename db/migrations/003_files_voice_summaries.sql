-- SwasthyaFlow / DocDrop — Migration 003:
-- Secure file viewer metadata, grounded AI clinical context summaries (intake_summaries),
-- and strict FORCE ROW LEVEL SECURITY on all new tables.

-- 1. Extend patient_reports for pharmacy relevance, thumbnail & detected MIME
ALTER TABLE patient_reports
  ADD COLUMN IF NOT EXISTS pharmacy_relevant BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE patient_reports
  ADD COLUMN IF NOT EXISTS thumbnail_path TEXT;

ALTER TABLE patient_reports
  ADD COLUMN IF NOT EXISTS detected_mime TEXT;

-- 2. Grounded Clinical-Context Summaries (WP5)
CREATE TABLE IF NOT EXISTS intake_summaries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id),
  encounter_id UUID NOT NULL REFERENCES encounters(id),
  version_number INT NOT NULL DEFAULT 1,
  source_turn_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  structured_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  health_status_line TEXT NOT NULL DEFAULT '',
  status_level TEXT NOT NULL DEFAULT 'Routine'
    CHECK (status_level IN ('Routine', 'Needs attention', 'Urgent')),
  model_name TEXT NOT NULL DEFAULT 'deterministic-fallback',
  prompt_version TEXT NOT NULL DEFAULT 'v1.0',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (clinic_id, encounter_id, version_number)
);

CREATE INDEX IF NOT EXISTS idx_intake_summaries_encounter
  ON intake_summaries (clinic_id, encounter_id, version_number DESC);

-- 3. Enable & Force Row-Level Security on intake_summaries
ALTER TABLE intake_summaries ENABLE ROW LEVEL SECURITY;
ALTER TABLE intake_summaries FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_intake_summaries ON intake_summaries;
CREATE POLICY tenant_isolation_intake_summaries ON intake_summaries
  FOR ALL
  USING (
    clinic_id = (SELECT NULLIF(current_setting('app.current_clinic_id', true), '')::uuid)
  )
  WITH CHECK (
    clinic_id = (SELECT NULLIF(current_setting('app.current_clinic_id', true), '')::uuid)
  );

-- 4. Grant clinic_app access
GRANT USAGE ON SCHEMA public TO clinic_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO clinic_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO clinic_app;

INSERT INTO schema_migrations (version)
VALUES ('003_files_voice_summaries')
ON CONFLICT (version) DO NOTHING;
