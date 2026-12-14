-- M7 (LIMITATIONS-TRACKER #7): a clinic can ask the MedBridge team to change a feature on its plan
-- ("Features on your plan" > "Request a change") instead of seeing developer settings. A request
-- changes nothing by itself: only a platform admin can change a setting (adm_flag_set: platform
-- tenant, step-up, audited), exactly as before.
--
-- No new table: each request is one row in the append-only audit_log (action
-- 'feature.change_requested', hash-chained like every other row), so it can never be edited or
-- deleted, it is covered by the existing backup and audit checks, and nothing new needs RLS.
-- Who may: a clinic admin (role_permissions flags.manage 'own') in their own clinic, never on the
-- platform organisation. Who reads: that clinic's admins (their own requests) and platform admins
-- (all requests). Limits: known setting keys only, on/off only, a note of at most 300 characters,
-- at most 5 requests per organisation per 24 hours.
SET search_path = mb, public;

CREATE OR REPLACE FUNCTION adm_feature_request(p_key TEXT, p_wanted TEXT, p_note TEXT) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE t UUID := ctx_tenant(); n INT;
BEGIN
  PERFORM adm_need('flags.manage');
  IF t IS NULL OR t = platform_tenant() THEN RAISE EXCEPTION 'refused: requests are sent from a clinic or practice'; END IF;
  IF NOT adm_has('tenant_admin') THEN RAISE EXCEPTION 'forbidden: only the clinic admin can ask for a change'; END IF;
  IF NOT EXISTS (SELECT 1 FROM feature_flags WHERE key = p_key) OR p_key LIKE 'adapter.%' OR p_key LIKE 'demo.%' THEN
    RAISE EXCEPTION 'not_found: no such feature';
  END IF;
  IF p_wanted NOT IN ('on', 'off') THEN RAISE EXCEPTION 'refused: ask for the feature to be turned on or off'; END IF;
  IF length(coalesce(p_note, '')) > 300 THEN RAISE EXCEPTION 'refused: please keep the note under 300 characters'; END IF;
  SELECT count(*) INTO n FROM audit_log
   WHERE tenant_id = t AND action = 'feature.change_requested' AND outcome = 'success' AND occurred_at > now() - interval '24 hours';
  IF n >= 5 THEN RAISE EXCEPTION 'refused: your clinic has sent 5 requests today. Please wait for the MedBridge team to reply'; END IF;
  PERFORM adm_audit(t, 'feature.change_requested', 'feature_flag', p_key,
    jsonb_build_object('wanted', p_wanted, 'note', nullif(btrim(coalesce(p_note, '')), '')));
  RETURN jsonb_build_object('ok', true, 'key', p_key, 'wanted', p_wanted);
END $$;

CREATE OR REPLACE FUNCTION adm_feature_requests() RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE t UUID := ctx_tenant(); plat BOOLEAN;
BEGIN
  PERFORM adm_need('flags.manage');
  plat := is_platform_admin() AND t = platform_tenant();
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', a.id, 'requested_at', a.occurred_at, 'tenant_id', a.tenant_id, 'tenant_name', tn.name,
      'key', a.entity_id, 'wanted', a.details->>'wanted', 'note', a.details->>'note',
      'by_me', a.actor_user_id = ctx_user()) ORDER BY a.occurred_at DESC, a.id DESC)
    FROM (SELECT * FROM audit_log
           WHERE action = 'feature.change_requested' AND outcome = 'success' AND (plat OR tenant_id = t)
           ORDER BY occurred_at DESC, id DESC LIMIT 100) a
    JOIN tenants tn ON tn.id = a.tenant_id), '[]'::jsonb);
END $$;

REVOKE ALL ON FUNCTION adm_feature_request(TEXT, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION adm_feature_requests() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION adm_feature_request(TEXT, TEXT, TEXT) TO mb_app, mb_definer;
GRANT EXECUTE ON FUNCTION adm_feature_requests() TO mb_app, mb_definer;

SELECT mb_meta.apply_definer_exemptions();
