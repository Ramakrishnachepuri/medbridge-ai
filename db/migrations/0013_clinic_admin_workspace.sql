-- MedBridge SaaS | M4 migration 0013: Clinic and Admin workspace. Synthetic data only.
--
-- Design: every admin write goes through one SECURITY DEFINER function per action (adm_*). Each one
-- checks the caller's roles in the current tenant (role_permissions, the same matrix as the API),
-- two-step sign-in (aal2) and, for sensitive actions, a fresh step-up (app.step_up), validates the
-- input, does the change and writes its own audit row. The API and the in-browser demo (PGlite) call
-- the same functions, so the rules live in one place. Direct writes by the API role (mb_app) to the
-- tables these functions own are refused by triggers, so a bug in a route cannot skip a check.
--
-- Refusals use plain messages with a prefix the API maps to a status code:
--   'forbidden: ...' 403 | 'not_found: ...' 404 | 'step_up_required: ...' 403
--   'entitlement_missing: ...' 403 | anything else 409.
-- Limits on plans below are placeholders for design and tests, not product decisions.
SET search_path = mb, public;

-- ---------------------------------------------------------------------
-- 1. Plans: placeholder features for the plans that had none (no prices, billing not active)
-- ---------------------------------------------------------------------
INSERT INTO plan_features (plan_code, feature_key, enabled, limit_value) VALUES
 ('clinic_std','doctor_seats', true, 20),
 ('clinic_std','scribe', true, NULL),
 ('clinic_std','ai_questions_month', true, 2000),
 ('doctor_solo','doctor_seats', true, 1),
 ('doctor_solo','scribe', true, NULL),
 ('doctor_solo','ai_questions_month', true, 500),
 ('org_ent','doctor_seats', true, NULL),
 ('org_ent','scribe', true, NULL),
 ('org_ent','ai_questions_month', true, NULL)
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------------
-- 2. New tables (tenant_id on every row, RLS enabled and forced, read-only to mb_app)
-- ---------------------------------------------------------------------
CREATE TYPE invite_status AS ENUM ('invited','accepted','revoked','expired');

CREATE TABLE member_invitations (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        UUID NOT NULL REFERENCES tenants(id),
  email            CITEXT NOT NULL CHECK (email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' AND length(email) <= 254),
  role_code        TEXT NOT NULL REFERENCES roles(code),
  scope            membership_scope NOT NULL DEFAULT 'tenant',
  invited_by       UUID NOT NULL REFERENCES users(id),
  status           invite_status NOT NULL DEFAULT 'invited',
  expires_at       TIMESTAMPTZ NOT NULL DEFAULT now() + interval '7 days',
  accepted_user_id UUID REFERENCES users(id),
  accepted_at      TIMESTAMPTZ,
  revoked_at       TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (role_code NOT IN ('patient','family_member')),
  CHECK (expires_at <= created_at + interval '30 days'),
  CHECK (status <> 'accepted' OR (accepted_user_id IS NOT NULL AND accepted_at IS NOT NULL)),
  CHECK (status <> 'revoked' OR revoked_at IS NOT NULL)
);
CREATE UNIQUE INDEX one_open_invite ON member_invitations (tenant_id, email, role_code) WHERE status = 'invited';

CREATE TABLE clinic_settings (
  clinic_id         UUID PRIMARY KEY REFERENCES clinics(id),
  tenant_id         UUID NOT NULL REFERENCES tenants(id),
  opening_hours     JSONB NOT NULL DEFAULT '{}'::jsonb,       -- {"1": ["09:00","13:00"], ...} ISO weekday 1 = Monday
  default_fee_paise BIGINT CHECK (default_fee_paise IS NULL OR default_fee_paise BETWEEN 0 AND 10000000),
  modes             consult_mode[] NOT NULL DEFAULT '{video}',
  front_desk_phone  TEXT CHECK (front_desk_phone IS NULL OR front_desk_phone ~ '^\+[1-9][0-9]{7,14}$'),
  token_prefix      TEXT NOT NULL DEFAULT 'A' CHECK (token_prefix ~ '^[A-Z]{1,3}$'),
  updated_by        UUID REFERENCES users(id),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (jsonb_typeof(opening_hours) = 'object'),
  CHECK (cardinality(modes) > 0)
);

CREATE TABLE schedule_exceptions (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  UUID NOT NULL REFERENCES tenants(id),
  doctor_id  UUID REFERENCES doctors(id),        -- NULL: the whole clinic or tenant
  clinic_id  UUID REFERENCES clinics(id),
  on_date    DATE NOT NULL,
  reason     TEXT NOT NULL CHECK (length(reason) BETWEEN 2 AND 80),
  created_by UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE NULLS NOT DISTINCT (tenant_id, doctor_id, clinic_id, on_date)
);

CREATE TABLE appointment_checkins (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      UUID NOT NULL REFERENCES tenants(id),
  appointment_id UUID NOT NULL UNIQUE REFERENCES appointments(id),
  token_date     DATE NOT NULL,
  token_no       INT NOT NULL CHECK (token_no BETWEEN 1 AND 9999),
  token_label    TEXT NOT NULL CHECK (token_label ~ '^[A-Z]{1,3}-[0-9]{1,4}$'),
  checked_in_by  UUID NOT NULL REFERENCES users(id),
  checked_in_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, token_date, token_no)
);

CREATE TABLE payment_refunds (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          UUID NOT NULL REFERENCES tenants(id),
  payment_id         UUID NOT NULL REFERENCES payments(id),
  amount_paise       BIGINT NOT NULL CHECK (amount_paise > 0),
  idempotency_key    TEXT NOT NULL CHECK (idempotency_key ~ '^[A-Za-z0-9_-]{8,80}$'),
  provider           TEXT NOT NULL,
  provider_refund_id TEXT,
  status             TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processed','failed')),
  reason             TEXT NOT NULL CHECK (length(reason) BETWEEN 5 AND 200),
  requested_by       UUID NOT NULL REFERENCES users(id),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, idempotency_key),
  CHECK (status <> 'processed' OR provider_refund_id IS NOT NULL)
);

ALTER TABLE doctor_verifications ADD COLUMN note TEXT CHECK (note IS NULL OR length(note) <= 300);

DO $$ DECLARE t TEXT; BEGIN
  FOREACH t IN ARRAY ARRAY['member_invitations','clinic_settings','schedule_exceptions','appointment_checkins','payment_refunds'] LOOP
    EXECUTE format('ALTER TABLE mb.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE mb.%I FORCE ROW LEVEL SECURITY', t);
    IF EXISTS (SELECT 1 FROM information_schema.columns c WHERE c.table_schema = 'mb' AND c.table_name = t AND c.column_name = 'updated_at') THEN
      EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON mb.%I FOR EACH ROW EXECUTE FUNCTION mb.touch_updated_at()', t || '_touch', t);
    END IF;
  END LOOP;
END $$;

-- Read-only for the API role: every write goes through the adm_* functions below.
GRANT SELECT ON member_invitations, clinic_settings, schedule_exceptions, appointment_checkins, payment_refunds TO mb_app;

CREATE POLICY invites_read ON member_invitations FOR SELECT USING (
  is_platform_admin() OR (tenant_id = ctx_tenant() AND has_role('tenant_admin'))
  OR email = (SELECT u.email FROM users u WHERE u.id = ctx_user()));
CREATE POLICY clinic_settings_read ON clinic_settings FOR SELECT USING (tenant_id = ctx_tenant());
CREATE POLICY sched_exc_read ON schedule_exceptions FOR SELECT USING (tenant_id = ctx_tenant());
CREATE POLICY checkins_read ON appointment_checkins FOR SELECT USING (tenant_id = ctx_tenant()
  AND (has_role('front_desk') OR has_role('doctor_assistant') OR has_role('tenant_admin')
       OR EXISTS (SELECT 1 FROM appointments a JOIN doctors d ON d.id = a.doctor_id WHERE a.id = appointment_id AND d.user_id = ctx_user())));
CREATE POLICY refunds_read ON payment_refunds FOR SELECT USING (is_platform_admin()
  OR (tenant_id = ctx_tenant() AND (has_role('billing_admin') OR has_role('tenant_admin'))));

-- ---------------------------------------------------------------------
-- 3. Stronger core helpers (replaced as their owner, mb_definer, so this runs on a non-superuser owner)
-- ---------------------------------------------------------------------
SET LOCAL ROLE mb_definer;

-- A suspended tenant gives its members no role at all (the API refuses it too).
CREATE OR REPLACE FUNCTION has_role(r TEXT) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT EXISTS (
    SELECT 1 FROM memberships m JOIN tenants ct ON ct.id = ctx_tenant()
    WHERE m.user_id = ctx_user() AND m.role_code = r AND m.status = 'active' AND ct.status = 'active'
      AND (m.tenant_id = ct.id OR (m.scope = 'subtree' AND m.tenant_id = ct.parent_tenant_id))
  ) $$;

-- C9 / K: a doctor's grant works only while that doctor is verified in the grant's tenant. A doctor who
-- was invited but not yet verified, or who was suspended, sees no patient.
CREATE OR REPLACE FUNCTION has_grant(p UUID, s TEXT) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT EXISTS (SELECT 1 FROM access_grants g
                 WHERE g.patient_id = p AND g.grantee_user_id = ctx_user() AND g.tenant_id = ctx_tenant()
                   AND g.status = 'active' AND now() >= g.valid_from AND now() < g.valid_until
                   AND s = ANY (g.scopes) AND consent_live(g.consent_id)
                   AND has_role(g.grantee_role)
                   AND (g.grantee_role <> 'doctor' OR EXISTS (SELECT 1 FROM doctors d WHERE d.user_id = g.grantee_user_id
                          AND d.tenant_id = g.tenant_id AND d.status = 'verified'))) $$;

RESET ROLE;

-- ---------------------------------------------------------------------
-- 4. Guards on tables the admin functions own
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION adm_guard_api_writes() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_user = 'mb_app' THEN
    RAISE EXCEPTION 'forbidden: % change only through the admin actions', TG_TABLE_NAME;
  END IF;
  RETURN coalesce(NEW, OLD);
END $$;
DO $$ DECLARE t TEXT; BEGIN
  FOREACH t IN ARRAY ARRAY['memberships','doctors','doctor_verifications','flag_overrides','tenant_subscriptions','schedules','clinic_doctors'] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE INSERT OR UPDATE OR DELETE ON mb.%I FOR EACH ROW EXECUTE FUNCTION mb.adm_guard_api_writes()', t || '_adm_only', t);
  END LOOP;
END $$;

-- Platform roles live only on the platform tenant; patients and family members only on the platform
-- (or a demo) tenant. Holds for every database role, seeds included.
CREATE OR REPLACE FUNCTION membership_shape_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE k tenant_kind;
BEGIN
  SELECT kind INTO k FROM tenants WHERE id = NEW.tenant_id;
  IF NEW.role_code IN ('platform_admin','platform_support','auditor') AND k <> 'platform' THEN
    RAISE EXCEPTION 'forbidden: platform roles belong to the RSPRS AI platform tenant only';
  END IF;
  IF NEW.role_code IN ('patient','family_member') AND k NOT IN ('platform','demo') THEN
    RAISE EXCEPTION 'forbidden: patients and family members belong to the platform, not to a clinic';
  END IF;
  IF NEW.scope = 'subtree' AND (NEW.role_code <> 'tenant_admin' OR k <> 'organisation') THEN
    RAISE EXCEPTION 'refused: only an organisation admin can cover the clinics of a group';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.tenant_id, NEW.user_id, NEW.role_code) IS DISTINCT FROM (OLD.tenant_id, OLD.user_id, OLD.role_code) THEN
    RAISE EXCEPTION 'refused: a membership keeps its tenant, person and role; add a new one instead';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER membership_shape_trg BEFORE INSERT OR UPDATE ON memberships FOR EACH ROW EXECUTE FUNCTION membership_shape_guard();

-- Doctor verification checks: append-only except that the second reviewer is set once, by someone else.
CREATE OR REPLACE FUNCTION dv_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'refused: verification checks are never deleted'; END IF;
  IF (NEW.id, NEW.tenant_id, NEW.doctor_id, NEW.check_kind, NEW.result, NEW.source_url, NEW.evidence_document_id, NEW.checked_by, NEW.checked_at, NEW.note)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.doctor_id, OLD.check_kind, OLD.result, OLD.source_url, OLD.evidence_document_id, OLD.checked_by, OLD.checked_at, OLD.note)
     OR OLD.second_reviewer IS NOT NULL OR NEW.second_reviewer IS NULL THEN
    RAISE EXCEPTION 'refused: a recorded check cannot be changed; record a new one';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER dv_immutable_trg BEFORE UPDATE OR DELETE ON doctor_verifications FOR EACH ROW EXECUTE FUNCTION dv_immutable();

