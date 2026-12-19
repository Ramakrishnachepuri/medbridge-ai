-- MedBridge PRODUCTION | one-time Neon setup: a Render-like database owner WITHOUT BYPASSRLS.
--
-- Why: on Neon the project's own role (neondb_owner) belongs to neon_superuser and has BYPASSRLS
-- (https://neon.com/docs/manage/roles). The API connects as the database owner and switches to an API role
-- (SET LOCAL ROLE mb_app, ...) in every transaction, so RLS still applies to every request. But the second
-- line of defence, "a session that forgot SET ROLE sees no patient rows" (FORCE RLS on the owner,
-- backend/tests_saas/test_nonsuperuser_owner.py), only holds for an owner WITHOUT BYPASSRLS, as on Render.
-- So production gets its own owner, mb_owner: LOGIN (after step 3), CREATEROLE (the migrations create the
-- NOLOGIN API roles), NO BYPASSRLS, NO superuser, and its own database medbridge. The API, the migrations and
-- every restore use mb_owner; neondb_owner is kept only for this setup and for emergencies.
--
-- Run ONCE as neondb_owner on the production branch, from psql (not the Neon SQL Editor, which keeps its
-- query history), with a throwaway first password generated on the owner's computer:
--   read -rs NEON_OWNER_URL && export NEON_OWNER_URL      # Neon Connect string for neondb_owner (verify-full)
--   psql "$NEON_OWNER_URL" -v ON_ERROR_STOP=1 -v tmp="$(openssl rand -base64 30)Aa1!" -f scripts/prod/neon-owner.sql
-- Then (PRODUCTION-CUTOVER.md N3): Neon Console > Roles > mb_owner > Reset password (Neon generates the real
-- one; the throwaway is never used), and only then:  psql "$NEON_OWNER_URL" -c 'ALTER ROLE mb_owner LOGIN'
-- Idempotent: running it again changes nothing that exists.
\set ON_ERROR_STOP on
SET search_path = pg_catalog;
SELECT NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mb_owner') AS need_role \gset
\if :need_role
  -- NOLOGIN until the Console has replaced the throwaway password (Neon: "create a restricted role without
  -- exposing its password"). createrole_self_grant lets neondb_owner SET ROLE mb_owner for CREATE DATABASE.
  SET createrole_self_grant = 'set, inherit';
  CREATE ROLE mb_owner NOLOGIN CREATEROLE NOBYPASSRLS NOSUPERUSER NOCREATEDB NOREPLICATION CONNECTION LIMIT 20 PASSWORD :'tmp';
\endif
SELECT NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'medbridge') AS need_db \gset
\if :need_db
  CREATE DATABASE medbridge OWNER mb_owner;
\endif
REVOKE CONNECT, TEMPORARY ON DATABASE medbridge FROM PUBLIC;
GRANT CONNECT, TEMPORARY ON DATABASE medbridge TO mb_owner;
SELECT format('mb_owner ready: login=%s bypassrls=%s superuser=%s createrole=%s; database medbridge owner=%s',
              r.rolcanlogin, r.rolbypassrls, r.rolsuper, r.rolcreaterole, pg_get_userbyid(d.datdba))
FROM pg_roles r, pg_database d WHERE r.rolname = 'mb_owner' AND d.datname = 'medbridge';
