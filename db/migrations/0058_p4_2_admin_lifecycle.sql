-- MedBridge SaaS | 0058 (P4.2, Platform Admin record lifecycle; owner-approved consolidated assessment 2026-12-28,
-- P4 Phase 2 with the recommended options; admin-lifecycle PLAN.md sections 5, 8, 10 and 11). Synthetic data
-- only in every test.
--
-- 1. One new table, mb.admin_record_state (93 tables): what the platform admin decided about a record without
--    changing the record itself. archived_at / archived_by / archive_reason hide a record from the default
--    views (Archived chip); protected marks one of the owner's platform admin accounts by USER ID (never by
--    address). No existing row is changed and nothing is backfilled: no row means "not archived, not
--    protected". Forced RLS with no policy for any web role: only the SECURITY DEFINER functions below read or
--    write it, and only the owner's terminal (app.owner_terminal, see below) may
--    set, change or remove `protected` (guard trigger). Rows are never deleted by a web role.
--
-- 2. Platform admin locked to the protected accounts. While at least one account is protected (the owner arms
--    the lock once with `python -m medbridge.saas.bootstrap protect-platform-admins`, which records the user
--    ids of the two active platform admins and no address):
--    * no membership may become an active platform_admin for any other user (insert, role change, user change
--      or reactivation), whoever writes it: a third platform admin is refused in the database;
--    * nothing but the owner's terminal (app.owner_terminal set by the bootstrap CLI, never by the API or a
--      definer function, never under a web role) may suspend or delete a protected admin's platform_admin
--      membership, change its role, or change a protected user's status away from active, its email or delete
--      it. The owner's terminal can still recover an account.
--    Before the lock is armed nothing changes for anyone (existing tests and environments behave as before).
--
-- 3. adm_lifecycle(kind, id, action, reason): Suspend, Reactivate, Archive and Unarchive for Accounts, and
--    Organisations (clinics and practices); Archive and Unarchive for Doctor checks and Applications. Platform
--    admin on the platform tenant, two-step session, fresh step-up (app.step_up), reason 5 to 200 characters;
--    never yourself, never a protected account, never the last active platform admin. Archive only from a
--    non-active state (PLAN 5.1) and, for an organisation or a doctor, only with no future appointment (and,
--    for an organisation, no active member with an active account and no unexpired access grant). Nothing is
--    ever deleted: archive is a mark in admin_record_state and unarchive clears it; records, appointments,
--    payments, signed records and the audit log stay as they are (retention unchanged). Every change writes one
--    audit row with the reason, from and to; the API writes the denied rows.
--    adm_lifecycle_bulk(kind, ids, reason): archive only, at most 25 rows, all or nothing under row locks, one
--    bulk operation at a time (advisory lock), at most 5 per admin per hour.
--
-- 4. adm_account_details(id) and adm_account_activity(id, offset): View details (account summary only, no
--    clinical content) and View activity (audit rows where the account is the actor or the subject: action,
--    outcome, time, actor name; never details values). Both audited. New index audit_log (entity_id,
--    occurred_at DESC) for the activity read (the audit table stays append-only; only an index is added).
--
-- 5. adm_platform_list (from 0057) replaced: the Archived chip and count on the four lists, archived rows left
--    out of every other chip, and per-row archived / protected / self flags so the screen hides what can never
--    apply. Down script: db/rollback/0058_p4_2_admin_lifecycle.down.sql (restores the 0057 list function).
SET search_path = mb, public;

CREATE TABLE admin_record_state (
  tenant_id       UUID NOT NULL DEFAULT platform_tenant() REFERENCES tenants(id),
  entity_kind     TEXT NOT NULL CHECK (entity_kind IN ('account', 'clinic', 'doctor', 'application')),
  entity_id       UUID NOT NULL,
  archived_at     TIMESTAMPTZ,
  archived_by     UUID REFERENCES users(id),
  archive_reason  TEXT CHECK (archive_reason IS NULL OR length(archive_reason) BETWEEN 5 AND 200),
  protected       BOOLEAN NOT NULL DEFAULT false,
  protected_at    TIMESTAMPTZ,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (entity_kind, entity_id),
  CHECK ((archived_at IS NULL) = (archived_by IS NULL)),
  CHECK (NOT protected OR (entity_kind = 'account' AND protected_at IS NOT NULL AND archived_at IS NULL))
);
CREATE INDEX admin_record_state_archived_idx ON admin_record_state (entity_kind) WHERE archived_at IS NOT NULL;
CREATE UNIQUE INDEX admin_record_state_protected_idx ON admin_record_state (entity_id) WHERE protected;
ALTER TABLE admin_record_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin_record_state FORCE ROW LEVEL SECURITY;
REVOKE ALL ON admin_record_state FROM PUBLIC, mb_app, mb_ai, mb_job, mb_auth, mb_api;

