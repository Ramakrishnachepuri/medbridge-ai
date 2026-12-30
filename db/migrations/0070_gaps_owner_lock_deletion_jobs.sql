-- MedBridge SaaS | 0070 (GAPS milestone, step 2 fixes; requirements audit 2026-12-29 REQUIREMENTS-STATUS.md rows
-- P3-5, P42-21, 10.16, P42-28, P43-19, P43-20, P43-26). No new table (94 tables, as after 0059). Synthetic data only
-- in every test. Down script: db/rollback/0070_gaps_owner_lock_deletion_jobs.down.sql.
--
-- 1. GAPS (a), P3-5: mb_auth.google_oidc_states.journey keeps the Work with Us / Partner with Us choice ('doctor' or
--    'clinic') with the one-time Google state, so the redirect sign-in can answer it back and the workspace opens
--    that application, as the email sign-in does. It never makes an account or gives a role (intent does that,
--    unchanged).
--
-- 2. GAPS (b), P42-21: the owner-id lock of 0058 is widened and tightened.
--    * adm_owner_terminal() now also needs the writer to BE the database owner of schema mb or a superuser, or that
--      owner login having taken mb_definer up itself with SET ROLE (a non-superuser owner under FORCE RLS). Before,
--      any role outside the five web roles (for example mb_definer inside a definer function called by a web role)
--      counted once the flag was set; now only the owner credential (the bootstrap CLI on the owner URL) does.
--    * protected accounts (admin_record_state.protected) are refused, short of the owner's terminal:
--      users: status away from active, email, phone, sign-in subject, delete, turning two-step sign-in off;
--      memberships: ANY change of status, role, user or organisation of any of their memberships, or a delete
--      (before 0070 only the platform admin row);
--      mb_auth.totp_factors: delete, un-confirming, moving to another user;
--      mb_auth.passwords: delete, changing the hash (setting a first password where none exists stays possible, so
--      the owner's terminal recovery followed by the setup link still works);
--      mb_auth.webauthn_credentials: revoke or delete; mb_auth.google_identities: unlink.
--    * Residual (documented in REPORT.md): the database owner credential can still set the flag or disable a
--      trigger; the API process holds the TOTP sealing key and could re-seal a confirmed factor's secret; a
--      refused direct SQL attempt by a web role rolls back with its transaction, so it is visible in the server
--      log only (the API audits every refusal it sees, outcome denied).
--
-- 3. GAPS (d), 10.16 / P43-19 / P43-20 / P42-28: real-user account deletion with a grace period, on the ledger
--    mb.admin_account_deletions of 0059 (kind 'account', statuses requested, cancelled, executed). A platform
--    admin (two-step session, fresh step-up, reason) requests it: the account is suspended at once and its
--    sessions end; execute_after = now() + grace days (7 to 90, the API passes SAAS_ACCOUNT_DELETION_GRACE_DAYS,
--    default 30). Cancel during the grace period restores the earlier status. After execute_after the deletion
--    runs through the existing close path rights_close_core (0021: data erased except clinic-kept records,
--    sign-in removed, tombstone kept for restores), by a platform admin's Finish or the scheduler job
--    job_account_deletion_due (job role). Refused: yourself, a protected account, staff or platform roles (their
--    roles go first), a second open request, a closed account. Every step is audited (account.delete_request,
--    account.delete_notice, account.delete_cancel, account.delete_execute). Export before delete (P43-21) is an
--    open owner decision: account_deletion_policy() says export_before_delete false, and the execute core refuses
--    while the policy asks for an export that the ledger row does not show as done (the place for the step).
--
-- 4. GAPS (c), 10.16: scheduler entry points for the job role mb_job: job_retention_sweep() (the 0021 sweep, as
--    the P4.3 button runs it), job_account_deletion_due(limit) and job_record(name, outcome, details) (audit row
--    job.run). The runner itself is medbridge.saas.jobs (flag SAAS_FLAG_JOB_SCHEDULER, pinned off; never
--    production).
SET search_path = mb, public;

-- ---------------------------------------------------------------- (a) Google redirect journey
ALTER TABLE mb_auth.google_oidc_states ADD COLUMN IF NOT EXISTS journey TEXT CHECK (journey IS NULL OR journey IN ('doctor', 'clinic'));

-- ---------------------------------------------------------------- (b) owner-id lock
-- The owner terminal on a non-superuser owner (Neon, the Render-like CI job) works as mb_definer, since FORCE RLS
-- applies to the owner itself (0010; medbridge.saas.verification._connect): that counts only when the owner login
-- (session_user) took mb_definer up itself with SET ROLE (the role setting says mb_definer). Inside a SECURITY
-- DEFINER function called by a web role, current_user is mb_definer but the role setting still names the web role
-- (a definer function cannot change it), so a web role that sets the flag and calls a definer function gets false.
CREATE OR REPLACE FUNCTION adm_owner_terminal() RETURNS BOOLEAN LANGUAGE sql STABLE AS $$
  SELECT coalesce(current_setting('app.owner_terminal', true), '') = 'on'
     AND (
       (current_user::text NOT IN ('mb_app', 'mb_auth', 'mb_ai', 'mb_job', 'mb_api', 'mb_definer')
        AND (current_user::text = (SELECT pg_get_userbyid(n.nspowner)::text FROM pg_namespace n WHERE n.nspname = 'mb')
             OR coalesce((SELECT r.rolsuper FROM pg_roles r WHERE r.rolname = current_user), false)))
       OR
       (current_user::text = 'mb_definer' AND coalesce(current_setting('role', true), '') = 'mb_definer'
        AND (session_user::text = (SELECT pg_get_userbyid(n.nspowner)::text FROM pg_namespace n WHERE n.nspname = 'mb')
             OR coalesce((SELECT r.rolsuper FROM pg_roles r WHERE r.rolname = session_user), false)))
     ) $$;
GRANT EXECUTE ON FUNCTION adm_owner_terminal() TO PUBLIC;

CREATE OR REPLACE FUNCTION platform_admin_lock_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = mb, public AS $$
BEGIN
  -- GAPS (b): any change of any membership of a protected account (status, role, person, organisation) or its delete
  IF TG_OP IN ('UPDATE', 'DELETE') AND NOT mb.adm_owner_terminal() AND mb.is_protected_admin(OLD.user_id)
     AND (TG_OP = 'DELETE' OR NEW.status IS DISTINCT FROM OLD.status OR NEW.role_code IS DISTINCT FROM OLD.role_code
          OR NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id OR NEW.scope IS DISTINCT FROM OLD.scope) THEN
    RAISE EXCEPTION 'protected: this platform admin account is protected and cannot be changed here';
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') AND NEW.role_code = 'platform_admin' AND NEW.status = 'active'
     AND (TG_OP = 'INSERT' OR OLD.role_code <> 'platform_admin' OR OLD.status <> 'active' OR OLD.user_id <> NEW.user_id)
     AND mb.platform_admin_lock_armed() AND NOT mb.is_protected_admin(NEW.user_id) THEN
    RAISE EXCEPTION 'protected: platform admin is locked to the owner''s protected accounts';
  END IF;
  RETURN coalesce(NEW, OLD);
END $$;

CREATE OR REPLACE FUNCTION protected_user_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = mb, public AS $$
BEGIN
  IF NOT mb.adm_owner_terminal() AND mb.is_protected_admin(OLD.id)
     AND (TG_OP = 'DELETE' OR (OLD.status = 'active' AND NEW.status <> 'active') OR NEW.email IS DISTINCT FROM OLD.email OR NEW.id <> OLD.id
          OR NEW.phone_e164 IS DISTINCT FROM OLD.phone_e164 OR NEW.idp_subject IS DISTINCT FROM OLD.idp_subject
          OR (OLD.mfa_enrolled AND NOT NEW.mfa_enrolled)) THEN
    RAISE EXCEPTION 'protected: this platform admin account is protected and cannot be changed here';
  END IF;
  RETURN coalesce(NEW, OLD);
END $$;

-- one guard for the sign-in tables (SECURITY INVOKER: the writer is current_user; mb_auth may call is_protected_admin)
CREATE OR REPLACE FUNCTION protected_signin_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = mb, public AS $$
DECLARE refuse BOOLEAN := false;
BEGIN
  IF mb.adm_owner_terminal() OR NOT mb.is_protected_admin(OLD.user_id) THEN RETURN coalesce(NEW, OLD); END IF;
  IF TG_OP = 'DELETE' THEN
    refuse := true;
  ELSIF NEW.user_id IS DISTINCT FROM OLD.user_id THEN
    refuse := true;
  ELSIF TG_TABLE_NAME = 'totp_factors' THEN
    refuse := OLD.confirmed_at IS NOT NULL AND NEW.confirmed_at IS NULL;
  ELSIF TG_TABLE_NAME = 'passwords' THEN
    refuse := NEW.hash IS DISTINCT FROM OLD.hash;
  ELSIF TG_TABLE_NAME = 'webauthn_credentials' THEN
    refuse := OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL;
  END IF;
  IF refuse THEN
    RAISE EXCEPTION 'protected: the sign-in of a protected platform admin account can only be changed from the owner''s terminal';
  END IF;
  RETURN coalesce(NEW, OLD);
END $$;
CREATE TRIGGER protected_totp_trg BEFORE UPDATE OR DELETE ON mb_auth.totp_factors FOR EACH ROW EXECUTE FUNCTION protected_signin_guard();
CREATE TRIGGER protected_password_trg BEFORE UPDATE OR DELETE ON mb_auth.passwords FOR EACH ROW EXECUTE FUNCTION protected_signin_guard();
CREATE TRIGGER protected_passkey_trg BEFORE UPDATE OR DELETE ON mb_auth.webauthn_credentials FOR EACH ROW EXECUTE FUNCTION protected_signin_guard();
CREATE TRIGGER protected_google_trg BEFORE UPDATE OR DELETE ON mb_auth.google_identities FOR EACH ROW EXECUTE FUNCTION protected_signin_guard();

-- ---------------------------------------------------------------- (d) real-user deletion with a grace period
CREATE UNIQUE INDEX IF NOT EXISTS admin_account_deletions_one_open ON admin_account_deletions (user_id) WHERE status = 'requested';

-- The owner's decision on export before delete (P43-21) is open: no export step is required today. When the owner
-- decides for it, this returns true and the execute core refuses until the ledger row shows the export as done
-- (result->'export'->>'status' = 'done'), which is where the export step will write.
CREATE OR REPLACE FUNCTION account_deletion_policy() RETURNS JSONB LANGUAGE sql IMMUTABLE AS $$
  SELECT jsonb_build_object('export_before_delete', false, 'grace_min_days', 7, 'grace_max_days', 90) $$;

CREATE OR REPLACE FUNCTION account_deletion_blocker(p_user UUID) RETURNS TEXT LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT CASE
    WHEN is_protected_admin(p_user) THEN 'protected'
    WHEN EXISTS (SELECT 1 FROM memberships m JOIN roles r ON r.code = m.role_code
                  WHERE m.user_id = p_user AND m.status <> 'deleted' AND (r.requires_mfa OR m.role_code LIKE 'platform%')) THEN 'staff'
  END $$;

CREATE OR REPLACE FUNCTION adm_account_delete_request(p_user UUID, p_reason TEXT, p_grace_days INT) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE rsn TEXT := btrim(coalesce(p_reason, '')); u users; d admin_account_deletions; pol JSONB := account_deletion_policy(); b TEXT;
BEGIN
  PERFORM adm_platform();
  IF ctx_aal() <> 'aal2' THEN RAISE EXCEPTION 'forbidden: please finish two-step sign-in first'; END IF;
  PERFORM adm_step_up();
  IF length(rsn) < 5 OR length(rsn) > 200 THEN RAISE EXCEPTION 'refused: please give a reason (5 to 200 characters)'; END IF;
  IF p_grace_days IS NULL OR p_grace_days < (pol->>'grace_min_days')::int OR p_grace_days > (pol->>'grace_max_days')::int THEN
    RAISE EXCEPTION 'refused: the grace period must be 7 to 90 days';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('mb.account_deletion'));
  SELECT * INTO u FROM users WHERE id = p_user FOR UPDATE;
  IF u.id IS NULL OR u.status = 'deleted' THEN RAISE EXCEPTION 'not_found: no such account'; END IF;
  IF u.id = ctx_user() THEN RAISE EXCEPTION 'refused: you cannot delete your own account here'; END IF;
  b := account_deletion_blocker(u.id);
  IF b = 'protected' THEN RAISE EXCEPTION 'protected: this platform admin account is protected'; END IF;
  IF b = 'staff' THEN RAISE EXCEPTION 'refused: this account has clinic or platform roles; end those roles first'; END IF;
  IF EXISTS (SELECT 1 FROM admin_account_deletions x WHERE x.user_id = u.id AND x.status = 'requested') THEN
    RAISE EXCEPTION 'refused: a deletion of this account is already waiting';
  END IF;
  IF (SELECT count(*) FROM audit_log l WHERE l.action = 'account.delete_request' AND l.actor_user_id = ctx_user() AND l.outcome = 'success'
       AND l.occurred_at > now() - interval '1 hour') >= 10 THEN
    RAISE EXCEPTION 'rate_limited: at most 10 deletion requests an hour; please wait';
  END IF;
  INSERT INTO admin_account_deletions (user_id, kind, requested_by, reason, status, execute_after, result)
  VALUES (u.id, 'account', ctx_user(), rsn, 'requested', now() + make_interval(days => p_grace_days),
          jsonb_build_object('previous_status', u.status::text, 'grace_days', p_grace_days,
                             'export', jsonb_build_object('status', CASE WHEN (pol->>'export_before_delete')::boolean THEN 'pending' ELSE 'not_required' END)))
  RETURNING * INTO d;
  IF u.status = 'active' THEN UPDATE users SET status = 'suspended', updated_at = now() WHERE id = u.id; END IF;
  UPDATE mb_auth.sessions SET revoked_at = coalesce(revoked_at, now()) WHERE user_id = u.id AND revoked_at IS NULL;
  PERFORM adm_audit(platform_tenant(), 'account.delete_request', 'user', u.id::text,
                    jsonb_build_object('deletion', d.id, 'grace_days', p_grace_days, 'reason', rsn, 'previous_status', u.status::text));
  RETURN jsonb_build_object('id', d.id, 'status', d.status, 'execute_after', d.execute_after, 'email', u.email, 'language', u.language::text);
