-- MedBridge SaaS | 0071 named testers (owner approval 2027-01-01 15:45 CST; design: uat-prod/testers/DESIGN.md).
-- Down script: db/rollback/0071_named_testers.down.sql. Synthetic data only in every test.
--
-- At most five named people (the owner and one named doctor) may run UAT on production with made-up patient data
-- and see the features that are still switched off for everyone else. Who is a tester lives here; whether tester
-- access is used at all is the server's master switch SAAS_NAMED_TESTERS (pinned off in render.production.yaml).
--
-- 1. mb.named_testers: one row per grant. FORCE RLS and no grant to any web role: read and written only through the
--    definer functions below. Append-only: a row is never deleted (short of the cascade of a test user removed by
--    the P4.3 test-data deletion) and only revoked_at and revoked_by may be set, once. One open row per person.
-- 2. tester_active(user): an open, unexpired row, the account active, and two-step sign-in on (a confirmed
--    authenticator or an active passkey). Granted to mb_auth and mb_app (the API asks it per request).
-- 3. Platform Admin (platform tenant, two-step session; every call audited, refusals raise):
--    adm_tester_add(email, reason, expires_at) needs a fresh step-up, a reason of 5 to 200 characters, an existing
--    active account with two-step sign-in on, at most 5 open testers, an expiry in the future and at most 60 days
--    away; adm_tester_revoke(id, reason); adm_testers_list().
-- 4. mb.patients.tester_made: a person profile created while its owner or guardian is an open named tester is
--    marked as made-up data (a BEFORE INSERT trigger). patients.is_synthetic is not used: the 0009 synthetic-tenant
--    boundary and the production start-up check C8 refuse synthetic rows in a real tenant.
SET search_path = mb, public;

CREATE TABLE named_testers (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID NOT NULL DEFAULT platform_tenant() REFERENCES tenants(id),  -- the platform tenant (a platform admin list)
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  added_by    UUID NOT NULL,
  added_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at  TIMESTAMPTZ NOT NULL,
  reason      TEXT NOT NULL CHECK (length(btrim(reason)) BETWEEN 5 AND 200),
  revoked_at  TIMESTAMPTZ,
  revoked_by  UUID,
  CHECK (expires_at > added_at),
  CHECK ((revoked_at IS NULL) = (revoked_by IS NULL))
);
CREATE UNIQUE INDEX named_testers_one_open ON named_testers (user_id) WHERE revoked_at IS NULL;
ALTER TABLE named_testers ENABLE ROW LEVEL SECURITY;
ALTER TABLE named_testers FORCE ROW LEVEL SECURITY;
REVOKE ALL ON named_testers FROM PUBLIC, mb_app, mb_ai, mb_job, mb_auth, mb_api;

CREATE OR REPLACE FUNCTION named_testers_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = mb, public AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    -- only the cascade of a user row that is already gone (P4.3 test-data deletion of a test account)
    IF EXISTS (SELECT 1 FROM users u WHERE u.id = OLD.user_id) THEN
      RAISE EXCEPTION 'refused: a named tester record cannot be deleted; revoke it instead';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.revoked_at IS NOT NULL THEN RAISE EXCEPTION 'refused: a revoked named tester record cannot be changed'; END IF;
  IF NEW.id <> OLD.id OR NEW.tenant_id <> OLD.tenant_id OR NEW.user_id <> OLD.user_id OR NEW.added_by <> OLD.added_by OR NEW.added_at <> OLD.added_at
     OR NEW.expires_at <> OLD.expires_at OR NEW.reason <> OLD.reason THEN
    RAISE EXCEPTION 'refused: only the revocation of a named tester record can be recorded';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER named_testers_guard_trg BEFORE UPDATE OR DELETE ON named_testers FOR EACH ROW EXECUTE FUNCTION named_testers_guard();

-- ---------------------------------------------------------------- 2. who is a tester
CREATE OR REPLACE FUNCTION tester_mfa_on(p_user UUID) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT EXISTS (SELECT 1 FROM mb_auth.totp_factors f WHERE f.user_id = p_user AND f.confirmed_at IS NOT NULL)
      OR EXISTS (SELECT 1 FROM mb_auth.webauthn_credentials w WHERE w.user_id = p_user AND w.revoked_at IS NULL) $$;

CREATE OR REPLACE FUNCTION tester_active(p_user UUID) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT p_user IS NOT NULL
     AND EXISTS (SELECT 1 FROM named_testers t JOIN users u ON u.id = t.user_id
                 WHERE t.user_id = p_user AND t.revoked_at IS NULL AND t.expires_at > now() AND u.status = 'active')
     AND tester_mfa_on(p_user) $$;

CREATE OR REPLACE FUNCTION tester_until(p_user UUID) RETURNS TIMESTAMPTZ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT t.expires_at FROM named_testers t WHERE t.user_id = p_user AND t.revoked_at IS NULL AND t.expires_at > now() $$;