-- K1: a doctor becomes verified only when every required check passed and was second-reviewed by a
-- different platform admin. Holds for every role.
CREATE OR REPLACE FUNCTION required_doctor_checks() RETURNS check_kind[] LANGUAGE sql IMMUTABLE AS $$
  SELECT ARRAY['nmr_search','smc_certificate','govt_id','degree','telemedicine_course','blacklist_check']::check_kind[] $$;

CREATE OR REPLACE FUNCTION doctor_checks_complete(doc UUID) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT NOT EXISTS (
    SELECT 1 FROM unnest(required_doctor_checks()) k
    WHERE NOT EXISTS (
      SELECT 1 FROM (SELECT DISTINCT ON (v.check_kind) v.* FROM doctor_verifications v WHERE v.doctor_id = doc AND v.check_kind = k
                     ORDER BY v.check_kind, v.checked_at DESC NULLS LAST, v.created_at DESC) last
      WHERE last.result = 'pass' AND last.second_reviewer IS NOT NULL AND last.second_reviewer <> last.checked_by)) $$;

CREATE OR REPLACE FUNCTION doctor_verify_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'verified' AND OLD.status IS DISTINCT FROM 'verified' AND NOT doctor_checks_complete(NEW.id) THEN
    RAISE EXCEPTION 'refused: verification checks are incomplete or not second-reviewed';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER doctor_verify_guard_trg BEFORE UPDATE OF status ON doctors FOR EACH ROW EXECUTE FUNCTION doctor_verify_guard();

-- Appointments: front desk and admin changes go through adm_check_in / adm_set_appointment_status.
CREATE OR REPLACE FUNCTION appointment_staff_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_user = 'mb_app' AND NOT can_write(OLD.patient_id, 'appointments') THEN
    RAISE EXCEPTION 'forbidden: clinic staff change appointments only through the front desk actions';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER appointment_staff_guard_trg BEFORE UPDATE ON appointments FOR EACH ROW EXECUTE FUNCTION appointment_staff_guard();

-- L5 / B5: adapter flags take only known values; live adapters only in prod; the demo environment
-- only its mock adapters; the simulated role switcher only in demo.
CREATE OR REPLACE FUNCTION flag_value_check(k TEXT, env TEXT, v JSONB) RETURNS TEXT LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE s TEXT; allowed TEXT[]; live TEXT[] := '{}';
BEGIN
  IF k LIKE 'adapter.%' THEN
    IF jsonb_typeof(v) <> 'string' THEN RETURN 'an adapter flag takes a name'; END IF;
    s := v #>> '{}';
    allowed := CASE k
      WHEN 'adapter.payment' THEN ARRAY['mock','razorpay_test','doctor_direct_link','razorpay_live']
      WHEN 'adapter.video' THEN ARRAY['mock','jitsi_link','meet']
      WHEN 'adapter.email' THEN ARRAY['mock','resend']
      WHEN 'adapter.messaging' THEN ARRAY['mock','whatsapp_test','sms_dlt','whatsapp_live']
      WHEN 'adapter.esign' THEN ARRAY['demo_hash','esign_sandbox','dsc','esign_live']
      WHEN 'adapter.transcriber' THEN ARRAY['mock','whisper_groq','whisper_self']
      WHEN 'adapter.llm_personal' THEN ARRAY['groq','offline']
      ELSE NULL END;
    IF allowed IS NULL OR NOT s = ANY (allowed) THEN RETURN 'unknown adapter name for ' || k; END IF;
    live := ARRAY['razorpay_live','whatsapp_live','esign_live','dsc'];
    IF s = ANY (live) AND env <> 'prod' THEN RETURN 'a live adapter can be chosen only in prod'; END IF;
    IF env = 'demo' AND s NOT IN ('mock','demo_hash','offline','groq') THEN RETURN 'the demo environment uses mock adapters only'; END IF;
    RETURN NULL;
  END IF;
  IF jsonb_typeof(v) <> 'boolean' THEN RETURN 'this flag is on or off'; END IF;
  IF k = 'demo.role_switcher' AND v = 'true'::jsonb AND env <> 'demo' THEN RETURN 'the simulated role switcher exists only in demo'; END IF;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION flag_override_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE why TEXT;
BEGIN
  why := flag_value_check(NEW.flag_key, NEW.environment, NEW.value);
  IF why IS NOT NULL THEN RAISE EXCEPTION 'refused: %', why; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER flag_override_guard_trg BEFORE INSERT OR UPDATE ON flag_overrides FOR EACH ROW EXECUTE FUNCTION flag_override_guard();

-- L1: the scribe runs only where the tenant's plan includes it (fails closed with no live plan).
CREATE OR REPLACE FUNCTION tenant_feature(t UUID, k TEXT) RETURNS TABLE (enabled BOOLEAN, limit_value BIGINT) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT coalesce(f.enabled, false), f.limit_value
  FROM (SELECT 1) one
  LEFT JOIN tenant_subscriptions s ON s.tenant_id = t AND s.status IN ('trial','active') AND s.starts_at <= now() AND (s.ends_at IS NULL OR s.ends_at > now())
  LEFT JOIN plan_features f ON f.plan_code = s.plan_code AND f.feature_key = k
  LIMIT 1 $$;

CREATE OR REPLACE FUNCTION scribe_entitlement_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT coalesce((SELECT enabled FROM tenant_feature(NEW.tenant_id, 'scribe')), false) THEN
    RAISE EXCEPTION 'entitlement_missing: the AI scribe is not included in this organisation''s plan';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER scribe_entitlement_trg BEFORE INSERT ON scribe_transcripts FOR EACH ROW EXECUTE FUNCTION scribe_entitlement_guard();

-- ---------------------------------------------------------------------
-- 5. Shared helpers for the admin actions
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION adm_roles() RETURNS TEXT[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT coalesce(array_agg(DISTINCT m.role_code ORDER BY m.role_code), '{}')
  FROM memberships m JOIN tenants ct ON ct.id = ctx_tenant()
  WHERE m.user_id = ctx_user() AND m.status = 'active' AND ct.status = 'active'
    AND (m.tenant_id = ct.id OR (m.scope = 'subtree' AND m.tenant_id = ct.parent_tenant_id)) $$;

CREATE OR REPLACE FUNCTION adm_has(VARIADIC rs TEXT[]) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT adm_roles() && rs $$;

CREATE OR REPLACE FUNCTION adm_need(perm TEXT) RETURNS TEXT LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE q TEXT;
BEGIN
  IF ctx_user() IS NULL OR ctx_tenant() IS NULL THEN RAISE EXCEPTION 'forbidden: please sign in'; END IF;
  SELECT rp.qualifier INTO q FROM role_permissions rp WHERE rp.permission_code = perm AND rp.role_code = ANY (adm_roles())
   ORDER BY rp.qualifier = 'Y' DESC, rp.qualifier LIMIT 1;
  IF q IS NULL THEN RAISE EXCEPTION 'forbidden: you do not have access to this'; END IF;
  IF ctx_aal() <> 'aal2' THEN RAISE EXCEPTION 'forbidden: please finish two-step sign-in first'; END IF;
  RETURN q;
END $$;

CREATE OR REPLACE FUNCTION adm_step_up() RETURNS VOID LANGUAGE plpgsql STABLE AS $$
BEGIN
  IF coalesce(current_setting('app.step_up', true), 'off') <> 'on' THEN
    RAISE EXCEPTION 'step_up_required: please enter your authenticator code again';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION adm_platform() RETURNS VOID LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  IF NOT is_platform_admin() OR ctx_tenant() IS DISTINCT FROM platform_tenant() THEN
    RAISE EXCEPTION 'forbidden: only RSPRS AI platform admins can do this';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION adm_audit(t UUID, act TEXT, etype TEXT, eid TEXT, details JSONB DEFAULT '{}'::jsonb, pid UUID DEFAULT NULL, outcome TEXT DEFAULT 'success')
RETURNS VOID LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = mb, public AS $$
  INSERT INTO audit_log (tenant_id, actor_user_id, actor_roles, action, entity_type, entity_id, patient_id, outcome, details)
  VALUES (coalesce(t, ctx_tenant(), platform_tenant()), ctx_user(), nullif(array_to_string(adm_roles(), ','), ''), act, etype, eid, pid, outcome, coalesce(details, '{}'::jsonb)) $$;

CREATE OR REPLACE FUNCTION adm_sup(n BIGINT) RETURNS JSONB LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN n BETWEEN 1 AND 4 THEN to_jsonb('<5'::text) ELSE to_jsonb(coalesce(n, 0)) END $$;

CREATE OR REPLACE FUNCTION adm_uuid(v TEXT) RETURNS UUID LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
  IF v IS NULL OR v = '' THEN RETURN NULL; END IF;
  IF v !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN RAISE EXCEPTION 'not_found: no such record'; END IF;
  RETURN v::uuid;
END $$;

-- ---------------------------------------------------------------------
-- 6. Overview
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION adm_overview() RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE t UUID := ctx_tenant(); r JSONB; plat BOOLEAN;
BEGIN
  PERFORM adm_need('workspace.admin');
  plat := is_platform_admin() AND t = platform_tenant();
  SELECT jsonb_build_object(
    'tenant', (SELECT jsonb_build_object('id', x.id, 'name', x.name, 'kind', x.kind, 'status', x.status, 'is_synthetic', x.is_synthetic, 'parent_name', p.name)
               FROM tenants x LEFT JOIN tenants p ON p.id = x.parent_tenant_id WHERE x.id = t),
    'roles', to_jsonb(adm_roles()),
    'platform', plat,
    'members', (SELECT count(*) FROM memberships m WHERE m.tenant_id = t AND m.status = 'active' AND m.role_code NOT IN ('patient','family_member')),
    'open_invites', (SELECT count(*) FROM member_invitations i WHERE i.tenant_id = t AND i.status = 'invited' AND i.expires_at > now()),
    'clinics', (SELECT count(*) FROM clinics c WHERE c.tenant_id = t AND c.status = 'active'),
    'doctors', coalesce((SELECT jsonb_object_agg(s, n) FROM (SELECT d.status::text s, count(*) n FROM doctors d WHERE plat OR d.tenant_id = t GROUP BY 1) x), '{}'::jsonb),
    'appointments_today', (SELECT count(*) FROM appointments a JOIN slots s ON s.id = a.slot_id WHERE a.tenant_id = t
                            AND (s.starts_at AT TIME ZONE 'Asia/Kolkata')::date = (now() AT TIME ZONE 'Asia/Kolkata')::date),
    'checked_in_today', (SELECT count(*) FROM appointment_checkins c WHERE c.tenant_id = t AND c.token_date = (now() AT TIME ZONE 'Asia/Kolkata')::date),
    'break_glass_waiting', CASE WHEN plat THEN (SELECT count(*) FROM break_glass_sessions b WHERE b.approved_at IS NULL) ELSE NULL END,
    'break_glass_to_review', CASE WHEN plat THEN (SELECT count(*) FROM break_glass_sessions b WHERE b.approved_at IS NOT NULL AND b.reviewed_at IS NULL AND b.expires_at <= now()) ELSE NULL END,
    'tenants', CASE WHEN plat THEN (SELECT count(*) FROM tenants x WHERE x.kind <> 'platform') ELSE NULL END
  ) INTO r;
  RETURN r;
END $$;

-- ---------------------------------------------------------------------
-- 7. Members and invitations
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION adm_members() RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE t UUID := ctx_tenant();
BEGIN
  PERFORM adm_need('tenant.manage');
  RETURN jsonb_build_object(
    'members', coalesce((SELECT jsonb_agg(jsonb_build_object('membership_id', m.id, 'user_id', u.id, 'display_name', u.display_name, 'email', u.email,
        'role', m.role_code, 'scope', m.scope, 'status', m.status, 'since', m.created_at, 'is_me', u.id = ctx_user(),
        'mfa_on', EXISTS (SELECT 1 FROM mb_auth.totp_factors f WHERE f.user_id = u.id AND f.confirmed_at IS NOT NULL)) ORDER BY u.display_name, m.role_code)
      FROM memberships m JOIN users u ON u.id = m.user_id
      WHERE m.tenant_id = t AND m.role_code NOT IN ('patient','family_member')), '[]'::jsonb),
    'invitations', coalesce((SELECT jsonb_agg(jsonb_build_object('id', i.id, 'email', i.email, 'role', i.role_code, 'scope', i.scope,
        'status', CASE WHEN i.status = 'invited' AND i.expires_at <= now() THEN 'expired' ELSE i.status::text END, 'expires_at', i.expires_at, 'created_at', i.created_at) ORDER BY i.created_at DESC)
      FROM member_invitations i WHERE i.tenant_id = t), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION adm_invite(p_email TEXT, p_role TEXT, p_scope TEXT DEFAULT 'tenant') RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE t UUID := ctx_tenant(); k tenant_kind; st record_status; e CITEXT := lower(trim(coalesce(p_email, ''))); en BOOLEAN; lim BIGINT; used BIGINT; inv member_invitations;
BEGIN
  PERFORM adm_need('tenant.manage');
  SELECT kind, status INTO k, st FROM tenants WHERE id = t;
  IF st <> 'active' THEN RAISE EXCEPTION 'refused: this organisation is suspended'; END IF;
  IF e !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' OR length(e) > 254 THEN RAISE EXCEPTION 'refused: please enter a valid email address'; END IF;
  IF coalesce(p_scope, '') NOT IN ('tenant','subtree') THEN RAISE EXCEPTION 'refused: unknown scope'; END IF;
  IF k = 'platform' THEN
    IF p_role NOT IN ('platform_admin','platform_support','auditor') THEN RAISE EXCEPTION 'refused: the platform tenant has platform roles only'; END IF;
    PERFORM adm_platform();
    PERFORM adm_step_up();
  ELSIF p_role IN ('platform_admin','platform_support','auditor') THEN
    RAISE EXCEPTION 'forbidden: platform roles are given by RSPRS AI only';
  ELSIF coalesce(p_role, '') NOT IN ('doctor','doctor_assistant','front_desk','tenant_admin','billing_admin') THEN
    RAISE EXCEPTION 'refused: unknown role';
  END IF;
  IF p_scope = 'subtree' AND (p_role <> 'tenant_admin' OR k <> 'organisation') THEN
    RAISE EXCEPTION 'refused: only an organisation admin can cover the clinics of a group';
  END IF;
  IF EXISTS (SELECT 1 FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.tenant_id = t AND u.email = e AND m.role_code = p_role AND m.status = 'active') THEN
    RAISE EXCEPTION 'refused: this person already has that role here';
  END IF;
  UPDATE member_invitations SET status = 'expired' WHERE tenant_id = t AND status = 'invited' AND expires_at <= now();
  IF EXISTS (SELECT 1 FROM member_invitations i WHERE i.tenant_id = t AND i.email = e AND i.role_code = p_role AND i.status = 'invited') THEN
    RAISE EXCEPTION 'refused: an invitation for this person and role is already open';
  END IF;
  IF p_role = 'doctor' THEN
    SELECT f.enabled, f.limit_value INTO en, lim FROM tenant_feature(t, 'doctor_seats') f;
    IF NOT coalesce(en, false) THEN RAISE EXCEPTION 'entitlement_missing: this organisation has no plan with doctor seats'; END IF;
    SELECT (SELECT count(*) FROM memberships m WHERE m.tenant_id = t AND m.role_code = 'doctor' AND m.status = 'active')
         + (SELECT count(*) FROM member_invitations i WHERE i.tenant_id = t AND i.role_code = 'doctor' AND i.status = 'invited') INTO used;
    IF lim IS NOT NULL AND used >= lim THEN
      RAISE EXCEPTION 'entitlement_missing: the plan allows % doctor seat(s) and all are in use', lim;
    END IF;
  END IF;
  INSERT INTO member_invitations (tenant_id, email, role_code, scope, invited_by) VALUES (t, e, p_role, p_scope::membership_scope, ctx_user()) RETURNING * INTO inv;
  PERFORM adm_audit(t, 'member.invite', 'member_invitation', inv.id::text, jsonb_build_object('role', p_role, 'scope', p_scope, 'email_domain', split_part(e, '@', 2)));
  RETURN jsonb_build_object('id', inv.id, 'email', inv.email, 'role', inv.role_code, 'scope', inv.scope, 'status', inv.status, 'expires_at', inv.expires_at,
                            'tenant_name', (SELECT name FROM tenants WHERE id = t));
END $$;

CREATE OR REPLACE FUNCTION adm_invite_revoke(p_id UUID) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  PERFORM adm_need('tenant.manage');
  UPDATE member_invitations SET status = 'revoked', revoked_at = now() WHERE id = p_id AND tenant_id = ctx_tenant() AND status = 'invited';
  IF NOT FOUND THEN RAISE EXCEPTION 'not_found: no open invitation with that id here'; END IF;
  PERFORM adm_audit(ctx_tenant(), 'member.invite_revoke', 'member_invitation', p_id::text);
  RETURN jsonb_build_object('ok', true);
END $$;

-- The invited person (signed in with the invited email) sees and accepts their invitations.
CREATE OR REPLACE FUNCTION my_invitations() RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'tenant_id', i.tenant_id, 'tenant_name', t.name, 'role', i.role_code, 'expires_at', i.expires_at) ORDER BY i.created_at), '[]'::jsonb)
  FROM member_invitations i JOIN tenants t ON t.id = i.tenant_id JOIN users u ON u.id = ctx_user()
  WHERE i.email = u.email AND i.status = 'invited' AND i.expires_at > now() AND t.status = 'active' $$;

