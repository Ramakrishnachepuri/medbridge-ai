-- MedBridge SaaS | 0063 (P5.2, provisional number: final number assigned at merge in merge order, EXECUTION-PLAN 6
-- and 9; 0057 to 0062 belong to P4, P5.L, P5.1 (0061) and MD): guidance_sessions, one row per Which Doctor result
-- shown (and, later, per symptom or voice session: EXECUTION-PLAN 8, one table for Which Doctor, symptoms and voice).
--
-- What is kept: codes only. The kind and source, the language, the result's status, the specialty and alternative
-- codes, General Physician first or not, the urgency and the rule floor, the red-flag and rule ids, the knowledge
-- base version, input flags (for example instructions_ignored), the linked analysis, the data class and the outcome.
-- The person's own words are never stored: no free-text column is written by P5.2, and the arrays accept codes only
-- (lower case letters, digits and underscores). summary_enc is for P5.V's consented voice summary (sealed by the API
-- with the field key, bound to the patient, never audio); P5.2 has no function that writes it, and it cannot be set
-- without a consent time.
--
-- Rules held here:
-- * forced RLS; the API role reads under can_read(patient, 'reports') and never writes directly;
-- * writes only through guidance_record (SECURITY DEFINER): the caller must be able to write the person's records
--   (the person, a guardian, a family member with manage_records); a linked analysis must be the same person's;
-- * one row per (patient, idempotency key): a retried request returns the same row;
-- * at most 60 results an hour per account (rate limit, answered "rate_limited");
-- * every record writes an audit row (ids and codes only).
-- Additive only: one table and two functions. Down script: db/down/0063_p52_guidance_sessions.down.sql.

SET search_path = mb, public;

CREATE TABLE guidance_sessions (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          UUID NOT NULL REFERENCES tenants(id),
  patient_id         UUID NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  kind               TEXT NOT NULL CHECK (kind IN ('which_doctor', 'symptoms', 'report', 'voice')),
  source             TEXT NOT NULL CHECK (source IN ('text', 'voice', 'report', 'checklist')),
  language           TEXT NOT NULL CHECK (language IN ('en', 'te', 'hi')),
  status             TEXT NOT NULL CHECK (status IN ('emergency', 'recommendation')),
  specialty          TEXT NOT NULL CHECK (specialty ~ '^[a-z][a-z_]{1,40}$'),
  alternative        TEXT CHECK (alternative IS NULL OR alternative ~ '^[a-z][a-z_]{1,40}$'),
  gp_first           BOOLEAN NOT NULL DEFAULT false,
  urgency            TEXT NOT NULL CHECK (urgency IN ('routine', 'within_1_2_weeks', 'within_24_hours', 'emergency')),
  urgency_floor      TEXT CHECK (urgency_floor IS NULL OR urgency_floor IN ('routine', 'within_1_2_weeks', 'within_24_hours', 'emergency')),
  red_flags          TEXT[] NOT NULL DEFAULT '{}' CHECK (cardinality(red_flags) <= 40 AND array_to_string(red_flags, ',') ~ '^[a-z0-9_,]*$'),
  rule_ids           TEXT[] NOT NULL DEFAULT '{}' CHECK (cardinality(rule_ids) <= 80 AND array_to_string(rule_ids, ',') ~ '^[a-z0-9_,]*$'),
  input_flags        TEXT[] NOT NULL DEFAULT '{}' CHECK (cardinality(input_flags) <= 10 AND array_to_string(input_flags, ',') ~ '^[a-z0-9_,]*$'),
  kb_version         TEXT NOT NULL CHECK (kb_version ~ '^[a-z0-9_.+-]{1,120}$'),
  analysis_id        UUID REFERENCES document_analyses(id) ON DELETE SET NULL,
  data_class         TEXT NOT NULL DEFAULT 'personal' CHECK (data_class IN ('synthetic', 'personal')),
  summary_enc        BYTEA CHECK (summary_enc IS NULL OR substr(summary_enc, 1, 2) = '\x6631'::bytea),
  summary_consent_at TIMESTAMPTZ,
  outcome            TEXT NOT NULL DEFAULT 'shown' CHECK (outcome IN ('shown', 'booked', 'dismissed')),
  idempotency_key    TEXT NOT NULL CHECK (length(idempotency_key) BETWEEN 8 AND 120),
  created_by         UUID NOT NULL REFERENCES users(id),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (patient_id, idempotency_key),
  CHECK (summary_enc IS NULL OR summary_consent_at IS NOT NULL)
);
CREATE INDEX guidance_sessions_by_patient ON guidance_sessions (patient_id, created_at DESC);
CREATE INDEX guidance_sessions_by_creator ON guidance_sessions (created_by, created_at DESC);
ALTER TABLE guidance_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE guidance_sessions FORCE ROW LEVEL SECURITY;
REVOKE ALL ON guidance_sessions FROM PUBLIC;
GRANT SELECT ON guidance_sessions TO mb_app;
CREATE POLICY guidance_sessions_read ON guidance_sessions FOR SELECT TO mb_app USING (can_read(patient_id, 'reports'));

