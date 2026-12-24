-- MedBridge PRODUCTION | M14: remove the test applicants of an owner-approved onboarding window (owner-run).
--
-- Removes ONLY what the listed test applicant addresses created during a professional onboarding window:
--   * their onboarding documents, drafts and applications (pending, rejected or approved);
--   * the clinic or practice an approval made for them (tenant marked deleted, its memberships deleted,
--     a doctor row suspended) when nobody else belongs to it and it holds no patient, appointment or record;
--   * pending member invitations to those addresses (revoked);
--   * their accounts: closed the way an account closure closes one (status deleted, address replaced by
--     <id>@closed.invalid, every sign-in record purged by the m10_purge_closed_account trigger).
-- It never touches a platform admin, an account with any other membership, any other tenant or record,
-- and it keeps every audit row (the audit log is append-only; one summary row is added).
--
-- Step 1, dry run (changes nothing, prints what would be removed, then rolls back):
--   psql "$OWNER_URL" -X -v ON_ERROR_STOP=1 -v emails='applicant.one@example.com,applicant.two@example.com' \
--        -f scripts/prod/cleanup-onboarding-test.sql
-- Step 2, the same command plus -v apply=on -v confirm=remove-onboarding-test-applicants
-- ($OWNER_URL = the mb_owner connection string of database medbridge, PRODUCTION-BACKUPS.md; take a backup first.)
\set ON_ERROR_STOP on
\if :{?emails}
\else
  \set emails ''
\endif
\if :{?apply}
\else
  \set apply off
\endif
\if :{?confirm}
\else
  \set confirm none
\endif
SET client_min_messages = warning;
BEGIN;
SET LOCAL ROLE mb_definer;  -- owner of the guarded rows (FORCE ROW LEVEL SECURITY: zz_definer_all), as 0053 does
SET LOCAL search_path = mb, public;

CREATE TEMP TABLE cleanup_emails ON COMMIT DROP AS
  SELECT DISTINCT lower(trim(e)) AS email FROM unnest(string_to_array(:'emails', ',')) AS e WHERE trim(e) <> '';

DO $$
DECLARE bad TEXT;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM cleanup_emails) THEN
    RAISE EXCEPTION 'refusing: give the test applicant addresses with -v emails=''a@example.com,b@example.com''';
  END IF;
  SELECT string_agg(email, ', ') INTO bad FROM cleanup_emails WHERE email !~ '^[^@[:space:],]+@[^@[:space:],]+\.[^@[:space:],]+$';
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'refusing: not an email address: %', bad; END IF;
END $$;

-- the applications of these addresses (by address, or linked to their account) and the tenants approvals made
CREATE TEMP TABLE cleanup_apps ON COMMIT DROP AS
  SELECT a.id, a.granted_tenant_id FROM onboarding_applications a
   WHERE a.email IN (SELECT email FROM cleanup_emails)
      OR a.user_id IN (SELECT u.id FROM users u WHERE lower(u.email::text) IN (SELECT email FROM cleanup_emails));
CREATE TEMP TABLE cleanup_users ON COMMIT DROP AS
  SELECT u.id FROM users u WHERE lower(u.email::text) IN (SELECT email FROM cleanup_emails) AND u.status <> 'deleted';

