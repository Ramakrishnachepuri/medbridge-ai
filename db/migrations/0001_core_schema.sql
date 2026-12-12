-- =====================================================================
-- MedBridge AI SaaS  |  PostgreSQL schema (design draft, synthetic data only)
-- Prepared 2026-12-12 (CST) for RSPRS AI. PostgreSQL 15+.
-- STATUS: M1 migration 0001 (copied from the approved design pack, unchanged otherwise).
-- Supersedes /workspace/work/mbv2/docs/schema.sql (see schema.md for what
-- changed: tenants, time-bound grants, consent scopes, AI provenance and the
-- mandatory doctor approval state machine).
--
-- Conventions
--  * Schema mb. UUID keys. created_at on every table, updated_at where mutable.
--  * tenant_id on every tenant-owned row. Global reference tables (roles,
--    permissions, plans, plan_features, feature_flags, medicine_catalog) have
--    no tenant_id and are read-only to the application role.
--  * Patients are platform-level persons (tenant = platform tenant).
--  * Money in paise (BIGINT). Payment rows keep provider references only;
--    never card numbers, UPI ids or bank details.
--  * Sensitive free text stored encrypted by the API (*_enc BYTEA).
--  * The API connects as role mb_app and sets app.* settings per transaction.
--    The AI worker connects as mb_ai. Neither owns tables; RLS is FORCED.
-- =====================================================================

-- (transaction is opened by the migration runner)

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS citext;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mb_app') THEN CREATE ROLE mb_app NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mb_ai')  THEN CREATE ROLE mb_ai  NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mb_job') THEN CREATE ROLE mb_job NOLOGIN; END IF;
END $$;

CREATE SCHEMA IF NOT EXISTS mb;
SET search_path = mb, public;

-- ---------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------
CREATE TYPE tenant_kind      AS ENUM ('platform','independent_doctor','clinic','organisation','demo');
CREATE TYPE lang_code        AS ENUM ('en','te','hi');
CREATE TYPE record_status    AS ENUM ('active','suspended','deleted');
CREATE TYPE membership_scope AS ENUM ('tenant','subtree');
CREATE TYPE provenance       AS ENUM ('human','ai','ai_edited','imported','device_ocr');
CREATE TYPE note_status      AS ENUM ('ai_draft','draft','approved','signed','amended','discarded');
CREATE TYPE rx_status        AS ENUM ('ai_draft','draft','approved','signed','issued','revoked','superseded','discarded');
CREATE TYPE tm_list          AS ENUM ('O','A','B','prohibited','not_listed');
CREATE TYPE sign_method      AS ENUM ('demo_hash','aadhaar_esign','dsc_class3');
CREATE TYPE doctor_status    AS ENUM ('applied','under_review','verified','suspended','rejected');
CREATE TYPE check_kind       AS ENUM ('nmr_search','imr_search','smc_certificate','govt_id','degree','telemedicine_course','video_interview','blacklist_check');
CREATE TYPE check_result     AS ENUM ('pass','fail','mismatch','pending');
CREATE TYPE consult_mode     AS ENUM ('video','audio','text','in_person');
CREATE TYPE slot_status      AS ENUM ('open','held','booked','blocked','expired');
CREATE TYPE appt_status      AS ENUM ('pending_payment','confirmed','checked_in','in_progress','completed','cancelled_by_patient','cancelled_by_clinic','no_show','refunded');
CREATE TYPE encounter_status AS ENUM ('open','closed');
CREATE TYPE grant_status     AS ENUM ('pending','active','expired','revoked');
CREATE TYPE link_status      AS ENUM ('invited','active','revoked','expired');
CREATE TYPE consent_purpose  AS ENUM ('platform_terms','health_record_storage','telemedicine_consult','consult_recording','family_sharing','ai_assistance','whatsapp_updates','sms_updates','email_updates','pharmacy_transmit','abdm_link','research_deidentified');
CREATE TYPE pay_status       AS ENUM ('created','authorized','captured','failed','refund_pending','refunded','partially_refunded');
CREATE TYPE notify_channel   AS ENUM ('email','whatsapp','sms','web_push','ics_file');
CREATE TYPE doc_kind         AS ENUM ('lab_report','prescription_pdf','discharge_summary','imaging','invoice','doctor_evidence','scribe_audio','other');
CREATE TYPE sub_status       AS ENUM ('trial','active','inactive','cancelled');
CREATE TYPE ai_purpose       AS ENUM ('ask','ask_personal','scribe_transcribe','scribe_note','rx_suggest','report_explain','summary');
CREATE TYPE ai_lane          AS ENUM ('non_personal','personal');

CREATE OR REPLACE FUNCTION touch_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at := now(); RETURN NEW; END $$;

-- =====================================================================
-- 1. Tenancy, identity, roles, plans, flags
-- =====================================================================
CREATE TABLE tenants (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind             tenant_kind NOT NULL,
  parent_tenant_id UUID REFERENCES tenants(id),
  name             TEXT NOT NULL,
  slug             CITEXT NOT NULL UNIQUE,
  status           record_status NOT NULL DEFAULT 'active',
  data_region      TEXT NOT NULL DEFAULT 'ap-south-1' CHECK (data_region = 'ap-south-1'),
  is_demo          BOOLEAN NOT NULL DEFAULT false,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (is_demo = (kind = 'demo')),
  CHECK (parent_tenant_id IS NULL OR parent_tenant_id <> id)
);
CREATE UNIQUE INDEX one_platform_tenant ON tenants ((kind)) WHERE kind = 'platform';

CREATE TABLE users (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  idp_subject    TEXT NOT NULL UNIQUE,            -- Supabase Auth user id or other IdP sub
  email          CITEXT UNIQUE,
  phone_e164     TEXT UNIQUE CHECK (phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  display_name   TEXT NOT NULL,
  language       lang_code NOT NULL DEFAULT 'en',
  mfa_enrolled   BOOLEAN NOT NULL DEFAULT false,
  status         record_status NOT NULL DEFAULT 'active',
  is_synthetic   BOOLEAN NOT NULL DEFAULT false,  -- true for every seeded/demo user
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (email IS NOT NULL OR phone_e164 IS NOT NULL)
);

CREATE TABLE user_devices (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     UUID NOT NULL REFERENCES tenants(id),   -- platform tenant
  user_id       UUID NOT NULL REFERENCES users(id),
  idp_session_id TEXT,
  label         TEXT NOT NULL,
  ua_family     TEXT,
  ip_hash       BYTEA,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at    TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX user_devices_user_idx ON user_devices (user_id) WHERE revoked_at IS NULL;

CREATE TABLE roles (
  code        TEXT PRIMARY KEY,
  description TEXT NOT NULL,
  clinical    BOOLEAN NOT NULL DEFAULT false,   -- may hold clinical grants
  requires_mfa BOOLEAN NOT NULL DEFAULT false
);
CREATE TABLE permissions (
  code        TEXT PRIMARY KEY,
  description TEXT NOT NULL
);
CREATE TABLE role_permissions (
  role_code       TEXT NOT NULL REFERENCES roles(code),
  permission_code TEXT NOT NULL REFERENCES permissions(code),
  qualifier       TEXT NOT NULL DEFAULT 'Y' CHECK (qualifier IN ('Y','G','S','B','M','own','aggregates','step_up')),
  PRIMARY KEY (role_code, permission_code)
);

CREATE TABLE memberships (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  UUID NOT NULL REFERENCES tenants(id),
  user_id    UUID NOT NULL REFERENCES users(id),
  role_code  TEXT NOT NULL REFERENCES roles(code),
  scope      membership_scope NOT NULL DEFAULT 'tenant',
  status     record_status NOT NULL DEFAULT 'active',
  invited_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, user_id, role_code)
);
CREATE INDEX memberships_user_idx ON memberships (user_id, tenant_id) WHERE status = 'active';

CREATE TABLE plans (
  code        TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  audience    TEXT NOT NULL CHECK (audience IN ('b2c','independent_doctor','clinic','organisation')),
  is_public   BOOLEAN NOT NULL DEFAULT false,
  price_paise BIGINT CHECK (price_paise IS NULL OR price_paise >= 0),  -- NULL: not priced, billing not active
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE plan_features (
  plan_code   TEXT NOT NULL REFERENCES plans(code),
  feature_key TEXT NOT NULL,                 -- e.g. doctor_seats, scribe_minutes_month
  enabled     BOOLEAN NOT NULL DEFAULT true,
  limit_value BIGINT CHECK (limit_value IS NULL OR limit_value >= 0),  -- NULL = no limit
  PRIMARY KEY (plan_code, feature_key)
);
CREATE TABLE tenant_subscriptions (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            UUID NOT NULL REFERENCES tenants(id),
  plan_code            TEXT NOT NULL REFERENCES plans(code),
  status               sub_status NOT NULL DEFAULT 'trial',
  starts_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  ends_at              TIMESTAMPTZ,
  billing_provider     TEXT,                 -- NULL until billing is activated
  billing_provider_ref TEXT,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (ends_at IS NULL OR ends_at > starts_at),
  CHECK ((billing_provider IS NULL) = (billing_provider_ref IS NULL))
);
CREATE UNIQUE INDEX one_live_subscription ON tenant_subscriptions (tenant_id) WHERE status IN ('trial','active');

CREATE TABLE feature_flags (
  key           TEXT PRIMARY KEY,           -- e.g. adapter.payment, scribe.enabled
  description   TEXT NOT NULL,
  default_value JSONB NOT NULL
);
CREATE TABLE flag_overrides (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  flag_key    TEXT NOT NULL REFERENCES feature_flags(key),
  environment TEXT NOT NULL CHECK (environment IN ('dev','test','demo','prod')),
  tenant_id   UUID REFERENCES tenants(id),  -- NULL = whole environment
  value       JSONB NOT NULL,
  changed_by  UUID REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE NULLS NOT DISTINCT (flag_key, environment, tenant_id)
);

-- =====================================================================
-- 2. Context helpers (the API sets these per transaction)
-- =====================================================================
CREATE OR REPLACE FUNCTION ctx_user() RETURNS UUID LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('app.user_id', true), '')::uuid $$;
CREATE OR REPLACE FUNCTION ctx_tenant() RETURNS UUID LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('app.tenant_id', true), '')::uuid $$;
CREATE OR REPLACE FUNCTION ctx_aal() RETURNS TEXT LANGUAGE sql STABLE AS $$
  SELECT coalesce(nullif(current_setting('app.aal', true), ''), 'aal1') $$;
