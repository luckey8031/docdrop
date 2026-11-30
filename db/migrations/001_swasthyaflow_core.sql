-- SwasthyaFlow / DocDrop — Migration 001: Identity, Scoped Sessions, Intake Turns, Reports, Callbacks & Transactional Pharmacy Ledger
-- Forward-safe and idempotent on existing PostgreSQL 16 volumes.

CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ DEFAULT NOW()
);

-- 1. Staff Memberships (Multi-tenant clinic roles)
CREATE TABLE IF NOT EXISTS staff_memberships (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id),
  email TEXT NOT NULL,
  full_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('receptionist', 'nurse', 'doctor', 'pharmacist', 'admin')),
  pin_code TEXT NOT NULL DEFAULT '1234',
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (clinic_id, email)
);

CREATE INDEX IF NOT EXISTS idx_staff_memberships_clinic_role
  ON staff_memberships (clinic_id, role);

-- 2. Verified Encounter-Scoped Patient Sessions (One-time / short-lived tokens)
CREATE TABLE IF NOT EXISTS patient_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash TEXT UNIQUE NOT NULL,
  token_preview TEXT NOT NULL,
  clinic_id UUID NOT NULL REFERENCES clinics(id),
  patient_id UUID NOT NULL REFERENCES patients(id),
  encounter_id UUID NOT NULL REFERENCES encounters(id),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_patient_sessions_encounter
  ON patient_sessions (clinic_id, encounter_id);

-- 3. Explicit Granular Patient Consents (WhatsApp, Call, Intake, Audio, Pharmacy Handoff)
CREATE TABLE IF NOT EXISTS patient_consents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id),
  patient_id UUID NOT NULL REFERENCES patients(id),
  encounter_id UUID REFERENCES encounters(id),
  consent_type TEXT NOT NULL CHECK (consent_type IN (
    'whatsapp_opt_in',
    'call_permission',
    'intake_collection',
    'audio_retention',
    'pharmacy_handoff'
  )),
  granted BOOLEAN NOT NULL,
  purpose TEXT NOT NULL,
  language VARCHAR(32) DEFAULT 'en-IN',
  notice_version TEXT NOT NULL DEFAULT 'v1.0',
  recorded_at TIMESTAMPTZ DEFAULT NOW(),
  withdrawn_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_patient_consents_lookup
  ON patient_consents (clinic_id, patient_id, consent_type, recorded_at DESC);

-- 4. Versioned Correctable Intake Turns (Provenance-tracked patient statements)
CREATE TABLE IF NOT EXISTS intake_turns (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id),
  encounter_id UUID NOT NULL REFERENCES encounters(id),
  turn_number INT NOT NULL,
  question_key TEXT NOT NULL,
  question_text TEXT NOT NULL,
  raw_text TEXT NOT NULL,
  transcript_lang VARCHAR(32) DEFAULT 'en-IN',
  response_lang VARCHAR(32) DEFAULT 'en-IN',
  engine_status TEXT NOT NULL DEFAULT 'manual_text' CHECK (engine_status IN (
    'manual_text',
    'local_wispr',
    'synthetic_fixture',
    'unavailable_fallback',
    'failed'
  )),
  extracted_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  supersedes_turn_id UUID REFERENCES intake_turns(id),
  corrected_by_role TEXT DEFAULT 'patient',
  urgent_flag BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_intake_turns_encounter
  ON intake_turns (clinic_id, encounter_id, turn_number ASC, created_at ASC);

-- 5. Earlier Patient Reports (Private storage metadata + background OCR/extraction)
CREATE TABLE IF NOT EXISTS patient_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id),
  patient_id UUID NOT NULL REFERENCES patients(id),
  encounter_id UUID NOT NULL REFERENCES encounters(id),
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  byte_size INT NOT NULL,
  storage_path TEXT NOT NULL,
  ocr_status TEXT NOT NULL DEFAULT 'pending' CHECK (ocr_status IN (
    'pending',
    'processed',
    'needs_review',
    'failed'
  )),
  extracted_results_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  ocr_notes TEXT,
  clinician_verified BOOLEAN NOT NULL DEFAULT FALSE,
  uploaded_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_patient_reports_encounter
  ON patient_reports (clinic_id, encounter_id, uploaded_at DESC);

