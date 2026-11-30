-- Clinic Voice OS — Multi-Tenant PostgreSQL 16 Schema, RLS & Seed Data
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Clinics (Multi-tenant root)
CREATE TABLE clinics (
  id UUID PRIMARY KEY,
  name TEXT NOT NULL,
  plan_tier TEXT CHECK (plan_tier IN ('solo', 'polyclinic', 'hospital_opd')) NOT NULL,
  active_seats INT DEFAULT 6,
  monthly_voice_intakes INT DEFAULT 42,
  wispr_dict_version INT DEFAULT 3,
  upi_id TEXT DEFAULT 'careclinic@upi',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 2. Patients (Longitudinal EHR profile + RLS target)
CREATE TABLE patients (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id),
  abha_id VARCHAR(24),
  phone VARCHAR(15) NOT NULL,
  full_name TEXT NOT NULL,
  age INT NOT NULL,
  gender VARCHAR(10) NOT NULL,
  weight_kg NUMERIC(5,1),
  preferred_lang VARCHAR(32) DEFAULT 'hi-IN',
  allergies JSONB DEFAULT '[]'::jsonb,
  chronic_conditions JSONB DEFAULT '[]'::jsonb,
  regular_meds JSONB DEFAULT '[]'::jsonb,
  vaccination_notes TEXT,
  UNIQUE(clinic_id, phone)
);

CREATE INDEX idx_patients_clinic_phone ON patients USING btree (clinic_id, phone);

-- 3. Encounters (Queue, Intake, Vitals, Rx, Labs)
CREATE TABLE encounters (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id),
  patient_id UUID NOT NULL REFERENCES patients(id),
  department TEXT DEFAULT 'General Medicine',
  token_number INT NOT NULL,
  channel TEXT CHECK (channel IN ('qr_web', 'senior_callback')) DEFAULT 'qr_web',
  triage_priority TEXT CHECK (triage_priority IN ('normal', 'urgent', 'red_flag')) DEFAULT 'normal',
  triage_reasons JSONB DEFAULT '[]'::jsonb,
  status TEXT CHECK (status IN ('queued', 'intake_confirmed', 'called', 'vitals_done', 'in_consult', 'completed')) DEFAULT 'queued',
  chief_complaint TEXT NOT NULL,
  intake_json JSONB DEFAULT '{}'::jsonb,
  intake_confirmed BOOLEAN DEFAULT FALSE,
  vitals_json JSONB DEFAULT '{}'::jsonb,
  clinical_notes TEXT DEFAULT '',
  prescription_json JSONB DEFAULT '[]'::jsonb,
  lab_tests_json JSONB DEFAULT '[]'::jsonb,
  safety_override_reason TEXT,
  pill_guide_script TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  finalized_at TIMESTAMPTZ
);

CREATE INDEX idx_encounters_queue ON encounters USING btree (clinic_id, status, triage_priority, token_number);
CREATE INDEX idx_encounters_patient ON encounters USING btree (patient_id);

-- 4. Pharmacy Inventory (Indian brands -> salts -> dosing & stock)
CREATE TABLE pharmacy_inventory (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id),
  brand_name TEXT NOT NULL,
  generic_salt TEXT NOT NULL,
  salt_class TEXT NOT NULL,
  pediatric_safe BOOLEAN DEFAULT TRUE,
  max_single_mg INT DEFAULT 1000,
  unit_price NUMERIC(10,2) NOT NULL,
  current_stock INT NOT NULL,
  reorder_threshold INT NOT NULL DEFAULT 5
);

CREATE INDEX idx_inventory_clinic ON pharmacy_inventory USING btree (clinic_id);

-- 5. Orders and Bills (Idempotent 6-in-1 dispatch record)
CREATE TABLE orders_and_bills (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id),
  encounter_id UUID UNIQUE NOT NULL REFERENCES encounters(id),
  pharmacy_status TEXT CHECK (pharmacy_status IN ('pending', 'dispensed')) DEFAULT 'pending',
  lab_status TEXT CHECK (lab_status IN ('pending', 'sample_collected', 'completed')) DEFAULT 'pending',
  consult_fee NUMERIC(10,2) DEFAULT 500.00,
  pharmacy_total NUMERIC(10,2) DEFAULT 0.00,
  gst_amount NUMERIC(10,2) DEFAULT 0.00,
  grand_total NUMERIC(10,2) NOT NULL,
  upi_uri TEXT NOT NULL,
  followup_due_at TIMESTAMPTZ NOT NULL,
  referral_note TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_orders_clinic ON orders_and_bills USING btree (clinic_id);