CREATE OR REPLACE FUNCTION platform_tenant() RETURNS UUID LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT id FROM tenants WHERE kind = 'platform' $$;

-- Role check is verified against memberships, never trusted from the setting alone.
CREATE OR REPLACE FUNCTION has_role(r TEXT) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT EXISTS (
    SELECT 1 FROM memberships m
    WHERE m.user_id = ctx_user() AND m.role_code = r AND m.status = 'active'
      AND (m.tenant_id = ctx_tenant()
           OR (m.scope = 'subtree' AND EXISTS (SELECT 1 FROM tenants t WHERE t.id = ctx_tenant() AND t.parent_tenant_id = m.tenant_id)))
  ) $$;

CREATE OR REPLACE FUNCTION is_platform_admin() RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = ctx_user() AND m.role_code = 'platform_admin'
                 AND m.status = 'active' AND m.tenant_id = platform_tenant()) $$;

-- =====================================================================
-- 3. Patients, consents, family, grants, break-glass
-- =====================================================================
CREATE TABLE patients (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        UUID NOT NULL REFERENCES tenants(id),   -- platform tenant (or demo tenant)
  owner_user_id    UUID REFERENCES users(id),              -- the person, when they have an account
  guardian_user_id UUID REFERENCES users(id),              -- for dependants (child, elder without phone)
  display_name_enc BYTEA NOT NULL,
  dob              DATE,
  sex              TEXT CHECK (sex IN ('female','male','other')),
  language         lang_code NOT NULL DEFAULT 'en',
  in_india         BOOLEAN NOT NULL DEFAULT true,          -- TPG: consults only for patients in India
  abha_number_enc  BYTEA,
  legacy_device_id TEXT,                                   -- v1/v2 IndexedDB profile id after migration
  status           record_status NOT NULL DEFAULT 'active',
  is_synthetic     BOOLEAN NOT NULL DEFAULT false,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (owner_user_id IS NOT NULL OR guardian_user_id IS NOT NULL),
  CHECK (dob IS NULL OR dob <= current_date)
);
CREATE INDEX patients_owner_idx ON patients (owner_user_id);
CREATE INDEX patients_guardian_idx ON patients (guardian_user_id);

CREATE TABLE consents (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       UUID NOT NULL REFERENCES tenants(id),   -- tenant the consent is given to (platform for platform purposes)
  patient_id      UUID NOT NULL REFERENCES patients(id),
  given_by_user_id UUID NOT NULL REFERENCES users(id),    -- patient or guardian
  purpose         consent_purpose NOT NULL,
  scopes          TEXT[] NOT NULL DEFAULT '{}',
  notice_version  TEXT NOT NULL,
  language        lang_code NOT NULL,
  method          TEXT NOT NULL CHECK (method IN ('checkbox','otp_confirmed','verbal_recorded_by_doctor','paper_scanned')),
  given_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at      TIMESTAMPTZ,
  withdrawn_at    TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (withdrawn_at IS NULL OR withdrawn_at >= given_at),
  CHECK (expires_at IS NULL OR expires_at > given_at)
);
CREATE INDEX consents_patient_idx ON consents (patient_id, purpose) WHERE withdrawn_at IS NULL;

CREATE OR REPLACE FUNCTION consent_live(c UUID) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT EXISTS (SELECT 1 FROM consents WHERE id = c AND withdrawn_at IS NULL AND (expires_at IS NULL OR expires_at > now())) $$;

CREATE TABLE family_links (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      UUID NOT NULL REFERENCES tenants(id),   -- platform tenant
  patient_id     UUID NOT NULL REFERENCES patients(id),
  member_user_id UUID NOT NULL REFERENCES users(id),
  relationship   TEXT NOT NULL,
  scopes         TEXT[] NOT NULL CHECK (scopes <@ ARRAY['view_summary','view_reports','view_medicines','view_prescriptions','view_appointments','manage_records','manage_medicines','book_appointments','pay','join_consult','receive_notifications','ask_ai_on_behalf']::text[]),
  is_nri         BOOLEAN NOT NULL DEFAULT false,
  status         link_status NOT NULL DEFAULT 'invited',
  consent_id     UUID REFERENCES consents(id),
  invited_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at     TIMESTAMPTZ,
  revoked_at     TIMESTAMPTZ,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (patient_id, member_user_id),
  CHECK (status <> 'active' OR consent_id IS NOT NULL),
  CHECK (status <> 'revoked' OR revoked_at IS NOT NULL),
  CHECK (cardinality(scopes) > 0)
);
CREATE INDEX family_member_idx ON family_links (member_user_id) WHERE status = 'active';

CREATE TABLE access_grants (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       UUID NOT NULL REFERENCES tenants(id),   -- the clinic / doctor tenant receiving access
  patient_id      UUID NOT NULL REFERENCES patients(id),
  grantee_user_id UUID NOT NULL REFERENCES users(id),
  grantee_role    TEXT NOT NULL REFERENCES roles(code),
  source          TEXT NOT NULL CHECK (source IN ('appointment','ongoing_care','referral')),
  appointment_id  UUID,                                  -- FK added after appointments
  consent_id      UUID NOT NULL REFERENCES consents(id),
  scopes          TEXT[] NOT NULL CHECK (scopes <@ ARRAY['demographics','reports','medicines','notes','prescriptions','appointments']::text[]),
  valid_from      TIMESTAMPTZ NOT NULL,
  valid_until     TIMESTAMPTZ NOT NULL,
  status          grant_status NOT NULL DEFAULT 'pending',
  revoked_at      TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (valid_until > valid_from),
  CHECK (valid_until <= valid_from + interval '181 days'),   -- TPG follow-up window is 6 months
  CHECK (source <> 'appointment' OR appointment_id IS NOT NULL),
  CHECK (status <> 'revoked' OR revoked_at IS NOT NULL)
);
CREATE INDEX grants_lookup_idx ON access_grants (grantee_user_id, tenant_id, patient_id) WHERE status = 'active';

CREATE TABLE break_glass_sessions (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         UUID NOT NULL REFERENCES tenants(id),   -- platform tenant
  patient_id        UUID NOT NULL REFERENCES patients(id),
  requester_user_id UUID NOT NULL REFERENCES users(id),
  approver_user_id  UUID REFERENCES users(id),
  reason            TEXT NOT NULL CHECK (length(reason) >= 20),
  approved_at       TIMESTAMPTZ,
  expires_at        TIMESTAMPTZ,
  patient_notified_at TIMESTAMPTZ,
  reviewed_at       TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (approver_user_id IS NULL OR approver_user_id <> requester_user_id),
  CHECK ((approved_at IS NULL) = (approver_user_id IS NULL)),
  CHECK (expires_at IS NULL OR (approved_at IS NOT NULL AND expires_at <= approved_at + interval '60 minutes'))
);

-- ---- patient access helpers --------------------------------------------
CREATE OR REPLACE FUNCTION is_owner(p UUID) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT EXISTS (SELECT 1 FROM patients x WHERE x.id = p AND ctx_user() IN (x.owner_user_id, x.guardian_user_id)) $$;

CREATE OR REPLACE FUNCTION family_scope(p UUID, s TEXT) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT EXISTS (SELECT 1 FROM family_links f
                 WHERE f.patient_id = p AND f.member_user_id = ctx_user() AND f.status = 'active'
                   AND s = ANY (f.scopes) AND (f.expires_at IS NULL OR f.expires_at > now())
                   AND consent_live(f.consent_id)) $$;

-- Grant must belong to the current tenant, be active and inside its time window.
CREATE OR REPLACE FUNCTION has_grant(p UUID, s TEXT) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT EXISTS (SELECT 1 FROM access_grants g
                 WHERE g.patient_id = p AND g.grantee_user_id = ctx_user() AND g.tenant_id = ctx_tenant()
                   AND g.status = 'active' AND now() >= g.valid_from AND now() < g.valid_until
                   AND s = ANY (g.scopes) AND consent_live(g.consent_id)
                   AND has_role(g.grantee_role)) $$;

