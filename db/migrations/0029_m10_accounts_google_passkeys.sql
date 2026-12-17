-- MedBridge SaaS | 0029 (M10 Phase 3): accounts, email verification and recovery, risk-based sign-in,
-- Continue with Google, passkeys. Synthetic data only. Every feature here is behind a flag that is OFF by
-- default (medbridge/saas/flags.py); with the flags off these tables stay empty and the review sign-in
-- (password + authenticator, review.py) is unchanged.
--
-- All tables live in mb_auth, like 0002: the schema is not granted to mb_app, only the auth role mb_auth
-- (and mb_definer for the account-close cleanup) can read it. Secrets are never stored in clear:
-- passwords are scrypt hashes, codes/links/tickets are scrypt or SHA-256 digests, Google refresh tokens
-- are AES-GCM sealed (secretbox). 0028 is reserved for the parallel Phase 1 track.
SET search_path = mb, public;

-- A session records how its sign-in step was verified, so a fresh sign-in with a code or a passkey can
-- count as the fresh identity check for consent changes and exports (step-up, FR-19). Password-only and
-- Google-only sign-ins leave auth_method without a verified factor and do not count.
ALTER TABLE mb_auth.sessions ADD COLUMN IF NOT EXISTS auth_at TIMESTAMPTZ;
ALTER TABLE mb_auth.sessions ADD COLUMN IF NOT EXISTS auth_method TEXT
  CHECK (auth_method IS NULL OR auth_method ~ '^[a-z_+]{3,60}$');

-- Passwords for accounts created through registration (review accounts keep mb_auth.review_accounts).
CREATE TABLE mb_auth.passwords (
  user_id     UUID PRIMARY KEY REFERENCES mb.users(id),
  hash        BYTEA NOT NULL CHECK (length(hash) = 50),       -- b"s1" + salt + scrypt (review.hash_password)
  set_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  set_reason  TEXT NOT NULL CHECK (set_reason IN ('register','reset','recovery','change','staff_reset'))
);

-- Single-use email codes and links (registration, sign-in step, reset, recovery, email change, staff
-- reset). code_hash = scrypt(code), link_hash = sha256(link token); both short-lived (<= 15 minutes),
-- except the staff reset link (24 hours, admin-issued) and the recovery cancel link (until it completes).
CREATE TABLE mb_auth.email_tokens (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  purpose       TEXT NOT NULL CHECK (purpose IN ('register','login','reset','recovery','email_change','staff_reset','invite')),
  email         CITEXT NOT NULL,
  user_id       UUID REFERENCES mb.users(id),
  flow_id       UUID,                                -- the browser-held flow this code belongs to
  code_hash     BYTEA,
  salt          BYTEA,
  link_hash     BYTEA UNIQUE,
  pending_hash  BYTEA CHECK (pending_hash IS NULL OR length(pending_hash) = 50),  -- registration: the chosen password, hashed
  extra         JSONB NOT NULL DEFAULT '{}'::jsonb,  -- never a secret, never health data
  attempts      INT NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  expires_at    TIMESTAMPTZ NOT NULL,
  consumed_at   TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (code_hash IS NOT NULL OR link_hash IS NOT NULL),
  CHECK (expires_at > created_at AND expires_at <= created_at + CASE WHEN purpose IN ('staff_reset','invite') THEN interval '7 days' ELSE interval '15 minutes' END)
);
CREATE INDEX email_tokens_flow_idx ON mb_auth.email_tokens (flow_id);
CREATE INDEX email_tokens_email_idx ON mb_auth.email_tokens (email, purpose, created_at DESC);

-- A sign-in that passed its first step (password or Google) and still needs a second one.
CREATE TABLE mb_auth.login_flows (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID NOT NULL REFERENCES mb.users(id),
  first_factor TEXT NOT NULL CHECK (first_factor IN ('password','google')),
  reasons      TEXT[] NOT NULL,
  methods      TEXT[] NOT NULL,
  staff        BOOLEAN NOT NULL,
  device_label TEXT NOT NULL DEFAULT 'Browser',
  attempts     INT NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  expires_at   TIMESTAMPTZ NOT NULL,
  consumed_at  TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (expires_at <= created_at + interval '10 minutes'),
  CHECK (NOT staff OR NOT ('email_code' = ANY (methods)))      -- email codes never count for staff
);