END $$;

CREATE OR REPLACE FUNCTION adm_account_delete_notice(p_id UUID, p_sent BOOLEAN) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE d admin_account_deletions;
BEGIN
  PERFORM adm_platform();
  IF ctx_aal() <> 'aal2' THEN RAISE EXCEPTION 'forbidden: please finish two-step sign-in first'; END IF;
  SELECT * INTO d FROM admin_account_deletions WHERE id = p_id AND kind = 'account' FOR UPDATE;
  IF d.id IS NULL THEN RAISE EXCEPTION 'not_found: no such deletion'; END IF;
  IF d.status <> 'requested' THEN RAISE EXCEPTION 'refused: this deletion is not waiting'; END IF;
  IF p_sent THEN UPDATE admin_account_deletions SET notice_sent_at = now() WHERE id = d.id; END IF;
  PERFORM adm_audit(platform_tenant(), 'account.delete_notice', 'user', d.user_id::text, jsonb_build_object('deletion', d.id, 'sent', p_sent),
                    NULL, CASE WHEN p_sent THEN 'success' ELSE 'error' END);
  RETURN jsonb_build_object('id', d.id, 'notice_sent', p_sent);
END $$;

CREATE OR REPLACE FUNCTION adm_account_delete_cancel(p_id UUID, p_reason TEXT) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE rsn TEXT := btrim(coalesce(p_reason, '')); d admin_account_deletions; prev TEXT;
BEGIN
  PERFORM adm_platform();
  IF ctx_aal() <> 'aal2' THEN RAISE EXCEPTION 'forbidden: please finish two-step sign-in first'; END IF;
  PERFORM adm_step_up();
  IF length(rsn) < 5 OR length(rsn) > 200 THEN RAISE EXCEPTION 'refused: please give a reason (5 to 200 characters)'; END IF;
  SELECT * INTO d FROM admin_account_deletions WHERE id = p_id AND kind = 'account' FOR UPDATE;
  IF d.id IS NULL THEN RAISE EXCEPTION 'not_found: no such deletion'; END IF;
  IF d.status <> 'requested' THEN RAISE EXCEPTION 'refused: this deletion is not waiting any more'; END IF;
  prev := coalesce(d.result->>'previous_status', 'suspended');
  UPDATE admin_account_deletions SET status = 'cancelled', result = result || jsonb_build_object('cancelled_by', ctx_user(), 'cancel_reason', rsn) WHERE id = d.id;
  IF prev = 'active' THEN UPDATE users SET status = 'active', updated_at = now() WHERE id = d.user_id AND status = 'suspended'; END IF;
  PERFORM adm_audit(platform_tenant(), 'account.delete_cancel', 'user', d.user_id::text, jsonb_build_object('deletion', d.id, 'reason', rsn, 'restored', prev));
  RETURN jsonb_build_object('id', d.id, 'status', 'cancelled', 'restored', prev);