CREATE INDEX IF NOT EXISTS audit_entity_idx ON audit_log (entity_id, occurred_at DESC);

-- The owner's terminal: the bootstrap CLI on the production owner URL sets app.owner_terminal = on for its own
-- transaction (PLAN.md section 10). The API and the definer functions never set it, and a write made under a
-- web role (SET LOCAL ROLE mb_app, mb_auth, mb_ai, mb_job, mb_api) never counts as the owner's terminal.
CREATE OR REPLACE FUNCTION adm_owner_terminal() RETURNS BOOLEAN LANGUAGE sql STABLE AS $$
  SELECT coalesce(current_setting('app.owner_terminal', true), '') = 'on'
     AND current_user::text NOT IN ('mb_app', 'mb_auth', 'mb_ai', 'mb_job', 'mb_api') $$;
GRANT EXECUTE ON FUNCTION adm_owner_terminal() TO PUBLIC;

CREATE OR REPLACE FUNCTION admin_record_state_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = mb, public AS $$
BEGIN
  IF mb.adm_owner_terminal() THEN RETURN coalesce(NEW, OLD); END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'refused: admin record state is never deleted here';
  END IF;
  IF TG_OP = 'INSERT' AND NEW.protected THEN
    RAISE EXCEPTION 'protected: only the owner''s terminal can protect an account';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.protected IS DISTINCT FROM OLD.protected OR NEW.protected_at IS DISTINCT FROM OLD.protected_at
                           OR NEW.entity_kind IS DISTINCT FROM OLD.entity_kind OR NEW.entity_id IS DISTINCT FROM OLD.entity_id) THEN
    RAISE EXCEPTION 'protected: only the owner''s terminal can change a protected account';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER admin_record_state_guard_trg BEFORE INSERT OR UPDATE OR DELETE ON admin_record_state FOR EACH ROW EXECUTE FUNCTION admin_record_state_guard();