-- 6. Audit Logs (SHA-256 tamper-evident hash chain)
CREATE TABLE audit_logs (
  id BIGSERIAL PRIMARY KEY,
  clinic_id UUID NOT NULL REFERENCES clinics(id),
  actor_role TEXT NOT NULL,
  action_type TEXT NOT NULL,
  entity_id UUID NOT NULL,
  prev_hash TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  metadata JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_audit_logs_clinic_id ON audit_logs USING btree (clinic_id, id);

-- 7. Automation Rules (Admin Voice Automation Studio DSL)
CREATE TABLE automation_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id),
  spoken_rule TEXT NOT NULL,
  rule_dsl JSONB NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_automation_rules_clinic ON automation_rules USING btree (clinic_id);

-- Non-superuser app role so RLS is strictly enforced (Postgres SUPERUSER bypasses RLS)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'clinic_app') THEN
    CREATE ROLE clinic_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE;
  END IF;
  EXECUTE format('GRANT clinic_app TO %I', current_user);
END $$;

GRANT USAGE ON SCHEMA public TO clinic_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO clinic_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO clinic_app;

-- Row-Level Security on patients (fail-closed when app.current_clinic_id is unset)
ALTER TABLE patients ENABLE ROW LEVEL SECURITY;
ALTER TABLE patients FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation_patients ON patients
  FOR ALL
  USING (
    clinic_id = (SELECT NULLIF(current_setting('app.current_clinic_id', true), '')::uuid)
  )
  WITH CHECK (
    clinic_id = (SELECT NULLIF(current_setting('app.current_clinic_id', true), '')::uuid)
  );

-- =============================================================================
-- Seed Data (Reconciled RFC-4122 4xxx-8xxx UUIDs)
-- =============================================================================

-- 1. Clinics (2)
INSERT INTO clinics (id, name, plan_tier, active_seats, monthly_voice_intakes, wispr_dict_version, upi_id)
VALUES
  ('11111111-1111-4111-8111-111111111111', 'CareClinic Polyclinic (Bengaluru)', 'polyclinic', 6, 148, 4, 'careclinic@upi'),
  ('22222222-2222-4222-8222-222222222222', 'City Pediatric & Family OPD', 'solo', 3, 64, 2, 'citypeds@upi');

-- 2. Patients (3 across 2 clinics)
INSERT INTO patients (
  id, clinic_id, abha_id, phone, full_name, age, gender, weight_kg,
  preferred_lang, allergies, chronic_conditions, regular_meds, vaccination_notes
)
VALUES
  (
    'aaaa1111-1111-4111-8111-111111111111',
    '11111111-1111-4111-8111-111111111111',
    '91-4421-8890-1204',
    '9876543210',
    'Ramesh Verma',
    54,
    'Male',
    74.0,
    'hi-IN',
    '["Penicillin"]'::jsonb,
    '["Type 2 Diabetes", "Hypertension"]'::jsonb,
    '["Metformin 500mg BD", "Telma 40 OD"]'::jsonb,
    'Adult Influenza Annual Shot Complete'
  ),
  (
    'bbbb2222-2222-4222-8222-222222222222',
    '11111111-1111-4111-8111-111111111111',
    '91-7712-3301-9981',
    '9876500001',
    'Aarav Sharma',
    4,
    'Male',
    15.0,
    'hi-IN',
    '[]'::jsonb,
    '["Seasonal Wheeze"]'::jsonb,
    '[]'::jsonb,
    'DTP Booster #2 due next month; MMR complete'
  ),
  (
    'dddd3333-3333-4333-8333-333333333333',
    '22222222-2222-4222-8222-222222222222',
    '91-8834-5512-4410',
    '9845012345',
    'Meera Nair',
    7,
    'Female',
    22.0,
    'kn-IN',
    '["Sulfa"]'::jsonb,
    '["Allergic Rhinitis"]'::jsonb,
    '[]'::jsonb,
    'Typhoid Conjugate due in 2 months; Varicella complete'
  );

