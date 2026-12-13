-- MedBridge SaaS | 0011: review environment support (invite-only synthetic accounts that sign in with
-- a password AND an authenticator code). From the M3 prep draft 0008_review_env.sql (renumbered).
-- Requires 0010. Idempotent where practical.
SET search_path = mb, public;

-- sessions.env must accept 'review' (0002 allowed dev/test/demo/prod only).
ALTER TABLE mb_auth.sessions DROP CONSTRAINT IF EXISTS sessions_env_check;
ALTER TABLE mb_auth.sessions ADD CONSTRAINT sessions_env_check CHECK (env IN ('dev','test','demo','review','prod'));

-- Invite list: only these synthetic accounts may sign in on the review environment.
-- issued_at = when the one-time enrolment page showed this account's password and authenticator secret.
-- password_hash = scrypt (medbridge.saas.review), never the password; sign-in needs it AND a TOTP code.
CREATE TABLE IF NOT EXISTS mb_auth.review_accounts (
  user_id      UUID PRIMARY KEY REFERENCES mb.users(id),
  label        TEXT NOT NULL CHECK (length(label) BETWEEN 3 AND 60),
  issued_at    TIMESTAMPTZ,
  issued_count INT NOT NULL DEFAULT 0 CHECK (issued_count >= 0),
  password_hash BYTEA CHECK (password_hash IS NULL OR length(password_hash) = 50),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE mb_auth.review_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE mb_auth.review_accounts FORCE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE ON mb_auth.review_accounts TO mb_auth;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'mb_auth' AND tablename = 'review_accounts' AND policyname = 'review_auth') THEN
    CREATE POLICY review_auth ON mb_auth.review_accounts FOR ALL TO mb_auth USING (true) WITH CHECK (true);
  END IF;
END $$;

-- Only synthetic users can ever be on the invite list.
CREATE OR REPLACE FUNCTION mb_auth.review_account_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM mb.users u WHERE u.id = NEW.user_id AND u.is_synthetic AND u.email::text LIKE '%@example.test') THEN
    RAISE EXCEPTION 'review accounts must be synthetic @example.test users';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS review_account_guard ON mb_auth.review_accounts;
CREATE TRIGGER review_account_guard BEFORE INSERT OR UPDATE ON mb_auth.review_accounts
  FOR EACH ROW EXECUTE FUNCTION mb_auth.review_account_guard();

-- An account that was issued always has a password (sign-in is password + authenticator code).
ALTER TABLE mb_auth.review_accounts DROP CONSTRAINT IF EXISTS review_issued_has_password;
ALTER TABLE mb_auth.review_accounts ADD CONSTRAINT review_issued_has_password CHECK (issued_at IS NULL OR password_hash IS NOT NULL);

-- Keep the non-superuser arrangement for the new table and function.
SELECT mb_meta.apply_definer_exemptions();