CREATE OR REPLACE FUNCTION break_glass_ok(p UUID) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT is_platform_admin() AND ctx_aal() = 'aal2' AND EXISTS (
    SELECT 1 FROM break_glass_sessions b
    WHERE b.id = nullif(current_setting('app.break_glass', true), '')::uuid
      AND b.patient_id = p AND b.requester_user_id = ctx_user()
      AND b.approved_at IS NOT NULL AND now() < b.expires_at) $$;

-- area: demographics | reports | medicines | notes | prescriptions | appointments
CREATE OR REPLACE FUNCTION can_read(p UUID, area TEXT) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT is_owner(p)
      OR family_scope(p, CASE area WHEN 'demographics' THEN 'view_summary' WHEN 'reports' THEN 'view_reports'
                                   WHEN 'medicines' THEN 'view_medicines' WHEN 'notes' THEN 'view_prescriptions'
                                   WHEN 'prescriptions' THEN 'view_prescriptions' WHEN 'appointments' THEN 'view_appointments' END)
      OR has_grant(p, area)
      OR break_glass_ok(p) $$;

CREATE OR REPLACE FUNCTION can_write(p UUID, area TEXT) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT is_owner(p)
      OR family_scope(p, CASE area WHEN 'reports' THEN 'manage_records' WHEN 'medicines' THEN 'manage_medicines'
                                   WHEN 'appointments' THEN 'book_appointments' END)
      OR (has_grant(p, area) AND (has_role('doctor') OR area = 'appointments')) $$;

-- =====================================================================
-- 4. Clinics, doctors, verification, schedules, slots, appointments
-- =====================================================================
CREATE TABLE clinics (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID NOT NULL REFERENCES tenants(id),
  name        TEXT NOT NULL,
  city        TEXT NOT NULL,
  state_code  TEXT NOT NULL,
  address_enc BYTEA,
  timezone    TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  status      record_status NOT NULL DEFAULT 'active',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE doctors (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           UUID NOT NULL REFERENCES tenants(id),
  user_id             UUID NOT NULL REFERENCES users(id),
  display_name        TEXT NOT NULL,
  council             TEXT,                    -- NMC or a State Medical Council
  registration_number TEXT,
  nmr_id              TEXT,
  specialties         TEXT[] NOT NULL DEFAULT '{}',
  languages           lang_code[] NOT NULL DEFAULT '{en}',
  status              doctor_status NOT NULL DEFAULT 'applied',
  verified_at         TIMESTAMPTZ,
  recheck_due_on      DATE,
  is_synthetic        BOOLEAN NOT NULL DEFAULT false,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, user_id),
  UNIQUE (council, registration_number),
  CHECK (status <> 'verified' OR (verified_at IS NOT NULL AND council IS NOT NULL AND registration_number IS NOT NULL))
);

CREATE TABLE doctor_verifications (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        UUID NOT NULL REFERENCES tenants(id),   -- platform tenant does verification
  doctor_id        UUID NOT NULL REFERENCES doctors(id),
  check_kind       check_kind NOT NULL,
  result           check_result NOT NULL DEFAULT 'pending',
  source_url       TEXT,
  evidence_document_id UUID,                               -- FK after documents
  checked_by       UUID REFERENCES users(id),
  second_reviewer  UUID REFERENCES users(id),
  checked_at       TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (second_reviewer IS NULL OR second_reviewer <> checked_by),
  CHECK (result = 'pending' OR (checked_by IS NOT NULL AND checked_at IS NOT NULL))
);

CREATE TABLE clinic_doctors (
  tenant_id  UUID NOT NULL REFERENCES tenants(id),
  clinic_id  UUID NOT NULL REFERENCES clinics(id),
  doctor_id  UUID NOT NULL REFERENCES doctors(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (clinic_id, doctor_id)
);

CREATE TABLE schedules (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     UUID NOT NULL REFERENCES tenants(id),
  doctor_id     UUID NOT NULL REFERENCES doctors(id),
  clinic_id     UUID REFERENCES clinics(id),
  weekday       SMALLINT NOT NULL CHECK (weekday BETWEEN 1 AND 7),
  start_local   TIME NOT NULL,
  end_local     TIME NOT NULL,
  slot_minutes  SMALLINT NOT NULL CHECK (slot_minutes BETWEEN 5 AND 120),
  modes         consult_mode[] NOT NULL,
  fee_paise     BIGINT CHECK (fee_paise IS NULL OR fee_paise >= 0),
  timezone      TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  active        BOOLEAN NOT NULL DEFAULT true,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (end_local > start_local),
  CHECK (NOT ('in_person' = ANY (modes)) OR clinic_id IS NOT NULL)
);

CREATE TABLE slots (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID NOT NULL REFERENCES tenants(id),
  doctor_id   UUID NOT NULL REFERENCES doctors(id),
  schedule_id UUID REFERENCES schedules(id),
  clinic_id   UUID REFERENCES clinics(id),
  starts_at   TIMESTAMPTZ NOT NULL,
  ends_at     TIMESTAMPTZ NOT NULL,
  mode        consult_mode NOT NULL,
  status      slot_status NOT NULL DEFAULT 'open',
  held_until  TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at),
  CHECK (status <> 'held' OR held_until IS NOT NULL),
  CHECK (mode <> 'in_person' OR clinic_id IS NOT NULL),
  UNIQUE (doctor_id, starts_at)
);
CREATE INDEX slots_open_idx ON slots (tenant_id, doctor_id, starts_at) WHERE status = 'open';

CREATE TABLE appointments (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         UUID NOT NULL REFERENCES tenants(id),
  patient_id        UUID NOT NULL REFERENCES patients(id),
  doctor_id         UUID NOT NULL REFERENCES doctors(id),
  slot_id           UUID NOT NULL REFERENCES slots(id),
  booked_by_user_id UUID NOT NULL REFERENCES users(id),
  kind              TEXT NOT NULL CHECK (kind IN ('first','follow_up')),
  follow_up_of      UUID REFERENCES appointments(id),
  mode              consult_mode NOT NULL,
  status            appt_status NOT NULL DEFAULT 'pending_payment',
  fee_paise         BIGINT CHECK (fee_paise IS NULL OR fee_paise >= 0),
  reason_enc        BYTEA,
  consent_id        UUID REFERENCES consents(id),   -- telemedicine consent (explicit when caregiver books)
  video_provider    TEXT,
  video_ref_enc     BYTEA,
  idempotency_key   TEXT NOT NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (slot_id),
  UNIQUE (tenant_id, idempotency_key),
  CHECK (kind <> 'follow_up' OR follow_up_of IS NOT NULL),
  CHECK (status IN ('pending_payment','cancelled_by_patient','cancelled_by_clinic') OR consent_id IS NOT NULL)
);
CREATE INDEX appt_patient_idx ON appointments (patient_id, created_at DESC);
CREATE INDEX appt_doctor_idx ON appointments (tenant_id, doctor_id, status);
ALTER TABLE access_grants ADD CONSTRAINT grants_appt_fk FOREIGN KEY (appointment_id) REFERENCES appointments(id);

-- =====================================================================
-- 5. Encounters, AI runs, clinical notes (state machine)
-- =====================================================================
CREATE TABLE encounters (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      UUID NOT NULL REFERENCES tenants(id),
  patient_id     UUID NOT NULL REFERENCES patients(id),
  doctor_id      UUID NOT NULL REFERENCES doctors(id),
  appointment_id UUID REFERENCES appointments(id),
  mode_used      consult_mode NOT NULL,
  consent_basis  TEXT NOT NULL CHECK (consent_basis IN ('implied','explicit')),  -- TPG 3.4
  identity_checked BOOLEAN NOT NULL DEFAULT false,
  age_checked      BOOLEAN NOT NULL DEFAULT false,
  provisional_diagnosis_enc BYTEA,
  status         encounter_status NOT NULL DEFAULT 'open',
  started_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at       TIMESTAMPTZ,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (status <> 'closed' OR ended_at IS NOT NULL)
);
CREATE INDEX enc_patient_idx ON encounters (patient_id, started_at DESC);

