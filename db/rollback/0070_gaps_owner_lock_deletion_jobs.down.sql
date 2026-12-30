-- MedBridge SaaS | down script for 0070 (GAPS: Google journey column, wider owner-id lock, real-user deletion with
-- a grace period, scheduler entry points). Owner-run only, never applied by migrate.py (this folder is not
-- db/migrations). Use it only together with a code rollback to the commit before GAPS (saas-p4-3 851b53a): the
-- GAPS routes and the job runner call the functions dropped here.
--
-- Effect, in one transaction:
-- * refuses (and changes nothing) while a real-user deletion is still waiting (kind 'account', status 'requested'):
--   that account was suspended by the request and would stay suspended with nothing to finish or cancel it. Cancel
--   it first (Platform Admin, or adm_account_delete_cancel). Executed and cancelled rows stay in the 0059 ledger
--   (executed deletions are irreversible by nature; the tombstones replay them after a restore).
-- * drops the deletion, view and job functions, the sign-in guard triggers and their function, the open-request
--   index and the google_oidc_states.journey column; restores adm_owner_terminal, platform_admin_lock_guard and
--   protected_user_guard exactly as migration 0058 created them.
-- * removes the migration record, so a later deploy applies 0070 again (version as written by migrate.py).
-- Audit rows written under 0070 stay: the audit log is append-only by design. No table count change (94).
BEGIN;
SET LOCAL search_path = mb, public;
SET LOCAL ROLE mb_definer;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM mb.admin_account_deletions WHERE kind = 'account' AND status = 'requested') THEN
    RAISE EXCEPTION 'refusing: a real-user deletion is still waiting in mb.admin_account_deletions; cancel it first';
  END IF;
END $$;
DROP FUNCTION IF EXISTS job_account_deletion_due(INT);
DROP FUNCTION IF EXISTS job_retention_sweep();
DROP FUNCTION IF EXISTS job_record(TEXT, TEXT, JSONB);
DROP FUNCTION IF EXISTS adm_account_deletion_view(UUID);
DROP FUNCTION IF EXISTS adm_account_delete_finish(UUID);
DROP FUNCTION IF EXISTS account_deletion_execute_core(UUID, UUID);
DROP FUNCTION IF EXISTS adm_account_delete_cancel(UUID, TEXT);
DROP FUNCTION IF EXISTS adm_account_delete_notice(UUID, BOOLEAN);
DROP FUNCTION IF EXISTS adm_account_delete_request(UUID, TEXT, INT);
DROP FUNCTION IF EXISTS account_deletion_blocker(UUID);
RESET ROLE;
DROP FUNCTION IF EXISTS account_deletion_policy();
DROP INDEX IF EXISTS admin_account_deletions_one_open;
DROP TRIGGER IF EXISTS protected_totp_trg ON mb_auth.totp_factors;
DROP TRIGGER IF EXISTS protected_password_trg ON mb_auth.passwords;
DROP TRIGGER IF EXISTS protected_passkey_trg ON mb_auth.webauthn_credentials;
DROP TRIGGER IF EXISTS protected_google_trg ON mb_auth.google_identities;
DROP FUNCTION IF EXISTS protected_signin_guard();

CREATE OR REPLACE FUNCTION adm_owner_terminal() RETURNS BOOLEAN LANGUAGE sql STABLE AS $$
  SELECT coalesce(current_setting('app.owner_terminal', true), '') = 'on'
     AND current_user::text NOT IN ('mb_app', 'mb_auth', 'mb_ai', 'mb_job', 'mb_api') $$;
GRANT EXECUTE ON FUNCTION adm_owner_terminal() TO PUBLIC;

CREATE OR REPLACE FUNCTION platform_admin_lock_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = mb, public AS $$
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') AND OLD.role_code = 'platform_admin' AND NOT mb.adm_owner_terminal() AND mb.is_protected_admin(OLD.user_id)
     AND (TG_OP = 'DELETE' OR NEW.status <> 'active' OR NEW.role_code <> 'platform_admin' OR NEW.user_id <> OLD.user_id OR NEW.tenant_id <> OLD.tenant_id) THEN
    RAISE EXCEPTION 'protected: this platform admin account is protected and cannot be changed here';
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') AND NEW.role_code = 'platform_admin' AND NEW.status = 'active'
     AND (TG_OP = 'INSERT' OR OLD.role_code <> 'platform_admin' OR OLD.status <> 'active' OR OLD.user_id <> NEW.user_id)
     AND mb.platform_admin_lock_armed() AND NOT mb.is_protected_admin(NEW.user_id) THEN
    RAISE EXCEPTION 'protected: platform admin is locked to the owner''s protected accounts';
  END IF;
  RETURN coalesce(NEW, OLD);
END $$;

CREATE OR REPLACE FUNCTION protected_user_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = mb, public AS $$
BEGIN
  IF NOT mb.adm_owner_terminal() AND mb.is_protected_admin(OLD.id)
     AND (TG_OP = 'DELETE' OR (OLD.status = 'active' AND NEW.status <> 'active') OR NEW.email IS DISTINCT FROM OLD.email OR NEW.id <> OLD.id) THEN
    RAISE EXCEPTION 'protected: this platform admin account is protected and cannot be changed here';
  END IF;
  RETURN coalesce(NEW, OLD);
END $$;

ALTER TABLE mb_auth.google_oidc_states DROP COLUMN IF EXISTS journey;

SELECT mb_meta.apply_definer_exemptions();
DELETE FROM mb_meta.schema_migrations WHERE version = 'migrations/0070_gaps_owner_lock_deletion_jobs.sql';
COMMIT;
