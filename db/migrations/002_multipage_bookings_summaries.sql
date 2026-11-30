-- SwasthyaFlow / DocDrop — Migration 002:
-- Intake modes, pre-booking slots & bookings, immutable visit summaries,
-- idempotent webhook events, staff MFA, and full RLS on all new tables.

-- 1. Extend encounters with intake_mode and slot_time
ALTER TABLE encounters
  ADD COLUMN IF NOT EXISTS intake_mode TEXT DEFAULT 'qr_now'
    CHECK (intake_mode IN ('qr_now', 'auto_call_after_registration', 'prebooked_call'));

ALTER TABLE encounters
  ADD COLUMN IF NOT EXISTS slot_time TIMESTAMPTZ;

ALTER TABLE encounters
  ADD COLUMN IF NOT EXISTS exam_notes TEXT DEFAULT '';

ALTER TABLE encounters
  ADD COLUMN IF NOT EXISTS plain_diagnosis TEXT DEFAULT '';

-- 2. Extend staff_memberships with scrypt password hash & MFA support
ALTER TABLE staff_memberships
  ADD COLUMN IF NOT EXISTS password_hash TEXT;

CREATE TABLE IF NOT EXISTS staff_mfa (
  staff_id UUID PRIMARY KEY REFERENCES staff_memberships(id) ON DELETE CASCADE,
  clinic_id UUID NOT NULL REFERENCES clinics(id),
  totp_secret_enc TEXT NOT NULL,
  recovery_hashes_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 3. Appointment Slots (Phase 4)
CREATE TABLE IF NOT EXISTS appointment_slots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id),
  doctor_name TEXT NOT NULL DEFAULT 'Dr. Vikram Menon',
  slot_start TIMESTAMPTZ NOT NULL,
  slot_end TIMESTAMPTZ NOT NULL,
  capacity INT NOT NULL DEFAULT 2 CHECK (capacity > 0),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'full', 'closed')),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (clinic_id, doctor_name, slot_start)
);

CREATE INDEX IF NOT EXISTS idx_appointment_slots_clinic_start
  ON appointment_slots (clinic_id, slot_start ASC);

-- 4. Pre-Bookings (Phase 4)
CREATE TABLE IF NOT EXISTS bookings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id),
  patient_id UUID NOT NULL REFERENCES patients(id),
  slot_id UUID NOT NULL REFERENCES appointment_slots(id),
  encounter_id UUID REFERENCES encounters(id),
  intake_mode TEXT NOT NULL DEFAULT 'prebooked_call'
    CHECK (intake_mode IN ('qr_now', 'auto_call_after_registration', 'prebooked_call')),
  status TEXT NOT NULL DEFAULT 'booked'
    CHECK (status IN ('booked', 'intake_done', 'arrived', 'in_consult', 'done', 'no_show', 'cancelled')),
  booking_token_hash TEXT UNIQUE,
  notes TEXT DEFAULT '',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_bookings_clinic_status
  ON bookings (clinic_id, status, created_at DESC);

-- 5. Immutable After-Visit Summaries (Phase 6)
CREATE TABLE IF NOT EXISTS visit_summaries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id),
  encounter_id UUID NOT NULL REFERENCES encounters(id),
  rx_version_id UUID REFERENCES rx_versions(id),
  summary_version INT NOT NULL DEFAULT 1,
  plain_diagnosis TEXT NOT NULL DEFAULT '',
  advice TEXT NOT NULL DEFAULT '',
  precautions_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  followup_date TIMESTAMPTZ,
  red_flag_warnings TEXT NOT NULL DEFAULT 'Return immediately or visit emergency care if you develop chest pain, severe breathlessness, fainting, or high persistent fever.',
  pill_guide TEXT NOT NULL DEFAULT '',
  upi_uri TEXT NOT NULL DEFAULT '',
  delivery_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (delivery_status IN ('pending', 'sent', 'delivered', 'read', 'failed')),
  delivery_channel TEXT NOT NULL DEFAULT 'whatsapp',
  delivery_message_id TEXT,
  signed_by TEXT NOT NULL DEFAULT 'Doctor',
  signed_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (clinic_id, encounter_id, summary_version)
);

CREATE INDEX IF NOT EXISTS idx_visit_summaries_clinic_delivery
  ON visit_summaries (clinic_id, delivery_status, signed_at DESC);

-- 6. Idempotent Webhook Events (Phase 7)
CREATE TABLE IF NOT EXISTS webhook_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id),
  provider TEXT NOT NULL CHECK (provider IN ('whatsapp', 'exotel')),
  event_id TEXT NOT NULL UNIQUE,
  event_type TEXT NOT NULL,
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  processed_at TIMESTAMPTZ DEFAULT NOW()
);

-- 7. Enable & Force Row-Level Security on every new tenant table
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'staff_mfa',
    'appointment_slots',
    'bookings',
    'visit_summaries',
    'webhook_events'
  ]
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation_%I ON %I', tbl, tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation_%I ON %I FOR ALL USING (clinic_id = (SELECT NULLIF(current_setting(''app.current_clinic_id'', true), '''')::uuid)) WITH CHECK (clinic_id = (SELECT NULLIF(current_setting(''app.current_clinic_id'', true), '''')::uuid))',
      tbl, tbl
    );
  END LOOP;
END $$;

-- 8. Seed today & tomorrow appointment slots for Clinic 1 & Clinic 2 (idempotent)
INSERT INTO appointment_slots (clinic_id, doctor_name, slot_start, slot_end, capacity, status)
VALUES
  ('11111111-1111-4111-8111-111111111111', 'Dr. Vikram Menon (MD)', date_trunc('day', NOW()) + INTERVAL '10 hours', date_trunc('day', NOW()) + INTERVAL '10 hours 30 minutes', 3, 'open'),
  ('11111111-1111-4111-8111-111111111111', 'Dr. Vikram Menon (MD)', date_trunc('day', NOW()) + INTERVAL '11 hours', date_trunc('day', NOW()) + INTERVAL '11 hours 30 minutes', 3, 'open'),
  ('11111111-1111-4111-8111-111111111111', 'Dr. Vikram Menon (MD)', date_trunc('day', NOW()) + INTERVAL '16 hours', date_trunc('day', NOW()) + INTERVAL '16 hours 30 minutes', 3, 'open'),
  ('11111111-1111-4111-8111-111111111111', 'Dr. Vikram Menon (MD)', date_trunc('day', NOW()) + INTERVAL '1 day 10 hours', date_trunc('day', NOW()) + INTERVAL '1 day 10 hours 30 minutes', 3, 'open'),
  ('22222222-2222-4222-8222-222222222222', 'Dr. Meenakshi Iyer (Pediatrics)', date_trunc('day', NOW()) + INTERVAL '10 hours 30 minutes', date_trunc('day', NOW()) + INTERVAL '11 hours', 3, 'open'),
  ('22222222-2222-4222-8222-222222222222', 'Dr. Meenakshi Iyer (Pediatrics)', date_trunc('day', NOW()) + INTERVAL '17 hours', date_trunc('day', NOW()) + INTERVAL '17 hours 30 minutes', 3, 'open')
ON CONFLICT (clinic_id, doctor_name, slot_start) DO NOTHING;

-- 9. Grant clinic_app access to all new tables & sequences
GRANT USAGE ON SCHEMA public TO clinic_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO clinic_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO clinic_app;

INSERT INTO schema_migrations (version)
VALUES ('002_multipage_bookings_summaries')
ON CONFLICT (version) DO NOTHING;