-- p_id is chosen by the API. p_meta carries codes only: status, specialty, alternative, gp_first, urgency,
-- urgency_floor, red_flags, rule_ids, input_flags, kb_version.
CREATE OR REPLACE FUNCTION guidance_record(p_id UUID, p_patient UUID, p_kind TEXT, p_source TEXT, p_lang TEXT, p_meta JSONB, p_idem TEXT,
  p_data_class TEXT DEFAULT 'personal', p_analysis UUID DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE pt patients; g guidance_sessions; n INTEGER;
BEGIN
  IF ctx_user() IS NULL THEN RAISE EXCEPTION 'forbidden: please sign in'; END IF;
  SELECT * INTO pt FROM patients x WHERE x.id = p_patient;
  IF pt.id IS NULL OR NOT can_write(pt.id, 'reports') THEN RAISE EXCEPTION 'not_found: no such person'; END IF;
  IF p_idem IS NULL OR length(p_idem) NOT BETWEEN 8 AND 120 THEN RAISE EXCEPTION 'refused: an idempotency key is needed'; END IF;
  IF p_analysis IS NOT NULL AND NOT EXISTS (SELECT 1 FROM document_analyses a WHERE a.id = p_analysis AND a.patient_id = pt.id) THEN
    RAISE EXCEPTION 'not_found: no such analysis';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('guidance:' || pt.id::text || ':' || p_idem, 0));
  SELECT * INTO g FROM guidance_sessions x WHERE x.patient_id = pt.id AND x.idempotency_key = p_idem;
  IF g.id IS NULL THEN
    SELECT count(*) INTO n FROM guidance_sessions x WHERE x.created_by = ctx_user() AND x.created_at > now() - interval '1 hour';
    IF n >= 60 THEN RAISE EXCEPTION 'rate_limited: too many requests, please try again later'; END IF;
    INSERT INTO guidance_sessions (id, tenant_id, patient_id, kind, source, language, status, specialty, alternative, gp_first, urgency, urgency_floor,
      red_flags, rule_ids, input_flags, kb_version, analysis_id, data_class, idempotency_key, created_by)
    VALUES (p_id, pt.tenant_id, pt.id, p_kind, p_source, p_lang, p_meta->>'status', p_meta->>'specialty', p_meta->>'alternative',
      coalesce((p_meta->>'gp_first')::boolean, false), p_meta->>'urgency', p_meta->>'urgency_floor',
      coalesce(ARRAY(SELECT jsonb_array_elements_text(p_meta->'red_flags')), '{}'),
      coalesce(ARRAY(SELECT jsonb_array_elements_text(p_meta->'rule_ids')), '{}'),
      coalesce(ARRAY(SELECT jsonb_array_elements_text(p_meta->'input_flags')), '{}'),
      p_meta->>'kb_version', p_analysis, p_data_class, p_idem, ctx_user())
    RETURNING * INTO g;
    PERFORM adm_audit(pt.tenant_id, 'guidance.record', 'guidance_session', g.id::text,
      jsonb_build_object('kind', g.kind, 'source', g.source, 'status', g.status, 'specialty', g.specialty, 'urgency', g.urgency, 'red_flags', to_jsonb(g.red_flags)), pt.id);
  END IF;
  RETURN jsonb_build_object('id', g.id, 'patient_id', g.patient_id, 'kind', g.kind, 'status', g.status, 'specialty', g.specialty, 'urgency', g.urgency, 'created_at', g.created_at);