CREATE OR REPLACE FUNCTION is_protected_admin(p_user UUID) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT EXISTS (SELECT 1 FROM admin_record_state s WHERE s.entity_kind = 'account' AND s.entity_id = p_user AND s.protected) $$;
CREATE OR REPLACE FUNCTION platform_admin_lock_armed() RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT EXISTS (SELECT 1 FROM admin_record_state s WHERE s.protected) $$;
CREATE OR REPLACE FUNCTION adm_archived(p_kind TEXT, p_id UUID) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT EXISTS (SELECT 1 FROM admin_record_state s WHERE s.entity_kind = p_kind AND s.entity_id = p_id AND s.archived_at IS NOT NULL) $$;
REVOKE ALL ON FUNCTION is_protected_admin(UUID), platform_admin_lock_armed(), adm_archived(TEXT, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION is_protected_admin(UUID), platform_admin_lock_armed() TO mb_app, mb_auth, mb_ai, mb_job, mb_api, mb_definer;
GRANT EXECUTE ON FUNCTION adm_archived(TEXT, UUID) TO mb_app, mb_definer;

-- Platform admin lock on memberships (SECURITY INVOKER on purpose: current_user is the writer).
CREATE OR REPLACE FUNCTION platform_admin_lock_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = mb, public AS $$
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') AND OLD.role_code = 'platform_admin' AND NOT mb.adm_owner_terminal() AND mb.is_protected_admin(OLD.user_id)
     AND (TG_OP = 'DELETE' OR NEW.status <> 'active' OR NEW.role_code <> 'platform_admin' OR NEW.user_id <> OLD.user_id OR NEW.tenant_id <> OLD.tenant_id) THEN
    RAISE EXCEPTION 'protected: this platform admin account is protected and cannot be changed here';
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') AND NEW.role_code = 'platform_admin' AND NEW.status = 'active'
     AND (TG_OP = 'INSERT' OR OLD.role_code <> 'platform_admin' OR OLD.status <> 'active' OR OLD.user_id <> NEW.user_id)
     AND mb.platform_admin_lock_armed() AND NOT mb.is_protected_admin(NEW.user_id) THEN
    RAISE EXCEPTION 'protected: platform admin is locked to the owner''s protected accounts';
  END IF;
  RETURN coalesce(NEW, OLD);
END $$;
CREATE TRIGGER platform_admin_lock_trg BEFORE INSERT OR UPDATE OR DELETE ON memberships FOR EACH ROW EXECUTE FUNCTION platform_admin_lock_guard();

CREATE OR REPLACE FUNCTION protected_user_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = mb, public AS $$
BEGIN
  IF NOT mb.adm_owner_terminal() AND mb.is_protected_admin(OLD.id)
     AND (TG_OP = 'DELETE' OR (OLD.status = 'active' AND NEW.status <> 'active') OR NEW.email IS DISTINCT FROM OLD.email OR NEW.id <> OLD.id) THEN
    RAISE EXCEPTION 'protected: this platform admin account is protected and cannot be changed here';
  END IF;
  RETURN coalesce(NEW, OLD);
END $$;
CREATE TRIGGER protected_user_trg BEFORE UPDATE OR DELETE ON users FOR EACH ROW EXECUTE FUNCTION protected_user_guard();

-- ---------------------------------------------------------------- lifecycle
CREATE OR REPLACE FUNCTION adm_lifecycle(p_kind TEXT, p_id UUID, p_action TEXT, p_reason TEXT) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE
  rsn TEXT := btrim(coalesce(p_reason, ''));
  st  TEXT;
  arch BOOLEAN;
  nxt TEXT;
  u users;
  t tenants;
  d doctors;
  a onboarding_applications;
BEGIN
  PERFORM adm_platform();
  IF ctx_aal() <> 'aal2' THEN RAISE EXCEPTION 'forbidden: please finish two-step sign-in first'; END IF;
  PERFORM adm_step_up();
  IF p_kind NOT IN ('account', 'clinic', 'doctor', 'application') THEN RAISE EXCEPTION 'not_found: no such list'; END IF;
  IF p_action NOT IN ('suspend', 'reactivate', 'archive', 'unarchive') THEN RAISE EXCEPTION 'refused: unknown action'; END IF;
  IF length(rsn) < 5 OR length(rsn) > 200 THEN RAISE EXCEPTION 'refused: please give a reason (5 to 200 characters)'; END IF;
  IF p_kind IN ('doctor', 'application') AND p_action IN ('suspend', 'reactivate') THEN
    RAISE EXCEPTION 'refused: here a doctor or an application can only be archived or unarchived';
  END IF;

  IF p_kind = 'account' THEN
    SELECT * INTO u FROM users WHERE id = p_id FOR UPDATE;
    IF u.id IS NULL OR u.status = 'deleted' THEN RAISE EXCEPTION 'not_found: no such account'; END IF;
    IF u.id = ctx_user() THEN RAISE EXCEPTION 'refused: you cannot change your own account; ask the other platform admin'; END IF;
    IF is_protected_admin(u.id) THEN RAISE EXCEPTION 'protected: this platform admin account is protected'; END IF;
    st := u.status::text;
  ELSIF p_kind = 'clinic' THEN
    SELECT * INTO t FROM tenants WHERE id = p_id AND kind NOT IN ('platform', 'demo') FOR UPDATE;
    IF t.id IS NULL OR t.status = 'deleted' THEN RAISE EXCEPTION 'not_found: no such organisation'; END IF;
    st := t.status::text;
  ELSIF p_kind = 'doctor' THEN
    SELECT * INTO d FROM doctors WHERE id = p_id FOR UPDATE;
    IF d.id IS NULL THEN RAISE EXCEPTION 'not_found: no such doctor'; END IF;
    st := d.status::text;
  ELSE
    SELECT * INTO a FROM onboarding_applications WHERE id = p_id AND tenant_id = platform_tenant() FOR UPDATE;
    IF a.id IS NULL THEN RAISE EXCEPTION 'not_found: no such application'; END IF;
    st := a.status;
  END IF;
  arch := adm_archived(p_kind, p_id);

  IF p_action = 'suspend' THEN
    IF arch THEN RAISE EXCEPTION 'refused: this record is archived; unarchive it first'; END IF;
    IF st = 'suspended' THEN RETURN jsonb_build_object('ok', true, 'status', st, 'archived', false, 'changed', false); END IF;
    IF p_kind = 'account' THEN
      IF EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = u.id AND m.tenant_id = platform_tenant() AND m.role_code = 'platform_admin' AND m.status = 'active')
         AND NOT EXISTS (SELECT 1 FROM memberships o JOIN users ou ON ou.id = o.user_id
                          WHERE o.tenant_id = platform_tenant() AND o.role_code = 'platform_admin' AND o.status = 'active' AND ou.status = 'active' AND o.user_id <> u.id) THEN
        RAISE EXCEPTION 'refused: keep at least one other active platform admin';
      END IF;
      UPDATE users SET status = 'suspended' WHERE id = u.id;
      UPDATE mb_auth.sessions SET revoked_at = now() WHERE user_id = u.id AND revoked_at IS NULL;
      UPDATE mb_auth.known_devices SET revoked_at = now() WHERE user_id = u.id AND revoked_at IS NULL;
      UPDATE mb_auth.login_flows SET consumed_at = now() WHERE user_id = u.id AND consumed_at IS NULL;
      UPDATE mb_auth.pilot_accounts SET revoked_at = coalesce(revoked_at, now()) WHERE user_id = u.id;
    ELSE
      UPDATE tenants SET status = 'suspended' WHERE id = t.id;
    END IF;
    nxt := 'suspended';
  ELSIF p_action = 'reactivate' THEN
    IF arch THEN RAISE EXCEPTION 'refused: this record is archived; unarchive it first'; END IF;
    IF st = 'active' THEN RETURN jsonb_build_object('ok', true, 'status', st, 'archived', false, 'changed', false); END IF;
    IF p_kind = 'account' THEN
      UPDATE users SET status = 'active' WHERE id = u.id;
      -- the pilot marker is cleared; the accepted notice version is kept (a newer notice still asks again)
      UPDATE mb_auth.pilot_accounts SET revoked_at = NULL WHERE user_id = u.id;
    ELSE
      UPDATE tenants SET status = 'active' WHERE id = t.id;
    END IF;
    nxt := 'active';
  ELSIF p_action = 'archive' THEN
    IF arch THEN RETURN jsonb_build_object('ok', true, 'status', st, 'archived', true, 'changed', false); END IF;
    IF p_kind IN ('account', 'clinic') AND st <> 'suspended' THEN RAISE EXCEPTION 'refused: suspend it first, then archive'; END IF;
    IF p_kind = 'application' AND st NOT IN ('approved', 'rejected') THEN RAISE EXCEPTION 'refused: decide the application first, then archive'; END IF;
    IF p_kind = 'doctor' THEN
      IF st NOT IN ('rejected', 'suspended') AND NOT EXISTS (SELECT 1 FROM tenants x WHERE x.id = d.tenant_id AND x.status <> 'active') THEN
        RAISE EXCEPTION 'refused: only a rejected or suspended doctor, or one whose practice is closed, can be archived';
      END IF;
      IF EXISTS (SELECT 1 FROM appointments ap JOIN slots s ON s.id = ap.slot_id WHERE ap.doctor_id = d.id AND s.starts_at > now()
                  AND ap.status IN ('pending_payment', 'confirmed', 'checked_in', 'in_progress')) THEN
        RAISE EXCEPTION 'refused: this doctor still has future appointments';
      END IF;
    END IF;
    IF p_kind = 'clinic' THEN
      IF EXISTS (SELECT 1 FROM memberships m JOIN users mu ON mu.id = m.user_id WHERE m.tenant_id = t.id AND m.status = 'active' AND mu.status = 'active') THEN
        RAISE EXCEPTION 'refused: this organisation still has active members';
      END IF;
      IF EXISTS (SELECT 1 FROM appointments ap JOIN slots s ON s.id = ap.slot_id WHERE ap.tenant_id = t.id AND s.starts_at > now()
                  AND ap.status IN ('pending_payment', 'confirmed', 'checked_in', 'in_progress')) THEN
        RAISE EXCEPTION 'refused: this organisation still has future appointments';
      END IF;
      IF EXISTS (SELECT 1 FROM access_grants g WHERE g.tenant_id = t.id AND g.status = 'active' AND g.valid_until > now()) THEN
        RAISE EXCEPTION 'refused: this organisation still holds active access to patient records';
      END IF;
    END IF;
    INSERT INTO admin_record_state (tenant_id, entity_kind, entity_id, archived_at, archived_by, archive_reason, updated_at)
    VALUES (platform_tenant(), p_kind, p_id, now(), ctx_user(), rsn, now())
    ON CONFLICT (entity_kind, entity_id) DO UPDATE SET archived_at = now(), archived_by = ctx_user(), archive_reason = rsn, updated_at = now();
    nxt := 'archived';
  ELSE
    IF NOT arch THEN RETURN jsonb_build_object('ok', true, 'status', st, 'archived', false, 'changed', false); END IF;
    UPDATE admin_record_state SET archived_at = NULL, archived_by = NULL, archive_reason = NULL, updated_at = now() WHERE entity_kind = p_kind AND entity_id = p_id;
    nxt := st;
  END IF;

  PERFORM adm_audit(platform_tenant(), p_kind || '.' || p_action, p_kind, p_id::text,
                    jsonb_build_object('from', CASE WHEN arch THEN 'archived' ELSE st END, 'to', nxt, 'reason', rsn,
                                       'synthetic', CASE p_kind WHEN 'account' THEN u.is_synthetic WHEN 'clinic' THEN t.is_synthetic WHEN 'doctor' THEN d.is_synthetic END));
  RETURN jsonb_build_object('ok', true, 'status', CASE WHEN p_action IN ('archive', 'unarchive') THEN st ELSE nxt END, 'archived', p_action = 'archive', 'changed', true);
