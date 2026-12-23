-- MedBridge SaaS | 0055 (M13): supporting documents for doctor and clinic applications
-- (flag SAAS_FLAG_PROFESSIONAL_ONBOARDING, off by default; backend/medbridge/saas/onboarding_docs.py).
--
-- An applicant adds up to 5 files per application kind (PDF, JPEG or PNG, at most 2 MB each; the API checks the
-- file's own first bytes, not only its name or declared type). The database only ever holds ciphertext: the API
-- seals each file with the existing field key (fieldcrypt, AES-256-GCM, column onboarding_documents.body_enc,
-- bound to the owner and the document id), so a file copied onto another row or another person no longer opens.
--
-- Rules held here:
-- * the applicant reaches only their own files, through the definer functions below keyed on ctx_user();
-- * a file can be added or removed only while that kind has no pending application; submitting links every file
--   of that kind to the application (onboarding_submit, replaced below) and they are then fixed;
-- * a platform admin with the authenticator (aal2) can list and open the files of an application; every opening
--   is audited (document id only, never a file name or content);
-- * the API role has no grant on the table, FORCE RLS, no policy for mb_app or mb_auth;
-- * nothing here gives a membership, a doctor row or a role.
-- Additive only: one table, functions; onboarding_submit keeps its signature and behaviour and also links files.

SET search_path = mb, public;

CREATE TABLE onboarding_documents (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID NOT NULL REFERENCES users(id),
  kind            TEXT NOT NULL CHECK (kind IN ('doctor', 'clinic')),
  tenant_id       UUID NOT NULL DEFAULT platform_tenant() REFERENCES tenants(id),
  application_id  UUID REFERENCES onboarding_applications(id),
  label           TEXT NOT NULL CHECK (label IN ('registration_certificate', 'degree_certificate', 'identity_proof', 'clinic_licence', 'other')),
  content_type    TEXT NOT NULL CHECK (content_type IN ('application/pdf', 'image/jpeg', 'image/png')),
  bytes           INTEGER NOT NULL CHECK (bytes > 0 AND bytes <= 2097152),
  sha256          BYTEA NOT NULL CHECK (length(sha256) = 32),
  body_enc        BYTEA NOT NULL CHECK (substr(body_enc, 1, 2) = '\x6631'::bytea),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX onboarding_documents_by_user ON onboarding_documents (user_id, kind);
CREATE INDEX onboarding_documents_by_application ON onboarding_documents (application_id) WHERE application_id IS NOT NULL;
ALTER TABLE onboarding_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE onboarding_documents FORCE ROW LEVEL SECURITY;
REVOKE ALL ON onboarding_documents FROM PUBLIC;

CREATE OR REPLACE FUNCTION onboarding_doc_me() RETURNS users LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE me users;
BEGIN
  SELECT * INTO me FROM users WHERE id = ctx_user() AND status = 'active';
  IF me.id IS NULL THEN RAISE EXCEPTION 'forbidden: please sign in'; END IF;
  RETURN me;
END $$;

CREATE OR REPLACE FUNCTION onboarding_docs_mine(p_kind TEXT) RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE me users := onboarding_doc_me();
BEGIN
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'label', d.label, 'content_type', d.content_type,
      'bytes', d.bytes, 'created_at', d.created_at, 'sent', d.application_id IS NOT NULL) ORDER BY d.created_at)
    FROM onboarding_documents d WHERE d.user_id = me.id AND d.kind = p_kind), '[]'::jsonb);
END $$;

-- p_id is chosen by the API (the sealed body is bound to it).
CREATE OR REPLACE FUNCTION onboarding_doc_add(p_id UUID, p_kind TEXT, p_label TEXT, p_type TEXT, p_bytes INTEGER, p_sha BYTEA, p_body BYTEA)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE me users := onboarding_doc_me();
BEGIN
  IF p_kind NOT IN ('doctor', 'clinic') THEN RAISE EXCEPTION 'refused: unknown application kind'; END IF;
  IF EXISTS (SELECT 1 FROM onboarding_applications o WHERE o.kind = p_kind AND o.email = me.email AND o.status = 'pending') THEN
    RAISE EXCEPTION 'already_submitted: your application is with our team; files cannot be added now';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('onboarding_docs:' || me.id::text || ':' || p_kind, 0));
  IF (SELECT count(*) FROM onboarding_documents d WHERE d.user_id = me.id AND d.kind = p_kind AND d.application_id IS NULL) >= 5 THEN
    RAISE EXCEPTION 'too_many: you can add up to 5 files; please remove one first';
  END IF;
  INSERT INTO onboarding_documents (id, user_id, kind, label, content_type, bytes, sha256, body_enc)
  VALUES (p_id, me.id, p_kind, p_label, p_type, p_bytes, p_sha, p_body);
  PERFORM adm_audit(platform_tenant(), 'onboarding.document_add', 'onboarding_document', p_id::text, jsonb_build_object('kind', p_kind));
  RETURN jsonb_build_object('id', p_id, 'label', p_label, 'content_type', p_type, 'bytes', p_bytes, 'sent', false);
END $$;

