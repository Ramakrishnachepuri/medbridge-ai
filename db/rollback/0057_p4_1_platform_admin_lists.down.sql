-- MedBridge SaaS | down script for 0057 (P4.1 Platform Admin dashboards). Owner-run only, never applied by
-- migrate.py (this folder is not db/migrations). Use it only together with a code rollback to the commit
-- before P4.1: the P4.1 code reads registration_switch() and fails closed (open sign-ups refused) without it.
--
-- Effect: drops the two functions and the 'registration.open_pilot' flag (its overrides first). No table is
-- dropped and no other row changes. Audit rows written by P4.1 ('platform.list_read', 'registration.open',
-- 'registration.close', 'flag.set' for this key) stay: the audit log is append-only by design.
-- The migration record is removed in the same transaction, so a later re-deploy applies 0057 again
-- (version string as written by backend/medbridge/saas/migrate.py: "<folder>/<file>").
-- Run as the database owner (or a superuser). The mb objects are removed as mb_definer, which owns every
-- definer function (0010) and sees every flag override under FORCE RLS; the migration record as the owner.
BEGIN;
SET LOCAL search_path = mb, public;
SET LOCAL ROLE mb_definer;
DROP FUNCTION IF EXISTS adm_platform_list(TEXT, JSONB);
DROP FUNCTION IF EXISTS registration_switch(TEXT);
DELETE FROM flag_overrides WHERE flag_key = 'registration.open_pilot';
DELETE FROM feature_flags WHERE key = 'registration.open_pilot';
RESET ROLE;
DELETE FROM mb_meta.schema_migrations WHERE version = 'migrations/0057_p4_1_platform_admin_lists.sql';
COMMIT;