CREATE OR REPLACE FUNCTION accept_invitation(p_id UUID) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE inv member_invitations; me users; mid UUID; syn BOOLEAN;
BEGIN
  SELECT * INTO me FROM users WHERE id = ctx_user() AND status = 'active';
  IF me.id IS NULL THEN RAISE EXCEPTION 'forbidden: please sign in'; END IF;
  SELECT * INTO inv FROM member_invitations WHERE id = p_id AND email = me.email FOR UPDATE;
  IF inv.id IS NULL OR inv.status <> 'invited' THEN RAISE EXCEPTION 'not_found: no open invitation for you with that id'; END IF;
  IF inv.expires_at <= now() THEN
    UPDATE member_invitations SET status = 'expired' WHERE id = p_id;
    RAISE EXCEPTION 'refused: this invitation has expired; ask the clinic for a new one';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM tenants WHERE id = inv.tenant_id AND status = 'active') THEN RAISE EXCEPTION 'refused: this organisation is suspended'; END IF;
  SELECT id INTO mid FROM memberships WHERE tenant_id = inv.tenant_id AND user_id = me.id AND role_code = inv.role_code;
  IF mid IS NULL THEN
    INSERT INTO memberships (tenant_id, user_id, role_code, scope, invited_by) VALUES (inv.tenant_id, me.id, inv.role_code, inv.scope, inv.invited_by) RETURNING id INTO mid;
  ELSE
    UPDATE memberships SET status = 'active', scope = inv.scope WHERE id = mid;
  END IF;
  IF inv.role_code = 'doctor' AND NOT EXISTS (SELECT 1 FROM doctors WHERE tenant_id = inv.tenant_id AND user_id = me.id) THEN
    SELECT is_synthetic INTO syn FROM tenants WHERE id = inv.tenant_id;
    INSERT INTO doctors (tenant_id, user_id, display_name, status, is_synthetic) VALUES (inv.tenant_id, me.id, me.display_name, 'applied', syn);
  END IF;
  UPDATE member_invitations SET status = 'accepted', accepted_user_id = me.id, accepted_at = now() WHERE id = p_id;
  PERFORM adm_audit(inv.tenant_id, 'member.invite_accept', 'membership', mid::text, jsonb_build_object('role', inv.role_code, 'invitation', p_id));
  RETURN jsonb_build_object('membership_id', mid, 'tenant_id', inv.tenant_id, 'role', inv.role_code);
END $$;

CREATE OR REPLACE FUNCTION adm_member_set_status(p_membership UUID, p_status TEXT) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE m memberships;
BEGIN
  PERFORM adm_need('tenant.manage');
  IF p_status NOT IN ('active','suspended') THEN RAISE EXCEPTION 'refused: a member is active or suspended'; END IF;
  SELECT * INTO m FROM memberships WHERE id = p_membership AND tenant_id = ctx_tenant() AND role_code NOT IN ('patient','family_member') FOR UPDATE;
  IF m.id IS NULL THEN RAISE EXCEPTION 'not_found: no such member here'; END IF;
  IF m.user_id = ctx_user() THEN RAISE EXCEPTION 'refused: you cannot change your own access; ask another admin'; END IF;
  IF m.role_code IN ('platform_admin','platform_support','auditor') THEN PERFORM adm_platform(); PERFORM adm_step_up(); END IF;
  IF m.status::text = p_status THEN RETURN jsonb_build_object('ok', true, 'status', p_status, 'changed', false); END IF;
  IF p_status = 'suspended' AND m.role_code IN ('tenant_admin','platform_admin')
     AND NOT EXISTS (SELECT 1 FROM memberships o WHERE o.tenant_id = m.tenant_id AND o.role_code = m.role_code AND o.status = 'active' AND o.id <> m.id) THEN
    RAISE EXCEPTION 'refused: keep at least one other active admin before suspending this one';
  END IF;
  UPDATE memberships SET status = p_status::record_status WHERE id = m.id;
  PERFORM adm_audit(ctx_tenant(), CASE p_status WHEN 'suspended' THEN 'member.suspend' ELSE 'member.reactivate' END, 'membership', m.id::text,
                    jsonb_build_object('role', m.role_code, 'user', m.user_id));
  RETURN jsonb_build_object('ok', true, 'status', p_status, 'changed', true);
END $$;

-- ---------------------------------------------------------------------
-- 8. Clinics and settings
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION adm_hours_ok(h JSONB) RETURNS BOOLEAN LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE k TEXT; v JSONB;
BEGIN
  IF h IS NULL OR jsonb_typeof(h) <> 'object' THEN RETURN false; END IF;
  FOR k, v IN SELECT * FROM jsonb_each(h) LOOP
    IF k !~ '^[1-7]$' OR jsonb_typeof(v) <> 'array' OR jsonb_array_length(v) <> 2 THEN RETURN false; END IF;
    IF (v->>0) !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' OR (v->>1) !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' OR (v->>0) >= (v->>1) THEN RETURN false; END IF;
  END LOOP;
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION adm_clinics() RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  PERFORM adm_need('workspace.admin');
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'city', c.city, 'state_code', c.state_code, 'timezone', c.timezone, 'status', c.status,
      'opening_hours', coalesce(s.opening_hours, '{}'::jsonb), 'default_fee_paise', s.default_fee_paise, 'modes', coalesce(to_jsonb(s.modes), '["video"]'::jsonb),
      'front_desk_phone', s.front_desk_phone, 'token_prefix', coalesce(s.token_prefix, 'A'),
      'doctors', coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'name', d.display_name) ORDER BY d.display_name) FROM clinic_doctors cd JOIN doctors d ON d.id = cd.doctor_id WHERE cd.clinic_id = c.id), '[]'::jsonb))
      ORDER BY c.name)
    FROM clinics c LEFT JOIN clinic_settings s ON s.clinic_id = c.id WHERE c.tenant_id = ctx_tenant()), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION adm_clinic_save(p JSONB) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE t UUID := ctx_tenant(); cid UUID := adm_uuid(p->>'id'); nm TEXT := trim(coalesce(p->>'name', '')); v_city TEXT := trim(coalesce(p->>'city', ''));
        sc TEXT := upper(trim(coalesce(p->>'state_code', ''))); tz TEXT := coalesce(p->>'timezone', 'Asia/Kolkata');
        hours JSONB := coalesce(p->'opening_hours', '{}'::jsonb); fee BIGINT; v_modes consult_mode[]; phone TEXT := nullif(trim(coalesce(p->>'front_desk_phone', '')), '');
        tp TEXT := upper(coalesce(nullif(p->>'token_prefix', ''), 'A')); k tenant_kind; created BOOLEAN := false;