END $$;

CREATE OR REPLACE FUNCTION adm_lifecycle_bulk(p_kind TEXT, p_ids UUID[], p_reason TEXT) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE
  n INT := coalesce(cardinality(p_ids), 0);
  i UUID;
  done INT := 0;
  r JSONB;
BEGIN
  PERFORM adm_platform();
  IF ctx_aal() <> 'aal2' THEN RAISE EXCEPTION 'forbidden: please finish two-step sign-in first'; END IF;
  PERFORM adm_step_up();
  IF n < 1 OR n > 25 THEN RAISE EXCEPTION 'refused: archive 1 to 25 rows at a time'; END IF;
  IF (SELECT count(DISTINCT x) FROM unnest(p_ids) x) <> n THEN RAISE EXCEPTION 'refused: a row is listed twice'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('mb.admin_bulk_lifecycle'));
  IF (SELECT count(*) FROM audit_log l WHERE l.action = 'bulk.archive' AND l.actor_user_id = ctx_user() AND l.outcome = 'success'
       AND l.occurred_at > now() - interval '1 hour') >= 5 THEN
    RAISE EXCEPTION 'rate_limited: at most 5 bulk archives an hour; please wait';
  END IF;
  FOREACH i IN ARRAY p_ids LOOP
    BEGIN
      r := adm_lifecycle(p_kind, i, 'archive', p_reason);
      IF (r->>'changed')::boolean THEN done := done + 1; END IF;
    EXCEPTION WHEN raise_exception THEN
      -- all or nothing: the whole request is refused and names the row
      RAISE EXCEPTION '%', regexp_replace(SQLERRM, '^([a-z_]+): ', '\1: row ' || i::text || ': ');
    END;
  END LOOP;
  PERFORM adm_audit(platform_tenant(), 'bulk.archive', p_kind, NULL, jsonb_build_object('rows', n, 'changed', done, 'reason', btrim(p_reason)));
  RETURN jsonb_build_object('ok', true, 'rows', n, 'changed', done);
