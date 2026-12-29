-- MedBridge SaaS | 0059 (P4.3, Platform Admin controlled test-data deletion; owner-approved consolidated assessment
-- 2026-12-28, P4 Phase 3 with the recommended options; admin-lifecycle PLAN.md sections 5, 7, 8, 9, 11 and 12, owner
-- decision 2 recommended basis, decision 5 recommended timing). Synthetic data only in every test.
--
-- 1. One new table, mb.admin_account_deletions (94 tables): the ledger of account deletions a platform admin
--    made. P4.3 writes only kind 'test_data' rows with status 'executed' (one per account, with its basis, the
--    reason and counts only, never a value). Real-user deletion with a grace period (kind 'account', statuses
--    'requested' and 'cancelled', notice_sent_at, execute_after) is deferred to after the pilot by the owner's
--    rule; the columns are here so that phase needs no second table, and no function in this migration writes
--    them. Forced RLS with no policy for any web role; a guard trigger refuses DELETE and any change to an
--    executed row (executed deletions are irreversible by nature).
--
-- 2. Verified test account (PLAN.md section 7, decision 2 as recommended, no manual marking):
--    admin_test_basis(user) is the basis: 'synthetic' (users.is_synthetic), 'example_test' (address ends
--    @example.test) or 'admin_alias' (a plus-alias of one of the owner's protected platform admin addresses:
--    same part before '+', same domain; the base address never qualifies, and nothing qualifies this way before
--    the owner arms the lock of 0058). admin_test_check(user) adds every exclusion: not a protected admin, no
--    platform staff role, not one of the six production verification accounts (verification.py USER_IDS), not
--    yourself, no membership in a real organisation (except one made by the account's own approved application
--    with nobody else in it), no family share, doctor access or invitation with a real person or organisation,
--    no visit, note or prescription with a real doctor or a real person, no file under legal hold. "Verified"
--    (the Test tag) is all of that; "deletable" adds the state rule: suspended (archived accounts are suspended).
--
-- 3. adm_test_delete_preview(ids) and adm_test_delete(ids, digest, phrase): 1 to 10 accounts. The preview
--    returns per account the basis, each check and counts per kind of record, and a digest of exactly that. The
--    delete needs platform admin, a two-step session, a fresh step-up, the typed phrase for that number of
--    accounts (EN, TE or HI, as the preview gives it) and the preview's digest; under one advisory lock and row
--    locks it recomputes the preview and refuses if anything differs. Then per account: the account's onboarding
--    papers, drafts and applications go and an organisation its own approval made is closed when nobody else is
--    in it (as scripts/prod/cleanup-onboarding-test.sql), then the existing close path rights_close_core (0021:
--    data erased, user row becomes <id>@closed.invalid, sign-in records purged by the 0029 trigger, deletion
--    tombstone kept so a restore replays it). Audit rows are kept (append-only). Afterwards no live row is left
--    for those ids or the function fails and nothing is changed. Limits: one deletion at a time, at most 5
--    deletions per admin per hour and 50 accounts per admin per day. No users row is ever hard deleted.
--
-- 4. adm_retention_view() and adm_retention_sweep(reason): the "Run retention sweep" button for the existing
--    rights_retention_sweep() (0021; no scheduler on $0 infrastructure): records a clinic marked as required to
--    keep whose keeping period has ended are erased. Counts only; step-up, reason, at most 10 runs an hour.
--
-- 5. adm_platform_list (0058) replaced: account rows also carry `test` (the basis when verified, else null)
--    and `deletable`. Down script: db/rollback/0059_p4_3_test_data_deletion.down.sql (restores the 0058 list
--    function; refuses while an executed deletion row exists).
SET search_path = mb, public;

CREATE TABLE admin_account_deletions (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       UUID NOT NULL DEFAULT platform_tenant() REFERENCES tenants(id),
  user_id         UUID NOT NULL REFERENCES users(id),
  kind            TEXT NOT NULL CHECK (kind IN ('test_data', 'account')),
  basis           TEXT CHECK (basis IS NULL OR basis IN ('synthetic', 'example_test', 'admin_alias')),
  requested_by    UUID NOT NULL REFERENCES users(id),
  approved_by     UUID REFERENCES users(id),
  reason          TEXT NOT NULL CHECK (length(reason) BETWEEN 5 AND 200),
  status          TEXT NOT NULL CHECK (status IN ('requested', 'cancelled', 'executed')),
  notice_sent_at  TIMESTAMPTZ,
  execute_after   TIMESTAMPTZ,
  executed_at     TIMESTAMPTZ,
  result          JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((status = 'executed') = (executed_at IS NOT NULL)),
  CHECK (kind <> 'test_data' OR (basis IS NOT NULL AND status = 'executed' AND approved_by IS NOT NULL))
);
CREATE INDEX admin_account_deletions_by_admin ON admin_account_deletions (requested_by, executed_at);
CREATE UNIQUE INDEX admin_account_deletions_one_executed ON admin_account_deletions (user_id) WHERE status = 'executed';
ALTER TABLE admin_account_deletions ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin_account_deletions FORCE ROW LEVEL SECURITY;
REVOKE ALL ON admin_account_deletions FROM PUBLIC, mb_app, mb_ai, mb_job, mb_auth, mb_api;

