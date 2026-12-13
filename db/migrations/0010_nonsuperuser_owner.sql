-- MedBridge SaaS | 0010: run correctly when the migration user is NOT a superuser (Render Postgres).
-- From the M3 prep draft 0007_nonsuperuser_owner.sql (renumbered: 0001-0009 are frozen). Idempotent:
-- safe to run again after later migrations. Security backlog S5.
--
-- Why: on a superuser owner, SECURITY DEFINER helpers (has_role, can_read, has_grant, guards,
-- audit_chain ...) and the two owner-run views bypass RLS. On Render the owner is an ordinary role
-- with CREATEROLE and without BYPASSRLS, and FORCE ROW LEVEL SECURITY applies to it, so those helpers
-- would see only what the policies allow the caller, and the API could not SET ROLE at all.
--
-- What: a NOLOGIN role mb_definer owns every SECURITY DEFINER function and the owner-run views, and
-- gets one permissive "see all" policy per RLS table, scoped TO mb_definer only. This reproduces the
-- superuser behaviour for definer code paths and nothing else. FORCE RLS stays on every table, so the
-- login user and the API roles still never bypass a policy.
SET search_path = mb, public;

-- migrate.py creates mb_meta (its ledger schema) before running files; the in-browser PGlite demo runs
-- the files directly, so make sure the schema exists here too.
CREATE SCHEMA IF NOT EXISTS mb_meta;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mb_definer') THEN
    CREATE ROLE mb_definer NOLOGIN NOINHERIT;
  END IF;
END $$;

-- The login user must be able to SET ROLE to the API roles (PostgreSQL 16+: a CREATEROLE creator only
-- gets ADMIN OPTION, not SET). INHERIT FALSE so the login user never picks up their policies or grants
-- implicitly. On a superuser these grants are harmless.
DO $$
DECLARE r TEXT;
BEGIN
  FOREACH r IN ARRAY ARRAY['mb_app','mb_ai','mb_job','mb_auth','mb_api','mb_definer'] LOOP
    EXECUTE format('GRANT %I TO %I WITH INHERIT FALSE, SET TRUE', r, current_user);
  END LOOP;
END $$;

GRANT USAGE ON SCHEMA mb, mb_auth, mb_meta, public TO mb_definer;
-- ALTER ... OWNER TO needs the new owner to hold CREATE on the schema. mb_definer is NOLOGIN.
GRANT CREATE ON SCHEMA mb, mb_auth TO mb_definer;

-- One exemption policy per RLS table (current and any added later: re-run this file's body or call
-- mb_meta.apply_definer_exemptions() at the end of later migrations).
CREATE OR REPLACE FUNCTION mb_meta.apply_definer_exemptions() RETURNS void LANGUAGE plpgsql AS $$
DECLARE t RECORD; f RECORD; v RECORD; o RECORD;
BEGIN
  -- Grants only on objects the caller owns (views already handed to mb_definer are skipped).
  FOR o IN SELECT n.nspname, c.relname, c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname IN ('mb','mb_auth','mb_meta') AND c.relkind IN ('r','p','S','v')
             AND pg_has_role(current_user, c.relowner, 'USAGE') AND c.relowner <> 'mb_definer'::regrole LOOP
    IF o.nspname = 'mb_meta' THEN
      -- read-only on bookkeeping, so a portable pg_dump can run as mb_definer (scripts/review-export.sh)
      IF o.relkind IN ('r','p') THEN EXECUTE format('GRANT SELECT ON %I.%I TO mb_definer', o.nspname, o.relname); END IF;
    ELSIF o.relkind = 'S' THEN
      EXECUTE format('GRANT ALL ON SEQUENCE %I.%I TO mb_definer', o.nspname, o.relname);
    ELSE
      EXECUTE format('GRANT ALL ON TABLE %I.%I TO mb_definer', o.nspname, o.relname);
    END IF;
  END LOOP;
  FOR t IN SELECT n.nspname, c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE c.relkind IN ('r','p') AND c.relrowsecurity AND n.nspname IN ('mb','mb_auth') LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = t.nspname AND p.tablename = t.relname
                   AND p.policyname = 'zz_definer_all') THEN
      EXECUTE format('CREATE POLICY zz_definer_all ON %I.%I FOR ALL TO mb_definer USING (true) WITH CHECK (true)',
                     t.nspname, t.relname);
    END IF;
  END LOOP;
  FOR f IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE p.prosecdef AND n.nspname IN ('mb','mb_auth') AND p.proowner <> 'mb_definer'::regrole LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO mb_definer', f.sig);
  END LOOP;
  -- Views that are not security_invoker run their RLS checks as the view owner.
  FOR v IN SELECT n.nspname, c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE c.relkind = 'v' AND n.nspname IN ('mb','mb_auth')
             AND NOT coalesce(c.reloptions @> ARRAY['security_invoker=true'], false)
             AND c.relowner <> 'mb_definer'::regrole LOOP
    EXECUTE format('ALTER VIEW %I.%I OWNER TO mb_definer', v.nspname, v.relname);
  END LOOP;
END $$;

SELECT mb_meta.apply_definer_exemptions();