END $$;

-- ---------------------------------------------------------------- View details, View activity
CREATE OR REPLACE FUNCTION adm_account_details(p_id UUID) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE u users; s admin_record_state; r JSONB;
BEGIN
  PERFORM adm_platform();
  IF ctx_aal() <> 'aal2' THEN RAISE EXCEPTION 'forbidden: please finish two-step sign-in first'; END IF;
  SELECT * INTO u FROM users WHERE id = p_id AND status <> 'deleted';
  IF u.id IS NULL THEN RAISE EXCEPTION 'not_found: no such account'; END IF;
  SELECT * INTO s FROM admin_record_state WHERE entity_kind = 'account' AND entity_id = u.id;
  r := jsonb_build_object(
    'id', u.id, 'email', u.email::text, 'display_name', u.display_name, 'status', u.status, 'is_synthetic', u.is_synthetic, 'language', u.language,
    'created_at', u.created_at, 'mfa_enrolled', u.mfa_enrolled,
    'last_sign_in', (SELECT max(x.created_at) FROM mb_auth.sessions x WHERE x.user_id = u.id),
    'archived_at', s.archived_at, 'archive_reason', s.archive_reason, 'protected', coalesce(s.protected, false), 'self', u.id = ctx_user(),
    'roles', coalesce((SELECT jsonb_agg(jsonb_build_object('role', m.role_code, 'tenant_name', t.name, 'tenant_kind', t.kind, 'status', m.status) ORDER BY m.created_at)
                        FROM memberships m JOIN tenants t ON t.id = m.tenant_id WHERE m.user_id = u.id AND m.status <> 'deleted'), '[]'::jsonb),
    'pilot', (SELECT jsonb_build_object('kind', pa.kind, 'notice_version', pa.notice_version, 'accepted_at', pa.accepted_at, 'revoked_at', pa.revoked_at)
                FROM mb_auth.pilot_accounts pa WHERE pa.user_id = u.id),
    'linked', jsonb_build_object(
      'patient_profiles', (SELECT count(*) FROM patients p WHERE p.owner_user_id = u.id OR p.guardian_user_id = u.id),
      'doctor_records', (SELECT count(*) FROM doctors x WHERE x.user_id = u.id),
      'applications', (SELECT count(*) FROM onboarding_applications x WHERE x.email = lower(u.email::text))));
  PERFORM adm_audit(platform_tenant(), 'account.details_read', 'account', u.id::text, '{}'::jsonb);
  RETURN r;