CREATE OR REPLACE FUNCTION admin_account_deletions_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = mb, public AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'refused: the deletion ledger is never deleted'; END IF;
  IF OLD.status = 'executed' THEN RAISE EXCEPTION 'refused: an executed deletion cannot be changed'; END IF;
  IF NEW.id <> OLD.id OR NEW.user_id <> OLD.user_id OR NEW.kind <> OLD.kind THEN RAISE EXCEPTION 'refused: a deletion row keeps its account'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER admin_account_deletions_guard_trg BEFORE UPDATE OR DELETE ON admin_account_deletions FOR EACH ROW EXECUTE FUNCTION admin_account_deletions_guard();

-- ---------------------------------------------------------------- verified test account
-- The basis from the address and the synthetic mark alone (no recursion: used for the account and for every
-- person it is linked to; a linked person without a basis is a real person).
CREATE OR REPLACE FUNCTION admin_test_basis_of(p_email TEXT, p_synthetic BOOLEAN) RETURNS TEXT LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT CASE
    WHEN coalesce(p_synthetic, false) THEN 'synthetic'
    WHEN lower(coalesce(p_email, '')) LIKE '%@example.test' THEN 'example_test'
    WHEN position('+' IN split_part(lower(coalesce(p_email, '')), '@', 1)) > 1
         AND EXISTS (SELECT 1 FROM admin_record_state s JOIN users pu ON pu.id = s.entity_id
                      WHERE s.entity_kind = 'account' AND s.protected
                        AND lower(pu.email::text) = split_part(split_part(lower(p_email), '@', 1), '+', 1) || '@' || split_part(lower(p_email), '@', 2)
                        AND lower(pu.email::text) <> lower(p_email)) THEN 'admin_alias'
  END $$;

CREATE OR REPLACE FUNCTION admin_test_basis(p_user UUID) RETURNS TEXT LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT admin_test_basis_of(u.email::text, u.is_synthetic) FROM users u WHERE u.id = p_user AND u.status <> 'deleted' $$;

-- A person counts as real unless their own account has a basis; a profile with no account uses its own mark.
CREATE OR REPLACE FUNCTION admin_patient_is_test(p_patient UUID) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT coalesce((SELECT CASE WHEN p.owner_user_id IS NOT NULL THEN admin_test_basis_of(o.email::text, o.is_synthetic) IS NOT NULL ELSE p.is_synthetic END
                     FROM patients p LEFT JOIN users o ON o.id = p.owner_user_id WHERE p.id = p_patient), false) $$;
CREATE OR REPLACE FUNCTION admin_doctor_is_test(p_doctor UUID) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT coalesce((SELECT d.is_synthetic OR (d.user_id IS NOT NULL AND admin_test_basis_of(du.email::text, du.is_synthetic) IS NOT NULL)
                     FROM doctors d LEFT JOIN users du ON du.id = d.user_id WHERE d.id = p_doctor), false) $$;

-- Every rule of PLAN.md section 7 for one account, each as ok true or false, plus counts of what a deletion
-- would change (counts only). Exposed to the API only through the adm_ functions below.
CREATE OR REPLACE FUNCTION admin_test_check(p_user UUID) RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE
  u users;
  basis TEXT;
  own_t UUID[];
  mine UUID[];
  chk JSONB;
  ok BOOLEAN;
