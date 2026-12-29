-- MedBridge SaaS | down script for 0059 (P4.3 Platform Admin test-data deletion). Owner-run only, never applied by
-- migrate.py (this folder is not db/migrations). Use it only together with a code rollback to the commit before
-- P4.3 (the P4.2 code): the P4.3 routes call adm_test_delete* and adm_retention_* and fail without them.
--
-- Effect, in one transaction:
-- * refuses (and changes nothing) while mb.admin_account_deletions holds an executed row: an executed deletion
--   is irreversible by nature (the deletion tombstones stay and replay it after any restore), and the ledger is
--   the record of who did it. In that case roll back the code only (old code ignores the table and functions).
-- * otherwise drops the test-data and retention functions, the guard trigger and the table
--   mb.admin_account_deletions (94 to 93 tables), and restores adm_platform_list exactly as migration 0058
--   created it (no Test tag).
-- * removes the migration record, so a later deploy applies 0059 again (version as written by migrate.py).
-- Audit rows written by P4.3 stay: the audit log is append-only by design.
-- Run as the database owner (or a superuser). No re-run of scripts/review-backup-role.sql is needed (one table
-- fewer; the backup reads the table count from the dump).
BEGIN;
SET LOCAL search_path = mb, public;
-- read as mb_definer: FORCE ROW LEVEL SECURITY hides every row from a non-superuser owner (Render, Neon)
SET LOCAL ROLE mb_definer;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM mb.admin_account_deletions WHERE status = 'executed') THEN
    RAISE EXCEPTION 'refusing: executed deletions exist in mb.admin_account_deletions; roll back the code only';
  END IF;
END $$;
RESET ROLE;
-- the SECURITY DEFINER functions belong to mb_definer (apply_definer_exemptions); a non-superuser database owner
-- (Render, Neon) drops and recreates them as mb_definer, as the migrations replace them
SET LOCAL ROLE mb_definer;
DROP FUNCTION IF EXISTS adm_test_delete(UUID[], TEXT, TEXT, TEXT);
DROP FUNCTION IF EXISTS adm_test_delete_preview(UUID[]);
DROP FUNCTION IF EXISTS adm_retention_sweep(TEXT);
DROP FUNCTION IF EXISTS adm_retention_view();
DROP FUNCTION IF EXISTS admin_test_preview_core(UUID[]);
RESET ROLE;
DROP FUNCTION IF EXISTS admin_test_phrases(INT);
DROP TRIGGER IF EXISTS admin_account_deletions_guard_trg ON admin_account_deletions;
DROP FUNCTION IF EXISTS admin_account_deletions_guard();
DROP TABLE IF EXISTS admin_account_deletions;

-- adm_platform_list exactly as 0058 created it (as mb_definer, its owner)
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
DROP FUNCTION IF EXISTS admin_test_check(UUID);
DROP FUNCTION IF EXISTS admin_test_basis(UUID);
DROP FUNCTION IF EXISTS admin_patient_is_test(UUID);
DROP FUNCTION IF EXISTS admin_doctor_is_test(UUID);
DROP FUNCTION IF EXISTS admin_test_basis_of(TEXT, BOOLEAN);
RESET ROLE;

SELECT mb_meta.apply_definer_exemptions();
DELETE FROM mb_meta.schema_migrations WHERE version = 'migrations/0059_p4_3_test_data_deletion.sql';
COMMIT;