END $$;

CREATE OR REPLACE FUNCTION adm_account_activity(p_id UUID, p_offset INT DEFAULT 0) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE off INT := least(greatest(coalesce(p_offset, 0), 0), 10000); items JSONB; n INT; ms TEXT[];
BEGIN
  PERFORM adm_platform();
  IF ctx_aal() <> 'aal2' THEN RAISE EXCEPTION 'forbidden: please finish two-step sign-in first'; END IF;
  IF NOT EXISTS (SELECT 1 FROM users WHERE id = p_id AND status <> 'deleted') THEN RAISE EXCEPTION 'not_found: no such account'; END IF;
  SELECT coalesce(array_agg(m.id::text), '{}') INTO ms FROM memberships m WHERE m.user_id = p_id;
  SELECT coalesce(jsonb_agg(x.j ORDER BY x.occurred_at DESC, x.id DESC), '[]'::jsonb), count(*) INTO items, n FROM (
    SELECT l.id, l.occurred_at,
           jsonb_build_object('action', l.action, 'outcome', l.outcome, 'occurred_at', l.occurred_at,
                              'actor', CASE WHEN l.actor_user_id IS NULL THEN NULL ELSE (SELECT au.display_name FROM users au WHERE au.id = l.actor_user_id) END,
                              'by_self', l.actor_user_id = p_id) AS j
      FROM audit_log l
     WHERE l.actor_user_id = p_id OR l.entity_id = p_id::text OR l.entity_id = ANY (ms)
        OR l.details->>'target' = p_id::text OR l.details->>'user' = p_id::text
     ORDER BY l.occurred_at DESC, l.id DESC OFFSET off LIMIT 26) x;
  IF n > 25 THEN items := items - 25; END IF;
  PERFORM adm_audit(platform_tenant(), 'account.activity_read', 'account', p_id::text, jsonb_build_object('offset', off, 'returned', least(n, 25)));
  RETURN jsonb_build_object('items', items, 'next_offset', CASE WHEN n > 25 THEN off + 25 END);
END $$;

-- ---------------------------------------------------------------- the four lists, with Archived
-- After 0057 apply_definer_exemptions() made mb_definer the owner of adm_platform_list, so it is replaced as
-- mb_definer (as 0053 and 0056 do); a non-superuser database owner (Render, Neon) is not its owner.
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

REVOKE ALL ON FUNCTION adm_lifecycle(TEXT, UUID, TEXT, TEXT), adm_lifecycle_bulk(TEXT, UUID[], TEXT), adm_account_details(UUID), adm_account_activity(UUID, INT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION adm_lifecycle(TEXT, UUID, TEXT, TEXT), adm_lifecycle_bulk(TEXT, UUID[], TEXT), adm_account_details(UUID), adm_account_activity(UUID, INT) TO mb_app;

SELECT mb_meta.apply_definer_exemptions();