BEGIN
  PERFORM adm_need('tenant.manage');
  SELECT kind INTO k FROM tenants WHERE id = t;
  IF k = 'platform' THEN RAISE EXCEPTION 'refused: the platform tenant has no clinics'; END IF;
  IF length(nm) NOT BETWEEN 2 AND 120 OR length(v_city) NOT BETWEEN 2 AND 80 THEN RAISE EXCEPTION 'refused: please give the clinic a name and a city'; END IF;
  IF sc !~ '^[A-Z]{2}$' THEN RAISE EXCEPTION 'refused: the state code has two letters, for example TG or AP'; END IF;
  IF tz <> 'Asia/Kolkata' THEN RAISE EXCEPTION 'refused: clinics are in India for now, so the time zone is Asia/Kolkata'; END IF;
  IF NOT adm_hours_ok(hours) THEN RAISE EXCEPTION 'refused: opening hours need a start before the end, as HH:MM, for weekdays 1 to 7'; END IF;
  IF p ? 'default_fee_paise' AND jsonb_typeof(p->'default_fee_paise') NOT IN ('number','null') THEN RAISE EXCEPTION 'refused: the fee is a number of paise'; END IF;
  fee := (p->>'default_fee_paise')::bigint;
  IF fee IS NOT NULL AND (fee < 0 OR fee > 10000000) THEN RAISE EXCEPTION 'refused: the fee must be between 0 and 1,00,000 rupees'; END IF;
  IF p ? 'modes' THEN
    IF jsonb_typeof(p->'modes') <> 'array' OR jsonb_array_length(p->'modes') = 0
       OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(p->'modes') x WHERE x NOT IN ('video','audio','text','in_person')) THEN
      RAISE EXCEPTION 'refused: choose at least one consultation mode';
    END IF;
    SELECT array_agg(DISTINCT x::consult_mode) INTO v_modes FROM jsonb_array_elements_text(p->'modes') x;
  ELSE v_modes := '{video}';
  END IF;
  IF phone IS NOT NULL AND phone !~ '^\+[1-9][0-9]{7,14}$' THEN RAISE EXCEPTION 'refused: the phone number starts with + and the country code'; END IF;
  IF tp !~ '^[A-Z]{1,3}$' THEN RAISE EXCEPTION 'refused: the token prefix is one to three capital letters'; END IF;
  IF cid IS NULL THEN
    INSERT INTO clinics (tenant_id, name, city, state_code, timezone) VALUES (t, nm, v_city, sc, tz) RETURNING id INTO cid;
    created := true;
  ELSE
    UPDATE clinics SET name = nm, city = v_city, state_code = sc, timezone = tz WHERE id = cid AND tenant_id = t;
    IF NOT FOUND THEN RAISE EXCEPTION 'not_found: no such clinic here'; END IF;
  END IF;
  INSERT INTO clinic_settings (clinic_id, tenant_id, opening_hours, default_fee_paise, modes, front_desk_phone, token_prefix, updated_by)
  VALUES (cid, t, hours, fee, v_modes, phone, tp, ctx_user())
  ON CONFLICT (clinic_id) DO UPDATE SET opening_hours = EXCLUDED.opening_hours, default_fee_paise = EXCLUDED.default_fee_paise, modes = EXCLUDED.modes,
    front_desk_phone = EXCLUDED.front_desk_phone, token_prefix = EXCLUDED.token_prefix, updated_by = EXCLUDED.updated_by;
  PERFORM adm_audit(t, CASE WHEN created THEN 'clinic.create' ELSE 'clinic.update' END, 'clinic', cid::text, jsonb_build_object('fields', (SELECT jsonb_agg(k2) FROM jsonb_object_keys(p) k2 WHERE k2 <> 'id')));
  RETURN jsonb_build_object('id', cid, 'created', created);
END $$;

-- ---------------------------------------------------------------------
-- 9. Doctors and verification (K1 to K3)
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION adm_doctors(p_status TEXT DEFAULT NULL) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE plat BOOLEAN;
BEGIN
  PERFORM adm_need('workspace.admin');
  plat := is_platform_admin() AND ctx_tenant() = platform_tenant();
  IF p_status IS NOT NULL AND p_status NOT IN ('applied','under_review','verified','suspended','rejected') THEN RAISE EXCEPTION 'refused: unknown status'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'tenant_id', d.tenant_id, 'tenant_name', t.name, 'display_name', d.display_name,
      'council', d.council, 'registration_number', d.registration_number, 'specialties', to_jsonb(d.specialties), 'languages', to_jsonb(d.languages),
      'status', d.status, 'verified_at', d.verified_at, 'recheck_due_on', d.recheck_due_on, 'is_synthetic', d.is_synthetic,
      'checks_passed', (SELECT count(*) FROM unnest(required_doctor_checks()) k WHERE EXISTS (
          SELECT 1 FROM (SELECT DISTINCT ON (v.check_kind) v.result FROM doctor_verifications v WHERE v.doctor_id = d.id AND v.check_kind = k
                         ORDER BY v.check_kind, v.checked_at DESC NULLS LAST, v.created_at DESC) l WHERE l.result = 'pass')),
      'checks_required', cardinality(required_doctor_checks()),
      'clinics', coalesce((SELECT jsonb_agg(c.name ORDER BY c.name) FROM clinic_doctors cd JOIN clinics c ON c.id = cd.clinic_id WHERE cd.doctor_id = d.id), '[]'::jsonb))
      ORDER BY t.name, d.display_name)
    FROM doctors d JOIN tenants t ON t.id = d.tenant_id
    WHERE (plat OR d.tenant_id = ctx_tenant()) AND (p_status IS NULL OR d.status::text = p_status)), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION adm_doctor_profile(p_doctor UUID, p JSONB) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE d doctors; syn BOOLEAN; v_council TEXT; reg TEXT; specs TEXT[]; langs lang_code[]; cl UUID;
BEGIN
  PERFORM adm_need('tenant.manage');
  SELECT * INTO d FROM doctors WHERE id = p_doctor AND tenant_id = ctx_tenant() FOR UPDATE;
  IF d.id IS NULL THEN RAISE EXCEPTION 'not_found: no such doctor here'; END IF;
  SELECT is_synthetic INTO syn FROM tenants WHERE id = d.tenant_id;
  v_council := coalesce(nullif(trim(p->>'council'), ''), d.council);
  reg := coalesce(nullif(trim(p->>'registration_number'), ''), d.registration_number);
  IF (v_council IS DISTINCT FROM d.council OR reg IS DISTINCT FROM d.registration_number) AND d.status <> 'applied' THEN
    RAISE EXCEPTION 'refused: registration details can change only before the review starts';
  END IF;
  IF v_council IS NOT NULL AND length(v_council) NOT BETWEEN 2 AND 60 THEN RAISE EXCEPTION 'refused: please give the medical council'; END IF;
  IF reg IS NOT NULL AND reg !~ '^[A-Za-z0-9/ -]{2,30}$' THEN RAISE EXCEPTION 'refused: the registration number has 2 to 30 letters, digits, spaces, / or -'; END IF;
  -- Synthetic organisations never carry a real registration (no invented doctor facts on real councils).
  IF syn AND v_council IS NOT NULL AND v_council <> 'SYNTH' THEN RAISE EXCEPTION 'refused: synthetic organisations use the council SYNTH only'; END IF;
  IF NOT syn AND v_council = 'SYNTH' THEN RAISE EXCEPTION 'refused: SYNTH is for synthetic organisations only'; END IF;
  IF p ? 'specialties' THEN
    IF jsonb_typeof(p->'specialties') <> 'array' OR jsonb_array_length(p->'specialties') > 5
       OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(p->'specialties') x WHERE length(x) NOT BETWEEN 2 AND 60) THEN
      RAISE EXCEPTION 'refused: up to five specialties, each 2 to 60 letters';
    END IF;
    SELECT coalesce(array_agg(x), '{}') INTO specs FROM jsonb_array_elements_text(p->'specialties') x;
  ELSE specs := d.specialties;
  END IF;
  IF p ? 'languages' THEN
    IF jsonb_typeof(p->'languages') <> 'array' OR jsonb_array_length(p->'languages') = 0
       OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(p->'languages') x WHERE x NOT IN ('en','te','hi')) THEN
      RAISE EXCEPTION 'refused: languages are en, te or hi';
    END IF;
    SELECT array_agg(DISTINCT x::lang_code) INTO langs FROM jsonb_array_elements_text(p->'languages') x;
  ELSE langs := d.languages;
  END IF;
  BEGIN
    UPDATE doctors SET council = v_council, registration_number = reg, specialties = specs, languages = langs WHERE id = d.id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'refused: another doctor already has this council and registration number';
  END;
  IF p ? 'clinic_ids' THEN
    IF jsonb_typeof(p->'clinic_ids') <> 'array' THEN RAISE EXCEPTION 'refused: clinics are a list'; END IF;
    DELETE FROM clinic_doctors WHERE doctor_id = d.id;
    FOR cl IN SELECT adm_uuid(x) FROM jsonb_array_elements_text(p->'clinic_ids') x LOOP
      IF NOT EXISTS (SELECT 1 FROM clinics WHERE id = cl AND tenant_id = d.tenant_id) THEN RAISE EXCEPTION 'not_found: no such clinic here'; END IF;
      INSERT INTO clinic_doctors (tenant_id, clinic_id, doctor_id) VALUES (d.tenant_id, cl, d.id);
    END LOOP;
  END IF;
  PERFORM adm_audit(ctx_tenant(), 'doctor.profile', 'doctor', d.id::text, jsonb_build_object('fields', (SELECT jsonb_agg(k) FROM jsonb_object_keys(p) k)));
  RETURN jsonb_build_object('ok', true);
END $$;

CREATE OR REPLACE FUNCTION adm_doctor_submit(p_doctor UUID) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE d doctors;
BEGIN
  PERFORM adm_need('tenant.manage');
  SELECT * INTO d FROM doctors WHERE id = p_doctor AND tenant_id = ctx_tenant() FOR UPDATE;
  IF d.id IS NULL THEN RAISE EXCEPTION 'not_found: no such doctor here'; END IF;
  IF d.status <> 'applied' THEN RAISE EXCEPTION 'refused: only a new application can be sent for review'; END IF;
  IF d.council IS NULL OR d.registration_number IS NULL THEN RAISE EXCEPTION 'refused: add the medical council and registration number first'; END IF;
  UPDATE doctors SET status = 'under_review' WHERE id = d.id;
  PERFORM adm_audit(ctx_tenant(), 'doctor.submit', 'doctor', d.id::text);
  RETURN jsonb_build_object('ok', true, 'status', 'under_review');
END $$;