CREATE TABLE ai_runs (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     UUID NOT NULL REFERENCES tenants(id),
  user_id       UUID REFERENCES users(id),
  patient_id    UUID REFERENCES patients(id),
  encounter_id  UUID REFERENCES encounters(id),
  purpose       ai_purpose NOT NULL,
  lane          ai_lane NOT NULL,
  provider      TEXT NOT NULL,            -- mock | groq | gemini | whisper_groq | whisper_self ...
  model         TEXT NOT NULL,
  consent_id    UUID REFERENCES consents(id),
  input_sha256  BYTEA,                    -- hash only, never the prompt
  tokens_in     INT CHECK (tokens_in >= 0),
  tokens_out    INT CHECK (tokens_out >= 0),
  audio_seconds INT CHECK (audio_seconds >= 0),
  latency_ms    INT CHECK (latency_ms >= 0),
  outcome       TEXT NOT NULL CHECK (outcome IN ('ok','refused','fallback','error','capped')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (lane <> 'personal' OR consent_id IS NOT NULL),
  CHECK (lane <> 'personal' OR provider NOT LIKE 'gemini%')   -- Gemini: non-personal content only
);
CREATE INDEX ai_runs_tenant_idx ON ai_runs (tenant_id, created_at DESC);

CREATE TABLE clinical_notes (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          UUID NOT NULL REFERENCES tenants(id),
  encounter_id       UUID NOT NULL REFERENCES encounters(id),
  patient_id         UUID NOT NULL REFERENCES patients(id),
  author_doctor_id   UUID NOT NULL REFERENCES doctors(id),
  version            INT NOT NULL DEFAULT 1 CHECK (version >= 1),
  supersedes_id      UUID REFERENCES clinical_notes(id),
  status             note_status NOT NULL,
  provenance         provenance NOT NULL,
  ai_run_id          UUID REFERENCES ai_runs(id),
  body_enc           BYTEA NOT NULL,          -- SOAP JSON, encrypted by the API
  approved_by_user_id UUID REFERENCES users(id),
  approved_at        TIMESTAMPTZ,
  signed_by_user_id  UUID REFERENCES users(id),
  signed_at          TIMESTAMPTZ,
  signature_method   sign_method,
  signature_ref      TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (encounter_id, version),
  CHECK (provenance NOT IN ('ai','ai_edited') OR ai_run_id IS NOT NULL),
  CHECK (status <> 'ai_draft' OR provenance = 'ai'),
  CHECK (status NOT IN ('approved','signed','amended') OR (approved_by_user_id IS NOT NULL AND approved_at IS NOT NULL)),
  CHECK (status NOT IN ('signed','amended') OR (signed_by_user_id IS NOT NULL AND signed_at IS NOT NULL AND signature_method IS NOT NULL AND signature_ref IS NOT NULL)),
  CHECK (signed_by_user_id IS NULL OR signed_by_user_id = approved_by_user_id),
  CHECK (signed_at IS NULL OR signed_at >= approved_at)
);
CREATE INDEX notes_patient_idx ON clinical_notes (patient_id, status);

-- Allowed transitions; the approver must be the encounter's doctor, verified, with aal2.
CREATE OR REPLACE FUNCTION doctor_can_approve(enc UUID, approver UUID) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT approver = ctx_user() AND ctx_aal() = 'aal2' AND EXISTS (
    SELECT 1 FROM encounters e JOIN doctors d ON d.id = e.doctor_id
    WHERE e.id = enc AND d.user_id = approver AND d.status = 'verified' AND e.tenant_id = ctx_tenant()) $$;

CREATE OR REPLACE FUNCTION note_transition() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status NOT IN ('ai_draft','draft') THEN
      RAISE EXCEPTION 'note must start as ai_draft or draft';
    END IF;
    IF NEW.status = 'ai_draft' AND current_user <> 'mb_ai' AND current_setting('app.allow_ai_insert', true) IS DISTINCT FROM 'on' THEN
      RAISE EXCEPTION 'only the AI worker creates ai_draft notes';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.status IN ('signed','discarded','amended') AND NEW IS DISTINCT FROM OLD
     AND NOT (OLD.status = 'signed' AND NEW.status = 'amended' AND NEW.body_enc = OLD.body_enc) THEN
    RAISE EXCEPTION 'note % is locked (status %)', OLD.id, OLD.status;
  END IF;
  IF NEW.status <> OLD.status AND NOT (
       (OLD.status = 'ai_draft' AND NEW.status IN ('draft','discarded'))
    OR (OLD.status = 'draft'    AND NEW.status IN ('approved','discarded'))
    OR (OLD.status = 'approved' AND NEW.status IN ('draft','signed'))
    OR (OLD.status = 'signed'   AND NEW.status = 'amended')) THEN
    RAISE EXCEPTION 'illegal note transition % -> %', OLD.status, NEW.status;
  END IF;
  IF OLD.status = 'ai_draft' AND NEW.status = 'draft' AND NEW.provenance = 'ai' AND NEW.body_enc <> OLD.body_enc THEN
    NEW.provenance := 'ai_edited';
  END IF;
  IF NEW.status = 'approved' AND OLD.status <> 'approved' AND NOT doctor_can_approve(NEW.encounter_id, NEW.approved_by_user_id) THEN
    RAISE EXCEPTION 'approval needs the treating verified doctor with MFA';
  END IF;
  IF NEW.status = 'draft' THEN
    NEW.approved_by_user_id := NULL; NEW.approved_at := NULL;
  END IF;
  IF NEW.status = 'signed' AND OLD.status = 'approved' AND NEW.signed_by_user_id IS DISTINCT FROM ctx_user() THEN
    RAISE EXCEPTION 'only the approving doctor signs';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER note_transition_trg BEFORE INSERT OR UPDATE ON clinical_notes FOR EACH ROW EXECUTE FUNCTION note_transition();

-- =====================================================================
-- 6. Medicines catalog, prescriptions (mandatory approval), items
-- =====================================================================
CREATE TABLE medicine_catalog (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  generic_name    TEXT NOT NULL,
  brand_names     TEXT[] NOT NULL DEFAULT '{}',
  rxnorm_cui      TEXT,
  tm_list         tm_list NOT NULL DEFAULT 'not_listed',
  schedule_x      BOOLEAN NOT NULL DEFAULT false,
  ndps            BOOLEAN NOT NULL DEFAULT false,
  reviewed_by_pharmacist BOOLEAN NOT NULL DEFAULT false,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (NOT (schedule_x OR ndps) OR tm_list = 'prohibited')
);

CREATE TABLE prescriptions (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           UUID NOT NULL REFERENCES tenants(id),
  encounter_id        UUID NOT NULL REFERENCES encounters(id),
  patient_id          UUID NOT NULL REFERENCES patients(id),
  doctor_id           UUID NOT NULL REFERENCES doctors(id),
  status              rx_status NOT NULL,
  provenance          provenance NOT NULL,
  ai_run_id           UUID REFERENCES ai_runs(id),
  diagnosis_enc       BYTEA,
  advice_enc          BYTEA,
  rule_check_passed   BOOLEAN NOT NULL DEFAULT false,
  approved_by_user_id UUID REFERENCES users(id),
  approved_at         TIMESTAMPTZ,
  signed_by_user_id   UUID REFERENCES users(id),
  signed_at           TIMESTAMPTZ,
  signature_method    sign_method,
  signature_ref       TEXT,
  pdf_document_id     UUID,
  issued_at           TIMESTAMPTZ,
  revoked_at          TIMESTAMPTZ,
  supersedes_id       UUID REFERENCES prescriptions(id),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (provenance NOT IN ('ai','ai_edited') OR ai_run_id IS NOT NULL),
  CHECK (status <> 'ai_draft' OR provenance = 'ai'),
  CHECK (status NOT IN ('approved','signed','issued','revoked','superseded')
         OR (approved_by_user_id IS NOT NULL AND approved_at IS NOT NULL AND rule_check_passed AND diagnosis_enc IS NOT NULL)),
  CHECK (status NOT IN ('signed','issued','revoked','superseded')
         OR (signed_by_user_id = approved_by_user_id AND signed_at >= approved_at AND signature_method IS NOT NULL AND signature_ref IS NOT NULL)),
  CHECK (status NOT IN ('issued') OR (issued_at IS NOT NULL AND pdf_document_id IS NOT NULL)),
  CHECK (status <> 'revoked' OR revoked_at IS NOT NULL)
);
CREATE INDEX rx_patient_idx ON prescriptions (patient_id, status);

CREATE TABLE prescription_items (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       UUID NOT NULL REFERENCES tenants(id),
  prescription_id UUID NOT NULL REFERENCES prescriptions(id) ON DELETE CASCADE,
  medicine_id     UUID REFERENCES medicine_catalog(id),
  name_as_written TEXT NOT NULL,
  strength        TEXT,
  dose_text       TEXT NOT NULL,            -- stored exactly as the doctor wrote it
  frequency_text  TEXT NOT NULL,
  duration_days   SMALLINT CHECK (duration_days BETWEEN 1 AND 365),
  instructions    TEXT,
  tm_list_at_issue tm_list NOT NULL,
  provenance      provenance NOT NULL,
  ai_run_id       UUID REFERENCES ai_runs(id),
  doctor_reviewed BOOLEAN NOT NULL DEFAULT false,   -- per-item tick in the UI
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (tm_list_at_issue <> 'prohibited'),
  CHECK (provenance NOT IN ('ai','ai_edited') OR ai_run_id IS NOT NULL)
);

CREATE OR REPLACE FUNCTION rx_transition() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE unreviewed INT;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status NOT IN ('ai_draft','draft') THEN RAISE EXCEPTION 'prescription must start as ai_draft or draft'; END IF;
    IF NEW.status = 'ai_draft' AND current_user <> 'mb_ai' AND current_setting('app.allow_ai_insert', true) IS DISTINCT FROM 'on' THEN
      RAISE EXCEPTION 'only the AI worker creates ai_draft prescriptions';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.status <> OLD.status AND NOT (
       (OLD.status = 'ai_draft' AND NEW.status IN ('draft','discarded'))
    OR (OLD.status = 'draft'    AND NEW.status IN ('approved','discarded'))
    OR (OLD.status = 'approved' AND NEW.status IN ('draft','signed'))
    OR (OLD.status = 'signed'   AND NEW.status IN ('issued','revoked'))
    OR (OLD.status = 'issued'   AND NEW.status IN ('revoked','superseded'))) THEN
    RAISE EXCEPTION 'illegal prescription transition % -> %', OLD.status, NEW.status;
  END IF;
  IF OLD.status IN ('signed','issued','revoked','superseded','discarded')
     AND (NEW.diagnosis_enc IS DISTINCT FROM OLD.diagnosis_enc OR NEW.advice_enc IS DISTINCT FROM OLD.advice_enc
          OR NEW.approved_by_user_id IS DISTINCT FROM OLD.approved_by_user_id OR NEW.signed_by_user_id IS DISTINCT FROM OLD.signed_by_user_id) THEN
    RAISE EXCEPTION 'prescription % is locked', OLD.id;
  END IF;
  IF NEW.status = 'approved' AND OLD.status = 'draft' THEN
    IF NOT doctor_can_approve(NEW.encounter_id, NEW.approved_by_user_id) THEN
      RAISE EXCEPTION 'approval needs the treating verified doctor with MFA';
    END IF;
    SELECT count(*) INTO unreviewed FROM prescription_items WHERE prescription_id = NEW.id AND NOT doctor_reviewed;
    IF unreviewed > 0 THEN RAISE EXCEPTION '% item(s) not reviewed by the doctor', unreviewed; END IF;
    IF NOT EXISTS (SELECT 1 FROM prescription_items WHERE prescription_id = NEW.id) THEN
      RAISE EXCEPTION 'prescription has no items';
    END IF;
  END IF;
  IF NEW.status = 'draft' THEN NEW.approved_by_user_id := NULL; NEW.approved_at := NULL; END IF;
  IF NEW.status = 'signed' AND OLD.status = 'approved' AND NEW.signed_by_user_id IS DISTINCT FROM ctx_user() THEN
    RAISE EXCEPTION 'only the approving doctor signs';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER rx_transition_trg BEFORE INSERT OR UPDATE ON prescriptions FOR EACH ROW EXECUTE FUNCTION rx_transition();

-- Items can change only while the prescription is a draft; prohibited catalogue items are refused.
CREATE OR REPLACE FUNCTION rx_item_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE st rx_status; lst tm_list;
BEGIN
  SELECT status INTO st FROM prescriptions WHERE id = coalesce(NEW.prescription_id, OLD.prescription_id);
  IF st NOT IN ('ai_draft','draft') THEN RAISE EXCEPTION 'items are locked once a prescription is approved'; END IF;
  IF TG_OP <> 'DELETE' AND NEW.medicine_id IS NOT NULL THEN
    SELECT tm_list INTO lst FROM medicine_catalog WHERE id = NEW.medicine_id;
    IF lst = 'prohibited' THEN RAISE EXCEPTION 'prohibited medicine for telemedicine (Schedule X / NDPS)'; END IF;
    NEW.tm_list_at_issue := lst;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.provenance = 'ai' AND (NEW.dose_text, NEW.frequency_text, NEW.name_as_written) IS DISTINCT FROM (OLD.dose_text, OLD.frequency_text, OLD.name_as_written) THEN
    NEW.provenance := 'ai_edited';
  END IF;
  RETURN coalesce(NEW, OLD);
END $$;
CREATE TRIGGER rx_item_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON prescription_items FOR EACH ROW EXECUTE FUNCTION rx_item_guard();

-- =====================================================================
-- 7. Documents, reports, OCR, medications, reminders
-- =====================================================================
CREATE TABLE documents (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        UUID NOT NULL REFERENCES tenants(id),
  patient_id       UUID REFERENCES patients(id),
  kind             doc_kind NOT NULL,
  object_key       TEXT NOT NULL UNIQUE,     -- opaque, tenant-prefixed, no names
  storage_region   TEXT NOT NULL DEFAULT 'ap-south-1' CHECK (storage_region = 'ap-south-1'),
  sha256           BYTEA NOT NULL,
  bytes            BIGINT NOT NULL CHECK (bytes > 0 AND bytes <= 26214400),
  wrapped_dek      BYTEA NOT NULL,
  uploaded_by      UUID NOT NULL REFERENCES users(id),
  retention_until  DATE,
  legal_hold       BOOLEAN NOT NULL DEFAULT false,
  deleted_at       TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (kind = 'doctor_evidence' OR patient_id IS NOT NULL)
);
CREATE INDEX docs_patient_idx ON documents (patient_id, kind) WHERE deleted_at IS NULL;
ALTER TABLE prescriptions ADD CONSTRAINT rx_pdf_fk FOREIGN KEY (pdf_document_id) REFERENCES documents(id);
ALTER TABLE doctor_verifications ADD CONSTRAINT dv_evidence_fk FOREIGN KEY (evidence_document_id) REFERENCES documents(id);

CREATE TABLE reports (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     UUID NOT NULL REFERENCES tenants(id),
  patient_id    UUID NOT NULL REFERENCES patients(id),
  document_id   UUID REFERENCES documents(id),     -- NULL: v1 device-only flow, file never uploaded
  report_date   DATE NOT NULL,
  lab_name      TEXT,
  source        TEXT NOT NULL CHECK (source IN ('pdf','image','manual','demo','imported','abdm')),
  confirmed_by  UUID NOT NULL REFERENCES users(id), -- v1 rule: the person confirms every value
  confirmed_at  TIMESTAMPTZ NOT NULL,
  legacy_device_id TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (patient_id, legacy_device_id)
);
CREATE INDEX reports_patient_idx ON reports (patient_id, report_date DESC);

CREATE TABLE report_values (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID NOT NULL REFERENCES tenants(id),
  report_id   UUID NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  patient_id  UUID NOT NULL REFERENCES patients(id),
  test_id     TEXT,                 -- lab_catalog id from v1 when recognised
  name        TEXT NOT NULL,
  value       NUMERIC,
  value_text  TEXT NOT NULL,
  comparator  TEXT CHECK (comparator IN ('<','>')),
  unit        TEXT NOT NULL DEFAULT '',
  ref_low     NUMERIC,
  ref_high    NUMERIC,
  ref_text    TEXT,
  unreadable  BOOLEAN NOT NULL DEFAULT false,
  flag        TEXT NOT NULL CHECK (flag IN ('low','normal','high','unknown')),
  provenance  provenance NOT NULL DEFAULT 'device_ocr',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (NOT unreadable OR value IS NULL),       -- unreadable values are never guessed
  CHECK (ref_low IS NULL OR ref_high IS NULL OR ref_low <= ref_high)
);
CREATE INDEX rv_patient_test_idx ON report_values (patient_id, test_id);

CREATE TABLE ocr_results (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    UUID NOT NULL REFERENCES tenants(id),
  patient_id   UUID NOT NULL REFERENCES patients(id),
  report_id    UUID REFERENCES reports(id),
  engine       TEXT NOT NULL CHECK (engine IN ('pdfjs_text','tesseract_js','manual')),
  engine_version TEXT NOT NULL,
  ran_on       TEXT NOT NULL DEFAULT 'device' CHECK (ran_on IN ('device','server')),
  mean_confidence NUMERIC CHECK (mean_confidence BETWEEN 0 AND 100),
  values_found INT NOT NULL CHECK (values_found >= 0),
  values_unreadable INT NOT NULL CHECK (values_unreadable >= 0),
  confirmed    BOOLEAN NOT NULL DEFAULT false,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE patient_medications (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        UUID NOT NULL REFERENCES tenants(id),
  patient_id       UUID NOT NULL REFERENCES patients(id),
  medicine_id      UUID REFERENCES medicine_catalog(id),
  name_as_written  TEXT NOT NULL,
  schedule_text    TEXT NOT NULL,      -- stored exactly as written by the doctor or label
  times_local      TIME[] NOT NULL DEFAULT '{}',
  start_on         DATE,
  end_on           DATE,
  source           TEXT NOT NULL CHECK (source IN ('self','prescription','imported')),
  prescription_item_id UUID REFERENCES prescription_items(id),
  provenance       provenance NOT NULL DEFAULT 'human',
  legacy_device_id TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (end_on IS NULL OR start_on IS NULL OR end_on >= start_on),
  CHECK (source <> 'prescription' OR prescription_item_id IS NOT NULL)
);

CREATE TABLE reminders (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       UUID NOT NULL REFERENCES tenants(id),
  patient_id      UUID NOT NULL REFERENCES patients(id),
  recipient_user_id UUID NOT NULL REFERENCES users(id),
  medication_id   UUID REFERENCES patient_medications(id),
  appointment_id  UUID REFERENCES appointments(id),
  channel         notify_channel NOT NULL,
  timezone        TEXT NOT NULL,
  rrule           TEXT NOT NULL,
  next_fire_at    TIMESTAMPTZ,
  consent_id      UUID REFERENCES consents(id),
  active          BOOLEAN NOT NULL DEFAULT true,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(medication_id, appointment_id) = 1),
  CHECK (channel NOT IN ('whatsapp','sms') OR consent_id IS NOT NULL)
);
CREATE INDEX reminders_due_idx ON reminders (next_fire_at) WHERE active;

-- =====================================================================
-- 8. Payments (provider references only) and webhook inbox
-- =====================================================================
CREATE TABLE payments (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           UUID NOT NULL REFERENCES tenants(id),
  appointment_id      UUID NOT NULL REFERENCES appointments(id),
  payer_user_id       UUID NOT NULL REFERENCES users(id),
  provider            TEXT NOT NULL CHECK (provider IN ('mock','razorpay_test','razorpay_live','doctor_direct_link')),
  provider_order_id   TEXT,
  provider_payment_id TEXT,
  amount_paise        BIGINT NOT NULL CHECK (amount_paise > 0),
  currency            CHAR(3) NOT NULL DEFAULT 'INR',
  status              pay_status NOT NULL DEFAULT 'created',
  international       BOOLEAN NOT NULL DEFAULT false,
  idempotency_key     TEXT NOT NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, idempotency_key),
  UNIQUE (provider, provider_order_id),
  UNIQUE (provider, provider_payment_id)
);

