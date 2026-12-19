-- MedBridge SaaS | 0040 (M10 final, INTEG track): Continue with Google by redirect (OpenID Connect
-- authorization code flow with PKCE S256, state and nonce). Flag GOOGLE_SIGNIN, OFF by default; the
-- redirect flow is used only when SAAS_GOOGLE_SIGNIN_REDIRECT_URI is set. Synthetic data only.
--
-- One row per attempt, single use, 10 minutes. Only hashes and sealed values are kept: the state and
-- the nonce as SHA-256, the browser binding cookie as SHA-256, the PKCE verifier and an invitation
-- token sealed with secretbox (bound to the state). No account, no email address, no Google token.
-- mb_auth only: the API role mb_app cannot read it.
SET search_path = mb, public;

CREATE TABLE mb_auth.google_oidc_states (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  state_hash    BYTEA NOT NULL UNIQUE,
  binding_hash  BYTEA NOT NULL,                -- sha256 of the httpOnly cookie of the browser that started
  nonce_hash    BYTEA NOT NULL,                -- the ID token must carry this nonce
  verifier_enc  BYTEA NOT NULL,                -- PKCE code_verifier, secretbox.seal, never in clear
  invite_enc    BYTEA,                         -- registration invitation token (invite mode), sealed
  accept_terms  BOOLEAN NOT NULL DEFAULT false,
  device_label  TEXT NOT NULL DEFAULT 'Browser' CHECK (length(device_label) <= 80),
  expires_at    TIMESTAMPTZ NOT NULL,
  used_at       TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (expires_at <= created_at + interval '10 minutes')
);
CREATE INDEX google_oidc_states_expiry ON mb_auth.google_oidc_states (expires_at);
GRANT SELECT, INSERT, UPDATE, DELETE ON mb_auth.google_oidc_states TO mb_auth;

SELECT mb_meta.apply_definer_exemptions();
