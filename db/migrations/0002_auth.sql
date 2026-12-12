-- MedBridge AI SaaS | M1 migration 0002: local/dev authentication store.
-- Used only by the LocalDevAuthProvider (AUTH_PROVIDER=local). When Supabase Auth is
-- activated later these tables stay empty. Synthetic data only.
-- Schema mb_auth is NOT granted to mb_app: only the auth service role mb_auth reads it.
SET search_path = mb, public;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mb_auth') THEN CREATE ROLE mb_auth NOLOGIN; END IF;
  -- Login role for the API process. Password / LOGIN are set out of band per environment.
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mb_api') THEN CREATE ROLE mb_api NOLOGIN NOINHERIT; END IF;
END $$;
GRANT mb_app TO mb_api;
GRANT mb_auth TO mb_api;

CREATE SCHEMA IF NOT EXISTS mb_auth;
REVOKE ALL ON SCHEMA mb_auth FROM PUBLIC;
GRANT USAGE ON SCHEMA mb_auth TO mb_auth;

CREATE TABLE mb_auth.otp_challenges (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email        CITEXT NOT NULL,
  code_hash    BYTEA NOT NULL,            -- scrypt(code, salt); the code itself is never stored
  salt         BYTEA NOT NULL,
  attempts     INT NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  expires_at   TIMESTAMPTZ NOT NULL,
  consumed_at  TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (expires_at > created_at AND expires_at <= created_at + interval '15 minutes')
);
CREATE INDEX otp_email_idx ON mb_auth.otp_challenges (email, created_at DESC);

CREATE TABLE mb_auth.sessions (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES mb.users(id),
  device_id   UUID REFERENCES mb.user_devices(id),
  aal         TEXT NOT NULL DEFAULT 'aal1' CHECK (aal IN ('aal1','aal2')),
  mfa_at      TIMESTAMPTZ,
  env         TEXT NOT NULL CHECK (env IN ('dev','test','demo','prod')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at  TIMESTAMPTZ NOT NULL,
  revoked_at  TIMESTAMPTZ,
  CHECK (expires_at <= created_at + interval '12 hours')
);

CREATE TABLE mb_auth.refresh_tokens (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id  UUID NOT NULL REFERENCES mb_auth.sessions(id),
  token_hash  BYTEA NOT NULL UNIQUE,       -- sha256 of the opaque token
  used_at     TIMESTAMPTZ,                 -- set on rotation; a second use revokes the session
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE mb_auth.totp_factors (
  user_id        UUID PRIMARY KEY REFERENCES mb.users(id),
  secret_b32     TEXT NOT NULL,            -- M1 gap: plaintext in a schema only mb_auth can read; KMS / IdP in MVP
  confirmed_at   TIMESTAMPTZ,
  last_used_step BIGINT NOT NULL DEFAULT 0,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE mb_auth.attempts (            -- brute-force limiter shared by all API processes
  id         BIGSERIAL PRIMARY KEY,
  bucket     TEXT NOT NULL,                -- e.g. otp_start:email, otp_verify:ip-hash, totp:user
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX attempts_bucket_idx ON mb_auth.attempts (bucket, created_at DESC);

GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA mb_auth TO mb_auth;
GRANT DELETE ON mb_auth.attempts TO mb_auth;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA mb_auth TO mb_auth;

-- The auth service needs to find users by email before a user context exists.
GRANT USAGE ON SCHEMA mb TO mb_auth;
GRANT SELECT, INSERT, UPDATE ON mb.users, mb.user_devices TO mb_auth;
GRANT SELECT ON mb.memberships, mb.roles, mb.tenants TO mb_auth;
GRANT INSERT ON mb.memberships TO mb_auth;
GRANT SELECT, INSERT ON mb.audit_log TO mb_auth;
GRANT USAGE ON SEQUENCE mb.audit_log_id_seq TO mb_auth;
CREATE POLICY users_auth ON mb.users FOR ALL TO mb_auth USING (true) WITH CHECK (true);
CREATE POLICY devices_auth ON mb.user_devices FOR ALL TO mb_auth USING (true) WITH CHECK (true);
CREATE POLICY memberships_auth ON mb.memberships FOR SELECT TO mb_auth USING (true);
CREATE POLICY tenants_auth ON mb.tenants FOR SELECT TO mb_auth USING (true);
-- Sign-up may only create a patient membership on the platform tenant.
CREATE POLICY memberships_auth_signup ON mb.memberships FOR INSERT TO mb_auth WITH CHECK (role_code = 'patient' AND tenant_id = mb.platform_tenant() AND current_setting('app.signup', true) = 'on');
