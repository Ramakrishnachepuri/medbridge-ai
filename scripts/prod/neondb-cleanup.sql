-- MedBridge PRODUCTION | one-time repair after the live finding of 2026-12-20 (owner-run, once).
-- The API and the owner's commands ran with Neon's default connection string (role neondb_owner, database
-- neondb) instead of mb_owner on database medbridge, so the migrations made MedBridge's schemas and its six
-- API roles in neondb, as neondb_owner. While those roles exist, mb_owner cannot run the migrations on
-- medbridge ("permission denied to grant role mb_app": only their creator holds ADMIN on them).
--
-- This removes, from neondb only, the MedBridge schemas (mb, mb_auth, mb_gate, mb_meta, with everything in
-- them, including any account created there), and the MedBridge roles that neondb_owner itself created (the
-- six API roles, and mb_backup if it was made there), so the next deploy as mb_owner on medbridge creates
-- them again with mb_owner as their creator. It refuses unless it runs as neondb_owner on
-- neondb. Safe to run again.
-- mb_owner, any role mb_owner made, database medbridge and Neon's own roles are not touched.
--
--   psql "$NEON_OWNER_URL" -X -v ON_ERROR_STOP=1 -v confirm=remove-medbridge-from-neondb -f scripts/prod/neondb-cleanup.sql
--   ($NEON_OWNER_URL = Neon's default string: user neondb_owner, path /neondb, PRODUCTION-CUTOVER.md N3)
\set ON_ERROR_STOP on
\if :{?confirm}
\else
  \set confirm none
\endif
SELECT :'confirm' = 'remove-medbridge-from-neondb' AS confirmed \gset
\if :confirmed
\else
  DO $$ BEGIN RAISE EXCEPTION 'refusing: add -v confirm=remove-medbridge-from-neondb'; END $$;
\endif
SET search_path = pg_catalog;
SET client_min_messages = warning;
DO $$
BEGIN
  IF session_user <> 'neondb_owner' OR current_database() <> 'neondb' THEN
    RAISE EXCEPTION 'refusing: run as neondb_owner on neondb (connected as role % to database %)', session_user, current_database();
  END IF;
END $$;
SELECT to_regclass('mb_meta.schema_migrations') IS NOT NULL AS has_schemas \gset
\if :has_schemas
SELECT count(*) AS n FROM mb_meta.schema_migrations \gset
\echo 'neondb holds' :n 'MedBridge migrations: removing the MedBridge schemas from neondb'
BEGIN;
DROP SCHEMA IF EXISTS mb, mb_auth, mb_gate, mb_meta CASCADE;
DO $$
DECLARE r TEXT;
BEGIN
  FOREACH r IN ARRAY ARRAY['mb_api', 'mb_app', 'mb_ai', 'mb_job', 'mb_auth', 'mb_definer', 'mb_backup'] LOOP
    -- only the roles neondb_owner created (it holds ADMIN on them): those of the run on neondb
    IF EXISTS (SELECT 1 FROM pg_auth_members m JOIN pg_roles g ON g.oid = m.roleid WHERE g.rolname = r AND m.admin_option AND m.member = (SELECT oid FROM pg_roles WHERE rolname = session_user)) THEN
      -- neondb_owner created the role, so it holds ADMIN on it; DROP OWNED needs the role's privileges too
      EXECUTE format('GRANT %I TO %I WITH INHERIT TRUE, SET TRUE', r, session_user);
      EXECUTE format('DROP OWNED BY %I', r);  -- what is left of their grants in neondb
    END IF;
  END LOOP;
END $$;
COMMIT;
\else
\echo 'neondb holds no MedBridge schemas (already removed)'
\endif
-- A role is cluster-wide: it can be dropped only once no database holds anything of it. If database medbridge
-- already holds something of one (it should be empty: run this before the next deploy), DROP ROLE stops here
-- and names it; nothing else is lost and the file can run again.
DO $$
DECLARE r TEXT;
BEGIN
  FOREACH r IN ARRAY ARRAY['mb_api', 'mb_app', 'mb_ai', 'mb_job', 'mb_auth', 'mb_definer', 'mb_backup'] LOOP
    -- only the roles neondb_owner created (it holds ADMIN on them): those of the run on neondb
    IF EXISTS (SELECT 1 FROM pg_auth_members m JOIN pg_roles g ON g.oid = m.roleid WHERE g.rolname = r AND m.admin_option AND m.member = (SELECT oid FROM pg_roles WHERE rolname = session_user)) THEN
      EXECUTE format('DROP ROLE %I', r);
    END IF;
  END LOOP;
END $$;
SELECT format('neondb cleaned: MedBridge schemas left=%s, MedBridge roles made by neondb_owner left=%s',
              (SELECT count(*) FROM pg_namespace WHERE nspname IN ('mb', 'mb_auth', 'mb_gate', 'mb_meta')),
              (SELECT count(*) FROM pg_auth_members m JOIN pg_roles g ON g.oid = m.roleid WHERE g.rolname LIKE 'mb\_%' AND m.admin_option
                 AND m.member = (SELECT oid FROM pg_roles WHERE rolname = session_user) AND g.rolname <> 'mb_owner'));
