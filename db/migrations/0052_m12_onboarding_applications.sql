-- MedBridge SaaS | 0052 (M12 UI/UX release): "Work with Us" (doctor) and "Partner with Us" (clinic)
-- applications from the public landing page. Flags SAAS_FLAG_DOCTOR_APPLICATIONS and
-- SAAS_FLAG_CLINIC_APPLICATIONS, both OFF by default (and on production until the owner turns them on).
-- Synthetic data only in every test.
--
-- Rules kept by the database, not only by the API:
-- * a submitted application is only a request: storing it gives nobody an account, a membership or a role, and
--   a new row is always pending and unreviewed (the public form can never approve itself);
-- * approval is never automatic. Only application_approve() (a platform admin, aal2, fresh authenticator code)
--   approves, and in the same transaction it gives the access the application asked for, to the applicant's
--   own email address only: a new practice (independent_doctor, plan doctor_solo) for a doctor or a new clinic
--   (plan pilot_free) for a clinic, then the role (doctor or tenant_admin) as an active membership when an
--   account with that address exists, else as a clinic invitation that the person accepts after creating their
--   account (password or Google). An approved doctor is verified with the council and registration number the
--   platform admin checked (doctors row now, or when the invitation is accepted: trigger below). Both roles
--   are requires_mfa: the authenticator is set up before any clinical or clinic screen opens;
-- * a rejection is a plain update by a platform admin (rejected, no access);
-- * only a platform admin with a two-step session (aal2) can read or decide an application, and the
--   decision records who decided (reviewed_by = the signed-in platform admin) and when;
-- * a decision is final: approved or rejected rows cannot change again, and the applicant's own words
--   are never edited (trigger below); nobody can delete a row (no DELETE grant, no DELETE policy).
-- The public form writes as mb_auth (the same transaction as its rate limit and audit row); the platform
-- admin screens read and decide as mb_app. RLS is enabled and FORCED (the table owner is bound too).
SET search_path = mb, public;

CREATE TABLE onboarding_applications (
  id                 UUID PRIMARY KEY,
  tenant_id          UUID NOT NULL DEFAULT platform_tenant() REFERENCES tenants(id),
  kind               TEXT NOT NULL CHECK (kind IN ('doctor', 'clinic')),
  email              TEXT NOT NULL CHECK (length(email) <= 254 AND email = lower(email)),
  details            JSONB NOT NULL CHECK (jsonb_typeof(details) = 'object' AND length(details::text) <= 4000),
  status             TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  reviewed_by        UUID REFERENCES users(id),
  reviewed_at        TIMESTAMPTZ,
  review_note        TEXT CHECK (review_note IS NULL OR length(review_note) <= 500),
  granted_tenant_id  UUID REFERENCES tenants(id),   -- set by application_approve() only
  granted_role       TEXT CHECK (granted_role IS NULL OR granted_role IN ('doctor', 'tenant_admin')),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((status = 'pending') = (reviewed_by IS NULL AND reviewed_at IS NULL)),
  CHECK ((status = 'approved') = (granted_tenant_id IS NOT NULL AND granted_role IS NOT NULL))
);
-- one open application per address and kind (a repeat is answered the same way and stores nothing)
CREATE UNIQUE INDEX onboarding_applications_one_pending ON onboarding_applications (kind, email) WHERE status = 'pending';
CREATE INDEX onboarding_applications_by_status ON onboarding_applications (status, created_at);

ALTER TABLE onboarding_applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE onboarding_applications FORCE ROW LEVEL SECURITY;

-- the public form (mb_auth): a new, pending, unreviewed row on the platform tenant, nothing else
CREATE POLICY applications_submit ON onboarding_applications FOR INSERT TO mb_auth
  WITH CHECK (status = 'pending' AND reviewed_by IS NULL AND reviewed_at IS NULL AND review_note IS NULL
              AND granted_tenant_id IS NULL AND granted_role IS NULL AND tenant_id = platform_tenant());
-- platform admins with a two-step session only
CREATE POLICY applications_admin_read ON onboarding_applications FOR SELECT TO mb_app
  USING (is_platform_admin() AND ctx_aal() = 'aal2' AND tenant_id = platform_tenant());
CREATE POLICY applications_admin_decide ON onboarding_applications FOR UPDATE TO mb_app
  USING (is_platform_admin() AND ctx_aal() = 'aal2' AND tenant_id = platform_tenant() AND status = 'pending')
  WITH CHECK (is_platform_admin() AND ctx_aal() = 'aal2' AND tenant_id = platform_tenant()
              AND status = 'rejected' AND reviewed_by = ctx_user() AND reviewed_at IS NOT NULL);

CREATE OR REPLACE FUNCTION onboarding_application_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'pending' THEN
    RAISE EXCEPTION 'application_decided';
  END IF;
  IF NEW.id <> OLD.id OR NEW.tenant_id <> OLD.tenant_id OR NEW.kind <> OLD.kind OR NEW.email <> OLD.email
     OR NEW.details <> OLD.details OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'application_fields_fixed';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER onboarding_application_guard BEFORE UPDATE ON onboarding_applications
  FOR EACH ROW EXECUTE FUNCTION onboarding_application_guard();

