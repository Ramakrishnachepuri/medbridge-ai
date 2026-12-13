-- MedBridge SaaS | create the cluster-level roles a restore needs (roles are NOT inside pg_dump).
-- Run as the database owner (Render default user: CREATEROLE, not superuser) BEFORE pg_restore.
-- Same definitions as db/migrations 0001/0002/0007. Idempotent.
DO $$
DECLARE r TEXT;
BEGIN
  FOREACH r IN ARRAY ARRAY['mb_app','mb_ai','mb_job','mb_auth'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('CREATE ROLE %I NOLOGIN', r); END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mb_api') THEN CREATE ROLE mb_api NOLOGIN NOINHERIT; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mb_definer') THEN CREATE ROLE mb_definer NOLOGIN NOINHERIT; END IF;
  FOREACH r IN ARRAY ARRAY['mb_app','mb_ai','mb_job','mb_auth','mb_api','mb_definer'] LOOP
    EXECUTE format('GRANT %I TO %I WITH INHERIT FALSE, SET TRUE', r, current_user);
  END LOOP;
  GRANT mb_app TO mb_api;
  GRANT mb_auth TO mb_api;
END $$;