END $$;

-- The person's recent results (codes only), newest first, for whoever may read their records.
CREATE OR REPLACE FUNCTION guidance_recent(p_patient UUID, p_limit INTEGER DEFAULT 20) RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  IF ctx_user() IS NULL THEN RAISE EXCEPTION 'forbidden: please sign in'; END IF;
  IF NOT can_read(p_patient, 'reports') THEN RAISE EXCEPTION 'not_found: no such person'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'kind', x.kind, 'source', x.source, 'language', x.language, 'status', x.status,
      'specialty', x.specialty, 'alternative', x.alternative, 'gp_first', x.gp_first, 'urgency', x.urgency, 'urgency_floor', x.urgency_floor,
      'red_flags', to_jsonb(x.red_flags), 'rule_ids', to_jsonb(x.rule_ids), 'kb_version', x.kb_version, 'analysis_id', x.analysis_id,
      'outcome', x.outcome, 'created_at', x.created_at) ORDER BY x.created_at DESC)
    FROM (SELECT * FROM guidance_sessions y WHERE y.patient_id = p_patient ORDER BY y.created_at DESC LIMIT greatest(1, least(coalesce(p_limit, 20), 100))) x), '[]'::jsonb);
END $$;

-- The person's answer to a result: booked (a visit was booked from it) or dismissed (closed without booking). Codes
-- only; booked is final. Whoever may write the person's records (the same wall as guidance_record).
CREATE OR REPLACE FUNCTION guidance_outcome(p_id UUID, p_patient UUID, p_outcome TEXT) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE g guidance_sessions;
BEGIN
  IF ctx_user() IS NULL THEN RAISE EXCEPTION 'forbidden: please sign in'; END IF;
  IF p_outcome IS NULL OR p_outcome NOT IN ('booked', 'dismissed') THEN RAISE EXCEPTION 'refused: unknown outcome'; END IF;
  SELECT * INTO g FROM guidance_sessions x WHERE x.id = p_id AND x.patient_id = p_patient;
  IF g.id IS NULL OR NOT can_write(g.patient_id, 'reports') THEN RAISE EXCEPTION 'not_found: no such result'; END IF;
  IF g.outcome <> 'booked' AND g.outcome <> p_outcome THEN
    UPDATE guidance_sessions SET outcome = p_outcome WHERE id = g.id RETURNING * INTO g;
    PERFORM adm_audit(g.tenant_id, 'guidance.outcome', 'guidance_session', g.id::text, jsonb_build_object('outcome', g.outcome), g.patient_id);
  END IF;
  RETURN jsonb_build_object('id', g.id, 'outcome', g.outcome);
END $$;

REVOKE ALL ON FUNCTION guidance_record(UUID, UUID, TEXT, TEXT, TEXT, JSONB, TEXT, TEXT, UUID), guidance_recent(UUID, INTEGER), guidance_outcome(UUID, UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION guidance_record(UUID, UUID, TEXT, TEXT, TEXT, JSONB, TEXT, TEXT, UUID), guidance_recent(UUID, INTEGER), guidance_outcome(UUID, UUID, TEXT) TO mb_app;

SELECT mb_meta.apply_definer_exemptions();
