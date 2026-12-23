-- MedBridge SaaS | 0053 (M13): approving a "Work with Us" doctor application never verifies the doctor alone.
--
-- Gap closed: 0052's onboarding_doctor_verified() set doctors.status = 'verified' in a BEFORE INSERT trigger,
-- and 0013's doctor_verify_guard (two different platform admins, every required check passed and
-- second-reviewed) fires only on UPDATE OF status. So one platform admin's approval verified the doctor.
--
-- Now: the doctors row made for an approved application starts 'under_review' with the council and
-- registration number from the application (never 'verified', never a verified_at). The doctor becomes
-- verified only through the existing two-reviewer flow (adm_record_check by one platform admin, then
-- adm_verify_doctor by a different one; doctor_verify_guard still holds on the update). Until then the
-- doctor's grants give no patient (has_grant needs 'verified').
--
-- Defence in depth: a new BEFORE INSERT guard (named to fire after every other insert trigger) refuses a
-- doctors row inserted as 'verified' (a) for a person with an approved doctor application on that tenant, or
-- (b) from any request (a signed-in user in app.user_id) or the API, sign-in or definer login roles, unless every check is complete,
-- which a brand new row can never be. Owner-run scripts and seeds (synthetic data, the one-time
-- verification clinic CLI) keep working. Existing rows are not touched: no UPDATE or DELETE here.
-- Additive only; nothing from 0052 is dropped.

-- Functions replaced here (later migrations that replace the same ones must keep these lines):
--   onboarding_doctor_verified (0052). After 0052 apply_definer_exemptions() made mb_definer its owner, so it is
--   replaced as mb_definer (as 0018 and 0051 do); a non-superuser owner (Render, Neon) is not its owner.
SET search_path = mb, public;

SET LOCAL ROLE mb_definer;
CREATE OR REPLACE FUNCTION onboarding_doctor_verified() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE a onboarding_applications;
BEGIN
  SELECT o.* INTO a FROM onboarding_applications o JOIN users u ON u.email = o.email
   WHERE u.id = NEW.user_id AND o.status = 'approved' AND o.kind = 'doctor' AND o.granted_role = 'doctor' AND o.granted_tenant_id = NEW.tenant_id;
  IF a.id IS NOT NULL THEN
    -- admitted for the platform's two-reviewer verification; never verified by the approval itself
    NEW.status := 'under_review';
    NEW.verified_at := NULL;
    NEW.council := a.details->>'council';
    NEW.registration_number := a.details->>'registration_number';
    NEW.specialties := ARRAY[left(a.details->>'specialization', 80)];
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION onboarding_doctor_verified() FROM PUBLIC;
RESET ROLE;

CREATE OR REPLACE FUNCTION doctor_verify_insert_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  IF NEW.status = 'verified' THEN
    IF EXISTS (SELECT 1 FROM onboarding_applications o JOIN users u ON u.email = o.email
                WHERE u.id = NEW.user_id AND o.status = 'approved' AND o.kind = 'doctor' AND o.granted_tenant_id = NEW.tenant_id) THEN
      RAISE EXCEPTION 'refused: an approved application starts under review; two different platform admins verify the doctor';
    END IF;
    IF ctx_user() IS NOT NULL OR session_user IN ('mb_app', 'mb_auth', 'mb_definer') THEN
      IF NOT doctor_checks_complete(NEW.id) THEN
        RAISE EXCEPTION 'refused: verification checks are incomplete or not second-reviewed';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION doctor_verify_insert_guard() FROM PUBLIC;
-- BEFORE triggers fire in name order: 'zz_' runs after onboarding_doctor_verified and doctors_adm_only.
CREATE TRIGGER zz_doctor_verify_insert_guard BEFORE INSERT ON doctors FOR EACH ROW EXECUTE FUNCTION doctor_verify_insert_guard();

SELECT mb_meta.apply_definer_exemptions();