CREATE TABLE webhook_events (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       UUID REFERENCES tenants(id),         -- resolved after verification
  source          TEXT NOT NULL CHECK (source IN ('razorpay','whatsapp','email','esign')),
  provider_event_id TEXT NOT NULL,
  signature_ok    BOOLEAN NOT NULL,
  event_type      TEXT NOT NULL,
  payload_sha256  BYTEA NOT NULL,
  payload_min     JSONB NOT NULL DEFAULT '{}'::jsonb,  -- ids and status only, no PII
  received_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  processed_at    TIMESTAMPTZ,
  attempts        INT NOT NULL DEFAULT 0,
  UNIQUE (source, provider_event_id)                     -- exactly-once processing
);

-- =====================================================================
-- 9. Data subject requests, audit log
-- =====================================================================
CREATE TABLE deletion_requests (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    UUID NOT NULL REFERENCES tenants(id),
  patient_id   UUID NOT NULL REFERENCES patients(id),
  requested_by UUID NOT NULL REFERENCES users(id),
  status       TEXT NOT NULL DEFAULT 'received' CHECK (status IN ('received','notice_sent','in_progress','done','partially_retained','rejected')),
  notice_sent_at TIMESTAMPTZ,
  execute_after  TIMESTAMPTZ,
  retained_reason TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (execute_after IS NULL OR notice_sent_at IS NULL OR execute_after >= notice_sent_at + interval '48 hours')
);

