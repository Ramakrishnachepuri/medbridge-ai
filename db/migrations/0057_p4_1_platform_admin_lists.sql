-- MedBridge SaaS | 0057 (P4.1, Platform Admin dashboards; owner-approved consolidated assessment 2026-12-28, P4
-- Phase 1, recommended options; admin-lifecycle PLAN.md sections 4 and 6). Synthetic data only in every test.
--
-- 1. Public registration switch, stored in the database (no new table): feature flag key
--    'registration.open_pilot' (boolean, default TRUE so production behaviour is unchanged when this lands,
--    owner decision 1). The switch can only CLOSE open sign-ups or reopen them within what the server
--    environment allows: open sign-up = SAAS_FLAG_OPEN_PILOT on AND the invite pilot on AND SAAS_PILOT_UNTIL not
--    passed AND this switch on (the API applies the precedence; env off always wins). It never raises a cap,
--    extends the end date or opens anything the environment keeps closed. It is changed only through
--    adm_flag_set (platform admin, aal2, fresh step-up, audited from and to), never through the generic
--    Platform settings list (the API hides the key there).
--    registration_switch(env) reads it for the sign-in role mb_auth (which cannot read flag_overrides) and for
--    mb_app. A missing or non-boolean value reads as closed (fail closed).
--
-- 2. adm_platform_list(kind, params): the Platform Admin lists Accounts, Doctors, Clinics (organisations) and
--    Applications with server-side status filter, search (2 to 64 characters on names and emails, owner
--    decision 4; never clinical fields), sort and paging, plus the counts for the tiles and chips. Platform
--    admin on the platform tenant with a two-step session only (re-checked here, not only by the API). Every
--    call writes one audit row 'platform.list_read' with the filter keys, the search length and the number
--    of rows returned; the search text itself is never stored. Applications return the applicant's name and
--    email only, never the free-text details (the decision screen reads those, audited, as before).
--
-- No new table (92 tables as at 0056), no existing row changed, no existing function replaced.
-- Rollback (code only): old code ignores the flag row and the two functions. Down script:
-- db/rollback/0057_p4_1_platform_admin_lists.down.sql (drops the two functions, the flag overrides and row).
SET search_path = mb, public;

INSERT INTO feature_flags (key, description, default_value)
VALUES ('registration.open_pilot', 'Public registration (open pilot sign-ups). The server setting can always close it.', 'true'::jsonb)
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION registration_switch(p_env TEXT) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT coalesce((SELECT CASE WHEN jsonb_typeof(v) = 'boolean' THEN v::text::boolean ELSE false END
                   FROM (SELECT coalesce((SELECT o.value FROM flag_overrides o WHERE o.flag_key = 'registration.open_pilot' AND o.environment = p_env AND o.tenant_id IS NULL),
                                         (SELECT f.default_value FROM feature_flags f WHERE f.key = 'registration.open_pilot')) AS v) x
                   WHERE v IS NOT NULL), false) $$;
