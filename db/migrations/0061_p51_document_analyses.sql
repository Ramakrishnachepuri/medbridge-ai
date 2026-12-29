-- MedBridge SaaS | 0061 (P5.1, provisional number: final number assigned at merge in merge order, EXECUTION-PLAN 6
-- and 9; 0057 to 0060 belong to P4 and P5.L): document_analyses, one row per analysis of a stored document.
--
-- What is kept: the analysis's state and the versions that produced it (pipeline, provider, model, prompt,
-- knowledge base, data class), the detected type and its confidence, the page count, the reader engines, how
-- many values could not be read (unclear_count), the urgency tier, who confirmed it and when, and the result
-- (the 14-answer object) sealed by the API with the existing field key (fieldcrypt AES-256-GCM, column
-- document_analyses.result_enc, bound to the patient). No document text or image is stored here; the
-- database never sees the result in clear text.
--
-- Rules held here:
-- * linked to documents (document_id, same patient, same tenant); a deleted document's analyses cannot be read;
-- * who may start, finish and confirm: can_write(patient, 'reports') (the person, a family member with
--   manage_records, a doctor with a live reports grant); who may read: can_read(patient, 'reports');
-- * writes only through the SECURITY DEFINER functions below; the API role gets SELECT under RLS and no write;
-- * one analysis per (document, idempotency key): a retried start returns the same row;
-- * a finished analysis (succeeded, failed, incomplete) never changes again except for its confirmation;
-- * every start, finish, view and confirm writes an audit row (ids and codes only, never content);
-- * credit_journal_id is a plain column until P5.C adds the credits tables (no foreign key yet).
-- Additive only: one table and functions. Down path: ROLLBACK-P51.md.

SET search_path = mb, public;

CREATE TABLE document_analyses (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        UUID NOT NULL REFERENCES tenants(id),
  patient_id       UUID NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  document_id      UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  kind             TEXT NOT NULL CHECK (kind IN ('report', 'prescription', 'medicine')),
  status           TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'incomplete')),
  failure_code     TEXT CHECK (failure_code IS NULL OR failure_code ~ '^[a-z][a-z0-9_]{1,40}$'),
  doc_type         TEXT CHECK (doc_type IS NULL OR doc_type ~ '^[a-z][a-z0-9_]{1,40}$'),
  type_confidence  NUMERIC(4,3) CHECK (type_confidence IS NULL OR type_confidence BETWEEN 0 AND 1),
  page_count       INTEGER CHECK (page_count IS NULL OR page_count BETWEEN 1 AND 200),
  engines          TEXT[] NOT NULL DEFAULT '{}',
  pipeline_version TEXT CHECK (pipeline_version IS NULL OR length(pipeline_version) <= 80),
  provider         TEXT CHECK (provider IS NULL OR length(provider) <= 80),
  model            TEXT CHECK (model IS NULL OR length(model) <= 80),
  prompt_version   TEXT CHECK (prompt_version IS NULL OR length(prompt_version) <= 80),
  kb_version       TEXT CHECK (kb_version IS NULL OR length(kb_version) <= 200),
  data_class       TEXT NOT NULL DEFAULT 'personal' CHECK (data_class IN ('synthetic', 'personal')),
  unclear_count    INTEGER NOT NULL DEFAULT 0 CHECK (unclear_count >= 0),
  urgency          TEXT CHECK (urgency IS NULL OR urgency IN ('routine', 'within_1_2_weeks', 'within_24_hours', 'emergency')),
  result_enc       BYTEA CHECK (result_enc IS NULL OR substr(result_enc, 1, 2) = '\x6631'::bytea),
  idempotency_key  TEXT NOT NULL CHECK (length(idempotency_key) BETWEEN 8 AND 120),
  credit_journal_id UUID,
  started_by       UUID NOT NULL REFERENCES users(id),
  confirmed_by     UUID REFERENCES users(id),
  confirmed_at     TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at      TIMESTAMPTZ,
  UNIQUE (document_id, idempotency_key),
  CHECK ((status IN ('succeeded', 'incomplete')) = (result_enc IS NOT NULL)),
  CHECK (status <> 'failed' OR failure_code IS NOT NULL),
  CHECK (confirmed_at IS NULL OR status IN ('succeeded', 'incomplete'))
);
CREATE INDEX document_analyses_by_document ON document_analyses (document_id, created_at DESC);
CREATE INDEX document_analyses_by_patient ON document_analyses (patient_id, created_at DESC);
ALTER TABLE document_analyses ENABLE ROW LEVEL SECURITY;
ALTER TABLE document_analyses FORCE ROW LEVEL SECURITY;
REVOKE ALL ON document_analyses FROM PUBLIC;
GRANT SELECT ON document_analyses TO mb_app;
CREATE POLICY document_analyses_read ON document_analyses FOR SELECT TO mb_app USING (can_read(patient_id, 'reports'));