CREATE OR REPLACE FUNCTION adm_doctor_checks(p_doctor UUID) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE d doctors;
BEGIN
  PERFORM adm_need('workspace.admin');
  SELECT * INTO d FROM doctors WHERE id = p_doctor;
  IF d.id IS NULL OR NOT ((is_platform_admin() AND ctx_tenant() = platform_tenant()) OR (d.tenant_id = ctx_tenant() AND adm_has('tenant_admin'))) THEN
    RAISE EXCEPTION 'not_found: no such doctor here';
  END IF;
  RETURN jsonb_build_object('doctor_id', d.id, 'status', d.status, 'required', to_jsonb(required_doctor_checks()),
    'complete', doctor_checks_complete(d.id),
    'checks', coalesce((SELECT jsonb_agg(jsonb_build_object('id', v.id, 'kind', v.check_kind, 'result', v.result, 'source_url', v.source_url, 'note', v.note,
        'checked_by', v.checked_by, 'checked_by_name', u.display_name, 'checked_at', v.checked_at, 'second_reviewer', v.second_reviewer,
        'second_reviewer_name', u2.display_name, 'by_me', v.checked_by = ctx_user()) ORDER BY v.checked_at DESC NULLS LAST, v.created_at DESC)
      FROM doctor_verifications v LEFT JOIN users u ON u.id = v.checked_by LEFT JOIN users u2 ON u2.id = v.second_reviewer WHERE v.doctor_id = d.id), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION adm_record_check(p_doctor UUID, p_kind TEXT, p_result TEXT, p_source_url TEXT DEFAULT NULL, p_note TEXT DEFAULT NULL) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE d doctors; vid UUID; v_url TEXT := nullif(trim(coalesce(p_source_url, '')), ''); v_note TEXT := nullif(trim(coalesce(p_note, '')), '');
BEGIN
  PERFORM adm_need('doctor.verify');
  PERFORM adm_platform();
  SELECT * INTO d FROM doctors WHERE id = p_doctor FOR UPDATE;
  IF d.id IS NULL THEN RAISE EXCEPTION 'not_found: no such doctor'; END IF;
  IF d.status NOT IN ('under_review','verified') THEN RAISE EXCEPTION 'refused: checks are recorded once the clinic sends the doctor for review'; END IF;
  IF p_kind NOT IN (SELECT unnest(enum_range(NULL::check_kind))::text) THEN RAISE EXCEPTION 'refused: unknown check'; END IF;
  IF p_result NOT IN ('pass','fail','mismatch') THEN RAISE EXCEPTION 'refused: a check passes, fails or does not match'; END IF;
  IF v_url IS NOT NULL AND (v_url !~ '^https://[^[:space:]]{4,}$' OR length(v_url) > 300) THEN RAISE EXCEPTION 'refused: the source link must start with https://'; END IF;
  IF v_note IS NOT NULL AND length(v_note) > 300 THEN RAISE EXCEPTION 'refused: keep the note under 300 characters'; END IF;
  INSERT INTO doctor_verifications (tenant_id, doctor_id, check_kind, result, source_url, checked_by, checked_at, note)
  VALUES (platform_tenant(), d.id, p_kind::check_kind, p_result::check_result, v_url, ctx_user(), clock_timestamp(), v_note) RETURNING id INTO vid;
  PERFORM adm_audit(platform_tenant(), 'doctor.check', 'doctor_verification', vid::text, jsonb_build_object('doctor', d.id, 'kind', p_kind, 'result', p_result));
  RETURN jsonb_build_object('id', vid);
END $$;

CREATE OR REPLACE FUNCTION adm_verify_doctor(p_doctor UUID) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE d doctors; missing TEXT[]; own INT; ids UUID[];
BEGIN
  PERFORM adm_need('doctor.verify');
  PERFORM adm_platform();
  PERFORM adm_step_up();
  SELECT * INTO d FROM doctors WHERE id = p_doctor FOR UPDATE;
  IF d.id IS NULL THEN RAISE EXCEPTION 'not_found: no such doctor'; END IF;
  IF d.status <> 'under_review' THEN RAISE EXCEPTION 'refused: only a doctor under review can be verified'; END IF;
  WITH last AS (SELECT DISTINCT ON (v.check_kind) v.id, v.check_kind, v.result, v.checked_by FROM doctor_verifications v
                WHERE v.doctor_id = d.id ORDER BY v.check_kind, v.checked_at DESC NULLS LAST, v.created_at DESC)
  SELECT (SELECT array_agg(k::text ORDER BY k) FROM unnest(required_doctor_checks()) k WHERE NOT EXISTS (SELECT 1 FROM last l WHERE l.check_kind = k AND l.result = 'pass')),
         (SELECT count(*) FROM last l WHERE l.check_kind = ANY (required_doctor_checks()) AND l.checked_by = ctx_user()),
         (SELECT array_agg(l.id) FROM last l WHERE l.check_kind = ANY (required_doctor_checks()))
    INTO missing, own, ids;
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'refused: % check(s) are not passed yet: %', cardinality(missing), array_to_string(missing, ', ');
  END IF;
  IF own > 0 THEN
    RAISE EXCEPTION 'refused: you recorded % of these checks; a different platform admin must be the second reviewer', own;
  END IF;
  UPDATE doctor_verifications SET second_reviewer = ctx_user() WHERE id = ANY (ids) AND second_reviewer IS NULL;
  UPDATE doctors SET status = 'verified', verified_at = now(), recheck_due_on = current_date + 365 WHERE id = d.id;
  PERFORM adm_audit(platform_tenant(), 'doctor.verify', 'doctor', d.id::text, jsonb_build_object('tenant', d.tenant_id));
  RETURN jsonb_build_object('ok', true, 'status', 'verified');
END $$;

CREATE OR REPLACE FUNCTION adm_set_doctor_status(p_doctor UUID, p_status TEXT, p_reason TEXT) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE d doctors; ok BOOLEAN;
BEGIN
  PERFORM adm_need('doctor.verify');
  PERFORM adm_platform();
  PERFORM adm_step_up();
  IF length(trim(coalesce(p_reason, ''))) < 10 OR length(p_reason) > 300 THEN RAISE EXCEPTION 'refused: please give a reason (10 to 300 characters)'; END IF;
  SELECT * INTO d FROM doctors WHERE id = p_doctor FOR UPDATE;
  IF d.id IS NULL THEN RAISE EXCEPTION 'not_found: no such doctor'; END IF;
  ok := (d.status = 'verified' AND p_status = 'suspended') OR (d.status IN ('applied','under_review') AND p_status = 'rejected')
     OR (d.status IN ('suspended','rejected') AND p_status = 'under_review');
  IF NOT ok THEN RAISE EXCEPTION 'refused: a doctor who is % cannot become %', d.status, p_status; END IF;
  UPDATE doctors SET status = p_status::doctor_status, verified_at = CASE WHEN p_status = 'under_review' THEN NULL ELSE verified_at END WHERE id = d.id;
  PERFORM adm_audit(platform_tenant(), 'doctor.status', 'doctor', d.id::text, jsonb_build_object('from', d.status, 'to', p_status, 'reason_length', length(p_reason)));
  RETURN jsonb_build_object('ok', true, 'status', p_status);
END $$;

-- ---------------------------------------------------------------------
-- 10. Schedules, exceptions and slots
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION adm_schedules() RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  PERFORM adm_need('workspace.admin');
  RETURN jsonb_build_object(
    'schedules', coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'doctor_id', s.doctor_id, 'doctor_name', d.display_name, 'doctor_status', d.status,
        'clinic_id', s.clinic_id, 'clinic_name', c.name, 'weekday', s.weekday, 'start_local', to_char(s.start_local, 'HH24:MI'), 'end_local', to_char(s.end_local, 'HH24:MI'),
        'slot_minutes', s.slot_minutes, 'modes', to_jsonb(s.modes), 'fee_paise', s.fee_paise, 'active', s.active) ORDER BY d.display_name, s.weekday, s.start_local)
      FROM schedules s JOIN doctors d ON d.id = s.doctor_id LEFT JOIN clinics c ON c.id = s.clinic_id WHERE s.tenant_id = ctx_tenant()), '[]'::jsonb),
    'exceptions', coalesce((SELECT jsonb_agg(jsonb_build_object('id', e.id, 'doctor_id', e.doctor_id, 'doctor_name', d.display_name, 'clinic_id', e.clinic_id, 'on_date', e.on_date, 'reason', e.reason) ORDER BY e.on_date)
      FROM schedule_exceptions e LEFT JOIN doctors d ON d.id = e.doctor_id WHERE e.tenant_id = ctx_tenant() AND e.on_date >= (now() AT TIME ZONE 'Asia/Kolkata')::date), '[]'::jsonb),
    'open_slots', (SELECT count(*) FROM slots s WHERE s.tenant_id = ctx_tenant() AND s.status = 'open' AND s.starts_at > now()),
    'doctors', coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'name', d.display_name, 'status', d.status) ORDER BY d.display_name) FROM doctors d WHERE d.tenant_id = ctx_tenant()), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION adm_schedule_save(p JSONB) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE t UUID := ctx_tenant(); sid UUID := adm_uuid(p->>'id'); doc UUID := adm_uuid(p->>'doctor_id'); cl UUID := adm_uuid(p->>'clinic_id');
        wd INT; st TIME; en TIME; mins INT; v_modes consult_mode[]; fee BIGINT; act BOOLEAN := coalesce((p->>'active')::boolean, true); created BOOLEAN := false;
BEGIN
  PERFORM adm_need('schedule.manage');
  IF NOT adm_has('tenant_admin','front_desk','doctor_assistant') THEN RAISE EXCEPTION 'forbidden: you do not have access to this'; END IF;
  IF doc IS NULL OR NOT EXISTS (SELECT 1 FROM doctors WHERE id = doc AND tenant_id = t) THEN RAISE EXCEPTION 'not_found: no such doctor here'; END IF;
  IF cl IS NOT NULL AND NOT EXISTS (SELECT 1 FROM clinics WHERE id = cl AND tenant_id = t) THEN RAISE EXCEPTION 'not_found: no such clinic here'; END IF;
  IF coalesce(p->>'weekday', '') !~ '^[1-7]$' THEN RAISE EXCEPTION 'refused: the weekday is 1 (Monday) to 7 (Sunday)'; END IF;
  wd := (p->>'weekday')::int;
  IF coalesce(p->>'start_local', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' OR coalesce(p->>'end_local', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN
    RAISE EXCEPTION 'refused: times are HH:MM, for example 09:00';
  END IF;
  st := (p->>'start_local')::time; en := (p->>'end_local')::time;
  IF en <= st THEN RAISE EXCEPTION 'refused: the session must end after it starts'; END IF;
  IF coalesce(p->>'slot_minutes', '') NOT IN ('10','15','20','30','45','60') THEN RAISE EXCEPTION 'refused: slots are 10, 15, 20, 30, 45 or 60 minutes'; END IF;
  mins := (p->>'slot_minutes')::int;
  IF jsonb_typeof(p->'modes') IS DISTINCT FROM 'array' OR jsonb_array_length(p->'modes') = 0
     OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(p->'modes') x WHERE x NOT IN ('video','audio','text','in_person')) THEN
    RAISE EXCEPTION 'refused: choose at least one consultation mode';
  END IF;
  SELECT array_agg(x::consult_mode ORDER BY o) INTO v_modes FROM jsonb_array_elements_text(p->'modes') WITH ORDINALITY AS a(x, o);
  IF 'in_person' = ANY (v_modes) AND cl IS NULL THEN RAISE EXCEPTION 'refused: in-clinic visits need a clinic'; END IF;
  IF p ? 'fee_paise' AND jsonb_typeof(p->'fee_paise') NOT IN ('number','null') THEN RAISE EXCEPTION 'refused: the fee is a number of paise'; END IF;
  fee := (p->>'fee_paise')::bigint;
  IF fee IS NOT NULL AND (fee < 0 OR fee > 10000000) THEN RAISE EXCEPTION 'refused: the fee must be between 0 and 1,00,000 rupees'; END IF;
  IF act AND EXISTS (SELECT 1 FROM schedules s WHERE s.doctor_id = doc AND s.weekday = wd AND s.active AND s.id IS DISTINCT FROM sid
                     AND s.start_local < en AND st < s.end_local) THEN
    RAISE EXCEPTION 'refused: this overlaps another session of the same doctor on that day';
  END IF;
  IF sid IS NULL THEN
    INSERT INTO schedules (tenant_id, doctor_id, clinic_id, weekday, start_local, end_local, slot_minutes, modes, fee_paise, active)
    VALUES (t, doc, cl, wd, st, en, mins, v_modes, fee, act) RETURNING id INTO sid;
    created := true;
  ELSE
    UPDATE schedules SET doctor_id = doc, clinic_id = cl, weekday = wd, start_local = st, end_local = en, slot_minutes = mins, modes = v_modes, fee_paise = fee, active = act
     WHERE id = sid AND tenant_id = t;
    IF NOT FOUND THEN RAISE EXCEPTION 'not_found: no such schedule here'; END IF;
  END IF;
  PERFORM adm_audit(t, CASE WHEN created THEN 'schedule.create' ELSE 'schedule.update' END, 'schedule', sid::text, jsonb_build_object('doctor', doc, 'weekday', wd, 'active', act));
  RETURN jsonb_build_object('id', sid, 'created', created);
END $$;

