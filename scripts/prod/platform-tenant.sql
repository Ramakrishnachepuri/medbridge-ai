-- MedBridge PRODUCTION | PROD-G10 (owner-run, once, after the first deploy's migrations; NOT run by anything
-- automatically). A production database has no platform tenant: the synthetic seed creates it everywhere
-- else, and production never seeds. Every sign-in records its device on the platform tenant, and new patient
-- accounts become members of it, so production needs this one REAL (is_synthetic = false) row before anyone
-- can sign in. Idempotent. Run as mb_owner over verify-full:
--   psql "$MB_PROD_OWNER_URL" -X -v ON_ERROR_STOP=1 -f scripts/prod/platform-tenant.sql
-- role guard: begin
-- C10 (backend/medbridge/saas/prod_guard.py, live finding 2026-12-20): refuse Neon's default neondb_owner on
-- neondb and any login role that is a superuser, has BYPASSRLS, is directly or indirectly a member of a role
-- that has either (neon_superuser), or does not own this database. Names the role and database, nothing else.
DO $guard$
DECLARE me RECORD; priv TEXT; why TEXT := '';
BEGIN
  SELECT oid, rolname, rolsuper, rolbypassrls INTO me FROM pg_roles WHERE rolname = session_user;
  IF me.rolsuper THEN why := why || '; the role is a superuser'; END IF;
  IF me.rolbypassrls THEN why := why || '; the role has BYPASSRLS'; END IF;
  FOR priv IN
    WITH RECURSIVE up(oid) AS (
      SELECT m.roleid FROM pg_auth_members m WHERE m.member = me.oid
      UNION SELECT m.roleid FROM pg_auth_members m JOIN up ON m.member = up.oid)
    SELECT r.rolname FROM pg_roles r WHERE r.oid IN (SELECT oid FROM up) AND (r.rolsuper OR r.rolbypassrls) ORDER BY 1
  LOOP
    why := why || format('; the role is a member of %s (superuser or BYPASSRLS)', priv);
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = current_database() AND datdba = me.oid) THEN
    why := why || format('; the role does not own database %s', current_database());
  END IF;
  IF why <> '' THEN
    RAISE EXCEPTION 'production database role refused: connected as role % to database %: %. Use the mb_owner connection string for database medbridge (PRODUCTION-CUTOVER.md N4)',
      me.rolname, current_database(), substr(why, 3);
  END IF;
END $guard$;
-- role guard: end
SET search_path = mb, public;
DO $$
DECLARE r RECORD;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mb_definer') AND NOT (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN
    EXECUTE 'SET LOCAL ROLE mb_definer';  -- FORCE RLS applies to the non-superuser owner (0010)
  END IF;
  INSERT INTO mb.tenants (id, kind, parent_tenant_id, name, slug, is_synthetic)
  VALUES ('00000000-0000-0000-0000-000000000001', 'platform', NULL, 'MedBridge platform', 'platform', false)
  ON CONFLICT (id) DO NOTHING;
  SELECT name, is_synthetic, kind INTO r FROM mb.tenants WHERE id = '00000000-0000-0000-0000-000000000001';
  IF r IS NULL OR r.kind <> 'platform' OR r.is_synthetic THEN
    RAISE EXCEPTION 'refusing: the platform tenant here is missing or synthetic (this is not a production database)';
  END IF;
  RAISE NOTICE 'platform tenant: %, real', r.name;
END $$;