-- 3. Prior Completed Encounters (Ramesh Verma x 2, Aarav Sharma x 1)
INSERT INTO encounters (
  id, clinic_id, patient_id, department, token_number, channel, triage_priority,
  triage_reasons, status, chief_complaint, intake_json, intake_confirmed,
  vitals_json, clinical_notes, prescription_json, lab_tests_json,
  created_at, finalized_at
)
VALUES
  (
    'cccc1111-1111-4111-8111-111111111111',
    '11111111-1111-4111-8111-111111111111',
    'aaaa1111-1111-4111-8111-111111111111',
    'General Medicine',
    12,
    'qr_web',
    'normal',
    '[]'::jsonb,
    'completed',
    'Routine diabetes & blood sugar check',
    '{"duration":"3 months","med_adherence":"Missed evening Metformin twice a week"}'::jsonb,
    TRUE,
    '{"bp_sys":132,"bp_dia":84,"pulse":78,"spo2":98,"temp_f":98.4,"weight_kg":74.5,"hba1c":7.8,"fasting_blood_sugar":148}'::jsonb,
    'HbA1c 7.8%, Fasting Blood Sugar 148 mg/dL. Counselled on evening Metformin adherence.',
    '[{"brand":"Glycomet GP1","salt":"Metformin + Glimepiride","salt_class":"Biguanide","freq":"1-0-1","days":30}]'::jsonb,
    '["HbA1c","Fasting Blood Sugar"]'::jsonb,
    NOW() - INTERVAL '45 days',
    NOW() - INTERVAL '45 days'
  ),
  (
    'cccc2222-2222-4222-8222-222222222222',
    '11111111-1111-4111-8111-111111111111',
    'aaaa1111-1111-4111-8111-111111111111',
    'General Medicine',
    8,
    'qr_web',
    'normal',
    '[]'::jsonb,
    'completed',
    'Mild viral fever and blood sugar follow-up',
    '{"duration":"2 days","med_adherence":"Taking Metformin regularly"}'::jsonb,
    TRUE,
    '{"bp_sys":136,"bp_dia":86,"pulse":82,"spo2":97,"temp_f":100.2,"weight_kg":74.0,"fasting_blood_sugar":156}'::jsonb,
    'Viral upper respiratory discomfort. Fasting blood sugar 156 mg/dL. Documented Penicillin rash history.',
    '[{"brand":"Dolo 650","salt":"Paracetamol","salt_class":"Analgesic","freq":"1-0-1","days":3}]'::jsonb,
    '["CBC","Fasting Blood Sugar"]'::jsonb,
    NOW() - INTERVAL '14 days',
    NOW() - INTERVAL '14 days'
  ),
  (
    'cccc3333-3333-4333-8333-333333333333',
    '11111111-1111-4111-8111-111111111111',
    'bbbb2222-2222-4222-8222-222222222222',
    'Pediatrics',
    5,
    'qr_web',
    'normal',
    '[]'::jsonb,
    'completed',
    'Pediatric growth check & vaccination review',
    '{"duration":"routine","appetite":"good","vaccination_status":"MMR complete; DTP Booster #2 due next month"}'::jsonb,
    TRUE,
    '{"bp_sys":96,"bp_dia":62,"pulse":98,"spo2":99,"temp_f":98.2,"weight_kg":15.0}'::jsonb,
    'Healthy 4y child (15 kg). Seasonal wheeze settled. DTP Booster #2 due next month.',
    '[{"brand":"Calpol Pediatric Syrup","salt":"Paracetamol","salt_class":"Analgesic","pediatric_safe":true,"max_single_mg":200,"freq":"SOS","days":3}]'::jsonb,
    '[]'::jsonb,
    NOW() - INTERVAL '30 days',
    NOW() - INTERVAL '30 days'
  );