BEGIN
  SELECT * INTO u FROM users WHERE id = p_user AND status <> 'deleted';
  IF u.id IS NULL THEN RETURN NULL; END IF;
  basis := admin_test_basis_of(u.email::text, u.is_synthetic);
  -- organisations made by this account's own approved applications, with nobody else in them
  SELECT coalesce(array_agg(DISTINCT a.granted_tenant_id), '{}') INTO own_t FROM onboarding_applications a
   WHERE a.granted_tenant_id IS NOT NULL AND (a.email = lower(u.email::text) OR a.user_id = u.id)
     AND NOT EXISTS (SELECT 1 FROM memberships m WHERE m.tenant_id = a.granted_tenant_id AND m.status <> 'deleted' AND m.user_id <> u.id);
  SELECT coalesce(array_agg(p.id), '{}') INTO mine FROM patients p WHERE u.id IN (p.owner_user_id, p.guardian_user_id);
  chk := jsonb_build_object(
    'basis', basis IS NOT NULL,
    'not_protected', NOT is_protected_admin(u.id),
    'not_platform_staff', NOT EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = u.id AND m.status <> 'deleted'
                                       AND m.role_code IN ('platform_admin', 'platform_support', 'auditor')),
    'not_verification_account', u.id NOT IN ('0000000f-0000-4000-8000-000000000001', '0000000f-0000-4000-8000-000000000002', '0000000f-0000-4000-8000-000000000003',
                                             '0000000f-0000-4000-8000-000000000004', '0000000f-0000-4000-8000-000000000005', '0000000f-0000-4000-8000-000000000006'),
    'not_self', u.id IS DISTINCT FROM ctx_user(),
    'no_real_organisation', NOT EXISTS (SELECT 1 FROM memberships m JOIN tenants t ON t.id = m.tenant_id
                                         WHERE m.user_id = u.id AND m.status <> 'deleted' AND t.kind <> 'platform' AND NOT t.is_synthetic
                                           AND NOT m.tenant_id = ANY (own_t))
                            AND NOT EXISTS (SELECT 1 FROM onboarding_applications a
                                             WHERE a.granted_tenant_id IS NOT NULL AND (a.email = lower(u.email::text) OR a.user_id = u.id)
                                               AND NOT a.granted_tenant_id = ANY (own_t)),
    'no_real_share', NOT EXISTS (SELECT 1 FROM family_links f WHERE f.patient_id = ANY (mine) AND NOT EXISTS (
                                   SELECT 1 FROM users fu WHERE fu.id = f.member_user_id AND admin_test_basis_of(fu.email::text, fu.is_synthetic) IS NOT NULL))
                     AND NOT EXISTS (SELECT 1 FROM family_links f WHERE f.member_user_id = u.id AND NOT admin_patient_is_test(f.patient_id))
                     AND NOT EXISTS (SELECT 1 FROM access_grants g JOIN tenants gt ON gt.id = g.tenant_id
                                      WHERE g.patient_id = ANY (mine) AND (NOT gt.is_synthetic OR NOT EXISTS (
                                        SELECT 1 FROM users gu WHERE gu.id = g.grantee_user_id AND admin_test_basis_of(gu.email::text, gu.is_synthetic) IS NOT NULL)))
                     AND NOT EXISTS (SELECT 1 FROM access_grants g WHERE g.grantee_user_id = u.id AND NOT admin_patient_is_test(g.patient_id)),
    'no_real_invitation', NOT EXISTS (SELECT 1 FROM member_invitations i WHERE i.invited_by = u.id AND i.status IN ('invited', 'accepted')
                                        AND admin_test_basis_of(i.email::text, false) IS NULL)
                          AND NOT EXISTS (SELECT 1 FROM member_invitations i JOIN tenants it ON it.id = i.tenant_id
                                           WHERE lower(i.email::text) = lower(u.email::text) AND i.status IN ('invited', 'accepted')
                                             AND it.kind <> 'platform' AND NOT it.is_synthetic AND NOT i.tenant_id = ANY (own_t)),
    'no_real_care', NOT EXISTS (SELECT 1 FROM appointments x WHERE x.patient_id = ANY (mine) AND NOT admin_doctor_is_test(x.doctor_id))
                    AND NOT EXISTS (SELECT 1 FROM clinical_notes x WHERE x.patient_id = ANY (mine) AND NOT admin_doctor_is_test(x.author_doctor_id))
                    AND NOT EXISTS (SELECT 1 FROM prescriptions x WHERE x.patient_id = ANY (mine) AND NOT admin_doctor_is_test(x.doctor_id))
                    AND NOT EXISTS (SELECT 1 FROM doctors d JOIN appointments x ON x.doctor_id = d.id WHERE d.user_id = u.id AND NOT admin_patient_is_test(x.patient_id))
                    AND NOT EXISTS (SELECT 1 FROM doctors d JOIN clinical_notes x ON x.author_doctor_id = d.id WHERE d.user_id = u.id AND NOT admin_patient_is_test(x.patient_id))
                    AND NOT EXISTS (SELECT 1 FROM doctors d JOIN prescriptions x ON x.doctor_id = d.id WHERE d.user_id = u.id AND NOT admin_patient_is_test(x.patient_id)),
    'no_legal_hold', NOT EXISTS (SELECT 1 FROM documents x WHERE x.patient_id = ANY (mine) AND x.legal_hold));
  SELECT bool_and(v::boolean) INTO ok FROM jsonb_each_text(chk) e(k, v);
  RETURN jsonb_build_object(
    'id', u.id, 'basis', basis, 'status', u.status, 'checks', chk, 'verified', ok,
    'deletable', ok AND u.status = 'suspended',
    'counts', jsonb_build_object(
      'patient_profiles', (SELECT count(*) FROM patients p WHERE p.id = ANY (mine) AND p.status = 'active'),
      'memberships', (SELECT count(*) FROM memberships m WHERE m.user_id = u.id AND m.status <> 'deleted'),
      'applications', (SELECT count(*) FROM onboarding_applications a WHERE a.email = lower(u.email::text) OR a.user_id = u.id),
      'onboarding_documents', (SELECT count(*) FROM onboarding_documents d WHERE d.user_id = u.id),
      'onboarding_drafts', (SELECT count(*) FROM onboarding_drafts d WHERE d.user_id = u.id),
      'organisations_closed', cardinality(own_t),
      'invitations', (SELECT count(*) FROM member_invitations i WHERE (i.invited_by = u.id OR lower(i.email::text) = lower(u.email::text)) AND i.status = 'invited'),
      'appointments', (SELECT count(*) FROM appointments x WHERE x.patient_id = ANY (mine)),
      'sessions', (SELECT count(*) FROM mb_auth.sessions s WHERE s.user_id = u.id)));
