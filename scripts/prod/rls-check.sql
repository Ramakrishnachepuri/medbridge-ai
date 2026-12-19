-- MedBridge PRODUCTION | data protection check (run as mb_owner on the production database, before the cutover
-- and after every migration). Changes nothing: one transaction that is rolled back at the end. Every check
-- prints PASS or FAIL; psql exits 3 when any check failed:
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -X -q -f scripts/prod/rls-check.sql
\set ON_ERROR_STOP on
SET search_path = pg_catalog;
BEGIN;
CREATE TEMP TABLE _c (n int, name text, ok boolean, detail text) ON COMMIT DROP;

-- 1. the login is not a superuser and has no BYPASSRLS (Neon's neondb_owner has it: use mb_owner)
INSERT INTO _c SELECT 1, 'login role has no superuser and no BYPASSRLS', NOT (rolsuper OR rolbypassrls),
  format('%s: superuser=%s bypassrls=%s', rolname, rolsuper, rolbypassrls) FROM pg_roles WHERE rolname = current_user;
-- 2. no MedBridge API role can bypass RLS or log in
INSERT INTO _c SELECT 2, 'API roles: NOLOGIN, no BYPASSRLS, not superuser', coalesce(bool_and(NOT (rolcanlogin OR rolbypassrls OR rolsuper)), false),
  string_agg(format('%s(login=%s,bypassrls=%s)', rolname, rolcanlogin, rolbypassrls), ', ' ORDER BY rolname)
  FROM pg_roles WHERE rolname IN ('mb_app', 'mb_ai', 'mb_job', 'mb_auth', 'mb_api', 'mb_definer');
-- 3. every table in schema mb has RLS ENABLED and FORCED, except the nine shared reference tables (the same
--    rule as backend/tests_saas/test_schema_rls.py); the mb_auth tables are closed by grants instead (3b)
INSERT INTO _c SELECT 3, 'every mb table (except the 9 reference tables) has RLS enabled and forced',
  count(*) FILTER (WHERE NOT (c.relrowsecurity AND c.relforcerowsecurity)) = 0 AND count(*) >= 40,
  coalesce(string_agg(c.relname, ', ') FILTER (WHERE NOT (c.relrowsecurity AND c.relforcerowsecurity)), format('%s tables, all forced', count(*)))
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE c.relkind IN ('r', 'p') AND n.nspname = 'mb'
    AND c.relname NOT IN ('roles', 'permissions', 'role_permissions', 'plans', 'plan_features', 'feature_flags', 'medicine_catalog', 'consent_notices', 'medicine_interactions');
INSERT INTO _c SELECT 3, 'the web-request role mb_app cannot even reach the mb_auth schema (sessions, passwords, keys)',
  NOT has_schema_privilege('mb_app', 'mb_auth', 'USAGE') AND NOT has_schema_privilege('public', 'mb_auth', 'USAGE'), 'mb_auth USAGE: mb_app and PUBLIC have none';
-- 4. fail closed: this login WITHOUT any SET ROLE sees no patient or user rows (FORCE RLS on the owner)
INSERT INTO _c SELECT 4, 'a session that forgot SET ROLE sees no patients and no users',
  (SELECT count(*) FROM mb.patients) + (SELECT count(*) FROM mb.users) = 0,
  format('patients=%s users=%s', (SELECT count(*) FROM mb.patients), (SELECT count(*) FROM mb.users));
-- 5. mb_app with no tenant and no user context sees no patients (RLS, not grants, decides)
SET LOCAL ROLE mb_app;
SELECT set_config('app.user_id', '', true), set_config('app.tenant_id', '', true), set_config('app.roles', '', true) \gset
SELECT count(*) AS c5 FROM mb.patients \gset
RESET ROLE;
INSERT INTO _c SELECT 5, 'mb_app with no context sees no patients', :c5 = 0, format('patients=%s', :c5);
-- 6. the read-only backup login, when present, cannot write anything
INSERT INTO _c SELECT 6, 'mb_backup (if present) holds no write grant on any MedBridge table',
  NOT EXISTS (SELECT 1 FROM information_schema.role_table_grants WHERE grantee = 'mb_backup' AND privilege_type IN ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')),
  CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mb_backup') THEN 'present' ELSE 'not created yet' END;
-- 7. production holds no synthetic tenant (SAAS_ENV=prod refuses them; the seed never runs on production)
INSERT INTO _c SELECT 7, 'no synthetic or demo tenant in production', NOT EXISTS (SELECT 1 FROM mb.tenants WHERE is_synthetic OR is_demo) OR current_setting('mb.rls_check_allow_synthetic', true) = 'on',
  CASE WHEN current_setting('mb.rls_check_allow_synthetic', true) = 'on' THEN 'rehearsal database (synthetic allowed)' ELSE 'checked' END;
-- (Encryption of the connection itself is checked on the client by scripts/prod/prod-db.sh: Neon terminates
-- TLS in its proxy, so pg_stat_ssl cannot show it here.)
SELECT string_agg(format('%s %s: %s (%s)', CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END, n, name, detail), E'\n' ORDER BY n) AS report FROM _c \gset
\echo :report
SELECT bool_and(ok) AS all_ok FROM _c \gset
ROLLBACK;
\if :all_ok
  \echo 'rls-check: all PASS'
\else
  DO $$ BEGIN RAISE EXCEPTION 'rls-check: FAIL (see above)'; END $$;
\endif