CREATE OR REPLACE FUNCTION adm_exception_add(p JSONB) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE t UUID := ctx_tenant(); doc UUID := adm_uuid(p->>'doctor_id'); cl UUID := adm_uuid(p->>'clinic_id'); dt DATE; v_reason TEXT := trim(coalesce(p->>'reason', '')); eid UUID;
        today DATE := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  PERFORM adm_need('schedule.manage');
  IF NOT adm_has('tenant_admin','front_desk','doctor_assistant') THEN RAISE EXCEPTION 'forbidden: you do not have access to this'; END IF;
  IF coalesce(p->>'on_date', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN RAISE EXCEPTION 'refused: the date is YYYY-MM-DD'; END IF;
  dt := (p->>'on_date')::date;
  IF dt < today OR dt > today + 366 THEN RAISE EXCEPTION 'refused: pick a date from today to one year ahead'; END IF;
  IF length(v_reason) NOT BETWEEN 2 AND 80 THEN RAISE EXCEPTION 'refused: please give a short reason, for example Holiday'; END IF;
  IF doc IS NOT NULL AND NOT EXISTS (SELECT 1 FROM doctors WHERE id = doc AND tenant_id = t) THEN RAISE EXCEPTION 'not_found: no such doctor here'; END IF;
  IF cl IS NOT NULL AND NOT EXISTS (SELECT 1 FROM clinics WHERE id = cl AND tenant_id = t) THEN RAISE EXCEPTION 'not_found: no such clinic here'; END IF;
  BEGIN
    INSERT INTO schedule_exceptions (tenant_id, doctor_id, clinic_id, on_date, reason, created_by) VALUES (t, doc, cl, dt, v_reason, ctx_user()) RETURNING id INTO eid;
  EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'refused: that day is already marked';
  END;
  PERFORM adm_audit(t, 'schedule.exception_add', 'schedule_exception', eid::text, jsonb_build_object('on_date', dt, 'doctor', doc));
  RETURN jsonb_build_object('id', eid);
END $$;

CREATE OR REPLACE FUNCTION adm_exception_remove(p_id UUID) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  PERFORM adm_need('schedule.manage');
  IF NOT adm_has('tenant_admin','front_desk','doctor_assistant') THEN RAISE EXCEPTION 'forbidden: you do not have access to this'; END IF;
  DELETE FROM schedule_exceptions WHERE id = p_id AND tenant_id = ctx_tenant();
  IF NOT FOUND THEN RAISE EXCEPTION 'not_found: no such day off here'; END IF;
  PERFORM adm_audit(ctx_tenant(), 'schedule.exception_remove', 'schedule_exception', p_id::text);
  RETURN jsonb_build_object('ok', true);
END $$;

-- Open slots for the next N weeks from the active schedules of verified doctors. Days off are skipped,
-- existing slots are kept, and a new slot never overlaps an existing one of the same doctor.
CREATE OR REPLACE FUNCTION adm_generate_slots(p_weeks INT, p_schedule UUID DEFAULT NULL) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE t UUID := ctx_tenant(); s RECORD; d DATE; i INT; m INT; sm INT; em INT; a TIMESTAMPTZ; b TIMESTAMPTZ; made INT := 0; skipped TEXT[] := '{}'; n INT;
        today DATE := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  PERFORM adm_need('schedule.manage');
  IF NOT adm_has('tenant_admin','front_desk','doctor_assistant') THEN RAISE EXCEPTION 'forbidden: you do not have access to this'; END IF;
  IF p_weeks IS NULL OR p_weeks NOT BETWEEN 1 AND 8 THEN RAISE EXCEPTION 'refused: generate 1 to 8 weeks at a time'; END IF;
  IF p_schedule IS NOT NULL AND NOT EXISTS (SELECT 1 FROM schedules WHERE id = p_schedule AND tenant_id = t) THEN RAISE EXCEPTION 'not_found: no such schedule here'; END IF;
  FOR s IN SELECT sc.*, dr.status AS dstatus, dr.display_name FROM schedules sc JOIN doctors dr ON dr.id = sc.doctor_id
           WHERE sc.tenant_id = t AND sc.active AND (p_schedule IS NULL OR sc.id = p_schedule) ORDER BY sc.id LOOP
    IF s.dstatus <> 'verified' THEN
      IF NOT s.display_name = ANY (skipped) THEN skipped := array_append(skipped, s.display_name); END IF;
      CONTINUE;
    END IF;
    sm := (extract(epoch FROM s.start_local) / 60)::int;
    em := (extract(epoch FROM s.end_local) / 60)::int;
    FOR i IN 1 .. 7 * p_weeks LOOP
      d := today + i;
      CONTINUE WHEN extract(isodow FROM d)::int <> s.weekday;
      CONTINUE WHEN EXISTS (SELECT 1 FROM schedule_exceptions e WHERE e.tenant_id = t AND e.on_date = d
                            AND (e.doctor_id IS NULL OR e.doctor_id = s.doctor_id) AND (e.clinic_id IS NULL OR e.clinic_id IS NOT DISTINCT FROM s.clinic_id));
      m := sm;
      WHILE m + s.slot_minutes <= em LOOP
        a := (d + make_interval(mins => m)) AT TIME ZONE s.timezone;
        b := a + make_interval(mins => s.slot_minutes);
        IF NOT EXISTS (SELECT 1 FROM slots x WHERE x.doctor_id = s.doctor_id AND x.starts_at < b AND a < x.ends_at) THEN
          INSERT INTO slots (tenant_id, doctor_id, schedule_id, clinic_id, starts_at, ends_at, mode, status)
          VALUES (t, s.doctor_id, s.id, s.clinic_id, a, b, s.modes[1], 'open') ON CONFLICT (doctor_id, starts_at) DO NOTHING;
          GET DIAGNOSTICS n = ROW_COUNT;
          made := made + n;
        END IF;
        m := m + s.slot_minutes;
      END LOOP;
    END LOOP;
  END LOOP;
  PERFORM adm_audit(t, 'schedule.generate_slots', 'slots', NULL, jsonb_build_object('weeks', p_weeks, 'created', made, 'skipped_unverified', cardinality(skipped)));
  RETURN jsonb_build_object('created', made, 'weeks', p_weeks, 'skipped_doctors', to_jsonb(skipped));
END $$;

CREATE OR REPLACE FUNCTION adm_slot_block(p_slot UUID, p_block BOOLEAN) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  PERFORM adm_need('schedule.manage');
  IF NOT adm_has('tenant_admin','front_desk','doctor_assistant') THEN RAISE EXCEPTION 'forbidden: you do not have access to this'; END IF;
  UPDATE slots SET status = CASE WHEN p_block THEN 'blocked'::slot_status ELSE 'open'::slot_status END
   WHERE id = p_slot AND tenant_id = ctx_tenant() AND starts_at > now() AND status = CASE WHEN p_block THEN 'open'::slot_status ELSE 'blocked'::slot_status END;
  IF NOT FOUND THEN RAISE EXCEPTION 'refused: only a future slot that is % can be %', CASE WHEN p_block THEN 'open' ELSE 'blocked' END, CASE WHEN p_block THEN 'blocked' ELSE 'opened' END; END IF;
  PERFORM adm_audit(ctx_tenant(), CASE WHEN p_block THEN 'slot.block' ELSE 'slot.unblock' END, 'slot', p_slot::text);
  RETURN jsonb_build_object('ok', true);
END $$;

-- ---------------------------------------------------------------------
-- 11. Front desk queue (D4: times, doctor, status and token only; never the patient or the reason)
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION adm_queue(p_day DATE DEFAULT NULL) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE dd DATE := coalesce(p_day, (now() AT TIME ZONE 'Asia/Kolkata')::date);
BEGIN
  PERFORM adm_need('appointment.read');
  IF NOT adm_has('front_desk','doctor_assistant','tenant_admin') THEN RAISE EXCEPTION 'forbidden: you do not have access to this'; END IF;
  RETURN jsonb_build_object('day', dd, 'items', coalesce((SELECT jsonb_agg(jsonb_build_object('id', a.id, 'starts_at', s.starts_at, 'ends_at', s.ends_at,
      'doctor_name', d.display_name, 'mode', a.mode, 'kind', a.kind, 'status', a.status, 'token', c.token_label, 'checked_in_at', c.checked_in_at,
      'can_check_in', a.status = 'confirmed' AND s.starts_at BETWEEN now() - interval '12 hours' AND now() + interval '12 hours',
      'can_no_show', a.status IN ('confirmed','checked_in') AND s.starts_at < now(),
      'can_cancel', a.status IN ('pending_payment','confirmed','checked_in') AND s.starts_at > now() - interval '1 hour') ORDER BY s.starts_at, d.display_name)
    FROM appointments a JOIN slots s ON s.id = a.slot_id JOIN doctors d ON d.id = a.doctor_id LEFT JOIN appointment_checkins c ON c.appointment_id = a.id
    WHERE a.tenant_id = ctx_tenant() AND (s.starts_at AT TIME ZONE 'Asia/Kolkata')::date = dd), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION adm_check_in(p_appt UUID) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE a RECORD; dd DATE; v_no INT; lbl TEXT; pre TEXT;
BEGIN
  PERFORM adm_need('appointment.read');
  IF NOT adm_has('front_desk','doctor_assistant','tenant_admin') THEN RAISE EXCEPTION 'forbidden: you do not have access to this'; END IF;
  SELECT ap.*, s.starts_at, s.clinic_id AS slot_clinic INTO a FROM appointments ap JOIN slots s ON s.id = ap.slot_id WHERE ap.id = p_appt AND ap.tenant_id = ctx_tenant() FOR UPDATE OF ap;
  IF a.id IS NULL THEN RAISE EXCEPTION 'not_found: no such appointment here'; END IF;
  IF a.status <> 'confirmed' THEN RAISE EXCEPTION 'refused: only a confirmed appointment can be checked in (this one is %)', a.status; END IF;
  IF a.starts_at NOT BETWEEN now() - interval '12 hours' AND now() + interval '12 hours' THEN RAISE EXCEPTION 'refused: check-in opens 12 hours before the appointment'; END IF;
  dd := (a.starts_at AT TIME ZONE 'Asia/Kolkata')::date;
  PERFORM pg_advisory_xact_lock(hashtext('mb.checkin:' || ctx_tenant()::text || dd::text));
  SELECT coalesce(max(token_no), 0) + 1 INTO v_no FROM appointment_checkins WHERE tenant_id = ctx_tenant() AND token_date = dd;
  SELECT coalesce((SELECT cs.token_prefix FROM clinic_settings cs WHERE cs.clinic_id = a.slot_clinic), 'A') INTO pre;
  lbl := pre || '-' || v_no;
  INSERT INTO appointment_checkins (tenant_id, appointment_id, token_date, token_no, token_label, checked_in_by) VALUES (ctx_tenant(), a.id, dd, v_no, lbl, ctx_user());
  UPDATE appointments SET status = 'checked_in' WHERE id = a.id;
  PERFORM adm_audit(ctx_tenant(), 'appointment.check_in', 'appointment', a.id::text, jsonb_build_object('token', lbl), a.patient_id);
  RETURN jsonb_build_object('ok', true, 'token', lbl);
END $$;

CREATE OR REPLACE FUNCTION adm_set_appointment_status(p_appt UUID, p_status TEXT) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE a RECORD; g INT;
BEGIN
  PERFORM adm_need('appointment.read');
  IF NOT adm_has('front_desk','doctor_assistant','tenant_admin') THEN RAISE EXCEPTION 'forbidden: you do not have access to this'; END IF;
  SELECT ap.*, s.starts_at INTO a FROM appointments ap JOIN slots s ON s.id = ap.slot_id WHERE ap.id = p_appt AND ap.tenant_id = ctx_tenant() FOR UPDATE OF ap;
  IF a.id IS NULL THEN RAISE EXCEPTION 'not_found: no such appointment here'; END IF;
  IF p_status = 'no_show' THEN
    IF a.status NOT IN ('confirmed','checked_in') OR a.starts_at >= now() THEN RAISE EXCEPTION 'refused: mark a no-show only after the start time of a confirmed appointment'; END IF;
  ELSIF p_status = 'cancelled_by_clinic' THEN
    IF a.status NOT IN ('pending_payment','confirmed','checked_in') OR a.starts_at <= now() - interval '1 hour' THEN RAISE EXCEPTION 'refused: this appointment can no longer be cancelled'; END IF;
  ELSE
    RAISE EXCEPTION 'refused: the front desk can mark a no-show or cancel';
  END IF;
  UPDATE appointments SET status = p_status::appt_status WHERE id = a.id;
  -- The doctor's access that came with this appointment ends with it. The slot is held, not reopened
  -- (one appointment per slot); rebooking is a patient booking action.
  UPDATE access_grants SET status = 'revoked', revoked_at = now() WHERE appointment_id = a.id AND status IN ('pending','active');
  GET DIAGNOSTICS g = ROW_COUNT;
  IF p_status = 'cancelled_by_clinic' THEN UPDATE slots SET status = 'blocked' WHERE id = a.slot_id AND status = 'booked'; END IF;
  PERFORM adm_audit(ctx_tenant(), 'appointment.' || p_status, 'appointment', a.id::text, jsonb_build_object('from', a.status, 'grants_ended', g), a.patient_id);
  RETURN jsonb_build_object('ok', true, 'status', p_status, 'grants_ended', g);
END $$;

-- ---------------------------------------------------------------------
-- 12. Plan, payments and refunds (L2: billing is not active; provider references only)
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION adm_subscription() RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE t UUID := ctx_tenant(); s RECORD;
BEGIN
  PERFORM adm_need('plan.manage');
  SELECT ts.*, p.name AS plan_name INTO s FROM tenant_subscriptions ts JOIN plans p ON p.code = ts.plan_code
   WHERE ts.tenant_id = t AND ts.status IN ('trial','active') ORDER BY ts.starts_at DESC LIMIT 1;
  RETURN jsonb_build_object('plan_code', s.plan_code, 'plan_name', s.plan_name, 'status', s.status, 'starts_at', s.starts_at, 'ends_at', s.ends_at,
    'billing_active', false, 'checkout', NULL,
    'note', 'Billing is not active. No card or payment details are collected here. Limits are placeholders for testing.',
    'features', coalesce((SELECT jsonb_agg(jsonb_build_object('key', f.feature_key, 'enabled', f.enabled, 'limit', f.limit_value) ORDER BY f.feature_key)
                          FROM plan_features f WHERE f.plan_code = s.plan_code), '[]'::jsonb),
    'usage', jsonb_build_object('doctor_seats', (SELECT count(*) FROM memberships m WHERE m.tenant_id = t AND m.role_code = 'doctor' AND m.status = 'active')));
END $$;

CREATE OR REPLACE FUNCTION adm_payments() RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  PERFORM adm_need('plan.manage');
  IF NOT adm_has('billing_admin','tenant_admin') THEN RAISE EXCEPTION 'forbidden: you do not have access to this'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'created_at', p.created_at, 'provider', p.provider, 'provider_order_id', p.provider_order_id,
      'provider_payment_id', p.provider_payment_id, 'amount_paise', p.amount_paise, 'currency', p.currency, 'status', p.status, 'international', p.international,
      'test_mode', p.provider IN ('mock','razorpay_test'), 'doctor_name', d.display_name, 'appointment_at', s.starts_at,
      'refunded_paise', coalesce((SELECT sum(r.amount_paise) FROM payment_refunds r WHERE r.payment_id = p.id AND r.status = 'processed'), 0),
      'refunds', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'amount_paise', r.amount_paise, 'status', r.status, 'provider_refund_id', r.provider_refund_id, 'created_at', r.created_at) ORDER BY r.created_at)
                           FROM payment_refunds r WHERE r.payment_id = p.id), '[]'::jsonb)) ORDER BY p.created_at DESC)
    FROM payments p JOIN appointments a ON a.id = p.appointment_id JOIN slots s ON s.id = a.slot_id JOIN doctors d ON d.id = a.doctor_id
    WHERE p.tenant_id = ctx_tenant()), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION adm_refund_begin(p_payment UUID, p_amount BIGINT, p_key TEXT, p_reason TEXT) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE t UUID := ctx_tenant(); p payments; r payment_refunds; left_ BIGINT;
