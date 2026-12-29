-- MedBridge SaaS | 0069 (P5.V Voice Health Assistant, provisional number: the final number is assigned at merge in
-- merge order, EXECUTION-PLAN 6 and 9; 0064 to 0068 belong to P5.C, P5.4 and P5.S). Functions only, no new table:
-- a voice session is a guidance_sessions row (kind 'voice', source 'voice', written by guidance_record from 0063),
-- and its consented consultation summary for the doctor goes into the P5.2 column summary_enc.
--
-- Rules held here:
-- * the summary is sealed by the API with the field key (fieldcrypt column guidance_sessions.summary_enc, bound to
--   the patient); the database only ever sees ciphertext (the 0063 check: it starts with "f1");
-- * it is saved only with consent: p_consent must be true, and summary_consent_at is set in the same statement (the
--   0063 check refuses a summary without a consent time);
-- * only a voice session (kind 'voice') can hold one, and only whoever may write the person's records may save or
--   delete it (the person, a guardian, a family member with manage_records); whoever may read the person's records
--   may read it (can_read 'reports', which includes a doctor the person has shared records with);
-- * never audio: there is no audio column anywhere; summaries stay until the person deletes them;
-- * every save, read and delete writes an audit row (ids and codes only, never the text).
-- Additive only. Down script: db/down/0069_p5v_voice_summary.down.sql.

SET search_path = mb, public;

CREATE OR REPLACE FUNCTION guidance_voice_summary_set(p_id UUID, p_patient UUID, p_summary BYTEA, p_consent BOOLEAN)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE g guidance_sessions;
BEGIN
  IF ctx_user() IS NULL THEN RAISE EXCEPTION 'forbidden: please sign in'; END IF;
  SELECT * INTO g FROM guidance_sessions x WHERE x.id = p_id AND x.patient_id = p_patient;
  IF g.id IS NULL OR NOT can_write(g.patient_id, 'reports') THEN RAISE EXCEPTION 'not_found: no such result'; END IF;
  IF g.kind <> 'voice' THEN RAISE EXCEPTION 'refused: only a voice session has a consultation summary'; END IF;
  IF p_consent IS DISTINCT FROM true THEN RAISE EXCEPTION 'refused: the summary is saved only with your consent'; END IF;
  IF p_summary IS NULL OR length(p_summary) < 30 OR length(p_summary) > 9000 OR substr(p_summary, 1, 2) <> '\x6631'::bytea THEN
    RAISE EXCEPTION 'refused: the summary must be sealed';
  END IF;
  UPDATE guidance_sessions SET summary_enc = p_summary, summary_consent_at = now() WHERE id = g.id RETURNING * INTO g;
  PERFORM adm_audit(g.tenant_id, 'guidance.voice_summary.save', 'guidance_session', g.id::text, jsonb_build_object('consent', true, 'kind', g.kind), g.patient_id);
  RETURN jsonb_build_object('id', g.id, 'summary', true, 'summary_consent_at', g.summary_consent_at);
END $$;

CREATE OR REPLACE FUNCTION guidance_voice_summary_get(p_id UUID, p_patient UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE g guidance_sessions;
BEGIN
  IF ctx_user() IS NULL THEN RAISE EXCEPTION 'forbidden: please sign in'; END IF;
  SELECT * INTO g FROM guidance_sessions x WHERE x.id = p_id AND x.patient_id = p_patient;
  IF g.id IS NULL OR NOT can_read(g.patient_id, 'reports') OR g.summary_enc IS NULL THEN RAISE EXCEPTION 'not_found: no such summary'; END IF;
  PERFORM adm_audit(g.tenant_id, 'guidance.voice_summary.read', 'guidance_session', g.id::text, jsonb_build_object('kind', g.kind), g.patient_id);
  RETURN jsonb_build_object('id', g.id, 'patient_id', g.patient_id, 'summary_enc', encode(g.summary_enc, 'base64'), 'summary_consent_at', g.summary_consent_at,
    'language', g.language, 'status', g.status, 'specialty', g.specialty, 'urgency', g.urgency, 'created_at', g.created_at);
END $$;

CREATE OR REPLACE FUNCTION guidance_voice_summary_clear(p_id UUID, p_patient UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE g guidance_sessions;
BEGIN
  IF ctx_user() IS NULL THEN RAISE EXCEPTION 'forbidden: please sign in'; END IF;
  SELECT * INTO g FROM guidance_sessions x WHERE x.id = p_id AND x.patient_id = p_patient;
  IF g.id IS NULL OR NOT can_write(g.patient_id, 'reports') THEN RAISE EXCEPTION 'not_found: no such result'; END IF;
  IF g.summary_enc IS NOT NULL THEN
    UPDATE guidance_sessions SET summary_enc = NULL, summary_consent_at = NULL WHERE id = g.id RETURNING * INTO g;
    PERFORM adm_audit(g.tenant_id, 'guidance.voice_summary.delete', 'guidance_session', g.id::text, jsonb_build_object('kind', g.kind), g.patient_id);
  END IF;
  RETURN jsonb_build_object('id', g.id, 'summary', false);
END $$;

REVOKE ALL ON FUNCTION guidance_voice_summary_set(UUID, UUID, BYTEA, BOOLEAN), guidance_voice_summary_get(UUID, UUID), guidance_voice_summary_clear(UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION guidance_voice_summary_set(UUID, UUID, BYTEA, BOOLEAN), guidance_voice_summary_get(UUID, UUID), guidance_voice_summary_clear(UUID, UUID) TO mb_app;

SELECT mb_meta.apply_definer_exemptions();