DO $$
DECLARE bad TEXT;
BEGIN
  -- never a platform admin or any platform-tenant role (the owner's own account included)
  SELECT string_agg(DISTINCT u.email::text, ', ') INTO bad FROM users u JOIN memberships m ON m.user_id = u.id
   WHERE u.id IN (SELECT id FROM cleanup_users) AND (m.role_code = 'platform_admin' OR m.tenant_id = platform_tenant());
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'refusing: % has a platform role; nothing was changed', bad; END IF;
  -- never an account that belongs anywhere an onboarding approval of these addresses did not make
  SELECT string_agg(DISTINCT u.email::text, ', ') INTO bad FROM users u JOIN memberships m ON m.user_id = u.id
   WHERE u.id IN (SELECT id FROM cleanup_users) AND m.status <> 'deleted'
     AND m.tenant_id NOT IN (SELECT granted_tenant_id FROM cleanup_apps WHERE granted_tenant_id IS NOT NULL);
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'refusing: % belongs to another clinic or has another role; nothing was changed', bad; END IF;
  -- never an account with health records of its own
  SELECT string_agg(DISTINCT u.email::text, ', ') INTO bad FROM users u
   WHERE u.id IN (SELECT id FROM cleanup_users) AND EXISTS (SELECT 1 FROM patients p WHERE p.owner_user_id = u.id);
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'refusing: % owns patient profiles; nothing was changed', bad; END IF;
END $$;

-- the tenants made by approving these applications, only when nobody else is in them and they hold no care data
CREATE TEMP TABLE cleanup_tenants ON COMMIT DROP AS
  SELECT DISTINCT t.id FROM tenants t
   WHERE t.id IN (SELECT granted_tenant_id FROM cleanup_apps WHERE granted_tenant_id IS NOT NULL)
     AND t.kind <> 'platform'
     AND NOT EXISTS (SELECT 1 FROM memberships m WHERE m.tenant_id = t.id AND m.status <> 'deleted' AND m.user_id NOT IN (SELECT id FROM cleanup_users))
     AND NOT EXISTS (SELECT 1 FROM appointments x WHERE x.tenant_id = t.id)
     AND NOT EXISTS (SELECT 1 FROM encounters x WHERE x.tenant_id = t.id)
     AND NOT EXISTS (SELECT 1 FROM patients x WHERE x.tenant_id = t.id);

SELECT
  (SELECT count(*) FROM cleanup_emails) AS addresses,
  (SELECT count(*) FROM cleanup_users) AS accounts_to_close,
  (SELECT count(*) FROM onboarding_documents WHERE user_id IN (SELECT id FROM cleanup_users) OR application_id IN (SELECT id FROM cleanup_apps)) AS documents,
  (SELECT count(*) FROM onboarding_drafts WHERE user_id IN (SELECT id FROM cleanup_users)) AS drafts,
  (SELECT count(*) FROM cleanup_apps) AS applications,
  (SELECT count(*) FROM cleanup_tenants) AS tenants,
  (SELECT count(*) FROM memberships WHERE user_id IN (SELECT id FROM cleanup_users) AND status <> 'deleted') AS memberships,
  (SELECT count(*) FROM doctors WHERE user_id IN (SELECT id FROM cleanup_users)) AS doctor_rows,
  (SELECT count(*) FROM member_invitations WHERE lower(email::text) IN (SELECT email FROM cleanup_emails) AND status = 'invited') AS invitations,
  (SELECT count(*) FROM (SELECT granted_tenant_id FROM cleanup_apps WHERE granted_tenant_id IS NOT NULL EXCEPT SELECT id FROM cleanup_tenants) k) AS tenants_kept_in_use
\gset cnt_
\echo 'addresses' :cnt_addresses 'accounts' :cnt_accounts_to_close 'documents' :cnt_documents 'drafts' :cnt_drafts 'applications' :cnt_applications
\echo 'tenants' :cnt_tenants 'memberships' :cnt_memberships 'doctor rows' :cnt_doctor_rows 'invitations' :cnt_invitations 'tenants kept (in use)' :cnt_tenants_kept_in_use

DELETE FROM onboarding_documents WHERE user_id IN (SELECT id FROM cleanup_users) OR application_id IN (SELECT id FROM cleanup_apps);
DELETE FROM onboarding_drafts WHERE user_id IN (SELECT id FROM cleanup_users);
-- M15 (0056): a first approval of a clinic application goes with its application (absent before 0056)
DO $$ BEGIN
  IF to_regclass('mb.onboarding_application_approvals') IS NOT NULL THEN
    DELETE FROM mb.onboarding_application_approvals WHERE application_id IN (SELECT id FROM cleanup_apps);
  END IF;
END $$;
DELETE FROM onboarding_applications WHERE id IN (SELECT id FROM cleanup_apps);
UPDATE member_invitations SET status = 'revoked', revoked_at = now(), updated_at = now()
 WHERE lower(email::text) IN (SELECT email FROM cleanup_emails) AND status = 'invited';
UPDATE doctors SET status = 'suspended' WHERE user_id IN (SELECT id FROM cleanup_users) AND status <> 'suspended';
UPDATE memberships SET status = 'deleted' WHERE user_id IN (SELECT id FROM cleanup_users) AND status <> 'deleted';
UPDATE tenants SET status = 'deleted' WHERE id IN (SELECT id FROM cleanup_tenants);
UPDATE mb_auth.sessions SET revoked_at = now() WHERE user_id IN (SELECT id FROM cleanup_users) AND revoked_at IS NULL;
UPDATE users SET status = 'deleted', email = id::text || '@closed.invalid', phone_e164 = NULL, display_name = 'Closed account', mfa_enrolled = false, updated_at = now()
 WHERE id IN (SELECT id FROM cleanup_users);
INSERT INTO audit_log (tenant_id, actor_user_id, action, entity_type, entity_id, outcome, details)
VALUES (platform_tenant(), NULL, 'platform.cleanup_onboarding_test', 'onboarding', NULL, 'success',
        jsonb_build_object('by', 'owner terminal', 'addresses', :cnt_addresses, 'accounts', :cnt_accounts_to_close, 'documents', :cnt_documents,
                           'drafts', :cnt_drafts, 'applications', :cnt_applications, 'tenants', :cnt_tenants, 'invitations', :cnt_invitations));

SELECT :'apply' = 'on' AND :'confirm' = 'remove-onboarding-test-applicants' AS do_apply \gset
\if :do_apply
  COMMIT;
  \echo 'APPLIED: the test applicants above were removed (audit row platform.cleanup_onboarding_test).'
\else
  ROLLBACK;
  \echo 'DRY RUN: nothing was changed. To apply, run again with -v apply=on -v confirm=remove-onboarding-test-applicants'
\endif