END $$;

-- the execute core: no caller check here (adm_account_delete_finish and job_account_deletion_due check theirs)
CREATE OR REPLACE FUNCTION account_deletion_execute_core(p_id UUID, p_by UUID) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE d admin_account_deletions; u users; r JSONB; b TEXT; pol JSONB := account_deletion_policy();
BEGIN
  SELECT * INTO d FROM admin_account_deletions WHERE id = p_id AND kind = 'account' FOR UPDATE;
  IF d.id IS NULL THEN RAISE EXCEPTION 'not_found: no such deletion'; END IF;
  IF d.status <> 'requested' THEN RAISE EXCEPTION 'refused: this deletion is not waiting'; END IF;
  IF d.execute_after > now() THEN RAISE EXCEPTION 'refused: the grace period has not ended yet'; END IF;
  IF (pol->>'export_before_delete')::boolean AND coalesce(d.result->'export'->>'status', '') <> 'done' THEN
    RAISE EXCEPTION 'refused: the export step has not been done';
  END IF;
  SELECT * INTO u FROM users WHERE id = d.user_id FOR UPDATE;
  b := account_deletion_blocker(d.user_id);
  IF u.status <> 'suspended' OR b IS NOT NULL THEN
    -- reactivated meanwhile, or it gained a protected or staff role: the request ends without deleting anything
    UPDATE admin_account_deletions SET status = 'cancelled', result = result || jsonb_build_object('cancel_reason', coalesce(b, 'reactivated')) WHERE id = d.id;
    PERFORM adm_audit(platform_tenant(), 'account.delete_cancel', 'user', d.user_id::text, jsonb_build_object('deletion', d.id, 'reason', coalesce(b, 'reactivated'), 'by', CASE WHEN p_by IS NULL THEN 'job' ELSE 'admin' END));
    RETURN jsonb_build_object('id', d.id, 'status', 'cancelled', 'reason', coalesce(b, 'reactivated'));
  END IF;
  r := rights_close_core(d.user_id, true);
  UPDATE admin_account_deletions SET status = 'executed', executed_at = now(), approved_by = p_by,
         result = result || jsonb_build_object('removed', r->'removed', 'people', jsonb_array_length(coalesce(r->'people', '[]'::jsonb)))
   WHERE id = d.id;
  PERFORM adm_audit(platform_tenant(), 'account.delete_execute', 'user', d.user_id::text,
                    jsonb_build_object('deletion', d.id, 'by', CASE WHEN p_by IS NULL THEN 'job' ELSE 'admin' END, 'removed', r->'removed'));
  RETURN jsonb_build_object('id', d.id, 'status', 'executed', 'removed', r->'removed');
