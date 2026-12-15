-- MedBridge SaaS | 0018: read policies that trusted the organisation context alone now also require an
-- ACTIVE membership of that organisation (M9 security finding SEC-M9-03, defence in depth).
--
-- Before: clinics, clinic_doctors, schedules (0001), clinic_settings (0013) and tenant_subscriptions
-- (0001) granted a row on tenant_id = ctx_tenant() alone. The API refuses a non-member before it sets
-- any database context (app.py context(), 403 not_a_member), so this was reachable only through an API
-- bug. The same "organisation context alone" branch also sat in schedule_exceptions (0013), the
-- tenant branch of doctors and slots (0001), flag_overrides (0001) and the staff branch of the
-- appointments UPDATE rule (0001); they get the same condition here so no rule is left that trusts the
-- context without a membership.
--
-- After: each of those branches is (tenant_id = ctx_tenant() AND ctx_is_member()). ctx_is_member()
-- mirrors exactly the membership test the API applies in app.py context() and has_role(): an active
-- membership of ctx_user() in ctx_tenant(), or an active organisation-wide ('subtree') membership in its
-- parent organisation. Nothing else changes:
--   * the public directory stays readable as before (verified doctors, open times; definer functions
--     pt_* / adm_* run as mb_definer, whose zz_definer_all policies are untouched);
--   * the API keeps its own membership check (two walls, not one);
--   * write checks (WITH CHECK) that already required a role keep that role (a role implies membership).
--
-- Forward-only and idempotent: CREATE OR REPLACE for the helper, DROP POLICY IF EXISTS + CREATE POLICY
-- for each rule (same names as before), so running the body again leaves the same catalog. Works on a
-- superuser owner, a non-superuser owner (Render, 0010) and in the browser demo (PGlite).
SET search_path = mb, public;

-- Created and replaced as its owner, mb_definer (as 0013 does for has_role), so running this body again
-- works on a non-superuser owner too: after the first run apply_definer_exemptions() leaves the helper
-- owned by mb_definer, and the login user (INHERIT FALSE, 0010) is not its owner.
SET LOCAL ROLE mb_definer;
CREATE OR REPLACE FUNCTION ctx_is_member() RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT ctx_user() IS NOT NULL AND ctx_tenant() IS NOT NULL AND EXISTS (
    SELECT 1 FROM memberships m
    WHERE m.user_id = ctx_user() AND m.status = 'active'
      AND (m.tenant_id = ctx_tenant()
           OR (m.scope = 'subtree' AND EXISTS (SELECT 1 FROM tenants t WHERE t.id = ctx_tenant() AND t.parent_tenant_id = m.tenant_id)))
  ) $$;
RESET ROLE;

-- The five rules named in the M9 security review.
DROP POLICY IF EXISTS clinics_tenant ON clinics;
CREATE POLICY clinics_tenant ON clinics FOR ALL
  USING (tenant_id = ctx_tenant() AND ctx_is_member())
  WITH CHECK (tenant_id = ctx_tenant() AND has_role('tenant_admin'));

DROP POLICY IF EXISTS clinic_doctors_tenant ON clinic_doctors;
CREATE POLICY clinic_doctors_tenant ON clinic_doctors FOR ALL
  USING (tenant_id = ctx_tenant() AND ctx_is_member())
  WITH CHECK (tenant_id = ctx_tenant() AND has_role('tenant_admin'));

DROP POLICY IF EXISTS schedules_tenant ON schedules;
CREATE POLICY schedules_tenant ON schedules FOR ALL
  USING (tenant_id = ctx_tenant() AND ctx_is_member())
  WITH CHECK (tenant_id = ctx_tenant() AND (has_role('tenant_admin') OR has_role('front_desk') OR has_role('doctor_assistant')
              OR EXISTS (SELECT 1 FROM doctors d WHERE d.id = doctor_id AND d.user_id = ctx_user())));

DROP POLICY IF EXISTS clinic_settings_read ON clinic_settings;
CREATE POLICY clinic_settings_read ON clinic_settings FOR SELECT
  USING (tenant_id = ctx_tenant() AND ctx_is_member());

DROP POLICY IF EXISTS subs_read ON tenant_subscriptions;
CREATE POLICY subs_read ON tenant_subscriptions FOR SELECT
  USING ((tenant_id = ctx_tenant() AND ctx_is_member()) OR is_platform_admin());

-- The same pattern elsewhere (found by the generic catalog test in tests_saas/test_m9_membership_rls.py).
DROP POLICY IF EXISTS sched_exc_read ON schedule_exceptions;
CREATE POLICY sched_exc_read ON schedule_exceptions FOR SELECT
  USING (tenant_id = ctx_tenant() AND ctx_is_member());

DROP POLICY IF EXISTS doctors_tenant ON doctors;
CREATE POLICY doctors_tenant ON doctors FOR SELECT
  USING ((tenant_id = ctx_tenant() AND ctx_is_member()) OR user_id = ctx_user() OR is_platform_admin() OR status = 'verified');

DROP POLICY IF EXISTS slots_read ON slots;
CREATE POLICY slots_read ON slots FOR SELECT
  USING ((tenant_id = ctx_tenant() AND ctx_is_member()) OR status = 'open');

DROP POLICY IF EXISTS slots_write ON slots;
CREATE POLICY slots_write ON slots FOR ALL
  USING (tenant_id = ctx_tenant() AND ctx_is_member())
  WITH CHECK (tenant_id = ctx_tenant() AND ctx_is_member());

DROP POLICY IF EXISTS flags_read ON flag_overrides;
CREATE POLICY flags_read ON flag_overrides FOR SELECT
  USING (tenant_id IS NULL OR (tenant_id = ctx_tenant() AND ctx_is_member()) OR is_platform_admin());

DROP POLICY IF EXISTS appt_upd ON appointments;
CREATE POLICY appt_upd ON appointments FOR UPDATE
  USING (can_write(patient_id, 'appointments') OR (tenant_id = ctx_tenant() AND ctx_is_member()));

-- The new SECURITY DEFINER helper is owned by mb_definer like every other one (0010).
SELECT mb_meta.apply_definer_exemptions();