END $$;
REVOKE ALL ON FUNCTION admin_test_basis_of(TEXT, BOOLEAN), admin_test_basis(UUID), admin_patient_is_test(UUID), admin_doctor_is_test(UUID), admin_test_check(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin_test_basis_of(TEXT, BOOLEAN), admin_test_basis(UUID), admin_patient_is_test(UUID), admin_doctor_is_test(UUID), admin_test_check(UUID) TO mb_definer;

-- The phrase to type for n accounts, in the three page languages (the screen shows the one for its language).
CREATE OR REPLACE FUNCTION admin_test_phrases(n INT) RETURNS JSONB LANGUAGE sql IMMUTABLE AS $$
  SELECT jsonb_build_object(
    'en', CASE WHEN n = 1 THEN 'DELETE 1 TEST ACCOUNT' ELSE 'DELETE ' || n || ' TEST ACCOUNTS' END,
    'te', n || ' పరీక్ష ఖాతాలు తొలగించు',
    'hi', CASE WHEN n = 1 THEN '1 परीक्षण खाता हटाएं' ELSE n || ' परीक्षण खाते हटाएं' END) $$;
GRANT EXECUTE ON FUNCTION admin_test_phrases(INT) TO PUBLIC;

-- The preview of 1 to 10 accounts in id order and the digest of exactly what it shows.
CREATE OR REPLACE FUNCTION admin_test_preview_core(p_ids UUID[]) RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE
  n INT := coalesce(cardinality(p_ids), 0);
  rows JSONB := '[]'::jsonb;
  i UUID;
  r JSONB;
BEGIN
  IF n < 1 OR n > 10 THEN RAISE EXCEPTION 'refused: delete 1 to 10 test accounts at a time'; END IF;
  IF (SELECT count(DISTINCT x) FROM unnest(p_ids) x) <> n THEN RAISE EXCEPTION 'refused: an account is listed twice'; END IF;
  FOR i IN SELECT x FROM unnest(p_ids) x ORDER BY x LOOP
    r := admin_test_check(i);
    IF r IS NULL THEN RAISE EXCEPTION 'not_found: no such account'; END IF;
    rows := rows || jsonb_build_array(r);
  END LOOP;
  RETURN jsonb_build_object('accounts', rows, 'rows', n,
                            'deletable', NOT EXISTS (SELECT 1 FROM jsonb_array_elements(rows) e WHERE NOT (e->>'deletable')::boolean),
                            'digest', md5(rows::text), 'phrases', admin_test_phrases(n));
END $$;
REVOKE ALL ON FUNCTION admin_test_preview_core(UUID[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin_test_preview_core(UUID[]) TO mb_definer;

CREATE OR REPLACE FUNCTION adm_test_delete_preview(p_ids UUID[]) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE r JSONB;
BEGIN
  PERFORM adm_platform();
  IF ctx_aal() <> 'aal2' THEN RAISE EXCEPTION 'forbidden: please finish two-step sign-in first'; END IF;
  r := admin_test_preview_core(p_ids);
  PERFORM adm_audit(platform_tenant(), 'test_data.preview', 'account', NULL,
                    jsonb_build_object('rows', r->'rows', 'deletable', r->'deletable',
                                       'refused', (SELECT count(*) FROM jsonb_array_elements(r->'accounts') e WHERE NOT (e->>'deletable')::boolean)));
  RETURN r;
END $$;

CREATE OR REPLACE FUNCTION adm_test_delete(p_ids UUID[], p_digest TEXT, p_phrase TEXT, p_reason TEXT) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE
  n INT := coalesce(cardinality(p_ids), 0);
  rsn TEXT := btrim(coalesce(p_reason, ''));
  pv JSONB;
  acc JSONB;
  uid UUID;
  mail TEXT;
  apps UUID[];
  own_t UUID[];
  closed JSONB;
  totals JSONB := '{}'::jsonb;
  k TEXT;
  v TEXT;
  left_n INT;
BEGIN
  PERFORM adm_platform();
  IF ctx_aal() <> 'aal2' THEN RAISE EXCEPTION 'forbidden: please finish two-step sign-in first'; END IF;
  PERFORM adm_step_up();
  IF length(rsn) < 5 OR length(rsn) > 200 THEN RAISE EXCEPTION 'refused: please give a reason (5 to 200 characters)'; END IF;
  IF n < 1 OR n > 10 THEN RAISE EXCEPTION 'refused: delete 1 to 10 test accounts at a time'; END IF;
  IF coalesce(btrim(p_phrase), '') NOT IN (SELECT value FROM jsonb_each_text(admin_test_phrases(n))) THEN
    RAISE EXCEPTION 'refused: please type the words shown to confirm the delete';
  END IF;
  -- one deletion at a time on the platform; then the limits, counted under the same lock
  PERFORM pg_advisory_xact_lock(hashtext('mb.admin_test_delete'));
  IF (SELECT count(*) FROM audit_log l WHERE l.action = 'test_data.delete' AND l.actor_user_id = ctx_user() AND l.outcome = 'success'
       AND l.occurred_at > now() - interval '1 hour') >= 5 THEN
    RAISE EXCEPTION 'rate_limited: at most 5 test data deletions an hour; please wait';
  END IF;
  IF (SELECT count(*) FROM admin_account_deletions d WHERE d.requested_by = ctx_user() AND d.kind = 'test_data' AND d.executed_at > now() - interval '1 day') + n > 50 THEN
    RAISE EXCEPTION 'rate_limited: at most 50 test accounts a day; please wait';
  END IF;
  -- the rows are locked, then the preview is computed again: anything different and nothing is done
  PERFORM 1 FROM users WHERE id = ANY (p_ids) ORDER BY id FOR UPDATE;
  pv := admin_test_preview_core(p_ids);
  IF pv->>'digest' IS DISTINCT FROM p_digest THEN
    RAISE EXCEPTION 'refused: these accounts changed since the preview; please look at the preview again';
  END IF;
  IF NOT (pv->>'deletable')::boolean THEN
    RAISE EXCEPTION 'refused: only verified test accounts that are suspended or archived can be deleted';
  END IF;

  FOR acc IN SELECT e FROM jsonb_array_elements(pv->'accounts') e LOOP
    uid := (acc->>'id')::uuid;
    SELECT lower(email::text) INTO mail FROM users WHERE id = uid;
    SELECT coalesce(array_agg(a.id), '{}') INTO apps FROM onboarding_applications a WHERE a.email = mail OR a.user_id = uid;
    SELECT coalesce(array_agg(DISTINCT a.granted_tenant_id), '{}') INTO own_t FROM onboarding_applications a
     WHERE a.id = ANY (apps) AND a.granted_tenant_id IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM memberships m WHERE m.tenant_id = a.granted_tenant_id AND m.status <> 'deleted' AND m.user_id <> uid);
    -- onboarding papers (as scripts/prod/cleanup-onboarding-test.sql, for this one account)
    DELETE FROM onboarding_documents WHERE user_id = uid OR application_id = ANY (apps);
    DELETE FROM onboarding_drafts WHERE user_id = uid;
    DELETE FROM onboarding_application_approvals WHERE application_id = ANY (apps);
    DELETE FROM onboarding_applications WHERE id = ANY (apps);
    UPDATE member_invitations SET status = 'revoked', revoked_at = now(), updated_at = now() WHERE lower(email::text) = mail AND status = 'invited';
    UPDATE doctors SET status = 'suspended' WHERE user_id = uid AND status <> 'suspended';
    UPDATE tenants SET status = 'deleted' WHERE id = ANY (own_t) AND kind <> 'platform';
    -- then the established close path: data erased, sign-in closed and purged, tombstone kept, audit kept
    closed := rights_close_core(uid, true);
    INSERT INTO admin_account_deletions (user_id, kind, basis, requested_by, approved_by, reason, status, executed_at, result)
    VALUES (uid, 'test_data', acc->>'basis', ctx_user(), ctx_user(), rsn, 'executed', now(), acc->'counts');
    FOR k, v IN SELECT * FROM jsonb_each_text(acc->'counts') LOOP
      totals := totals || jsonb_build_object(k, coalesce((totals->>k)::int, 0) + v::int);
    END LOOP;
  END LOOP;

  -- proof: no live row is left for these ids, and none of them still reads as a test account
  SELECT count(*) INTO left_n FROM users WHERE id = ANY (p_ids) AND (status <> 'deleted' OR admin_test_basis(id) IS NOT NULL);
  IF left_n <> 0 THEN RAISE EXCEPTION 'refused: the deletion did not finish; nothing was changed'; END IF;
  PERFORM adm_audit(platform_tenant(), 'test_data.delete', 'account', NULL,
                    jsonb_build_object('rows', n, 'counts', totals, 'reason', rsn, 'left', left_n));
  RETURN jsonb_build_object('ok', true, 'deleted', n, 'counts', totals, 'left', left_n);
END $$;

-- ---------------------------------------------------------------- retention sweep button
CREATE OR REPLACE FUNCTION adm_retention_view() RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE r JSONB;
BEGIN
  PERFORM adm_platform();
  IF ctx_aal() <> 'aal2' THEN RAISE EXCEPTION 'forbidden: please finish two-step sign-in first'; END IF;
  SELECT jsonb_build_object(
    'due', count(*) FILTER (WHERE m.keep_until < current_date AND p.status = 'deleted'),
    'kept', count(*) FILTER (WHERE m.keep_until IS NOT NULL AND p.status = 'deleted'),
    'next_end', min(m.keep_until) FILTER (WHERE m.keep_until >= current_date AND p.status = 'deleted'),
    'last_run', (SELECT max(l.occurred_at) FROM audit_log l WHERE l.action = 'retention.sweep' AND l.outcome = 'success'))
    INTO r FROM record_keep_marks m JOIN patients p ON p.id = m.patient_id;
  RETURN r;
END $$;

CREATE OR REPLACE FUNCTION adm_retention_sweep(p_reason TEXT) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE rsn TEXT := btrim(coalesce(p_reason, '')); r JSONB;
BEGIN
  PERFORM adm_platform();
  IF ctx_aal() <> 'aal2' THEN RAISE EXCEPTION 'forbidden: please finish two-step sign-in first'; END IF;
  PERFORM adm_step_up();
  IF length(rsn) < 5 OR length(rsn) > 200 THEN RAISE EXCEPTION 'refused: please give a reason (5 to 200 characters)'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('mb.admin_retention_sweep'));
  IF (SELECT count(*) FROM audit_log l WHERE l.action = 'retention.sweep' AND l.actor_user_id = ctx_user() AND l.outcome = 'success'
       AND l.occurred_at > now() - interval '1 hour') >= 10 THEN
    RAISE EXCEPTION 'rate_limited: at most 10 retention sweeps an hour; please wait';
  END IF;
  r := rights_retention_sweep();
  PERFORM adm_audit(platform_tenant(), 'retention.sweep', 'retention', NULL, jsonb_build_object('erased', r->'erased', 'reason', rsn));
  RETURN jsonb_build_object('ok', true, 'erased', coalesce((r->>'erased')::int, 0));
END $$;

REVOKE ALL ON FUNCTION adm_test_delete_preview(UUID[]), adm_test_delete(UUID[], TEXT, TEXT, TEXT), adm_retention_view(), adm_retention_sweep(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION adm_test_delete_preview(UUID[]), adm_test_delete(UUID[], TEXT, TEXT, TEXT), adm_retention_view(), adm_retention_sweep(TEXT) TO mb_app;

-- ---------------------------------------------------------------- the account list carries the Test tag
-- apply_definer_exemptions() made mb_definer the owner of adm_platform_list, so it is replaced as mb_definer (as
-- 0053, 0056 and 0058 do); a non-superuser database owner (Render, Neon) is not its owner. admin_test_check is
-- granted to mb_definer above.
SET LOCAL ROLE mb_definer;
CREATE OR REPLACE FUNCTION adm_platform_list(p_kind TEXT, p JSONB) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE
  st   TEXT := lower(trim(coalesce(p->>'status', '')));
  q    TEXT := trim(coalesce(p->>'q', ''));
  srt  TEXT := coalesce(nullif(p->>'sort', ''), 'newest');
  lim  INT := least(greatest(coalesce((p->>'limit')::int, 25), 10), 100);
  off  INT := least(greatest(coalesce((p->>'offset')::int, 0), 0), 100000);
  pat  TEXT;
  items JSONB;
  counts JSONB;
  n    INT;
  me   UUID := ctx_user();
BEGIN
  PERFORM adm_platform();
  IF ctx_aal() <> 'aal2' THEN RAISE EXCEPTION 'forbidden: please finish two-step sign-in first'; END IF;
  IF p_kind NOT IN ('accounts', 'doctors', 'clinics', 'applications') THEN RAISE EXCEPTION 'not_found: no such list'; END IF;
  IF srt NOT IN ('newest', 'oldest', 'name') THEN RAISE EXCEPTION 'refused: sort is newest, oldest or name'; END IF;
  IF length(q) = 1 OR length(q) > 64 THEN RAISE EXCEPTION 'refused: search with 2 to 64 characters'; END IF;
  IF q <> '' THEN pat := '%' || replace(replace(replace(q, '\', '\\'), '%', '\%'), '_', '\_') || '%'; END IF;

  IF p_kind = 'accounts' THEN
    IF st = '' THEN st := 'active'; END IF;
    IF st NOT IN ('active', 'suspended', 'archived', 'all') THEN RAISE EXCEPTION 'refused: unknown status'; END IF;
    SELECT jsonb_build_object('total', count(*), 'active', count(*) FILTER (WHERE u.status = 'active' AND s.archived_at IS NULL),
                              'suspended', count(*) FILTER (WHERE u.status = 'suspended' AND s.archived_at IS NULL), 'archived', count(*) FILTER (WHERE s.archived_at IS NOT NULL))
      INTO counts FROM users u LEFT JOIN admin_record_state s ON s.entity_kind = 'account' AND s.entity_id = u.id
     WHERE u.status <> 'deleted' AND (pat IS NULL OR u.email::text ILIKE pat ESCAPE '\' OR u.display_name ILIKE pat ESCAPE '\');
    SELECT coalesce(jsonb_agg(r.j ORDER BY r.rn), '[]'::jsonb), count(*) INTO items, n FROM (
      SELECT row_number() OVER (ORDER BY CASE WHEN srt = 'name' THEN lower(u.display_name) END, CASE WHEN srt = 'oldest' THEN u.created_at END,
                                         CASE WHEN srt = 'newest' THEN u.created_at END DESC, u.id) AS rn,
             jsonb_build_object('id', u.id, 'email', u.email::text, 'display_name', u.display_name, 'status', u.status, 'is_synthetic', u.is_synthetic, 'created_at', u.created_at,
               'archived', s.archived_at IS NOT NULL, 'archived_at', s.archived_at, 'protected', coalesce(s.protected, false), 'self', u.id = me,
               'test', CASE WHEN (tc.c->>'verified')::boolean THEN tc.c->>'basis' END, 'deletable', coalesce((tc.c->>'deletable')::boolean, false),
               'last_sign_in', (SELECT max(x.created_at) FROM mb_auth.sessions x WHERE x.user_id = u.id),
               'roles', coalesce((SELECT jsonb_agg(jsonb_build_object('role', m.role_code, 'tenant_name', t.name, 'tenant_kind', t.kind, 'status', m.status) ORDER BY m.created_at)
                                    FROM memberships m JOIN tenants t ON t.id = m.tenant_id WHERE m.user_id = u.id AND m.status <> 'deleted'), '[]'::jsonb),
               'applying', coalesce((SELECT jsonb_agg(DISTINCT a.kind) FROM onboarding_applications a WHERE a.email = lower(u.email::text) AND a.status = 'pending'), '[]'::jsonb),
               'pilot', (SELECT jsonb_build_object('kind', pa.kind, 'notice_version', pa.notice_version, 'revoked_at', pa.revoked_at) FROM mb_auth.pilot_accounts pa WHERE pa.user_id = u.id),
               'joined', CASE WHEN EXISTS (SELECT 1 FROM mb_auth.attempts t WHERE t.bucket = 'open_pilot_account:google:' || u.id::text) THEN 'open_google'
                              WHEN EXISTS (SELECT 1 FROM mb_auth.attempts t WHERE t.bucket = 'open_pilot_account:email:' || u.id::text) THEN 'open_email'
                              WHEN EXISTS (SELECT 1 FROM mb_auth.google_identities g WHERE g.user_id = u.id) THEN 'google'
                              ELSE 'email' END) AS j
        FROM users u LEFT JOIN admin_record_state s ON s.entity_kind = 'account' AND s.entity_id = u.id
             LEFT JOIN LATERAL (SELECT admin_test_check(u.id) AS c) tc ON true
       WHERE u.status <> 'deleted'
         AND (st = 'all' OR (st = 'archived' AND s.archived_at IS NOT NULL) OR (s.archived_at IS NULL AND u.status::text = st))
         AND (pat IS NULL OR u.email::text ILIKE pat ESCAPE '\' OR u.display_name ILIKE pat ESCAPE '\')
       ORDER BY rn OFFSET off LIMIT lim + 1) r;

  ELSIF p_kind = 'doctors' THEN
    IF st = '' THEN st := 'waiting'; END IF;
    IF st NOT IN ('waiting', 'verified', 'suspended', 'rejected', 'archived', 'all') THEN RAISE EXCEPTION 'refused: unknown status'; END IF;
    SELECT jsonb_build_object('total', count(*), 'waiting', count(*) FILTER (WHERE d.status IN ('applied', 'under_review') AND s.archived_at IS NULL),
                              'verified', count(*) FILTER (WHERE d.status = 'verified' AND s.archived_at IS NULL),
                              'suspended', count(*) FILTER (WHERE d.status = 'suspended' AND s.archived_at IS NULL),
                              'rejected', count(*) FILTER (WHERE d.status = 'rejected' AND s.archived_at IS NULL), 'archived', count(*) FILTER (WHERE s.archived_at IS NOT NULL))
      INTO counts FROM doctors d JOIN tenants t ON t.id = d.tenant_id LEFT JOIN admin_record_state s ON s.entity_kind = 'doctor' AND s.entity_id = d.id
     WHERE pat IS NULL OR d.display_name ILIKE pat ESCAPE '\' OR coalesce(d.registration_number, '') ILIKE pat ESCAPE '\' OR t.name ILIKE pat ESCAPE '\';
    SELECT coalesce(jsonb_agg(r.j ORDER BY r.rn), '[]'::jsonb), count(*) INTO items, n FROM (
      SELECT row_number() OVER (ORDER BY CASE WHEN srt = 'name' THEN lower(d.display_name) END, CASE WHEN srt = 'oldest' THEN d.created_at END,
                                         CASE WHEN srt = 'newest' THEN d.created_at END DESC, d.id) AS rn,
             jsonb_build_object('id', d.id, 'display_name', d.display_name, 'tenant_name', t.name, 'tenant_kind', t.kind, 'tenant_status', t.status, 'council', d.council,
               'registration_number', d.registration_number, 'status', d.status, 'verified_at', d.verified_at, 'paused_at', d.paused_at, 'is_synthetic', d.is_synthetic,
               'created_at', d.created_at, 'archived', s.archived_at IS NOT NULL, 'archived_at', s.archived_at) AS j
        FROM doctors d JOIN tenants t ON t.id = d.tenant_id LEFT JOIN admin_record_state s ON s.entity_kind = 'doctor' AND s.entity_id = d.id
       WHERE (st = 'all' OR (st = 'archived' AND s.archived_at IS NOT NULL)
              OR (s.archived_at IS NULL AND ((st = 'waiting' AND d.status IN ('applied', 'under_review')) OR d.status::text = st)))
         AND (pat IS NULL OR d.display_name ILIKE pat ESCAPE '\' OR coalesce(d.registration_number, '') ILIKE pat ESCAPE '\' OR t.name ILIKE pat ESCAPE '\')
       ORDER BY rn OFFSET off LIMIT lim + 1) r;

  ELSIF p_kind = 'clinics' THEN
    IF st = '' THEN st := 'active'; END IF;
    IF st NOT IN ('active', 'suspended', 'archived', 'all') THEN RAISE EXCEPTION 'refused: unknown status'; END IF;
    SELECT jsonb_build_object('total', count(*), 'active', count(*) FILTER (WHERE t.status = 'active' AND s.archived_at IS NULL),
                              'suspended', count(*) FILTER (WHERE t.status = 'suspended' AND s.archived_at IS NULL), 'archived', count(*) FILTER (WHERE s.archived_at IS NOT NULL))
      INTO counts FROM tenants t LEFT JOIN admin_record_state s ON s.entity_kind = 'clinic' AND s.entity_id = t.id
     WHERE t.kind NOT IN ('platform', 'demo') AND t.status <> 'deleted' AND (pat IS NULL OR t.name ILIKE pat ESCAPE '\' OR t.slug::text ILIKE pat ESCAPE '\');
    SELECT coalesce(jsonb_agg(r.j ORDER BY r.rn), '[]'::jsonb), count(*) INTO items, n FROM (
      SELECT row_number() OVER (ORDER BY CASE WHEN srt = 'name' THEN lower(t.name) END, CASE WHEN srt = 'oldest' THEN t.created_at END,
                                         CASE WHEN srt = 'newest' THEN t.created_at END DESC, t.id) AS rn,
             jsonb_build_object('id', t.id, 'kind', t.kind, 'name', t.name, 'slug', t.slug::text, 'status', t.status, 'is_synthetic', t.is_synthetic, 'created_at', t.created_at,
               'archived', s.archived_at IS NOT NULL, 'archived_at', s.archived_at,
               'parent_name', (SELECT pt.name FROM tenants pt WHERE pt.id = t.parent_tenant_id),
               'members', (SELECT count(*) FROM memberships m WHERE m.tenant_id = t.id AND m.status = 'active'),
               'doctors', (SELECT count(*) FROM doctors d WHERE d.tenant_id = t.id)) AS j
        FROM tenants t LEFT JOIN admin_record_state s ON s.entity_kind = 'clinic' AND s.entity_id = t.id
       WHERE t.kind NOT IN ('platform', 'demo') AND t.status <> 'deleted'
         AND (st = 'all' OR (st = 'archived' AND s.archived_at IS NOT NULL) OR (s.archived_at IS NULL AND t.status::text = st))
         AND (pat IS NULL OR t.name ILIKE pat ESCAPE '\' OR t.slug::text ILIKE pat ESCAPE '\')
       ORDER BY rn OFFSET off LIMIT lim + 1) r;

  ELSE
    IF st = '' THEN st := 'pending'; END IF;
    IF st NOT IN ('pending', 'approved', 'rejected', 'archived', 'all') THEN RAISE EXCEPTION 'refused: unknown status'; END IF;
    SELECT jsonb_build_object('total', count(*), 'pending', count(*) FILTER (WHERE a.status = 'pending' AND s.archived_at IS NULL),
                              'approved', count(*) FILTER (WHERE a.status = 'approved' AND s.archived_at IS NULL),
                              'rejected', count(*) FILTER (WHERE a.status = 'rejected' AND s.archived_at IS NULL), 'archived', count(*) FILTER (WHERE s.archived_at IS NOT NULL))
      INTO counts FROM onboarding_applications a LEFT JOIN admin_record_state s ON s.entity_kind = 'application' AND s.entity_id = a.id
     WHERE a.tenant_id = platform_tenant()
       AND (pat IS NULL OR a.email ILIKE pat ESCAPE '\' OR coalesce(a.details->>'full_name', '') ILIKE pat ESCAPE '\' OR coalesce(a.details->>'clinic_name', '') ILIKE pat ESCAPE '\');
    SELECT coalesce(jsonb_agg(r.j ORDER BY r.rn), '[]'::jsonb), count(*) INTO items, n FROM (
      SELECT row_number() OVER (ORDER BY CASE WHEN srt = 'name' THEN lower(coalesce(nullif(a.details->>'full_name', ''), a.email)) END, CASE WHEN srt = 'oldest' THEN a.created_at END,
                                         CASE WHEN srt = 'newest' THEN a.created_at END DESC, a.id) AS rn,
             jsonb_build_object('id', a.id, 'kind', a.kind, 'email', a.email, 'name', nullif(left(coalesce(a.details->>'full_name', ''), 120), ''),
               'clinic_name', nullif(left(coalesce(a.details->>'clinic_name', ''), 120), ''), 'status', a.status, 'created_at', a.created_at, 'reviewed_at', a.reviewed_at,
               'archived', s.archived_at IS NOT NULL, 'archived_at', s.archived_at,
               'first_approval', EXISTS (SELECT 1 FROM onboarding_application_approvals o WHERE o.application_id = a.id)) AS j
        FROM onboarding_applications a LEFT JOIN admin_record_state s ON s.entity_kind = 'application' AND s.entity_id = a.id
       WHERE a.tenant_id = platform_tenant()
         AND (st = 'all' OR (st = 'archived' AND s.archived_at IS NOT NULL) OR (s.archived_at IS NULL AND a.status = st))
         AND (pat IS NULL OR a.email ILIKE pat ESCAPE '\' OR coalesce(a.details->>'full_name', '') ILIKE pat ESCAPE '\' OR coalesce(a.details->>'clinic_name', '') ILIKE pat ESCAPE '\')
       ORDER BY rn OFFSET off LIMIT lim + 1) r;
  END IF;

  IF n > lim THEN items := items - lim; END IF;
  PERFORM adm_audit(platform_tenant(), 'platform.list_read', 'admin_list', p_kind,
                    jsonb_build_object('status', st, 'sort', srt, 'search', q <> '', 'search_length', length(q), 'offset', off, 'returned', least(n, lim)));
  RETURN jsonb_build_object('kind', p_kind, 'status', st, 'sort', srt, 'limit', lim, 'offset', off, 'items', items, 'counts', counts,
                            'next_offset', CASE WHEN n > lim THEN off + lim END, 'lock_armed', platform_admin_lock_armed());
END $$;

REVOKE ALL ON FUNCTION adm_platform_list(TEXT, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION adm_platform_list(TEXT, JSONB) TO mb_app;
RESET ROLE;

SELECT mb_meta.apply_definer_exemptions();