END $$;
REVOKE ALL ON FUNCTION account_deletion_execute_core(UUID, UUID), account_deletion_blocker(UUID) FROM PUBLIC;

CREATE OR REPLACE FUNCTION adm_account_delete_finish(p_id UUID) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  PERFORM adm_platform();
  IF ctx_aal() <> 'aal2' THEN RAISE EXCEPTION 'forbidden: please finish two-step sign-in first'; END IF;
  PERFORM adm_step_up();
  PERFORM pg_advisory_xact_lock(hashtext('mb.account_deletion'));
  RETURN account_deletion_execute_core(p_id, ctx_user());
END $$;

CREATE OR REPLACE FUNCTION adm_account_deletion_view(p_user UUID) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE d admin_account_deletions;
BEGIN
  PERFORM adm_platform();
  IF ctx_aal() <> 'aal2' THEN RAISE EXCEPTION 'forbidden: please finish two-step sign-in first'; END IF;
  SELECT * INTO d FROM admin_account_deletions WHERE user_id = p_user AND kind = 'account' ORDER BY created_at DESC LIMIT 1;
  PERFORM adm_audit(platform_tenant(), 'account.deletion_read', 'user', p_user::text, '{}'::jsonb);
  RETURN jsonb_build_object('blocker', account_deletion_blocker(p_user), 'policy', account_deletion_policy(),
    'deletion', CASE WHEN d.id IS NULL THEN NULL ELSE jsonb_build_object('id', d.id, 'status', d.status, 'execute_after', d.execute_after,
      'notice_sent_at', d.notice_sent_at, 'executed_at', d.executed_at, 'created_at', d.created_at, 'export', d.result->'export') END);