-- 6. Real Callback & WhatsApp Outbound Lifecycle Jobs (Replaces fake auto-confirm simulator)
CREATE TABLE IF NOT EXISTS callback_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id),
  encounter_id UUID NOT NULL REFERENCES encounters(id),
  patient_id UUID NOT NULL REFERENCES patients(id),
  channel TEXT NOT NULL CHECK (channel IN ('phone_call', 'whatsapp')),
  scheduled_for TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN (
    'scheduled',
    'dialing',
    'answered',
    'consented',
    'in_progress',
    'completed',
    'partial',
    'declined',
    'failed',
    'handed_off',
    'cancelled'
  )),
  attempts INT NOT NULL DEFAULT 0,
  assigned_staff_role TEXT DEFAULT 'receptionist',
  notes TEXT DEFAULT '',
  provider_ref TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_callback_jobs_clinic_status
  ON callback_jobs (clinic_id, status, scheduled_for ASC);

-- 7. Extend pharmacy_inventory with strength, form, unit, and pack conversion
ALTER TABLE pharmacy_inventory ADD COLUMN IF NOT EXISTS strength TEXT DEFAULT '';
ALTER TABLE pharmacy_inventory ADD COLUMN IF NOT EXISTS form TEXT DEFAULT 'Tablet';
ALTER TABLE pharmacy_inventory ADD COLUMN IF NOT EXISTS unit TEXT DEFAULT 'tablet';
ALTER TABLE pharmacy_inventory ADD COLUMN IF NOT EXISTS pack_size INT DEFAULT 1;

-- 8. Signed Prescription Versions & Explicit Quantified Order Lines
CREATE TABLE IF NOT EXISTS rx_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id),
  encounter_id UUID NOT NULL REFERENCES encounters(id),
  order_id UUID REFERENCES orders_and_bills(id),
  version_number INT NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'signed' CHECK (status IN ('signed', 'superseded')),
  signed_by TEXT NOT NULL DEFAULT 'doctor',
  amendment_reason TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (clinic_id, encounter_id, version_number)
);

CREATE TABLE IF NOT EXISTS rx_order_lines (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id),
  rx_version_id UUID NOT NULL REFERENCES rx_versions(id) ON DELETE CASCADE,
  order_id UUID REFERENCES orders_and_bills(id),
  inventory_item_id UUID REFERENCES pharmacy_inventory(id),
  brand_name TEXT NOT NULL,
  generic_salt TEXT NOT NULL DEFAULT '',
  strength TEXT NOT NULL DEFAULT '',
  form TEXT NOT NULL DEFAULT 'Tablet',
  unit TEXT NOT NULL DEFAULT 'tablet',
  directions TEXT NOT NULL DEFAULT '',
  quantity_prescribed INT NOT NULL CHECK (quantity_prescribed > 0),
  quantity_dispensed INT NOT NULL DEFAULT 0 CHECK (quantity_dispensed >= 0),
  unit_price NUMERIC(10,2),
  price_resolved BOOLEAN NOT NULL DEFAULT FALSE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'partial', 'dispensed', 'unavailable')),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_rx_order_lines_clinic_status
  ON rx_order_lines (clinic_id, status, created_at DESC);

-- 9. Pharmacy Stock Batches (Expiry-aware) & Transactional Stock Movements Ledger
CREATE TABLE IF NOT EXISTS stock_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id),
  inventory_item_id UUID NOT NULL REFERENCES pharmacy_inventory(id),
  batch_number TEXT NOT NULL,
  expiry_date DATE NOT NULL,
  quantity_on_hand INT NOT NULL CHECK (quantity_on_hand >= 0),
  quarantined BOOLEAN NOT NULL DEFAULT FALSE,
  received_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (clinic_id, inventory_item_id, batch_number)
);