-- The document an analysis belongs to, if the caller may write reports for its patient.
CREATE OR REPLACE FUNCTION doc_analysis_document(p_document UUID, p_write BOOLEAN) RETURNS documents LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE d documents;
BEGIN
  IF ctx_user() IS NULL THEN RAISE EXCEPTION 'forbidden: please sign in'; END IF;
  SELECT * INTO d FROM documents x WHERE x.id = p_document AND x.deleted_at IS NULL AND x.patient_id IS NOT NULL;
  IF d.id IS NULL THEN RAISE EXCEPTION 'not_found: no such document'; END IF;
  IF p_write AND NOT can_write(d.patient_id, 'reports') THEN RAISE EXCEPTION 'not_found: no such document'; END IF;
  IF NOT p_write AND NOT can_read(d.patient_id, 'reports') THEN RAISE EXCEPTION 'not_found: no such document'; END IF;
  RETURN d;
END $$;

-- p_id is chosen by the API (the sealed result is bound to the patient; the id names the row).
CREATE OR REPLACE FUNCTION doc_analysis_start(p_id UUID, p_document UUID, p_kind TEXT, p_idem TEXT, p_data_class TEXT DEFAULT 'personal')
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE d documents := doc_analysis_document(p_document, true); a document_analyses;
BEGIN
  IF p_kind NOT IN ('report', 'prescription', 'medicine') THEN RAISE EXCEPTION 'refused: unknown analysis kind'; END IF;
  IF p_idem IS NULL OR length(p_idem) NOT BETWEEN 8 AND 120 THEN RAISE EXCEPTION 'refused: an idempotency key is needed'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('doc_analysis:' || d.id::text || ':' || p_idem, 0));
  SELECT * INTO a FROM document_analyses x WHERE x.document_id = d.id AND x.idempotency_key = p_idem;
  IF a.id IS NULL THEN
    INSERT INTO document_analyses (id, tenant_id, patient_id, document_id, kind, status, idempotency_key, data_class, started_by)
    VALUES (p_id, d.tenant_id, d.patient_id, d.id, p_kind, 'running', p_idem, p_data_class, ctx_user()) RETURNING * INTO a;
    PERFORM adm_audit(d.tenant_id, 'document_analysis.start', 'document_analysis', a.id::text, jsonb_build_object('document_id', d.id, 'kind', p_kind), d.patient_id);
  END IF;
  RETURN jsonb_build_object('id', a.id, 'document_id', a.document_id, 'patient_id', a.patient_id, 'kind', a.kind, 'status', a.status, 'created_at', a.created_at);
END $$;

CREATE OR REPLACE FUNCTION doc_analysis_finish(p_id UUID, p_status TEXT, p_failure TEXT, p_meta JSONB, p_result BYTEA)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE a document_analyses; d documents;
BEGIN
  SELECT * INTO a FROM document_analyses x WHERE x.id = p_id;
  IF a.id IS NULL THEN RAISE EXCEPTION 'not_found: no such analysis'; END IF;
  d := doc_analysis_document(a.document_id, true);
  IF a.status NOT IN ('queued', 'running') THEN RAISE EXCEPTION 'already_finished: this analysis is finished'; END IF;
  IF p_status NOT IN ('succeeded', 'failed', 'incomplete') THEN RAISE EXCEPTION 'refused: unknown status'; END IF;
  UPDATE document_analyses SET
    status = p_status,
    failure_code = CASE WHEN p_status = 'failed' THEN coalesce(p_failure, 'unknown') END,
    doc_type = p_meta->>'doc_type',
    type_confidence = (p_meta->>'type_confidence')::numeric,
    page_count = (p_meta->>'page_count')::int,
    engines = coalesce(ARRAY(SELECT jsonb_array_elements_text(p_meta->'engines')), '{}'),
    pipeline_version = p_meta->>'pipeline_version',
    provider = p_meta->>'provider',
    model = p_meta->>'model',
    prompt_version = p_meta->>'prompt_version',
    kb_version = p_meta->>'kb_version',
    unclear_count = coalesce((p_meta->>'unclear_count')::int, 0),
    urgency = p_meta->>'urgency',
    result_enc = CASE WHEN p_status = 'failed' THEN NULL ELSE p_result END,
    finished_at = now()
  WHERE id = a.id RETURNING * INTO a;
  PERFORM adm_audit(a.tenant_id, 'document_analysis.finish', 'document_analysis', a.id::text,
    jsonb_build_object('status', a.status, 'failure_code', a.failure_code, 'doc_type', a.doc_type, 'unclear_count', a.unclear_count), a.patient_id);
  RETURN jsonb_build_object('id', a.id, 'status', a.status, 'failure_code', a.failure_code);