CREATE TABLE audit_log (
  id            BIGSERIAL PRIMARY KEY,
  tenant_id     UUID NOT NULL,
  occurred_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  actor_user_id UUID,
  actor_roles   TEXT,
  action        TEXT NOT NULL,      -- patient.read, note.approve, rx.sign, break_glass.read ...
  entity_type   TEXT NOT NULL,
  entity_id     TEXT,
  patient_id    UUID,
  break_glass_id UUID,
  request_id    TEXT,
  ip_hash       BYTEA,
  outcome       TEXT NOT NULL DEFAULT 'success' CHECK (outcome IN ('success','denied','error')),
  details       JSONB NOT NULL DEFAULT '{}'::jsonb,   -- never PHI values
  prev_hash     BYTEA,
  row_hash      BYTEA
);
CREATE INDEX audit_patient_idx ON audit_log (patient_id, occurred_at DESC);
CREATE INDEX audit_tenant_idx  ON audit_log (tenant_id, occurred_at DESC);
CREATE INDEX audit_actor_idx   ON audit_log (actor_user_id, occurred_at DESC);

CREATE OR REPLACE FUNCTION audit_chain() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE last BYTEA;
BEGIN
  PERFORM pg_advisory_xact_lock(727274);
  SELECT row_hash INTO last FROM audit_log ORDER BY id DESC LIMIT 1;
  NEW.prev_hash := last;
  NEW.row_hash := digest(coalesce(encode(last,'hex'),'') || NEW.tenant_id::text || NEW.occurred_at::text ||
      coalesce(NEW.actor_user_id::text,'') || NEW.action || NEW.entity_type || coalesce(NEW.entity_id,'') ||
      coalesce(NEW.patient_id::text,'') || NEW.outcome || NEW.details::text, 'sha256');
  RETURN NEW;
END $$;
CREATE TRIGGER audit_chain_trg BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION audit_chain();
CREATE OR REPLACE FUNCTION audit_no_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'audit_log is append-only'; END $$;
CREATE TRIGGER audit_no_update BEFORE UPDATE OR DELETE ON audit_log FOR EACH ROW EXECUTE FUNCTION audit_no_change();
CREATE TRIGGER audit_no_truncate BEFORE TRUNCATE ON audit_log FOR EACH STATEMENT EXECUTE FUNCTION audit_no_change();

-- updated_at triggers
DO $$ DECLARE t TEXT; BEGIN
  FOR t IN SELECT c.table_name FROM information_schema.columns c
           WHERE c.table_schema = 'mb' AND c.column_name = 'updated_at' LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON mb.%I FOR EACH ROW EXECUTE FUNCTION mb.touch_updated_at()', t || '_touch', t);
  END LOOP;
END $$;

-- =====================================================================
-- 10. Grants to database roles
-- =====================================================================
GRANT USAGE ON SCHEMA mb TO mb_app, mb_ai, mb_job;
GRANT SELECT ON roles, permissions, role_permissions, plans, plan_features, feature_flags, medicine_catalog TO mb_app, mb_ai, mb_job;
GRANT SELECT, INSERT, UPDATE ON
  tenants, users, user_devices, memberships, tenant_subscriptions, flag_overrides,
  patients, consents, family_links, access_grants, break_glass_sessions,
  clinics, doctors, doctor_verifications, clinic_doctors, schedules, slots, appointments,
  encounters, ai_runs, clinical_notes, prescriptions, prescription_items,
  documents, reports, report_values, ocr_results, patient_medications, reminders,
  payments, webhook_events, deletion_requests TO mb_app;
GRANT DELETE ON prescription_items, user_devices TO mb_app;
GRANT SELECT, INSERT ON audit_log TO mb_app, mb_ai, mb_job;
GRANT USAGE ON SEQUENCE audit_log_id_seq TO mb_app, mb_ai, mb_job;
REVOKE UPDATE, DELETE, TRUNCATE ON audit_log FROM PUBLIC, mb_app, mb_ai, mb_job;
-- AI worker: create drafts and runs only, never change status.
GRANT SELECT ON encounters, patients, consents, access_grants, memberships, doctors, tenants, medicine_catalog TO mb_ai;
GRANT INSERT ON ai_runs, clinical_notes, prescriptions, prescription_items TO mb_ai;
GRANT SELECT ON ai_runs, clinical_notes, prescriptions, prescription_items TO mb_ai;
-- Jobs: retention and expiry.
GRANT SELECT, UPDATE ON access_grants, family_links, documents, deletion_requests, reminders, slots TO mb_job;

-- =====================================================================
-- 11. Row-level security
-- =====================================================================
DO $$ DECLARE t TEXT; BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'mb'
           AND tablename NOT IN ('roles','permissions','role_permissions','plans','plan_features','feature_flags','medicine_catalog') LOOP
    EXECUTE format('ALTER TABLE mb.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE mb.%I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;

-- Tenants and membership
CREATE POLICY tenants_member ON tenants FOR SELECT USING (
  is_platform_admin() OR EXISTS (SELECT 1 FROM memberships m WHERE m.tenant_id = tenants.id AND m.user_id = ctx_user() AND m.status = 'active'));
CREATE POLICY tenants_admin_upd ON tenants FOR UPDATE USING (is_platform_admin() OR (id = ctx_tenant() AND has_role('tenant_admin')));
CREATE POLICY tenants_admin_ins ON tenants FOR INSERT WITH CHECK (is_platform_admin());

CREATE POLICY users_self ON users FOR SELECT USING (id = ctx_user() OR is_platform_admin()
  OR EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = users.id AND m.tenant_id = ctx_tenant()) AND has_role('tenant_admin'));
CREATE POLICY users_self_upd ON users FOR UPDATE USING (id = ctx_user());
CREATE POLICY users_ins ON users FOR INSERT WITH CHECK (current_setting('app.signup', true) = 'on' OR is_platform_admin());

CREATE POLICY devices_self ON user_devices FOR ALL USING (user_id = ctx_user()) WITH CHECK (user_id = ctx_user());

CREATE POLICY memberships_read ON memberships FOR SELECT USING (
  user_id = ctx_user() OR (tenant_id = ctx_tenant() AND has_role('tenant_admin')) OR is_platform_admin());
CREATE POLICY memberships_write ON memberships FOR INSERT WITH CHECK (
  (tenant_id = ctx_tenant() AND has_role('tenant_admin') AND role_code NOT IN ('platform_admin','platform_support','auditor')) OR is_platform_admin());
CREATE POLICY memberships_upd ON memberships FOR UPDATE USING (
  (tenant_id = ctx_tenant() AND has_role('tenant_admin')) OR is_platform_admin());

CREATE POLICY subs_read ON tenant_subscriptions FOR SELECT USING (tenant_id = ctx_tenant() OR is_platform_admin());
CREATE POLICY subs_write ON tenant_subscriptions FOR ALL USING (is_platform_admin()) WITH CHECK (is_platform_admin());
CREATE POLICY flags_read ON flag_overrides FOR SELECT USING (tenant_id IS NULL OR tenant_id = ctx_tenant() OR is_platform_admin());
CREATE POLICY flags_write ON flag_overrides FOR ALL USING (is_platform_admin() AND ctx_aal() = 'aal2') WITH CHECK (is_platform_admin() AND ctx_aal() = 'aal2');

-- Patients: owner, family (view_summary), grant (demographics), break-glass.
CREATE POLICY patients_read ON patients FOR SELECT USING (can_read(id, 'demographics'));
CREATE POLICY patients_ins ON patients FOR INSERT WITH CHECK (ctx_user() IN (owner_user_id, guardian_user_id) AND tenant_id = platform_tenant());
CREATE POLICY patients_upd ON patients FOR UPDATE USING (is_owner(id));