CREATE INDEX IF NOT EXISTS idx_stock_batches_fefo
  ON stock_batches (clinic_id, inventory_item_id, quarantined, expiry_date ASC);

CREATE TABLE IF NOT EXISTS stock_movements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id),
  inventory_item_id UUID NOT NULL REFERENCES pharmacy_inventory(id),
  batch_id UUID REFERENCES stock_batches(id),
  rx_order_line_id UUID REFERENCES rx_order_lines(id),
  idempotency_key TEXT UNIQUE,
  movement_type TEXT NOT NULL CHECK (movement_type IN (
    'opening_backfill',
    'receive',
    'dispense',
    'adjustment',
    'reversal'
  )),
  quantity_delta INT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  actor_role TEXT NOT NULL DEFAULT 'pharmacist',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_stock_movements_item
  ON stock_movements (clinic_id, inventory_item_id, created_at DESC);

-- 10. Idempotent Opening Balance Backfill for existing pharmacy_inventory items
INSERT INTO stock_batches (clinic_id, inventory_item_id, batch_number, expiry_date, quantity_on_hand, quarantined)
SELECT
  pi.clinic_id,
  pi.id,
  'OPENING-2027',
  DATE '2027-12-31',
  GREATEST(pi.current_stock, 0),
  FALSE
FROM pharmacy_inventory pi
WHERE NOT EXISTS (
  SELECT 1 FROM stock_batches sb
  WHERE sb.clinic_id = pi.clinic_id AND sb.inventory_item_id = pi.id
);

INSERT INTO stock_movements (
  clinic_id, inventory_item_id, batch_id, idempotency_key,
  movement_type, quantity_delta, reason, actor_role
)
SELECT
  sb.clinic_id,
  sb.inventory_item_id,
  sb.id,
  'opening-backfill-' || sb.inventory_item_id::text,
  'opening_backfill',
  sb.quantity_on_hand,
  'Opening balance backfilled from pharmacy_inventory',
  'system'
FROM stock_batches sb
WHERE sb.batch_number = 'OPENING-2027'
ON CONFLICT (idempotency_key) DO NOTHING;

-- 11. Seed default staff memberships for both seeded clinics (idempotent)
INSERT INTO staff_memberships (clinic_id, email, full_name, role, pin_code)
VALUES
  ('11111111-1111-4111-8111-111111111111', 'reception@careclinic.in', 'Ananya Rao (Front Desk)', 'receptionist', '1111'),
  ('11111111-1111-4111-8111-111111111111', 'doctor@careclinic.in', 'Dr. Vikram Menon (MD)', 'doctor', '2222'),
  ('11111111-1111-4111-8111-111111111111', 'pharmacy@careclinic.in', 'Suresh Nair (Chief Pharmacist)', 'pharmacist', '3333'),
  ('11111111-1111-4111-8111-111111111111', 'admin@careclinic.in', 'Clinic Admin', 'admin', '4444'),
  ('22222222-2222-4222-8222-222222222222', 'reception@citypeds.in', 'Kavya Shetty (Front Desk)', 'receptionist', '1111'),
  ('22222222-2222-4222-8222-222222222222', 'doctor@citypeds.in', 'Dr. Meenakshi Iyer (Pediatrics)', 'doctor', '2222'),
  ('22222222-2222-4222-8222-222222222222', 'pharmacy@citypeds.in', 'Rohan Kulkarni (Pharmacist)', 'pharmacist', '3333')
ON CONFLICT (clinic_id, email) DO NOTHING;

-- 12. Ensure clinic_app role has full access to all new tables & sequences
GRANT USAGE ON SCHEMA public TO clinic_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO clinic_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO clinic_app;

INSERT INTO schema_migrations (version)
VALUES ('001_swasthyaflow_core')
ON CONFLICT (version) DO NOTHING;