CREATE OR REPLACE FUNCTION onboarding_doc_remove(p_id UUID) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE me users := onboarding_doc_me(); d onboarding_documents;
BEGIN
  SELECT * INTO d FROM onboarding_documents x WHERE x.id = p_id AND x.user_id = me.id;
  IF d.id IS NULL THEN RAISE EXCEPTION 'not_found: no such file'; END IF;
  IF d.application_id IS NOT NULL THEN RAISE EXCEPTION 'already_submitted: this file was sent with your application'; END IF;
  DELETE FROM onboarding_documents WHERE id = d.id;
  PERFORM adm_audit(platform_tenant(), 'onboarding.document_remove', 'onboarding_document', p_id::text, jsonb_build_object('kind', d.kind));
  RETURN jsonb_build_object('ok', true);
END $$;

-- The applicant's own file (sealed body; the API opens it).
CREATE OR REPLACE FUNCTION onboarding_doc_body_mine(p_id UUID) RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE me users := onboarding_doc_me(); d onboarding_documents;
BEGIN
  SELECT * INTO d FROM onboarding_documents x WHERE x.id = p_id AND x.user_id = me.id;
  IF d.id IS NULL THEN RAISE EXCEPTION 'not_found: no such file'; END IF;
  RETURN jsonb_build_object('id', d.id, 'owner', d.user_id, 'content_type', d.content_type, 'sha256', encode(d.sha256, 'hex'), 'body', encode(d.body_enc, 'base64'));
END $$;

-- Platform admin (aal2): the files of one application, then one file's sealed body (audited).
CREATE OR REPLACE FUNCTION onboarding_docs_admin(p_application UUID) RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  PERFORM adm_platform();
  IF ctx_aal() <> 'aal2' THEN RAISE EXCEPTION 'forbidden: two-step sign-in first'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'label', d.label, 'content_type', d.content_type,
      'bytes', d.bytes, 'created_at', d.created_at) ORDER BY d.created_at)
    FROM onboarding_documents d WHERE d.application_id = p_application), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION onboarding_doc_body_admin(p_application UUID, p_id UUID) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE d onboarding_documents;
BEGIN
  PERFORM adm_platform();
  IF ctx_aal() <> 'aal2' THEN RAISE EXCEPTION 'forbidden: two-step sign-in first'; END IF;
  SELECT * INTO d FROM onboarding_documents x WHERE x.id = p_id AND x.application_id = p_application;
  IF d.id IS NULL THEN RAISE EXCEPTION 'not_found: no such file'; END IF;
  PERFORM adm_audit(platform_tenant(), 'onboarding.document_view', 'onboarding_document', p_id::text, jsonb_build_object('kind', d.kind));
  RETURN jsonb_build_object('id', d.id, 'owner', d.user_id, 'content_type', d.content_type, 'sha256', encode(d.sha256, 'hex'), 'body', encode(d.body_enc, 'base64'));
END $$;

-- 0054 onboarding_submit, unchanged, plus: the files of that kind are linked to the application and fixed.
-- Functions replaced here (later migrations that replace the same ones must keep these lines):
--   onboarding_submit (0054). 0054's apply_definer_exemptions() made mb_definer its owner, so it is replaced as
--   mb_definer (as 0018 and 0051 do); a non-superuser owner (Render, Neon) is not its owner.
SET LOCAL ROLE mb_definer;
CREATE OR REPLACE FUNCTION onboarding_submit(p_kind TEXT, p_details JSONB) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE me users; aid UUID := gen_random_uuid();
BEGIN
  SELECT * INTO me FROM users WHERE id = ctx_user() AND status = 'active';
  IF me.id IS NULL THEN RAISE EXCEPTION 'forbidden: please sign in'; END IF;
  IF p_kind NOT IN ('doctor', 'clinic') THEN RAISE EXCEPTION 'refused: unknown application kind'; END IF;
  IF NOT EXISTS (SELECT 1 FROM onboarding_drafts d WHERE d.user_id = me.id AND d.kind = p_kind) THEN
    RAISE EXCEPTION 'not_found: save your details first';
  END IF;
  IF EXISTS (SELECT 1 FROM onboarding_applications o WHERE o.kind = p_kind AND o.email = me.email AND o.status = 'pending') THEN
    RAISE EXCEPTION 'already_submitted: your application is already with our team';
  END IF;
  INSERT INTO onboarding_applications (id, kind, email, details, user_id) VALUES (aid, p_kind, me.email, p_details, me.id);
  DELETE FROM onboarding_drafts WHERE user_id = me.id AND kind = p_kind;
  UPDATE onboarding_documents SET application_id = aid WHERE user_id = me.id AND kind = p_kind AND application_id IS NULL;
  PERFORM adm_audit(platform_tenant(), 'onboarding.submit', 'onboarding_application', aid::text, jsonb_build_object('kind', p_kind));
  RETURN jsonb_build_object('id', aid, 'kind', p_kind, 'status', 'pending');
END $$;
RESET ROLE;

REVOKE ALL ON FUNCTION onboarding_doc_me(), onboarding_docs_mine(TEXT),
  onboarding_doc_add(UUID, TEXT, TEXT, TEXT, INTEGER, BYTEA, BYTEA), onboarding_doc_remove(UUID), onboarding_doc_body_mine(UUID),
  onboarding_docs_admin(UUID), onboarding_doc_body_admin(UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION onboarding_docs_mine(TEXT),
  onboarding_doc_add(UUID, TEXT, TEXT, TEXT, INTEGER, BYTEA, BYTEA), onboarding_doc_remove(UUID), onboarding_doc_body_mine(UUID),
  onboarding_docs_admin(UUID), onboarding_doc_body_admin(UUID, UUID) TO mb_app;

SELECT mb_meta.apply_definer_exemptions();