BEGIN
  PERFORM adm_need('payment.refund');
  PERFORM adm_step_up();
  IF coalesce(p_key, '') !~ '^[A-Za-z0-9_-]{8,80}$' THEN RAISE EXCEPTION 'refused: an Idempotency-Key of 8 to 80 letters, digits, _ or - is needed'; END IF;
  SELECT * INTO r FROM payment_refunds WHERE tenant_id = t AND idempotency_key = p_key;
  IF r.id IS NOT NULL THEN
    IF r.payment_id <> p_payment OR r.amount_paise <> p_amount THEN RAISE EXCEPTION 'refused: this Idempotency-Key was already used for a different refund'; END IF;
    RETURN jsonb_build_object('id', r.id, 'status', r.status, 'provider', r.provider, 'provider_refund_id', r.provider_refund_id, 'replay', true);
  END IF;
  SELECT * INTO p FROM payments WHERE id = p_payment AND tenant_id = t FOR UPDATE;
  IF p.id IS NULL THEN RAISE EXCEPTION 'not_found: no such payment here'; END IF;
  IF p.status NOT IN ('captured','partially_refunded') THEN RAISE EXCEPTION 'refused: only a captured payment can be refunded (this one is %)', p.status; END IF;
  IF length(trim(coalesce(p_reason, ''))) NOT BETWEEN 5 AND 200 THEN RAISE EXCEPTION 'refused: please give a reason (5 to 200 characters)'; END IF;
  SELECT p.amount_paise - coalesce(sum(x.amount_paise), 0) INTO left_ FROM payment_refunds x WHERE x.payment_id = p.id AND x.status IN ('pending','processed');
  IF p_amount IS NULL OR p_amount <= 0 OR p_amount > left_ THEN RAISE EXCEPTION 'refused: the refund must be more than 0 and at most % paise', left_; END IF;
  INSERT INTO payment_refunds (tenant_id, payment_id, amount_paise, idempotency_key, provider, reason, requested_by)
  VALUES (t, p.id, p_amount, p_key, p.provider, trim(p_reason), ctx_user()) RETURNING * INTO r;
  PERFORM adm_audit(t, 'payment.refund_request', 'payment', p.id::text, jsonb_build_object('refund', r.id, 'amount_paise', p_amount));
  RETURN jsonb_build_object('id', r.id, 'status', r.status, 'provider', r.provider, 'provider_order_id', p.provider_order_id, 'provider_payment_id', p.provider_payment_id, 'replay', false);
END $$;

CREATE OR REPLACE FUNCTION adm_refund_finish(p_refund UUID, p_provider_ref TEXT, p_ok BOOLEAN) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE t UUID := ctx_tenant(); r payment_refunds; total BIGINT; amt BIGINT;
BEGIN
  PERFORM adm_need('payment.refund');
  PERFORM adm_step_up();
  SELECT * INTO r FROM payment_refunds WHERE id = p_refund AND tenant_id = t FOR UPDATE;
  IF r.id IS NULL THEN RAISE EXCEPTION 'not_found: no such refund here'; END IF;
  IF r.status <> 'pending' THEN RETURN jsonb_build_object('id', r.id, 'status', r.status, 'provider_refund_id', r.provider_refund_id); END IF;
  IF p_ok AND coalesce(p_provider_ref, '') !~ '^[A-Za-z0-9_-]{4,80}$' THEN RAISE EXCEPTION 'refused: the payment provider gave no refund reference'; END IF;
  UPDATE payment_refunds SET status = CASE WHEN p_ok THEN 'processed' ELSE 'failed' END, provider_refund_id = CASE WHEN p_ok THEN p_provider_ref END WHERE id = r.id;
  IF p_ok THEN
    SELECT coalesce(sum(amount_paise), 0) INTO total FROM payment_refunds WHERE payment_id = r.payment_id AND status = 'processed';
    SELECT amount_paise INTO amt FROM payments WHERE id = r.payment_id;
    UPDATE payments SET status = CASE WHEN total >= amt THEN 'refunded'::pay_status ELSE 'partially_refunded'::pay_status END WHERE id = r.payment_id;
  END IF;
  PERFORM adm_audit(t, CASE WHEN p_ok THEN 'payment.refund' ELSE 'payment.refund_failed' END, 'payment', r.payment_id::text, jsonb_build_object('refund', r.id, 'amount_paise', r.amount_paise));
  RETURN jsonb_build_object('id', r.id, 'status', CASE WHEN p_ok THEN 'processed' ELSE 'failed' END, 'provider_refund_id', CASE WHEN p_ok THEN p_provider_ref END);
END $$;

-- ---------------------------------------------------------------------
-- 13. Analytics: aggregates only, counts of 1 to 4 shown as "<5", no names, no clinical text
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION adm_analytics(p_days INT DEFAULT 30) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE t UUID := ctx_tenant(); plat BOOLEAN; since TIMESTAMPTZ; med NUMERIC; nmed BIGINT; r JSONB;
BEGIN
  PERFORM adm_need('analytics.read');
  IF NOT adm_has('tenant_admin','billing_admin','platform_admin') THEN RAISE EXCEPTION 'forbidden: you do not have access to this'; END IF;
  IF p_days IS NULL OR p_days NOT BETWEEN 1 AND 365 THEN RAISE EXCEPTION 'refused: choose 1 to 365 days'; END IF;
  plat := is_platform_admin() AND t = platform_tenant();
  since := now() - make_interval(days => p_days);
  SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM (n.signed_at - e.ended_at)) / 60), count(*) INTO med, nmed
  FROM clinical_notes n JOIN encounters e ON e.id = n.encounter_id
  WHERE (plat OR n.tenant_id = t) AND n.status = 'signed' AND n.signed_at >= since AND e.ended_at IS NOT NULL AND n.signed_at >= e.ended_at;
  SELECT jsonb_build_object(
    'days', p_days, 'scope', CASE WHEN plat THEN 'platform' ELSE 'tenant' END, 'suppression', 'Counts from 1 to 4 are shown as <5',
    'appointments_by_status', coalesce((SELECT jsonb_object_agg(st, adm_sup(n)) FROM (SELECT a.status::text st, count(*) n FROM appointments a JOIN slots s ON s.id = a.slot_id
        WHERE (plat OR a.tenant_id = t) AND s.starts_at >= since GROUP BY 1) x), '{}'::jsonb),
    'appointments_by_mode', coalesce((SELECT jsonb_object_agg(m, adm_sup(n)) FROM (SELECT a.mode::text m, count(*) n FROM appointments a JOIN slots s ON s.id = a.slot_id
        WHERE (plat OR a.tenant_id = t) AND s.starts_at >= since GROUP BY 1) x), '{}'::jsonb),
    'notes_signed', adm_sup((SELECT count(*) FROM clinical_notes n WHERE (plat OR n.tenant_id = t) AND n.status IN ('signed','amended') AND n.signed_at >= since)),
    'ai_drafts_signed_after_review', adm_sup((SELECT count(*) FROM clinical_notes n WHERE (plat OR n.tenant_id = t) AND n.provenance IN ('ai','ai_edited') AND n.status IN ('signed','amended') AND n.signed_at >= since)),
    'ai_drafts_discarded', adm_sup((SELECT count(*) FROM clinical_notes n WHERE (plat OR n.tenant_id = t) AND n.provenance IN ('ai','ai_edited') AND n.status = 'discarded' AND n.created_at >= since)),
    'prescriptions_signed', adm_sup((SELECT count(*) FROM prescriptions rx WHERE (plat OR rx.tenant_id = t) AND rx.status IN ('signed','issued') AND rx.signed_at >= since)),
    'scribe_minutes', round(coalesce((SELECT sum(x.audio_seconds) FROM ai_runs x WHERE (plat OR x.tenant_id = t) AND x.purpose = 'scribe_transcribe' AND x.created_at >= since), 0) / 60.0),
    'median_minutes_to_signed_note', CASE WHEN nmed >= 5 THEN round(med) ELSE NULL END,
    'median_note', CASE WHEN nmed >= 5 THEN NULL ELSE 'Not enough signed notes yet (needs 5)' END
  ) INTO r;
  PERFORM adm_audit(t, 'analytics.read', 'analytics', NULL, jsonb_build_object('days', p_days));
  RETURN r;
END $$;

-- ---------------------------------------------------------------------
-- 14. Audit viewer. SECURITY INVOKER: the caller sees only the audit rows its RLS policy allows
-- (platform admin and auditor: all; tenant admin: its tenant's rows; anyone: their own actions).
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION adm_audit_search(p JSONB) RETURNS JSONB LANGUAGE plpgsql SECURITY INVOKER SET search_path = mb, public AS $$
DECLARE actor UUID := adm_uuid(p->>'actor'); pat UUID := adm_uuid(p->>'patient'); act TEXT := nullif(trim(coalesce(p->>'action', '')), '');
        oc TEXT := nullif(p->>'outcome', ''); fr TIMESTAMPTZ; tt TIMESTAMPTZ; lim INT := least(greatest(coalesce((p->>'limit')::int, 100), 1), 500);
        bef BIGINT := (p->>'before_id')::bigint; rows_ JSONB;
BEGIN
  PERFORM adm_need('audit.read');
  IF act IS NOT NULL AND act !~ '^[a-z_.]{1,60}$' THEN RAISE EXCEPTION 'refused: actions are lower-case words joined by dots'; END IF;
  IF oc IS NOT NULL AND oc NOT IN ('success','denied','error') THEN RAISE EXCEPTION 'refused: unknown outcome'; END IF;
  IF nullif(p->>'from', '') IS NOT NULL THEN
    IF p->>'from' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN RAISE EXCEPTION 'refused: dates are YYYY-MM-DD'; END IF;
    fr := (p->>'from')::timestamptz;
  END IF;
  IF nullif(p->>'to', '') IS NOT NULL THEN
    IF p->>'to' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN RAISE EXCEPTION 'refused: dates are YYYY-MM-DD'; END IF;
    tt := (p->>'to')::timestamptz;
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'occurred_at', x.occurred_at, 'tenant_id', x.tenant_id, 'actor_user_id', x.actor_user_id, 'actor_name', x.actor_name,
      'actor_roles', x.actor_roles, 'action', x.action, 'entity_type', x.entity_type, 'entity_id', x.entity_id, 'patient_id', x.patient_id,
      'break_glass_id', x.break_glass_id, 'outcome', x.outcome, 'details', x.details) ORDER BY x.id DESC), '[]'::jsonb) INTO rows_
  FROM (SELECT l.*, u.display_name AS actor_name FROM audit_log l LEFT JOIN users u ON u.id = l.actor_user_id
        WHERE (actor IS NULL OR l.actor_user_id = actor) AND (pat IS NULL OR l.patient_id = pat)
          AND (act IS NULL OR l.action = act OR l.action LIKE act || '.%') AND (oc IS NULL OR l.outcome = oc)
          AND (fr IS NULL OR l.occurred_at >= fr) AND (tt IS NULL OR l.occurred_at < tt + interval '1 day') AND (bef IS NULL OR l.id < bef)
        ORDER BY l.id DESC LIMIT lim) x;
  PERFORM adm_audit(ctx_tenant(), 'audit.read', 'audit_log', NULL, jsonb_build_object('filters', (SELECT coalesce(jsonb_agg(k), '[]'::jsonb) FROM jsonb_object_keys(p) k), 'rows', jsonb_array_length(rows_)));
  RETURN jsonb_build_object('items', rows_);
END $$;