-- 4. Pharmacy Inventory (13 Indian drugs in Clinic 1 + 3 drugs in Clinic 2)
INSERT INTO pharmacy_inventory (
  clinic_id, brand_name, generic_salt, salt_class, pediatric_safe,
  max_single_mg, unit_price, current_stock, reorder_threshold
)
VALUES
  -- Clinic 1
  ('11111111-1111-4111-8111-111111111111', 'Augmentin 625', 'Amoxicillin + Clavulanic Acid', 'Penicillin', FALSE, 625, 210.00, 20, 5),
  ('11111111-1111-4111-8111-111111111111', 'Azithral 500', 'Azithromycin', 'Macrolide', FALSE, 500, 120.00, 6, 5),
  ('11111111-1111-4111-8111-111111111111', 'Dolo 650', 'Paracetamol', 'Analgesic', FALSE, 650, 32.00, 48, 10),
  ('11111111-1111-4111-8111-111111111111', 'Ultracet', 'Tramadol + Paracetamol', 'Opioid + Analgesic', FALSE, 325, 145.00, 14, 5),
  ('11111111-1111-4111-8111-111111111111', 'Calpol Pediatric Syrup', 'Paracetamol', 'Analgesic', TRUE, 200, 65.00, 18, 5),
  ('11111111-1111-4111-8111-111111111111', 'Telma 40', 'Telmisartan', 'ARB', FALSE, 40, 110.00, 25, 5),
  ('11111111-1111-4111-8111-111111111111', 'Glycomet GP1', 'Metformin + Glimepiride', 'Biguanide', FALSE, 500, 95.00, 30, 8),
  ('11111111-1111-4111-8111-111111111111', 'Pantocid DSR', 'Pantoprazole + Domperidone', 'PPI', FALSE, 40, 130.00, 22, 5),
  ('11111111-1111-4111-8111-111111111111', 'Ecosprin 75', 'Aspirin', 'Antiplatelet', FALSE, 75, 18.00, 40, 10),
  ('11111111-1111-4111-8111-111111111111', 'Allegra 120', 'Fexofenadine', 'Antihistamine', FALSE, 120, 165.00, 16, 5),
  ('11111111-1111-4111-8111-111111111111', 'Atorva 10', 'Atorvastatin', 'Statin', FALSE, 10, 90.00, 24, 5),
  ('11111111-1111-4111-8111-111111111111', 'Shelcal 500', 'Calcium + Vitamin D3', 'Supplement', FALSE, 500, 115.00, 30, 5),
  ('11111111-1111-4111-8111-111111111111', 'Metformin 500', 'Metformin', 'Biguanide', FALSE, 500, 45.00, 35, 10),
  -- Clinic 2
  ('22222222-2222-4222-8222-222222222222', 'Calpol Pediatric Syrup', 'Paracetamol', 'Analgesic', TRUE, 200, 65.00, 24, 5),
  ('22222222-2222-4222-8222-222222222222', 'Azithral 500', 'Azithromycin', 'Macrolide', FALSE, 500, 120.00, 12, 5),
  ('22222222-2222-4222-8222-222222222222', 'Dolo 650', 'Paracetamol', 'Analgesic', FALSE, 650, 32.00, 30, 10);

-- 5. Initial Automation Rule (Admin Voice Automation Studio)
INSERT INTO automation_rules (clinic_id, spoken_rule, rule_dsl)
VALUES
  (
    '11111111-1111-4111-8111-111111111111',
    'Har raat 8 baje pending lab reports, unpaid bills, aur low-stock medicines ka summary bhejo.',
    '{"trigger":{"type":"cron","expression":"0 20 * * *","timezone":"Asia/Kolkata"},"queries":["pending_labs_today","unpaid_bills_today","low_stock_items"],"channel":"whatsapp_and_spoken_audio","recipient_role":"admin"}'::jsonb
  );

-- 6. SHA-256 Genesis Audit Log Row (single-key metadata guarantees deterministic JSONB key order)
INSERT INTO audit_logs (clinic_id, actor_role, action_type, entity_id, prev_hash, payload_hash, metadata)
VALUES
  (
    '11111111-1111-4111-8111-111111111111',
    'system',
    'CLINIC_SEED_GENESIS',
    '11111111-1111-4111-8111-111111111111',
    'GENESIS_0000000000000000',
    'd2cdf2c6116c0cdc83082da6d55a5a47fa5281ec13020e2098202cfce18053b0',
    '{"note":"Clinic Voice OS genesis seed"}'::jsonb
  );