-- Approve: one transaction, platform admin + aal2 + step-up, gives exactly the access applied for.
CREATE OR REPLACE FUNCTION application_approve(p_id UUID, p_note TEXT, p_synthetic BOOLEAN) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE a onboarding_applications; tid UUID; v_role TEXT; nm TEXT; uid UUID; uname TEXT; mid UUID; inv UUID; v_council TEXT; v_regno TEXT;
BEGIN
  PERFORM adm_platform();
  IF ctx_aal() <> 'aal2' THEN RAISE EXCEPTION 'forbidden: two-step sign-in first'; END IF;
  PERFORM adm_step_up();
  SELECT * INTO a FROM onboarding_applications WHERE id = p_id FOR UPDATE;
  IF a.id IS NULL THEN RAISE EXCEPTION 'not_found: no such application'; END IF;
  IF a.status <> 'pending' THEN RAISE EXCEPTION 'already_decided: this application was already decided'; END IF;
  IF a.kind = 'doctor' THEN
    v_role := 'doctor';
    v_council := nullif(trim(a.details->>'council'), '');
    v_regno := nullif(trim(a.details->>'registration_number'), '');
    IF v_council IS NULL OR v_regno IS NULL THEN RAISE EXCEPTION 'refused: the council and registration number are needed'; END IF;
    IF EXISTS (SELECT 1 FROM doctors d WHERE d.council = v_council AND d.registration_number = v_regno) THEN
      RAISE EXCEPTION 'refused: that registration number is already in use';
    END IF;
    nm := left(coalesce(nullif(trim(a.details->>'practice_name'), ''), trim(a.details->>'full_name') || ' practice'), 120);
  ELSE
    v_role := 'tenant_admin';
    nm := left(trim(a.details->>'clinic_name'), 120);
  END IF;
  IF length(nm) < 3 THEN nm := nm || ' clinic'; END IF;
  tid := (adm_tenant_create(jsonb_build_object('kind', CASE a.kind WHEN 'doctor' THEN 'independent_doctor' ELSE 'clinic' END, 'name', nm,
                                                'slug', 'app-' || left(replace(a.id::text, '-', ''), 16)), p_synthetic)->>'id')::uuid;
  SELECT id, display_name INTO uid, uname FROM users WHERE email = a.email AND status = 'active';
  UPDATE onboarding_applications SET status = 'approved', reviewed_by = ctx_user(), reviewed_at = now(),
         review_note = nullif(left(trim(coalesce(p_note, '')), 500), ''), granted_tenant_id = tid, granted_role = v_role WHERE id = p_id;
  IF uid IS NOT NULL THEN
    INSERT INTO memberships (tenant_id, user_id, role_code, scope, invited_by) VALUES (tid, uid, v_role, 'tenant', ctx_user()) RETURNING id INTO mid;
    IF v_role = 'doctor' THEN
      INSERT INTO doctors (tenant_id, user_id, display_name, status, is_synthetic) VALUES (tid, uid, coalesce(nullif(uname, ''), a.details->>'full_name'), 'applied', p_synthetic);
    END IF;
  ELSE
    INSERT INTO member_invitations (tenant_id, email, role_code, scope, invited_by) VALUES (tid, a.email, v_role, 'tenant', ctx_user()) RETURNING id INTO inv;
  END IF;
  PERFORM adm_audit(platform_tenant(), 'application.approve', 'onboarding_application', p_id::text,
                    jsonb_build_object('kind', a.kind, 'tenant', tid, 'role', v_role, 'membership', mid IS NOT NULL));
  RETURN jsonb_build_object('id', p_id, 'kind', a.kind, 'status', 'approved', 'tenant_id', tid, 'role', v_role,
                            'membership', mid IS NOT NULL, 'invitation', inv IS NOT NULL, 'existing_account', uid IS NOT NULL);
END $$;
REVOKE ALL ON FUNCTION application_approve(UUID, TEXT, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION application_approve(UUID, TEXT, BOOLEAN) TO mb_app;

-- An approved doctor's doctors row (made when the membership is given, or by accept_invitation when the person
-- accepts later) starts verified with the council and registration number the platform admin checked. Only rows
-- in the practice application_approve() made for that exact email address; every other row is untouched.
CREATE OR REPLACE FUNCTION onboarding_doctor_verified() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE a onboarding_applications;
BEGIN
  SELECT o.* INTO a FROM onboarding_applications o JOIN users u ON u.email = o.email
   WHERE u.id = NEW.user_id AND o.status = 'approved' AND o.kind = 'doctor' AND o.granted_role = 'doctor' AND o.granted_tenant_id = NEW.tenant_id;
  IF a.id IS NOT NULL THEN
    NEW.status := 'verified';
    NEW.verified_at := now();
    NEW.council := a.details->>'council';
    NEW.registration_number := a.details->>'registration_number';
    NEW.specialties := ARRAY[left(a.details->>'specialization', 80)];
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER onboarding_doctor_verified BEFORE INSERT ON doctors FOR EACH ROW EXECUTE FUNCTION onboarding_doctor_verified();
REVOKE ALL ON FUNCTION onboarding_doctor_verified() FROM PUBLIC;

GRANT INSERT ON onboarding_applications TO mb_auth;
GRANT SELECT, UPDATE (status, reviewed_by, reviewed_at, review_note) ON onboarding_applications TO mb_app;

SELECT mb_meta.apply_definer_exemptions();