-- Browsers that finished a strong sign-in (risk signal "new device" when absent). token_hash = sha256.
CREATE TABLE mb_auth.known_devices (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID NOT NULL REFERENCES mb.users(id),
  token_hash   BYTEA NOT NULL UNIQUE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at   TIMESTAMPTZ
);
CREATE INDEX known_devices_user_idx ON mb_auth.known_devices (user_id);

-- Lost-authenticator recovery: completes only after the delay, with a fresh email code; cancel link sent.
CREATE TABLE mb_auth.recoveries (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID NOT NULL REFERENCES mb.users(id),
  new_hash      BYTEA NOT NULL CHECK (length(new_hash) = 50),
  cancel_hash   BYTEA NOT NULL UNIQUE,
  not_before    TIMESTAMPTZ NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  cancelled_at  TIMESTAMPTZ,
  completed_at  TIMESTAMPTZ,
  CHECK (not_before >= created_at)
);
CREATE UNIQUE INDEX recoveries_one_open ON mb_auth.recoveries (user_id) WHERE cancelled_at IS NULL AND completed_at IS NULL;

-- Daily send counter for the email sender (Resend Free: 100/day, 3,000/month). Day in UTC.
CREATE TABLE mb_auth.email_quota (
  day   DATE PRIMARY KEY,
  sent  INT NOT NULL DEFAULT 0 CHECK (sent >= 0)
);

-- Continue with Google: one Google account (sub) per MedBridge account. Keyed on sub, never on email.
CREATE TABLE mb_auth.google_identities (
  sub        TEXT PRIMARY KEY CHECK (sub ~ '^[0-9A-Za-z_-]{1,255}$'),
  user_id    UUID NOT NULL UNIQUE REFERENCES mb.users(id),
  email      CITEXT NOT NULL,
  linked_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at TIMESTAMPTZ
);
CREATE TABLE mb_auth.google_nonces (          -- one per Sign in with Google attempt, single use, 10 minutes
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  nonce_hash  BYTEA NOT NULL UNIQUE,
  binding_hash BYTEA NOT NULL,                -- sha256 of the browser cookie that asked for it
  expires_at  TIMESTAMPTZ NOT NULL,
  used_at     TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (expires_at <= created_at + interval '10 minutes')
);
CREATE TABLE mb_auth.google_link_tickets (    -- "this Google account matches an existing account": link after its own sign-in
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_hash  BYTEA NOT NULL UNIQUE,
  sub          TEXT NOT NULL,
  email        CITEXT NOT NULL,
  user_id      UUID NOT NULL REFERENCES mb.users(id),
  expires_at   TIMESTAMPTZ NOT NULL,
  used_at      TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (expires_at <= created_at + interval '15 minutes')
);

-- Passkeys (WebAuthn). Public keys only; nothing here can sign in on its own.
CREATE TABLE mb_auth.webauthn_credentials (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        UUID NOT NULL REFERENCES mb.users(id),
  credential_id  BYTEA NOT NULL UNIQUE CHECK (length(credential_id) BETWEEN 16 AND 1023),
  public_key     BYTEA NOT NULL,
  sign_count     BIGINT NOT NULL DEFAULT 0 CHECK (sign_count >= 0),
  transports     TEXT[] NOT NULL DEFAULT '{}',
  aaguid         TEXT NOT NULL DEFAULT '',
  backed_up      BOOLEAN NOT NULL DEFAULT false,
  label          TEXT NOT NULL CHECK (length(label) BETWEEN 1 AND 60),
  rp_id          TEXT NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at   TIMESTAMPTZ,
  revoked_at     TIMESTAMPTZ
);
CREATE INDEX webauthn_user_idx ON mb_auth.webauthn_credentials (user_id);
CREATE TABLE mb_auth.webauthn_challenges (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  purpose     TEXT NOT NULL CHECK (purpose IN ('register','login','reauth')),
  user_id     UUID REFERENCES mb.users(id),
  session_id  UUID REFERENCES mb_auth.sessions(id),
  flow_id     UUID REFERENCES mb_auth.login_flows(id),
  challenge   BYTEA NOT NULL CHECK (length(challenge) >= 32),
  expires_at  TIMESTAMPTZ NOT NULL,
  used_at     TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (expires_at <= created_at + interval '5 minutes')
);