END $$;

REVOKE ALL ON FUNCTION adm_account_delete_request(UUID, TEXT, INT), adm_account_delete_notice(UUID, BOOLEAN), adm_account_delete_cancel(UUID, TEXT),
  adm_account_delete_finish(UUID), adm_account_deletion_view(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION adm_account_delete_request(UUID, TEXT, INT), adm_account_delete_notice(UUID, BOOLEAN), adm_account_delete_cancel(UUID, TEXT),
  adm_account_delete_finish(UUID), adm_account_deletion_view(UUID) TO mb_app;

-- ---------------------------------------------------------------- (c) scheduler entry points (job role)
CREATE OR REPLACE FUNCTION job_record(p_name TEXT, p_outcome TEXT, p_details JSONB) RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  IF p_name !~ '^[a-z][a-z0-9_]{1,40}$' THEN RAISE EXCEPTION 'refused: job names are lower-case words'; END IF;
  IF p_outcome NOT IN ('success', 'denied', 'error') THEN RAISE EXCEPTION 'refused: unknown outcome'; END IF;
  PERFORM adm_audit(platform_tenant(), 'job.run', 'job', p_name, coalesce(p_details, '{}'::jsonb), NULL, p_outcome);
END $$;

CREATE OR REPLACE FUNCTION job_retention_sweep() RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE r JSONB;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('mb.admin_retention_sweep'));
  r := rights_retention_sweep();
  PERFORM adm_audit(platform_tenant(), 'retention.sweep', 'retention', NULL, jsonb_build_object('erased', r->'erased', 'by', 'job'));
  RETURN jsonb_build_object('erased', coalesce((r->>'erased')::int, 0));
END $$;

CREATE OR REPLACE FUNCTION job_account_deletion_due(p_limit INT DEFAULT 20) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE x RECORD; r JSONB; done INT := 0; ended INT := 0;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('mb.account_deletion'));
  FOR x IN SELECT id FROM admin_account_deletions WHERE kind = 'account' AND status = 'requested' AND execute_after <= now()
            ORDER BY execute_after, id LIMIT least(greatest(coalesce(p_limit, 20), 1), 100) LOOP
    r := account_deletion_execute_core(x.id, NULL);
    IF r->>'status' = 'executed' THEN done := done + 1; ELSE ended := ended + 1; END IF;
  END LOOP;
  RETURN jsonb_build_object('executed', done, 'cancelled', ended);
END $$;

REVOKE ALL ON FUNCTION job_record(TEXT, TEXT, JSONB), job_retention_sweep(), job_account_deletion_due(INT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION job_record(TEXT, TEXT, JSONB), job_retention_sweep(), job_account_deletion_due(INT) TO mb_job;

SELECT mb_meta.apply_definer_exemptions();
