-- MedBridge PRODUCTION | PROD-G10 (owner-run, once, after the first deploy's migrations; NOT run by anything
-- automatically). A production database has no platform tenant: the synthetic seed creates it everywhere
-- else, and production never seeds. Every sign-in records its device on the platform tenant, and new patient
-- accounts become members of it, so production needs this one REAL (is_synthetic = false) row before anyone
-- can sign in. Idempotent. Run as mb_owner over verify-full:
--   psql "$MB_PROD_OWNER_URL" -X -v ON_ERROR_STOP=1 -f scripts/prod/platform-tenant.sql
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