-- ---------------------------------------------------------------------
-- 15. Break-glass oversight (K5): list, end early, and the after-review that tells the patient
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION adm_break_glass_list() RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  PERFORM adm_need('break_glass.request');
  PERFORM adm_platform();
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'patient_id', b.patient_id, 'reason', b.reason,
      'requester_user_id', b.requester_user_id, 'requester_name', ru.display_name, 'approver_name', au.display_name,
      'created_at', b.created_at, 'approved_at', b.approved_at, 'expires_at', b.expires_at, 'reviewed_at', b.reviewed_at, 'patient_notified_at', b.patient_notified_at,
      'mine', b.requester_user_id = ctx_user(),
      'state', CASE WHEN b.reviewed_at IS NOT NULL THEN 'reviewed' WHEN b.approved_at IS NULL THEN 'awaiting_approval' WHEN b.expires_at > now() THEN 'active' ELSE 'ended' END,
      'reads', (SELECT count(*) FROM audit_log l WHERE l.break_glass_id = b.id)) ORDER BY b.created_at DESC)
    FROM break_glass_sessions b JOIN users ru ON ru.id = b.requester_user_id LEFT JOIN users au ON au.id = b.approver_user_id), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION adm_break_glass_end(p_id UUID) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE b break_glass_sessions;
BEGIN
  PERFORM adm_need('break_glass.request');
  PERFORM adm_platform();
  SELECT * INTO b FROM break_glass_sessions WHERE id = p_id FOR UPDATE;
  IF b.id IS NULL OR b.approved_at IS NULL OR b.expires_at <= now() THEN RAISE EXCEPTION 'not_found: no active break-glass session with that id'; END IF;
  UPDATE break_glass_sessions SET expires_at = now() WHERE id = p_id;
  PERFORM adm_audit(platform_tenant(), 'break_glass.end', 'break_glass', p_id::text, '{}'::jsonb, b.patient_id);
  RETURN jsonb_build_object('ok', true);
END $$;

CREATE OR REPLACE FUNCTION adm_break_glass_review(p_id UUID) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE b break_glass_sessions; reads BIGINT;
BEGIN
  PERFORM adm_need('break_glass.request');
  PERFORM adm_platform();
  PERFORM adm_step_up();
  SELECT * INTO b FROM break_glass_sessions WHERE id = p_id FOR UPDATE;
  IF b.id IS NULL OR b.approved_at IS NULL THEN RAISE EXCEPTION 'not_found: no approved break-glass session with that id'; END IF;
  IF b.reviewed_at IS NOT NULL THEN RAISE EXCEPTION 'refused: this session was already reviewed'; END IF;
  IF b.expires_at > now() THEN RAISE EXCEPTION 'refused: review the session after it ends'; END IF;
  IF b.requester_user_id = ctx_user() THEN RAISE EXCEPTION 'refused: a different platform admin must review this session'; END IF;
  SELECT count(*) INTO reads FROM audit_log l WHERE l.break_glass_id = b.id;
  UPDATE break_glass_sessions SET reviewed_at = now(), patient_notified_at = now() WHERE id = p_id;
  PERFORM adm_audit(platform_tenant(), 'break_glass.review', 'break_glass', p_id::text, jsonb_build_object('audited_events', reads));
  -- The patient is told in their Access history (in-app notice; email delivery is an adapter for later).
  PERFORM adm_audit(platform_tenant(), 'break_glass.patient_notified', 'break_glass', p_id::text, jsonb_build_object('channel', 'access_history'), b.patient_id);
  RETURN jsonb_build_object('ok', true, 'audited_events', reads);
END $$;

-- ---------------------------------------------------------------------
-- 16. Feature flags (L3, L4): platform admin with step-up; every change audited
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION adm_flags(p_env TEXT) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE t UUID := ctx_tenant(); plat BOOLEAN;
BEGIN
  PERFORM adm_need('flags.manage');
  IF p_env NOT IN ('dev','test','demo','review','prod') THEN RAISE EXCEPTION 'refused: unknown environment'; END IF;
  plat := is_platform_admin() AND t = platform_tenant();
  RETURN jsonb_build_object('environment', p_env, 'editable', plat AND p_env <> 'review', 'items', coalesce((SELECT jsonb_agg(jsonb_build_object('key', f.key, 'description', f.description,
      'default', f.default_value, 'environment_value', e.value,
      'tenant_value', CASE WHEN plat THEN NULL ELSE tv.value END,
      'tenant_overrides', CASE WHEN plat THEN coalesce((SELECT jsonb_agg(jsonb_build_object('tenant_id', o.tenant_id, 'tenant_name', tn.name, 'value', o.value) ORDER BY tn.name)
                                       FROM flag_overrides o JOIN tenants tn ON tn.id = o.tenant_id WHERE o.flag_key = f.key AND o.environment = p_env), '[]'::jsonb) ELSE NULL END,
      'effective', coalesce(CASE WHEN plat THEN NULL ELSE tv.value END, e.value, f.default_value)) ORDER BY f.key)
    FROM feature_flags f
    LEFT JOIN flag_overrides e ON e.flag_key = f.key AND e.environment = p_env AND e.tenant_id IS NULL
    LEFT JOIN flag_overrides tv ON tv.flag_key = f.key AND tv.environment = p_env AND tv.tenant_id = t), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION adm_flag_set(p_key TEXT, p_env TEXT, p_tenant UUID, p_value JSONB) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE v_old JSONB; why TEXT;
BEGIN
  PERFORM adm_need('flags.manage');
  PERFORM adm_platform();
  PERFORM adm_step_up();
  IF NOT EXISTS (SELECT 1 FROM feature_flags WHERE key = p_key) THEN RAISE EXCEPTION 'not_found: no such flag'; END IF;
  IF p_env NOT IN ('dev','test','demo','prod') THEN RAISE EXCEPTION 'refused: flags are set for dev, test, demo or prod'; END IF;
  IF p_tenant IS NOT NULL AND NOT EXISTS (SELECT 1 FROM tenants WHERE id = p_tenant AND kind <> 'platform') THEN RAISE EXCEPTION 'not_found: no such organisation'; END IF;
  why := flag_value_check(p_key, p_env, p_value);
  IF why IS NOT NULL THEN RAISE EXCEPTION 'refused: %', why; END IF;
  SELECT value INTO v_old FROM flag_overrides WHERE flag_key = p_key AND environment = p_env AND tenant_id IS NOT DISTINCT FROM p_tenant FOR UPDATE;
  IF FOUND THEN
    UPDATE flag_overrides SET value = p_value, changed_by = ctx_user(), created_at = now() WHERE flag_key = p_key AND environment = p_env AND tenant_id IS NOT DISTINCT FROM p_tenant;
  ELSE
    INSERT INTO flag_overrides (flag_key, environment, tenant_id, value, changed_by) VALUES (p_key, p_env, p_tenant, p_value, ctx_user());
  END IF;
  PERFORM adm_audit(platform_tenant(), 'flag.set', 'feature_flag', p_key, jsonb_build_object('environment', p_env, 'tenant', p_tenant, 'from', v_old, 'to', p_value));
  RETURN jsonb_build_object('ok', true, 'from', v_old, 'to', p_value);
END $$;

CREATE OR REPLACE FUNCTION adm_flag_clear(p_key TEXT, p_env TEXT, p_tenant UUID) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE v_old JSONB;
BEGIN
  PERFORM adm_need('flags.manage');
  PERFORM adm_platform();
  PERFORM adm_step_up();
  DELETE FROM flag_overrides WHERE flag_key = p_key AND environment = p_env AND tenant_id IS NOT DISTINCT FROM p_tenant RETURNING value INTO v_old;
  IF NOT FOUND THEN RAISE EXCEPTION 'not_found: no such override'; END IF;
  PERFORM adm_audit(platform_tenant(), 'flag.clear', 'feature_flag', p_key, jsonb_build_object('environment', p_env, 'tenant', p_tenant, 'from', v_old));
  RETURN jsonb_build_object('ok', true);
END $$;

-- ---------------------------------------------------------------------
-- 17. Tenants (platform admins): create clinics, groups and independent practices; suspend
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION adm_tenants() RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  PERFORM adm_need('tenant.manage');
  PERFORM adm_platform();
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'kind', t.kind, 'name', t.name, 'slug', t.slug, 'status', t.status, 'is_synthetic', t.is_synthetic,
      'parent_id', t.parent_tenant_id, 'parent_name', p.name, 'created_at', t.created_at,
      'plan', (SELECT s.plan_code FROM tenant_subscriptions s WHERE s.tenant_id = t.id AND s.status IN ('trial','active') LIMIT 1),
      'members', (SELECT count(*) FROM memberships m WHERE m.tenant_id = t.id AND m.status = 'active'),
      'doctors', (SELECT count(*) FROM doctors d WHERE d.tenant_id = t.id)) ORDER BY t.kind, t.name)
    FROM tenants t LEFT JOIN tenants p ON p.id = t.parent_tenant_id WHERE t.kind NOT IN ('platform')), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION adm_tenant_create(p JSONB, p_synthetic BOOLEAN) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE k TEXT := p->>'kind'; nm TEXT := trim(coalesce(p->>'name', '')); sl TEXT := lower(trim(coalesce(p->>'slug', ''))); par UUID := adm_uuid(p->>'parent_id');
        tid UUID; plan TEXT;
BEGIN
  PERFORM adm_need('tenant.manage');
  PERFORM adm_platform();
  PERFORM adm_step_up();
  IF k NOT IN ('independent_doctor','clinic','organisation') THEN RAISE EXCEPTION 'refused: choose a clinic, a group or an independent practice'; END IF;
  IF length(nm) NOT BETWEEN 3 AND 120 THEN RAISE EXCEPTION 'refused: the name has 3 to 120 characters'; END IF;
  IF sl !~ '^[a-z0-9][a-z0-9-]{2,39}$' THEN RAISE EXCEPTION 'refused: the short name has 3 to 40 lower-case letters, digits or -'; END IF;
  IF par IS NOT NULL AND (k <> 'clinic' OR NOT EXISTS (SELECT 1 FROM tenants WHERE id = par AND kind = 'organisation' AND status = 'active')) THEN
    RAISE EXCEPTION 'refused: only a clinic can sit under an active group';
  END IF;
  IF EXISTS (SELECT 1 FROM tenants WHERE slug = sl) THEN RAISE EXCEPTION 'refused: that short name is taken'; END IF;
  INSERT INTO tenants (kind, parent_tenant_id, name, slug, is_synthetic) VALUES (k::tenant_kind, par, nm, sl, p_synthetic) RETURNING id INTO tid;
  plan := CASE k WHEN 'clinic' THEN 'pilot_free' WHEN 'independent_doctor' THEN 'doctor_solo' ELSE 'org_ent' END;
  INSERT INTO tenant_subscriptions (tenant_id, plan_code, status) VALUES (tid, plan, 'trial');
  PERFORM adm_audit(platform_tenant(), 'tenant.create', 'tenant', tid::text, jsonb_build_object('kind', k, 'plan', plan, 'synthetic', p_synthetic, 'parent', par));
  RETURN jsonb_build_object('id', tid, 'plan', plan);
END $$;

CREATE OR REPLACE FUNCTION adm_tenant_set_status(p_tenant UUID, p_status TEXT) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE v_old record_status;
BEGIN
  PERFORM adm_need('tenant.manage');
  PERFORM adm_platform();
  PERFORM adm_step_up();
  IF p_status NOT IN ('active','suspended') THEN RAISE EXCEPTION 'refused: an organisation is active or suspended'; END IF;
  SELECT status INTO v_old FROM tenants WHERE id = p_tenant AND kind <> 'platform' FOR UPDATE;
  IF v_old IS NULL THEN RAISE EXCEPTION 'not_found: no such organisation'; END IF;
  UPDATE tenants SET status = p_status::record_status WHERE id = p_tenant;
  PERFORM adm_audit(platform_tenant(), CASE p_status WHEN 'suspended' THEN 'tenant.suspend' ELSE 'tenant.reactivate' END, 'tenant', p_tenant::text, jsonb_build_object('from', v_old));
  RETURN jsonb_build_object('ok', true, 'status', p_status);
END $$;

-- ---------------------------------------------------------------------
-- 18. Function privileges: the API role may call the admin actions; nothing else may.
-- ---------------------------------------------------------------------
DO $$ DECLARE f RECORD; BEGIN
  FOR f IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'mb' AND (p.proname LIKE 'adm\_%' OR p.proname IN ('my_invitations','accept_invitation')) LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO mb_app, mb_definer', f.sig);
  END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION tenant_feature(UUID, TEXT) TO mb_app, mb_ai;

SELECT mb_meta.apply_definer_exemptions();