-- Google Calendar connection per doctor (optional integration, flag GOOGLE_CALENDAR).
CREATE TABLE mb_auth.gcal_connections (
  user_id            UUID PRIMARY KEY REFERENCES mb.users(id),
  refresh_token_enc  BYTEA NOT NULL,                -- secretbox.seal, never in clear
  calendar_id        TEXT,                          -- the MedBridge-created secondary calendar
  scopes             TEXT[] NOT NULL,
  connected_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE mb_auth.gcal_states (                  -- OAuth state + PKCE verifier, single use, 10 minutes
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  state_hash    BYTEA NOT NULL UNIQUE,
  user_id       UUID NOT NULL REFERENCES mb.users(id),
  verifier_enc  BYTEA NOT NULL,
  expires_at    TIMESTAMPTZ NOT NULL,
  used_at       TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (expires_at <= created_at + interval '10 minutes')
);

GRANT SELECT, INSERT, UPDATE ON mb_auth.passwords, mb_auth.email_tokens, mb_auth.login_flows, mb_auth.known_devices,
  mb_auth.recoveries, mb_auth.email_quota, mb_auth.google_identities, mb_auth.google_nonces, mb_auth.google_link_tickets,
  mb_auth.webauthn_credentials, mb_auth.webauthn_challenges, mb_auth.gcal_connections, mb_auth.gcal_states TO mb_auth;
GRANT DELETE ON mb_auth.passwords, mb_auth.gcal_connections, mb_auth.totp_factors TO mb_auth;  -- recovery and staff reset remove factors


-- (0030 adds narrow SECURITY DEFINER lookups for the calendar sync instead of a table grant)

-- Permanently deleting an account (0021 rights_close_core sets users.status = 'deleted') also removes
-- every M10 sign-in record of that account: passwords, passkeys, Google link, known browsers, pending
-- codes, flows, recoveries and the calendar connection. Runs as the definer (owner of mb_auth).
CREATE OR REPLACE FUNCTION mb_auth.m10_purge_closed_account() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  DELETE FROM mb_auth.webauthn_challenges WHERE user_id = NEW.id OR flow_id IN (SELECT id FROM mb_auth.login_flows WHERE user_id = NEW.id);
  DELETE FROM mb_auth.webauthn_credentials WHERE user_id = NEW.id;
  DELETE FROM mb_auth.google_link_tickets WHERE user_id = NEW.id;
  DELETE FROM mb_auth.google_identities WHERE user_id = NEW.id;
  DELETE FROM mb_auth.passwords WHERE user_id = NEW.id;
  DELETE FROM mb_auth.known_devices WHERE user_id = NEW.id;
  DELETE FROM mb_auth.email_tokens WHERE user_id = NEW.id OR email = OLD.email;
  DELETE FROM mb_auth.login_flows WHERE user_id = NEW.id;
  DELETE FROM mb_auth.recoveries WHERE user_id = NEW.id;
  DELETE FROM mb_auth.gcal_states WHERE user_id = NEW.id;
  DELETE FROM mb_auth.gcal_connections WHERE user_id = NEW.id;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS m10_purge_closed_account ON mb.users;
CREATE TRIGGER m10_purge_closed_account AFTER UPDATE OF status ON mb.users
  FOR EACH ROW WHEN (NEW.status = 'deleted' AND OLD.status IS DISTINCT FROM 'deleted')
  EXECUTE FUNCTION mb_auth.m10_purge_closed_account();

SELECT mb_meta.apply_definer_exemptions();