REVOKE ALL ON FUNCTION tester_mfa_on(UUID), tester_active(UUID), tester_until(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tester_active(UUID), tester_until(UUID) TO mb_auth, mb_app;

-- ---------------------------------------------------------------- 3. Platform Admin
CREATE OR REPLACE FUNCTION adm_tester_gate() RETURNS VOID LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  PERFORM adm_platform();
  IF ctx_aal() <> 'aal2' THEN RAISE EXCEPTION 'forbidden: please finish two-step sign-in first'; END IF;
END $$;

CREATE OR REPLACE FUNCTION adm_tester_row(t named_testers) RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT jsonb_build_object(
    'id', t.id, 'user_id', t.user_id, 'email', u.email::text, 'display_name', u.display_name,
    'added_at', t.added_at, 'expires_at', t.expires_at, 'reason', t.reason, 'revoked_at', t.revoked_at,
    'status', CASE WHEN t.revoked_at IS NOT NULL THEN 'revoked' WHEN t.expires_at <= now() THEN 'expired'
                   WHEN u.status <> 'active' THEN 'account_inactive' WHEN NOT tester_mfa_on(t.user_id) THEN 'mfa_off' ELSE 'active' END,
    'mfa_on', tester_mfa_on(t.user_id))
  FROM users u WHERE u.id = t.user_id $$;

CREATE OR REPLACE FUNCTION adm_testers_list() RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE items JSONB;
BEGIN
  PERFORM adm_tester_gate();
  SELECT coalesce(jsonb_agg(adm_tester_row(t) ORDER BY t.revoked_at IS NOT NULL, t.added_at DESC), '[]'::jsonb) INTO items
    FROM named_testers t;
  PERFORM adm_audit(platform_tenant(), 'tester.list', 'named_tester', NULL, jsonb_build_object('count', jsonb_array_length(items)));
  RETURN jsonb_build_object('items', items, 'max', 5,
    'open', (SELECT count(*) FROM named_testers t WHERE t.revoked_at IS NULL AND t.expires_at > now()));
END $$;

CREATE OR REPLACE FUNCTION adm_tester_add(p_email TEXT, p_reason TEXT, p_expires TIMESTAMPTZ) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE rsn TEXT := btrim(coalesce(p_reason, '')); u users; t named_testers;
BEGIN
  PERFORM adm_tester_gate();
  PERFORM adm_step_up();
  IF length(rsn) < 5 OR length(rsn) > 200 THEN RAISE EXCEPTION 'refused: please give a reason (5 to 200 characters)'; END IF;
  IF p_expires IS NULL OR p_expires <= now() THEN RAISE EXCEPTION 'refused: the end date must be in the future'; END IF;
  IF p_expires > now() + interval '60 days' THEN RAISE EXCEPTION 'refused: the end date can be at most 60 days away'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('mb.named_testers'));
  SELECT * INTO u FROM users WHERE email = btrim(coalesce(p_email, ''))::citext;
  IF u.id IS NULL OR u.status <> 'active' THEN RAISE EXCEPTION 'not_found: no active account uses that email address'; END IF;
  IF NOT tester_mfa_on(u.id) THEN RAISE EXCEPTION 'refused: that account must turn on two-step sign-in (authenticator or passkey) first'; END IF;
  -- an expired grant that was never revoked is closed first, so the person can be added again
  UPDATE named_testers SET revoked_at = now(), revoked_by = ctx_user() WHERE user_id = u.id AND revoked_at IS NULL AND expires_at <= now();
  IF EXISTS (SELECT 1 FROM named_testers x WHERE x.user_id = u.id AND x.revoked_at IS NULL) THEN
    RAISE EXCEPTION 'refused: that account is already a named tester';
  END IF;
  IF (SELECT count(*) FROM named_testers x WHERE x.revoked_at IS NULL AND x.expires_at > now()) >= 5 THEN
    RAISE EXCEPTION 'refused: at most 5 named testers at a time; revoke one first';
  END IF;
  INSERT INTO named_testers (user_id, added_by, expires_at, reason) VALUES (u.id, ctx_user(), p_expires, rsn) RETURNING * INTO t;
  PERFORM adm_audit(platform_tenant(), 'tester.add', 'named_tester', t.id::text,
                    jsonb_build_object('user', u.id, 'expires_at', t.expires_at, 'reason', rsn));
  RETURN adm_tester_row(t);
END $$;

CREATE OR REPLACE FUNCTION adm_tester_revoke(p_id UUID, p_reason TEXT) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE rsn TEXT := btrim(coalesce(p_reason, '')); t named_testers;
BEGIN
  PERFORM adm_tester_gate();
  IF length(rsn) < 5 OR length(rsn) > 200 THEN RAISE EXCEPTION 'refused: please give a reason (5 to 200 characters)'; END IF;
  SELECT * INTO t FROM named_testers WHERE id = p_id FOR UPDATE;
  IF t.id IS NULL THEN RAISE EXCEPTION 'not_found: no such named tester'; END IF;
  IF t.revoked_at IS NOT NULL THEN RAISE EXCEPTION 'refused: this named tester was already revoked'; END IF;
  UPDATE named_testers SET revoked_at = now(), revoked_by = ctx_user() WHERE id = t.id RETURNING * INTO t;
  PERFORM adm_audit(platform_tenant(), 'tester.revoke', 'named_tester', t.id::text, jsonb_build_object('user', t.user_id, 'reason', rsn));
  RETURN adm_tester_row(t);
END $$;

REVOKE ALL ON FUNCTION adm_tester_gate(), adm_tester_row(named_testers), adm_testers_list(), adm_tester_add(TEXT, TEXT, TIMESTAMPTZ), adm_tester_revoke(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION adm_testers_list(), adm_tester_add(TEXT, TEXT, TIMESTAMPTZ), adm_tester_revoke(UUID, TEXT) TO mb_app;

-- ---------------------------------------------------------------- 4. profiles a tester creates are made-up data
ALTER TABLE patients ADD COLUMN tester_made BOOLEAN NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION patients_tester_made() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM named_testers t WHERE t.revoked_at IS NULL AND t.expires_at > now()
             AND t.user_id IN (NEW.owner_user_id, NEW.guardian_user_id)) THEN
    NEW.tester_made := true;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION patients_tester_made() FROM PUBLIC;
CREATE TRIGGER patients_tester_made_trg BEFORE INSERT ON patients FOR EACH ROW EXECUTE FUNCTION patients_tester_made();

SELECT mb_meta.apply_definer_exemptions();