CREATE POLICY consents_read ON consents FOR SELECT USING (is_owner(patient_id) OR given_by_user_id = ctx_user()
  OR (tenant_id = ctx_tenant() AND has_grant(patient_id, 'demographics')));
CREATE POLICY consents_ins ON consents FOR INSERT WITH CHECK (is_owner(patient_id) AND given_by_user_id = ctx_user());
CREATE POLICY consents_withdraw ON consents FOR UPDATE USING (is_owner(patient_id)) WITH CHECK (is_owner(patient_id));

CREATE POLICY family_read ON family_links FOR SELECT USING (is_owner(patient_id) OR member_user_id = ctx_user());
CREATE POLICY family_owner_write ON family_links FOR INSERT WITH CHECK (is_owner(patient_id));
CREATE POLICY family_owner_upd ON family_links FOR UPDATE USING (is_owner(patient_id) OR member_user_id = ctx_user());

CREATE POLICY grants_read ON access_grants FOR SELECT USING (is_owner(patient_id) OR grantee_user_id = ctx_user()
  OR (tenant_id = ctx_tenant() AND has_role('tenant_admin')));
CREATE POLICY grants_ins ON access_grants FOR INSERT WITH CHECK (
  tenant_id = ctx_tenant() AND (is_owner(patient_id) OR family_scope(patient_id, 'book_appointments') OR has_role('front_desk') OR has_role('doctor')));
CREATE POLICY grants_upd ON access_grants FOR UPDATE USING (is_owner(patient_id) OR (tenant_id = ctx_tenant() AND has_role('tenant_admin')));

CREATE POLICY bg_read ON break_glass_sessions FOR SELECT USING (is_platform_admin() OR is_owner(patient_id));
CREATE POLICY bg_ins ON break_glass_sessions FOR INSERT WITH CHECK (is_platform_admin() AND requester_user_id = ctx_user() AND ctx_aal() = 'aal2');
CREATE POLICY bg_approve ON break_glass_sessions FOR UPDATE USING (is_platform_admin() AND requester_user_id <> ctx_user() AND ctx_aal() = 'aal2');

-- Clinics, doctors, schedules, slots: tenant scoped. Public directory reads go through a view.
CREATE POLICY clinics_tenant ON clinics FOR ALL USING (tenant_id = ctx_tenant()) WITH CHECK (tenant_id = ctx_tenant() AND has_role('tenant_admin'));
CREATE POLICY doctors_tenant ON doctors FOR SELECT USING (tenant_id = ctx_tenant() OR user_id = ctx_user() OR is_platform_admin() OR status = 'verified');
CREATE POLICY doctors_write ON doctors FOR INSERT WITH CHECK (tenant_id = ctx_tenant() AND (has_role('tenant_admin') OR user_id = ctx_user()) AND status IN ('applied','under_review'));
CREATE POLICY doctors_upd ON doctors FOR UPDATE USING (is_platform_admin() OR (tenant_id = ctx_tenant() AND (has_role('tenant_admin') OR user_id = ctx_user())));
-- Only platform admins move a doctor to verified (column-level rule enforced in trigger below).
CREATE OR REPLACE FUNCTION doctor_status_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status IN ('verified','suspended','rejected') AND NOT is_platform_admin() THEN
    RAISE EXCEPTION 'only platform admins change verification status';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER doctor_status_guard_trg BEFORE UPDATE ON doctors FOR EACH ROW EXECUTE FUNCTION doctor_status_guard();

CREATE POLICY dv_platform ON doctor_verifications FOR ALL USING (is_platform_admin()) WITH CHECK (is_platform_admin());
CREATE POLICY dv_own ON doctor_verifications FOR SELECT USING (EXISTS (SELECT 1 FROM doctors d WHERE d.id = doctor_id AND d.user_id = ctx_user()));
CREATE POLICY clinic_doctors_tenant ON clinic_doctors FOR ALL USING (tenant_id = ctx_tenant()) WITH CHECK (tenant_id = ctx_tenant() AND has_role('tenant_admin'));
CREATE POLICY schedules_tenant ON schedules FOR ALL USING (tenant_id = ctx_tenant())
  WITH CHECK (tenant_id = ctx_tenant() AND (has_role('tenant_admin') OR has_role('front_desk') OR has_role('doctor_assistant')
              OR EXISTS (SELECT 1 FROM doctors d WHERE d.id = doctor_id AND d.user_id = ctx_user())));
CREATE POLICY slots_read ON slots FOR SELECT USING (tenant_id = ctx_tenant() OR status = 'open');
CREATE POLICY slots_write ON slots FOR ALL USING (tenant_id = ctx_tenant()) WITH CHECK (tenant_id = ctx_tenant());

-- Appointments: patient side by patient access; tenant staff by tenant (metadata view for admins).
CREATE POLICY appt_patient ON appointments FOR SELECT USING (can_read(patient_id, 'appointments'));
CREATE POLICY appt_tenant_staff ON appointments FOR SELECT USING (tenant_id = ctx_tenant()
  AND (has_role('front_desk') OR has_role('doctor_assistant') OR EXISTS (SELECT 1 FROM doctors d WHERE d.id = doctor_id AND d.user_id = ctx_user())));
CREATE POLICY appt_book ON appointments FOR INSERT WITH CHECK (can_write(patient_id, 'appointments') OR (tenant_id = ctx_tenant() AND has_role('front_desk')));
CREATE POLICY appt_upd ON appointments FOR UPDATE USING (can_write(patient_id, 'appointments') OR tenant_id = ctx_tenant());

-- Encounters: treating doctor in tenant with a grant; patient/family read closed encounters.
CREATE POLICY enc_doctor ON encounters FOR ALL USING (tenant_id = ctx_tenant() AND has_grant(patient_id, 'notes'))
  WITH CHECK (tenant_id = ctx_tenant() AND has_grant(patient_id, 'notes') AND has_role('doctor'));
CREATE POLICY enc_patient ON encounters FOR SELECT USING (status = 'closed' AND (is_owner(patient_id) OR family_scope(patient_id, 'view_prescriptions')));
CREATE POLICY enc_ai ON encounters FOR SELECT TO mb_ai USING (true);

-- AI runs: own runs, tenant admins (metadata), platform admins (metadata).
CREATE POLICY ai_runs_read ON ai_runs FOR SELECT USING (user_id = ctx_user() OR (tenant_id = ctx_tenant() AND has_role('tenant_admin')) OR is_platform_admin());
CREATE POLICY ai_runs_ins ON ai_runs FOR INSERT WITH CHECK (tenant_id = ctx_tenant() OR current_user = 'mb_ai');
CREATE POLICY ai_runs_ai_read ON ai_runs FOR SELECT TO mb_ai USING (true);

-- Clinical notes: patients and family see SIGNED only. Doctors see all states inside the grant. Authors keep read.
CREATE POLICY notes_patient ON clinical_notes FOR SELECT USING (status IN ('signed','amended') AND (is_owner(patient_id) OR family_scope(patient_id, 'view_prescriptions') OR break_glass_ok(patient_id)));
CREATE POLICY notes_doctor ON clinical_notes FOR SELECT USING (tenant_id = ctx_tenant() AND (has_grant(patient_id, 'notes')
  OR EXISTS (SELECT 1 FROM doctors d WHERE d.id = author_doctor_id AND d.user_id = ctx_user())));
CREATE POLICY notes_doctor_ins ON clinical_notes FOR INSERT WITH CHECK (tenant_id = ctx_tenant() AND has_role('doctor') AND has_grant(patient_id, 'notes') AND status = 'draft');
CREATE POLICY notes_doctor_upd ON clinical_notes FOR UPDATE USING (tenant_id = ctx_tenant() AND has_role('doctor') AND has_grant(patient_id, 'notes'));
CREATE POLICY notes_ai_ins ON clinical_notes FOR INSERT TO mb_ai WITH CHECK (status = 'ai_draft' AND provenance = 'ai');
CREATE POLICY notes_ai_read ON clinical_notes FOR SELECT TO mb_ai USING (status = 'ai_draft');

-- Prescriptions: same pattern. Patients and family never see drafts or approved-but-unsigned.
CREATE POLICY rx_patient ON prescriptions FOR SELECT USING (status IN ('signed','issued','revoked','superseded') AND can_read(patient_id, 'prescriptions'));
CREATE POLICY rx_doctor ON prescriptions FOR SELECT USING (tenant_id = ctx_tenant() AND (has_grant(patient_id, 'prescriptions')
  OR EXISTS (SELECT 1 FROM doctors d WHERE d.id = doctor_id AND d.user_id = ctx_user())));
CREATE POLICY rx_doctor_ins ON prescriptions FOR INSERT WITH CHECK (tenant_id = ctx_tenant() AND has_role('doctor') AND has_grant(patient_id, 'prescriptions') AND status = 'draft');
CREATE POLICY rx_doctor_upd ON prescriptions FOR UPDATE USING (tenant_id = ctx_tenant() AND has_role('doctor') AND has_grant(patient_id, 'prescriptions'));
CREATE POLICY rx_ai_ins ON prescriptions FOR INSERT TO mb_ai WITH CHECK (status = 'ai_draft' AND provenance = 'ai');
CREATE POLICY rx_ai_read ON prescriptions FOR SELECT TO mb_ai USING (status = 'ai_draft');

