-- MedBridge SaaS | REVIEW ONLY: a read-only login for the backup export (mb_backup).
--
-- Run it yourself, as the database OWNER (Render's default user), once per database and again after
-- any migration that adds a table (scripts/review-export.sh refuses to export and names the table
-- when a table is not covered; M4's migration 0013 added five, and M6's migration 0015 adds
-- notification_outbox, so run it again after deploying M4 and again after M6).
-- Idempotent. It never sets a password: you set one yourself
-- afterwards with psql's \password (REVIEW-BACKUPS.md, section 2), so the password is hashed on your
-- machine and Hark never sees it.
--
--   psql "<owner External Database URL>?sslmode=require" -v ON_ERROR_STOP=1 -f scripts/review-backup-role.sql
--   psql "<owner External Database URL>?sslmode=require" -c '\password mb_backup'
--
-- Why a policy and not pg_read_all_data or BYPASSRLS: on Render the owner is not a superuser
-- (CREATEROLE, no BYPASSRLS). PostgreSQL refuses it both "GRANT pg_read_all_data" (needs ADMIN on that
-- role) and "CREATE ROLE ... BYPASSRLS" (needs BYPASSRLS), and pg_read_all_data would not get past
-- FORCE ROW LEVEL SECURITY anyway. So mb_backup gets plain SELECT grants plus one SELECT-only policy
-- per RLS table, scoped TO mb_backup alone (zz_backup_read). RLS stays enabled and FORCED on every
-- table; no API role (mb_app, mb_ai, mb_job, mb_auth, mb_api) or the owner gains anything.
--
-- What mb_backup can do: connect, read every row of the schemas mb, mb_auth and mb_meta (which is
-- exactly what a full backup contains). What it cannot do: write (no INSERT/UPDATE/DELETE/TRUNCATE
-- grant, no write policy, read-only transactions by default), SET ROLE to any MedBridge role (it is a
-- member of none), create objects in the MedBridge schemas, create roles or databases, replicate.
-- Not limited by this role: it still reads the password hashes and the encrypted (ciphertext)
-- columns, because a backup has to contain them. The encryption keys are never in the database.
SET search_path = pg_catalog;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mb_backup') THEN
    CREATE ROLE mb_backup NOLOGIN NOINHERIT;
  END IF;
END $$;
-- LOGIN without a password cannot sign in (password authentication fails) until you run \password.
-- SUPERUSER, BYPASSRLS, REPLICATION and CREATEDB are off by default (CREATE ROLE), and a non-superuser owner
-- may not name them without holding them itself; the self-check below proves they are off.
ALTER ROLE mb_backup LOGIN NOINHERIT NOCREATEROLE CONNECTION LIMIT 3;
ALTER ROLE mb_backup SET default_transaction_read_only = on;
ALTER ROLE mb_backup SET statement_timeout = '15min';

GRANT USAGE ON SCHEMA mb, mb_auth, mb_meta TO mb_backup;

DO $$
DECLARE o RECORD;
BEGIN
  -- Tables and sequences the owner owns (views carry no data; pg_dump only needs their definition).
  FOR o IN SELECT n.nspname, c.relname, c.relkind, c.relrowsecurity
           FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname IN ('mb', 'mb_auth', 'mb_meta') AND c.relkind IN ('r', 'p', 'S')
             AND pg_has_role(current_user, c.relowner, 'USAGE') LOOP
    IF o.relkind = 'S' THEN
      EXECUTE format('GRANT SELECT ON SEQUENCE %I.%I TO mb_backup', o.nspname, o.relname);
    ELSE
      EXECUTE format('GRANT SELECT ON TABLE %I.%I TO mb_backup', o.nspname, o.relname);
      IF o.relrowsecurity AND NOT EXISTS (
           SELECT 1 FROM pg_policies p WHERE p.schemaname = o.nspname AND p.tablename = o.relname
             AND p.policyname = 'zz_backup_read') THEN
        EXECUTE format('CREATE POLICY zz_backup_read ON %I.%I AS PERMISSIVE FOR SELECT TO mb_backup USING (true)',
                       o.nspname, o.relname);
      END IF;
    END IF;
  END LOOP;
END $$;

-- Tables that belong to mb_definer (0024: the append-only revocation_records): only their owner can grant
-- on them or add a policy, so this one block runs as mb_definer (the owner may SET ROLE to it, 0010). Same
-- grant and policy as above, nothing else.
SET ROLE mb_definer;
DO $$
DECLARE o RECORD;
BEGIN
  FOR o IN SELECT n.nspname, c.relname, c.relrowsecurity
           FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname IN ('mb', 'mb_auth', 'mb_meta') AND c.relkind IN ('r', 'p')
             AND pg_get_userbyid(c.relowner) = 'mb_definer' LOOP
    EXECUTE format('GRANT SELECT ON TABLE %I.%I TO mb_backup', o.nspname, o.relname);
    IF o.relrowsecurity AND NOT EXISTS (
         SELECT 1 FROM pg_policies p WHERE p.schemaname = o.nspname AND p.tablename = o.relname
           AND p.policyname = 'zz_backup_read') THEN
      EXECUTE format('CREATE POLICY zz_backup_read ON %I.%I AS PERMISSIVE FOR SELECT TO mb_backup USING (true)',
                     o.nspname, o.relname);
    END IF;
  END LOOP;
END $$;
RESET ROLE;

-- Self-check: mb_backup must hold no write privilege and no MedBridge role membership.
DO $$
DECLARE bad TEXT;
BEGIN
  SELECT string_agg(format('%I.%I', n.nspname, c.relname), ', ') INTO bad
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname IN ('mb', 'mb_auth', 'mb_meta') AND c.relkind IN ('r', 'p')
    AND (has_table_privilege('mb_backup', c.oid, 'INSERT') OR has_table_privilege('mb_backup', c.oid, 'UPDATE')
         OR has_table_privilege('mb_backup', c.oid, 'DELETE') OR has_table_privilege('mb_backup', c.oid, 'TRUNCATE'));
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'mb_backup has a write privilege on: %', bad; END IF;
  IF EXISTS (SELECT 1 FROM pg_auth_members m WHERE m.member = 'mb_backup'::regrole) THEN
    RAISE EXCEPTION 'mb_backup must not be a member of any role';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mb_backup' AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)) THEN
    RAISE EXCEPTION 'mb_backup has an attribute it must not have';
  END IF;
  -- Coverage: every table must now be readable in full (a SELECT grant, and on an RLS table the
  -- zz_backup_read policy). This includes the M4 Clinic and Admin tables of migration 0013
  -- (member_invitations, clinic_settings, schedule_exceptions, appointment_checkins, payment_refunds),
  -- the M6 notification_outbox of migration 0015, and any table a later migration adds;
  -- review-export.sh runs the same check before every dump.
  SELECT string_agg(format('%I.%I', n.nspname, c.relname), ', ') INTO bad
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname IN ('mb', 'mb_auth', 'mb_meta') AND c.relkind IN ('r', 'p')
    AND (pg_has_role(current_user, c.relowner, 'USAGE') OR pg_get_userbyid(c.relowner) = 'mb_definer')
    AND (NOT has_table_privilege('mb_backup', c.oid, 'SELECT')
         OR (c.relrowsecurity AND NOT EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = n.nspname
               AND p.tablename = c.relname AND p.policyname = 'zz_backup_read' AND p.roles = '{mb_backup}' AND p.cmd = 'SELECT')));
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'mb_backup cannot read every row of: %', bad; END IF;
END $$;

SELECT 'mb_backup ready: read-only on ' || count(*) || ' tables; now set its password with \password mb_backup'
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname IN ('mb', 'mb_auth', 'mb_meta') AND c.relkind IN ('r', 'p') AND has_table_privilege('mb_backup', c.oid, 'SELECT');