END $$;

CREATE OR REPLACE FUNCTION doc_analysis_row(a document_analyses, p_body BOOLEAN) RETURNS JSONB LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object('id', a.id, 'document_id', a.document_id, 'patient_id', a.patient_id, 'kind', a.kind, 'status', a.status,
    'failure_code', a.failure_code, 'doc_type', a.doc_type, 'type_confidence', a.type_confidence, 'page_count', a.page_count,
    'engines', to_jsonb(a.engines), 'pipeline_version', a.pipeline_version, 'provider', a.provider, 'model', a.model,
    'prompt_version', a.prompt_version, 'kb_version', a.kb_version, 'data_class', a.data_class, 'unclear_count', a.unclear_count,
    'urgency', a.urgency, 'confirmed_by', a.confirmed_by, 'confirmed_at', a.confirmed_at, 'created_at', a.created_at,
    'finished_at', a.finished_at) || CASE WHEN p_body AND a.result_enc IS NOT NULL THEN jsonb_build_object('result', encode(a.result_enc, 'base64')) ELSE '{}'::jsonb END $$;

CREATE OR REPLACE FUNCTION doc_analysis_get(p_id UUID) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE a document_analyses; d documents;
BEGIN
  SELECT * INTO a FROM document_analyses x WHERE x.id = p_id;
  IF a.id IS NULL THEN RAISE EXCEPTION 'not_found: no such analysis'; END IF;
  d := doc_analysis_document(a.document_id, false);
  PERFORM adm_audit(a.tenant_id, 'document_analysis.view', 'document_analysis', a.id::text, jsonb_build_object('document_id', a.document_id), a.patient_id);
  RETURN doc_analysis_row(a, true);
END $$;

CREATE OR REPLACE FUNCTION doc_analyses_for_document(p_document UUID) RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE d documents := doc_analysis_document(p_document, false);
BEGIN
  RETURN coalesce((SELECT jsonb_agg(doc_analysis_row(x, false) ORDER BY x.created_at DESC) FROM document_analyses x WHERE x.document_id = d.id), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION doc_analysis_confirm(p_id UUID) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE a document_analyses; d documents;
BEGIN
  SELECT * INTO a FROM document_analyses x WHERE x.id = p_id;
  IF a.id IS NULL THEN RAISE EXCEPTION 'not_found: no such analysis'; END IF;
  d := doc_analysis_document(a.document_id, true);
  IF a.status NOT IN ('succeeded', 'incomplete') THEN RAISE EXCEPTION 'refused: only a finished analysis can be confirmed'; END IF;
  IF a.confirmed_at IS NULL THEN
    UPDATE document_analyses SET confirmed_by = ctx_user(), confirmed_at = now() WHERE id = a.id RETURNING * INTO a;
    PERFORM adm_audit(a.tenant_id, 'document_analysis.confirm', 'document_analysis', a.id::text, '{}'::jsonb, a.patient_id);
  END IF;
  RETURN jsonb_build_object('id', a.id, 'confirmed_by', a.confirmed_by, 'confirmed_at', a.confirmed_at);
END $$;

REVOKE ALL ON FUNCTION doc_analysis_document(UUID, BOOLEAN), doc_analysis_start(UUID, UUID, TEXT, TEXT, TEXT),
  doc_analysis_finish(UUID, TEXT, TEXT, JSONB, BYTEA), doc_analysis_row(document_analyses, BOOLEAN), doc_analysis_get(UUID),
  doc_analyses_for_document(UUID), doc_analysis_confirm(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION doc_analysis_start(UUID, UUID, TEXT, TEXT, TEXT), doc_analysis_finish(UUID, TEXT, TEXT, JSONB, BYTEA),
  doc_analysis_get(UUID), doc_analyses_for_document(UUID), doc_analysis_confirm(UUID) TO mb_app;
GRANT EXECUTE ON FUNCTION doc_analysis_row(document_analyses, BOOLEAN) TO mb_definer;  -- called inside the definer functions

SELECT mb_meta.apply_definer_exemptions();