CREATE POLICY rxi_read ON prescription_items FOR SELECT USING (EXISTS (SELECT 1 FROM prescriptions p WHERE p.id = prescription_id));  -- inherits rx visibility
CREATE POLICY rxi_doctor_write ON prescription_items FOR ALL USING (tenant_id = ctx_tenant() AND has_role('doctor')
  AND EXISTS (SELECT 1 FROM prescriptions p WHERE p.id = prescription_id AND has_grant(p.patient_id, 'prescriptions')))
  WITH CHECK (tenant_id = ctx_tenant() AND has_role('doctor'));
CREATE POLICY rxi_ai_ins ON prescription_items FOR INSERT TO mb_ai WITH CHECK (provenance = 'ai' AND NOT doctor_reviewed);
CREATE POLICY rxi_ai_read ON prescription_items FOR SELECT TO mb_ai USING (true);

-- Records
CREATE POLICY docs_read ON documents FOR SELECT USING (
  (patient_id IS NOT NULL AND can_read(patient_id, 'reports')) OR (kind = 'doctor_evidence' AND is_platform_admin()) OR uploaded_by = ctx_user());
CREATE POLICY docs_ins ON documents FOR INSERT WITH CHECK (uploaded_by = ctx_user() AND (patient_id IS NULL OR can_write(patient_id, 'reports') OR has_grant(patient_id, 'prescriptions')));
CREATE POLICY docs_upd ON documents FOR UPDATE USING (patient_id IS NOT NULL AND is_owner(patient_id));
CREATE POLICY reports_read ON reports FOR SELECT USING (can_read(patient_id, 'reports'));
CREATE POLICY reports_write ON reports FOR INSERT WITH CHECK (can_write(patient_id, 'reports') AND confirmed_by = ctx_user());
CREATE POLICY reports_upd ON reports FOR UPDATE USING (can_write(patient_id, 'reports'));
CREATE POLICY rv_read ON report_values FOR SELECT USING (can_read(patient_id, 'reports'));
CREATE POLICY rv_write ON report_values FOR INSERT WITH CHECK (can_write(patient_id, 'reports'));
CREATE POLICY ocr_read ON ocr_results FOR SELECT USING (can_read(patient_id, 'reports'));
CREATE POLICY ocr_write ON ocr_results FOR INSERT WITH CHECK (can_write(patient_id, 'reports'));
CREATE POLICY meds_read ON patient_medications FOR SELECT USING (can_read(patient_id, 'medicines'));
CREATE POLICY meds_write ON patient_medications FOR INSERT WITH CHECK (can_write(patient_id, 'medicines'));
CREATE POLICY meds_upd ON patient_medications FOR UPDATE USING (can_write(patient_id, 'medicines'));
CREATE POLICY rem_read ON reminders FOR SELECT USING (recipient_user_id = ctx_user() OR is_owner(patient_id));
CREATE POLICY rem_write ON reminders FOR INSERT WITH CHECK (is_owner(patient_id) OR (recipient_user_id = ctx_user() AND family_scope(patient_id, 'receive_notifications')));
CREATE POLICY rem_upd ON reminders FOR UPDATE USING (recipient_user_id = ctx_user() OR is_owner(patient_id));

-- Payments: payer, patient owner, tenant billing roles. Admins see provider refs, not clinical data (none here).
CREATE POLICY pay_read ON payments FOR SELECT USING (payer_user_id = ctx_user()
  OR (tenant_id = ctx_tenant() AND (has_role('billing_admin') OR has_role('tenant_admin') OR has_role('front_desk'))) OR is_platform_admin());
CREATE POLICY pay_ins ON payments FOR INSERT WITH CHECK (payer_user_id = ctx_user() OR (tenant_id = ctx_tenant() AND has_role('front_desk')));
CREATE POLICY pay_upd ON payments FOR UPDATE USING (current_setting('app.webhook', true) = 'on' OR (tenant_id = ctx_tenant() AND has_role('billing_admin') AND ctx_aal() = 'aal2'));
CREATE POLICY wh_system ON webhook_events FOR ALL USING (current_setting('app.webhook', true) = 'on' OR is_platform_admin())
  WITH CHECK (current_setting('app.webhook', true) = 'on');

CREATE POLICY del_owner ON deletion_requests FOR ALL USING (is_owner(patient_id) OR is_platform_admin()) WITH CHECK (is_owner(patient_id) AND requested_by = ctx_user());

-- Audit: insert by everyone (the API writes it); read own access report, tenant actions, platform auditor.
CREATE POLICY audit_insert ON audit_log FOR INSERT WITH CHECK (true);
CREATE POLICY audit_read ON audit_log FOR SELECT USING (
  is_platform_admin() OR has_role('auditor')
  OR (patient_id IS NOT NULL AND is_owner(patient_id))
  OR actor_user_id = ctx_user()
  OR (tenant_id = ctx_tenant() AND has_role('tenant_admin')));

-- Jobs role bypasses patient predicates only for retention tables.
CREATE POLICY job_grants ON access_grants FOR ALL TO mb_job USING (true) WITH CHECK (true);
CREATE POLICY job_family ON family_links FOR ALL TO mb_job USING (true) WITH CHECK (true);
CREATE POLICY job_docs ON documents FOR ALL TO mb_job USING (true) WITH CHECK (true);
CREATE POLICY job_del ON deletion_requests FOR ALL TO mb_job USING (true) WITH CHECK (true);
CREATE POLICY job_rem ON reminders FOR ALL TO mb_job USING (true) WITH CHECK (true);
CREATE POLICY job_slots ON slots FOR ALL TO mb_job USING (true) WITH CHECK (true);
CREATE POLICY job_audit ON audit_log FOR INSERT TO mb_job WITH CHECK (true);

-- =====================================================================
-- 12. Views without clinical columns (admin and directory)
-- =====================================================================
CREATE VIEW v_doctor_directory WITH (security_barrier) AS
  SELECT d.id, d.tenant_id, d.display_name, d.specialties, d.languages, d.council, d.registration_number
  FROM doctors d WHERE d.status = 'verified' AND NOT d.is_synthetic;

CREATE VIEW v_appointments_admin WITH (security_invoker = true) AS
  SELECT a.id, a.tenant_id, a.doctor_id, a.mode, a.status, a.kind, s.starts_at, a.created_at
  FROM appointments a JOIN slots s ON s.id = a.slot_id;     -- no patient name, no reason

GRANT SELECT ON v_doctor_directory, v_appointments_admin TO mb_app;

-- =====================================================================
-- 13. Reference seed (no personal data)
-- =====================================================================
INSERT INTO roles (code, description, clinical, requires_mfa) VALUES
 ('patient','Person receiving care; owns their record', false, false),
 ('family_member','Relative or caregiver with consented scopes', false, false),
 ('doctor','Registered medical practitioner, verified', true, true),
 ('doctor_assistant','Scheduling and intake; no notes or prescriptions', false, true),
 ('front_desk','Bookings, check-in, payment references', false, true),
 ('tenant_admin','Clinic or organisation administration; no clinical read', false, true),
 ('billing_admin','Plans, invoices and payment references', false, true),
 ('platform_admin','RSPRS AI operations; no clinical read except break-glass', false, true),
 ('platform_support','Support tickets; no clinical read', false, true),
 ('auditor','Reads audit log only', false, true);

INSERT INTO plans (code, name, audience, is_public, price_paise) VALUES
 ('pilot_free','Pilot (free)','clinic', false, NULL),
 ('b2c_free','Patient and family (free)','b2c', true, NULL),
 ('doctor_solo','Independent doctor (not priced)','independent_doctor', false, NULL),
 ('clinic_std','Clinic (not priced)','clinic', false, NULL),
 ('org_ent','Organisation (not priced)','organisation', false, NULL);

INSERT INTO plan_features (plan_code, feature_key, enabled, limit_value) VALUES
 ('pilot_free','doctor_seats', true, 5),
 ('pilot_free','scribe', false, NULL),
 ('pilot_free','ai_questions_month', true, 500),
 ('pilot_free','whatsapp_reminders', false, NULL),
 ('b2c_free','family_links', true, 10),
 ('b2c_free','ai_questions_month', true, 100);
-- Limits above are placeholders for design and tests, not product decisions.

INSERT INTO feature_flags (key, description, default_value) VALUES
 ('adapter.payment','Payment adapter: mock | razorpay_test | razorpay_live | doctor_direct_link','"mock"'),
 ('adapter.video','Video adapter: mock | jitsi_link | meet','"mock"'),
 ('adapter.email','Email adapter: mock | resend','"mock"'),
 ('adapter.messaging','Messaging adapter: mock | whatsapp_test | whatsapp_live | sms_dlt','"mock"'),
 ('adapter.esign','Signature adapter: demo_hash | esign_sandbox | esign_live | dsc','"demo_hash"'),
 ('adapter.transcriber','Speech-to-text: mock | whisper_groq | whisper_self','"mock"'),
 ('adapter.llm_personal','Personal-data LLM lane: groq | offline','"groq"'),
 ('scribe.enabled','AI scribe in doctor app','false'),
 ('ai.ask.personal','Allow consented personal context in Ask','true'),
 ('family.nri','MedBridge Global NRI features','true'),
 ('abdm.enabled','ABDM / FHIR exchange','false'),
 ('demo.role_switcher','Simulated role switcher (demo environment only)','false');

