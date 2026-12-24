-- MedBridge SaaS | 0056 (M15): the invite-only pilot marker, and two-admin approval of a CLINIC application.
--
-- 1. mb_auth.pilot_accounts: one row per account created while SAAS_FLAG_INVITE_PILOT is on (accounts.py). It
--    records the pilot notice version the person accepted (pilot.py) and when a platform admin revoked the
--    account. No health data. Reached by the sign-in role mb_auth only (like the other mb_auth tables).
--
-- 2. Two different platform admins approve a clinic ("Partner with Us" / Apply as a clinic) application.
--    Before: application_approve() (0052) let ONE platform admin (aal2 + fresh authenticator code) approve a
--    clinic application, which creates the clinic and gives the applicant the clinic admin role.
--    Now: the first admin records a first approval with application_first_approve() (mb.onboarding_application_approvals,
--    no role and no tenant yet). application_approve() for a clinic refuses unless a first approval exists by a
--    DIFFERENT platform admin. Doctor applications are unchanged (approval starts the doctor under review and two
--    different admins verify the doctor, 0053).
--
-- Rollback safety (code only): the code at 14f479f or ab2e503 calls application_approve(uuid, text, boolean),
-- whose signature is unchanged. For a doctor application it behaves as before. For a clinic application it now
-- raises 'refused: ...' (mapped by the old code to a 422 with that text), so after a code rollback a clinic
-- application cannot be approved until M15 is deployed again (no clinic is ever approved by one admin). The two
-- new tables are ignored by the old code. No existing row is changed or removed. Additive only.
--
-- Functions replaced here (later migrations that replace the same ones must keep these lines):
--   application_approve (0052). After 0052 apply_definer_exemptions() made mb_definer its owner, so it is
--   replaced as mb_definer (as 0053 does); a non-superuser owner (Render, Neon) is not its owner.
SET search_path = mb, public;

CREATE TABLE mb_auth.pilot_accounts (
  user_id         UUID PRIMARY KEY REFERENCES mb.users(id),
  kind            TEXT NOT NULL CHECK (kind IN ('patient', 'staff', 'applicant')),
  added_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  notice_version  TEXT CHECK (notice_version IS NULL OR length(notice_version) <= 40),
  accepted_at     TIMESTAMPTZ,
  revoked_at      TIMESTAMPTZ,
  CHECK ((notice_version IS NULL) = (accepted_at IS NULL))
);
GRANT SELECT, INSERT, UPDATE ON mb_auth.pilot_accounts TO mb_auth;

CREATE TABLE onboarding_application_approvals (
  application_id  UUID PRIMARY KEY REFERENCES onboarding_applications(id),
  tenant_id       UUID NOT NULL DEFAULT platform_tenant() REFERENCES tenants(id),  -- the platform tenant, like onboarding_applications (0052)
  approved_by     UUID NOT NULL REFERENCES users(id),
  approved_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE onboarding_application_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE onboarding_application_approvals FORCE ROW LEVEL SECURITY;
REVOKE ALL ON onboarding_application_approvals FROM PUBLIC;
-- no grant and no policy for mb_app: written and read only through the definer functions below (like
-- onboarding_drafts, 0054); apply_definer_exemptions() adds the mb_definer policy those functions run under.

CREATE OR REPLACE FUNCTION application_first_approve(p_id UUID) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE a onboarding_applications; prior onboarding_application_approvals;
BEGIN
  PERFORM adm_platform();
  IF ctx_aal() <> 'aal2' THEN RAISE EXCEPTION 'forbidden: two-step sign-in first'; END IF;
  PERFORM adm_step_up();
  SELECT * INTO a FROM onboarding_applications WHERE id = p_id FOR UPDATE;
  IF a.id IS NULL THEN RAISE EXCEPTION 'not_found: no such application'; END IF;
  IF a.status <> 'pending' THEN RAISE EXCEPTION 'already_decided: this application was already decided'; END IF;
  IF a.kind <> 'clinic' THEN RAISE EXCEPTION 'refused: only a clinic application has a first approval'; END IF;
  SELECT * INTO prior FROM onboarding_application_approvals WHERE application_id = p_id;
  IF prior.application_id IS NOT NULL THEN
    IF prior.approved_by = ctx_user() THEN
      RAISE EXCEPTION 'refused: you already gave the first approval; a different platform admin gives the second';
    END IF;
    RAISE EXCEPTION 'refused: the first approval is already recorded; approve it as the second platform admin';
  END IF;
  INSERT INTO onboarding_application_approvals (application_id, tenant_id, approved_by) VALUES (p_id, platform_tenant(), ctx_user());
  PERFORM adm_audit(platform_tenant(), 'application.first_approve', 'onboarding_application', p_id::text, jsonb_build_object('kind', a.kind));
  RETURN jsonb_build_object('id', p_id, 'kind', a.kind, 'status', 'pending', 'first_approval', true);
END $$;
REVOKE ALL ON FUNCTION application_first_approve(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION application_first_approve(UUID) TO mb_app;

-- The first approvals of pending clinic applications, for the platform admin's Applications list.
CREATE OR REPLACE FUNCTION application_first_approvals() RETURNS TABLE (application_id UUID, approved_by UUID, approved_at TIMESTAMPTZ, by_me BOOLEAN)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  PERFORM adm_platform();
  IF ctx_aal() <> 'aal2' THEN RAISE EXCEPTION 'forbidden: two-step sign-in first'; END IF;
  RETURN QUERY SELECT o.application_id, o.approved_by, o.approved_at, o.approved_by = ctx_user() FROM onboarding_application_approvals o;
END $$;
REVOKE ALL ON FUNCTION application_first_approvals() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION application_first_approvals() TO mb_app;

-- Two-admin guard for the clinic approval: application_approve() itself refuses a clinic without a first
-- approval by a different admin. Body otherwise as in 0052.
SET LOCAL ROLE mb_definer;
CREATE OR REPLACE FUNCTION application_approve(p_id UUID, p_note TEXT, p_synthetic BOOLEAN) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE a onboarding_applications; tid UUID; v_role TEXT; nm TEXT; uid UUID; uname TEXT; mid UUID; inv UUID; v_council TEXT; v_regno TEXT; first_by UUID;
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
    -- M15: a clinic needs a first approval by a different platform admin (application_first_approve)
    SELECT approved_by INTO first_by FROM onboarding_application_approvals WHERE application_id = p_id AND tenant_id = platform_tenant();
    IF first_by IS NULL THEN
      RAISE EXCEPTION 'refused: a clinic needs two platform admins; give the first approval, then a different admin approves';
    END IF;
    IF first_by = ctx_user() THEN
      RAISE EXCEPTION 'refused: a different platform admin must give the second approval';
    END IF;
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
                    jsonb_build_object('kind', a.kind, 'tenant', tid, 'role', v_role, 'membership', mid IS NOT NULL, 'first_approved_by', first_by));
  RETURN jsonb_build_object('id', p_id, 'kind', a.kind, 'status', 'approved', 'tenant_id', tid, 'role', v_role,
                            'membership', mid IS NOT NULL, 'invitation', inv IS NOT NULL, 'existing_account', uid IS NOT NULL);
END $$;
REVOKE ALL ON FUNCTION application_approve(UUID, TEXT, BOOLEAN) FROM PUBLIC;
RESET ROLE;

SELECT mb_meta.apply_definer_exemptions();