REVOKE ALL ON FUNCTION registration_switch(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION registration_switch(TEXT) TO mb_auth, mb_app;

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
BEGIN
  PERFORM adm_platform();
  IF ctx_aal() <> 'aal2' THEN RAISE EXCEPTION 'forbidden: please finish two-step sign-in first'; END IF;
  IF p_kind NOT IN ('accounts', 'doctors', 'clinics', 'applications') THEN RAISE EXCEPTION 'not_found: no such list'; END IF;
  IF srt NOT IN ('newest', 'oldest', 'name') THEN RAISE EXCEPTION 'refused: sort is newest, oldest or name'; END IF;
  IF length(q) = 1 OR length(q) > 64 THEN RAISE EXCEPTION 'refused: search with 2 to 64 characters'; END IF;
  IF q <> '' THEN pat := '%' || replace(replace(replace(q, '\', '\\'), '%', '\%'), '_', '\_') || '%'; END IF;

  IF p_kind = 'accounts' THEN
    IF st = '' THEN st := 'active'; END IF;
    IF st NOT IN ('active', 'suspended', 'all') THEN RAISE EXCEPTION 'refused: unknown status'; END IF;
    SELECT jsonb_build_object('total', count(*), 'active', count(*) FILTER (WHERE u.status = 'active'), 'suspended', count(*) FILTER (WHERE u.status = 'suspended'))
      INTO counts FROM users u
     WHERE u.status <> 'deleted' AND (pat IS NULL OR u.email::text ILIKE pat ESCAPE '\' OR u.display_name ILIKE pat ESCAPE '\');
    SELECT coalesce(jsonb_agg(r.j ORDER BY r.rn), '[]'::jsonb), count(*) INTO items, n FROM (
      SELECT row_number() OVER (ORDER BY CASE WHEN srt = 'name' THEN lower(u.display_name) END, CASE WHEN srt = 'oldest' THEN u.created_at END,
                                         CASE WHEN srt = 'newest' THEN u.created_at END DESC, u.id) AS rn,
             jsonb_build_object('id', u.id, 'email', u.email::text, 'display_name', u.display_name, 'status', u.status, 'is_synthetic', u.is_synthetic, 'created_at', u.created_at,
               'last_sign_in', (SELECT max(s.created_at) FROM mb_auth.sessions s WHERE s.user_id = u.id),
               'roles', coalesce((SELECT jsonb_agg(jsonb_build_object('role', m.role_code, 'tenant_name', t.name, 'tenant_kind', t.kind, 'status', m.status) ORDER BY m.created_at)
                                    FROM memberships m JOIN tenants t ON t.id = m.tenant_id WHERE m.user_id = u.id AND m.status <> 'deleted'), '[]'::jsonb),
               'applying', coalesce((SELECT jsonb_agg(DISTINCT a.kind) FROM onboarding_applications a WHERE a.email = lower(u.email::text) AND a.status = 'pending'), '[]'::jsonb),
               'pilot', (SELECT jsonb_build_object('kind', pa.kind, 'notice_version', pa.notice_version, 'revoked_at', pa.revoked_at) FROM mb_auth.pilot_accounts pa WHERE pa.user_id = u.id),
               'joined', CASE WHEN EXISTS (SELECT 1 FROM mb_auth.attempts t WHERE t.bucket = 'open_pilot_account:google:' || u.id::text) THEN 'open_google'
                              WHEN EXISTS (SELECT 1 FROM mb_auth.attempts t WHERE t.bucket = 'open_pilot_account:email:' || u.id::text) THEN 'open_email'
                              WHEN EXISTS (SELECT 1 FROM mb_auth.google_identities g WHERE g.user_id = u.id) THEN 'google'
                              ELSE 'email' END) AS j
        FROM users u
       WHERE u.status <> 'deleted' AND (st = 'all' OR u.status::text = st)
         AND (pat IS NULL OR u.email::text ILIKE pat ESCAPE '\' OR u.display_name ILIKE pat ESCAPE '\')
       ORDER BY rn OFFSET off LIMIT lim + 1) r;

  ELSIF p_kind = 'doctors' THEN
    IF st = '' THEN st := 'waiting'; END IF;
    IF st NOT IN ('waiting', 'verified', 'suspended', 'rejected', 'all') THEN RAISE EXCEPTION 'refused: unknown status'; END IF;
    SELECT jsonb_build_object('total', count(*), 'waiting', count(*) FILTER (WHERE d.status IN ('applied', 'under_review')), 'verified', count(*) FILTER (WHERE d.status = 'verified'),
                              'suspended', count(*) FILTER (WHERE d.status = 'suspended'), 'rejected', count(*) FILTER (WHERE d.status = 'rejected'))
      INTO counts FROM doctors d JOIN tenants t ON t.id = d.tenant_id
     WHERE pat IS NULL OR d.display_name ILIKE pat ESCAPE '\' OR coalesce(d.registration_number, '') ILIKE pat ESCAPE '\' OR t.name ILIKE pat ESCAPE '\';
    SELECT coalesce(jsonb_agg(r.j ORDER BY r.rn), '[]'::jsonb), count(*) INTO items, n FROM (
      SELECT row_number() OVER (ORDER BY CASE WHEN srt = 'name' THEN lower(d.display_name) END, CASE WHEN srt = 'oldest' THEN d.created_at END,
                                         CASE WHEN srt = 'newest' THEN d.created_at END DESC, d.id) AS rn,
             jsonb_build_object('id', d.id, 'display_name', d.display_name, 'tenant_name', t.name, 'tenant_kind', t.kind, 'council', d.council, 'registration_number', d.registration_number,
               'status', d.status, 'verified_at', d.verified_at, 'paused_at', d.paused_at, 'is_synthetic', d.is_synthetic, 'created_at', d.created_at) AS j
        FROM doctors d JOIN tenants t ON t.id = d.tenant_id
       WHERE (st = 'all' OR (st = 'waiting' AND d.status IN ('applied', 'under_review')) OR d.status::text = st)
         AND (pat IS NULL OR d.display_name ILIKE pat ESCAPE '\' OR coalesce(d.registration_number, '') ILIKE pat ESCAPE '\' OR t.name ILIKE pat ESCAPE '\')
       ORDER BY rn OFFSET off LIMIT lim + 1) r;

  ELSIF p_kind = 'clinics' THEN
    IF st = '' THEN st := 'active'; END IF;
    IF st NOT IN ('active', 'suspended', 'all') THEN RAISE EXCEPTION 'refused: unknown status'; END IF;
    SELECT jsonb_build_object('total', count(*), 'active', count(*) FILTER (WHERE t.status = 'active'), 'suspended', count(*) FILTER (WHERE t.status = 'suspended'))
      INTO counts FROM tenants t
     WHERE t.kind NOT IN ('platform', 'demo') AND t.status <> 'deleted' AND (pat IS NULL OR t.name ILIKE pat ESCAPE '\' OR t.slug::text ILIKE pat ESCAPE '\');
    SELECT coalesce(jsonb_agg(r.j ORDER BY r.rn), '[]'::jsonb), count(*) INTO items, n FROM (
      SELECT row_number() OVER (ORDER BY CASE WHEN srt = 'name' THEN lower(t.name) END, CASE WHEN srt = 'oldest' THEN t.created_at END,
                                         CASE WHEN srt = 'newest' THEN t.created_at END DESC, t.id) AS rn,
             jsonb_build_object('id', t.id, 'kind', t.kind, 'name', t.name, 'slug', t.slug::text, 'status', t.status, 'is_synthetic', t.is_synthetic, 'created_at', t.created_at,
               'parent_name', (SELECT pt.name FROM tenants pt WHERE pt.id = t.parent_tenant_id),
               'members', (SELECT count(*) FROM memberships m WHERE m.tenant_id = t.id AND m.status = 'active'),
               'doctors', (SELECT count(*) FROM doctors d WHERE d.tenant_id = t.id)) AS j
        FROM tenants t
       WHERE t.kind NOT IN ('platform', 'demo') AND t.status <> 'deleted' AND (st = 'all' OR t.status::text = st)
         AND (pat IS NULL OR t.name ILIKE pat ESCAPE '\' OR t.slug::text ILIKE pat ESCAPE '\')
       ORDER BY rn OFFSET off LIMIT lim + 1) r;

  ELSE
    IF st = '' THEN st := 'pending'; END IF;
    IF st NOT IN ('pending', 'approved', 'rejected', 'all') THEN RAISE EXCEPTION 'refused: unknown status'; END IF;
    SELECT jsonb_build_object('total', count(*), 'pending', count(*) FILTER (WHERE a.status = 'pending'), 'approved', count(*) FILTER (WHERE a.status = 'approved'),
                              'rejected', count(*) FILTER (WHERE a.status = 'rejected'))
      INTO counts FROM onboarding_applications a
     WHERE a.tenant_id = platform_tenant()
       AND (pat IS NULL OR a.email ILIKE pat ESCAPE '\' OR coalesce(a.details->>'full_name', '') ILIKE pat ESCAPE '\' OR coalesce(a.details->>'clinic_name', '') ILIKE pat ESCAPE '\');
    SELECT coalesce(jsonb_agg(r.j ORDER BY r.rn), '[]'::jsonb), count(*) INTO items, n FROM (
      SELECT row_number() OVER (ORDER BY CASE WHEN srt = 'name' THEN lower(coalesce(nullif(a.details->>'full_name', ''), a.email)) END, CASE WHEN srt = 'oldest' THEN a.created_at END,
                                         CASE WHEN srt = 'newest' THEN a.created_at END DESC, a.id) AS rn,
             jsonb_build_object('id', a.id, 'kind', a.kind, 'email', a.email, 'name', nullif(left(coalesce(a.details->>'full_name', ''), 120), ''),
               'clinic_name', nullif(left(coalesce(a.details->>'clinic_name', ''), 120), ''), 'status', a.status, 'created_at', a.created_at, 'reviewed_at', a.reviewed_at,
               'first_approval', EXISTS (SELECT 1 FROM onboarding_application_approvals o WHERE o.application_id = a.id)) AS j
        FROM onboarding_applications a
       WHERE a.tenant_id = platform_tenant() AND (st = 'all' OR a.status = st)
         AND (pat IS NULL OR a.email ILIKE pat ESCAPE '\' OR coalesce(a.details->>'full_name', '') ILIKE pat ESCAPE '\' OR coalesce(a.details->>'clinic_name', '') ILIKE pat ESCAPE '\')
       ORDER BY rn OFFSET off LIMIT lim + 1) r;
  END IF;

  IF n > lim THEN items := items - lim; END IF;
  PERFORM adm_audit(platform_tenant(), 'platform.list_read', 'admin_list', p_kind,
                    jsonb_build_object('status', st, 'sort', srt, 'search', q <> '', 'search_length', length(q), 'offset', off, 'returned', least(n, lim)));
  RETURN jsonb_build_object('kind', p_kind, 'status', st, 'sort', srt, 'limit', lim, 'offset', off, 'items', items, 'counts', counts,
                            'next_offset', CASE WHEN n > lim THEN off + lim END);
END $$;
REVOKE ALL ON FUNCTION adm_platform_list(TEXT, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION adm_platform_list(TEXT, JSONB) TO mb_app;

SELECT mb_meta.apply_definer_exemptions();
