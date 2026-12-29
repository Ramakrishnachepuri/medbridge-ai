-- MedBridge SaaS | 0060 (P5.L, number provisional until merge): My Health Records library.
-- Owner approval 2026-12-28 19:37 CST (F0 and P5, D21 and D22 as recommended); frozen baseline v1.0 rows 2.1 to
-- 2.16, 1.3 to 1.5, 3.8, 10.2, 10.6, 10.16, 10.21, 11.2, 11.6, 11.9. Synthetic data only outside production.
--
-- Two new tables (the only two P5.L adds):
-- * record_folders: the eight default folders of a person (created on first use) and the person's own folders;
--   a custom folder name is sealed by the API (fieldcrypt, bound to the patient), never stored in clear.
-- * document_blobs: the encrypted original of each file, written only through the F0 BlobStore adapter
--   postgres_sealed (envelope encryption: a fresh AES-256-GCM data key per file, wrapped by the KeyManager;
--   the database sees ciphertext only). Caps are configurable in the API (SAAS_BLOB_MAX_FILE_MB 5,
--   SAAS_BLOB_MAX_PERSON_MB 25, SAAS_BLOB_PLATFORM_CAP_MB 400, SAAS_BLOB_ALERT_MB 300) and checked here under a
--   transaction advisory lock, so two uploads can never pass a cap together. 25 MB is the hard ceiling per file.
--
-- Existing tables gain columns (no data change): documents (library metadata, sealed title, hospital and doctor,
-- folder, scan result, retention bin), access_grants (a documents scope with the exact document ids shared).
-- consent_purpose gains 'records_sharing' (an enum value cannot be removed; the down path leaves it unused).
--
-- Rules held here (every function is SECURITY DEFINER and checks who the caller is to the person):
-- * the person (owner or guardian) does everything; a family member with view_reports sees the library and opens
--   files, with manage_records also adds, edits, moves and bins files and folders (existing scopes reused);
-- * only the owner shares with a doctor (consent 'records_sharing', an access grant with scope 'documents',
--   the listed document ids, at most 30 days, revocable with the existing pt_grant_revoke) and only the owner
--   deletes a file for good;
-- * a doctor opens a shared file only while the grant is live, in the grant's clinic, as a doctor there;
-- * deleting moves a file to the bin for 30 days (restore possible); then rec_purge_due (mb_job) or the owner
--   removes the encrypted original and the sealed metadata; a legal hold or a retention date blocks removal;
-- * every list, view, download, upload, change, share, delete, restore and purge writes an audit row with ids,
--   counts and codes only (never a title, file name, hospital, doctor name or content);
-- * the API role has no grant on the two new tables (FORCE RLS, no policy for mb_app); only these functions;
-- * credits play no part anywhere in the library (D24: records are never blocked by credits).
SET search_path = mb, public;

-- ---------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------
CREATE TABLE record_folders (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID NOT NULL DEFAULT platform_tenant() REFERENCES tenants(id),
  patient_id  UUID NOT NULL REFERENCES patients(id),
  kind        TEXT NOT NULL CHECK (kind IN ('system', 'custom')),
  system_key  TEXT CHECK (system_key IN ('medical_reports', 'handwritten_prescriptions', 'printed_prescriptions', 'medicine_photos',
                                         'discharge_summaries', 'consultation_notes', 'referral_letters', 'other')),
  name_enc    BYTEA,
  sort        INTEGER NOT NULL DEFAULT 100 CHECK (sort BETWEEN 0 AND 10000),
  created_by  UUID REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((kind = 'system') = (system_key IS NOT NULL)),
  CHECK (kind = 'system' OR name_enc IS NOT NULL),
  UNIQUE (patient_id, system_key)
);
CREATE INDEX record_folders_by_patient ON record_folders (patient_id, sort);
CREATE TRIGGER record_folders_touch BEFORE UPDATE ON record_folders FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

-- tenant_id: the encrypted originals belong to the platform tenant, like the library documents that point to them
-- (documents.tenant_id = platform_tenant()); every tenant table carries tenant_id (test_schema_rls).
CREATE TABLE document_blobs (
  id           UUID PRIMARY KEY,
  tenant_id    UUID NOT NULL DEFAULT platform_tenant() REFERENCES tenants(id),
  owner_id     UUID NOT NULL REFERENCES patients(id),
  size_bytes   INTEGER NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 26214400),
  sha256       BYTEA NOT NULL CHECK (octet_length(sha256) = 32),
  content_type TEXT NOT NULL CHECK (content_type IN ('application/pdf', 'image/jpeg', 'image/png')),
  key_ref      TEXT NOT NULL CHECK (key_ref ~ '^[a-z_]{1,20}:[a-z_]{1,20}:v[0-9]{1,3}$'),
  wrapped_key  BYTEA NOT NULL CHECK (substr(wrapped_key, 1, 2) = '\x6b31'::bytea),
  body_enc     BYTEA NOT NULL CHECK (substr(body_enc, 1, 2) = '\x6231'::bytea),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX document_blobs_by_owner ON document_blobs (owner_id);

ALTER TABLE record_folders ENABLE ROW LEVEL SECURITY;
ALTER TABLE record_folders FORCE ROW LEVEL SECURITY;
ALTER TABLE document_blobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE document_blobs FORCE ROW LEVEL SECURITY;
REVOKE ALL ON record_folders, document_blobs FROM PUBLIC;
-- retention job: removes the encrypted original of a file whose bin time has passed (rec_purge_due)
GRANT SELECT, DELETE ON document_blobs TO mb_job;
CREATE POLICY job_blobs ON document_blobs FOR ALL TO mb_job USING (true) WITH CHECK (true);

-- ---------------------------------------------------------------------
-- 2. Columns on existing tables
-- ---------------------------------------------------------------------
ALTER TABLE documents
  ADD COLUMN storage_backend    TEXT CHECK (storage_backend IN ('postgres_sealed', 's3', 'r2', 'neon_object', 'azure_blob')),
  ADD COLUMN mime               TEXT CHECK (mime IN ('application/pdf', 'image/jpeg', 'image/png')),
  ADD COLUMN page_count         INTEGER CHECK (page_count BETWEEN 1 AND 500),
  ADD COLUMN title_enc          BYTEA,
  ADD COLUMN doc_date           DATE CHECK (doc_date BETWEEN DATE '1900-01-01' AND DATE '2200-01-01'),
  ADD COLUMN hospital_enc       BYTEA,
  ADD COLUMN doctor_enc         BYTEA,
  ADD COLUMN folder_id          UUID REFERENCES record_folders(id),
  ADD COLUMN source_kind        TEXT CHECK (source_kind IN ('written_report', 'raw_image', 'prescription_handwritten', 'prescription_printed',
                                                            'prescription_digital', 'medicine_photo', 'discharge_summary', 'consultation_note',
                                                            'referral_letter', 'other')),
  ADD COLUMN category_suggested TEXT CHECK (category_suggested IN ('medical_reports', 'handwritten_prescriptions', 'printed_prescriptions', 'medicine_photos',
                                                                   'discharge_summaries', 'consultation_notes', 'referral_letters', 'other')),
  ADD COLUMN scan_status        TEXT CHECK (scan_status IN ('clean', 'quarantine')),
  ADD COLUMN scan_reason        TEXT CHECK (scan_reason ~ '^[a-z0-9_]{1,40}$'),
  ADD COLUMN scan_engine        TEXT CHECK (scan_engine ~ '^[a-z0-9_]{1,20}$'),
  ADD COLUMN uploaded_via       TEXT CHECK (uploaded_via IN ('web', 'android', 'ios', 'tablet', 'api')),
  ADD COLUMN purge_after        TIMESTAMPTZ,
  ADD COLUMN purged_at          TIMESTAMPTZ,
  ADD COLUMN updated_at         TIMESTAMPTZ;
ALTER TABLE documents ADD CONSTRAINT documents_library_shape CHECK (
  storage_backend IS NULL OR (mime IS NOT NULL AND scan_status IS NOT NULL AND source_kind IS NOT NULL AND patient_id IS NOT NULL));
CREATE INDEX documents_library_idx ON documents (patient_id, folder_id, doc_date DESC) WHERE storage_backend IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX documents_library_sha_idx ON documents (patient_id, sha256) WHERE storage_backend IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX documents_purge_due_idx ON documents (purge_after) WHERE storage_backend IS NOT NULL AND purged_at IS NULL AND purge_after IS NOT NULL;

ALTER TABLE access_grants DROP CONSTRAINT access_grants_scopes_check;
ALTER TABLE access_grants ADD CONSTRAINT access_grants_scopes_check
  CHECK (scopes <@ ARRAY['demographics','reports','medicines','notes','prescriptions','appointments','documents']::text[]);
ALTER TABLE access_grants ADD COLUMN document_ids UUID[];
ALTER TABLE access_grants ADD CONSTRAINT access_grants_documents_shape CHECK (
  (document_ids IS NULL AND NOT ('documents' = ANY (scopes)))
  OR (document_ids IS NOT NULL AND 'documents' = ANY (scopes) AND cardinality(document_ids) BETWEEN 1 AND 50));
CREATE INDEX grants_documents_idx ON access_grants USING gin (document_ids) WHERE document_ids IS NOT NULL;

ALTER TYPE consent_purpose ADD VALUE IF NOT EXISTS 'records_sharing';

-- ---------------------------------------------------------------------
-- 3. Who may do what
-- ---------------------------------------------------------------------
-- view: the person (owner or guardian) or a family member with view_reports. manage: owner or manage_records.
-- owner: only the person (share with a doctor, delete for good).
CREATE OR REPLACE FUNCTION rec_can(p UUID, what TEXT) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT ctx_user() IS NOT NULL AND (is_owner(p)
    OR (what = 'view' AND family_scope(p, 'view_reports'))
    OR (what = 'manage' AND family_scope(p, 'manage_records'))
    OR (what = 'folders' AND (family_scope(p, 'view_reports') OR family_scope(p, 'manage_records')))) $$;

CREATE OR REPLACE FUNCTION rec_need(p UUID, what TEXT) RETURNS TEXT LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE r TEXT;
BEGIN
  IF ctx_user() IS NULL THEN RAISE EXCEPTION 'forbidden: please sign in'; END IF;
  r := pt_rel(p);
  IF r IS NULL THEN RAISE EXCEPTION 'not_found: no such person for you'; END IF;
  IF NOT rec_can(p, what) THEN
    RAISE EXCEPTION 'forbidden: %', CASE what WHEN 'owner' THEN 'only the person can do this' ELSE 'these records have not been shared with you' END;
  END IF;
  RETURN r;
END $$;

-- The live documents grant of the caller (a doctor in the grant's clinic) that covers this document, or NULL.
CREATE OR REPLACE FUNCTION rec_doc_grant(d UUID) RETURNS UUID LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT g.id FROM access_grants g JOIN documents x ON x.id = d AND x.patient_id = g.patient_id
   WHERE ctx_user() IS NOT NULL AND g.grantee_user_id = ctx_user() AND g.tenant_id = ctx_tenant()
     AND g.status = 'active' AND now() >= g.valid_from AND now() < g.valid_until AND consent_live(g.consent_id)
     AND 'documents' = ANY (g.scopes) AND d = ANY (g.document_ids) AND has_role(g.grantee_role)
   ORDER BY g.valid_until DESC LIMIT 1 $$;

CREATE OR REPLACE FUNCTION rec_folder_key_kind(k TEXT) RETURNS doc_kind LANGUAGE sql IMMUTABLE AS $$
  SELECT (CASE k WHEN 'medical_reports' THEN 'lab_report' WHEN 'handwritten_prescriptions' THEN 'prescription_pdf'
                 WHEN 'printed_prescriptions' THEN 'prescription_pdf' WHEN 'discharge_summaries' THEN 'discharge_summary' ELSE 'other' END)::doc_kind $$;

CREATE OR REPLACE FUNCTION rec_folder_source(k TEXT) RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE k WHEN 'medical_reports' THEN 'written_report' WHEN 'handwritten_prescriptions' THEN 'prescription_handwritten'
                WHEN 'printed_prescriptions' THEN 'prescription_printed' WHEN 'medicine_photos' THEN 'medicine_photo'
                WHEN 'discharge_summaries' THEN 'discharge_summary' WHEN 'consultation_notes' THEN 'consultation_note'
                WHEN 'referral_letters' THEN 'referral_letter' ELSE 'other' END $$;

-- ---------------------------------------------------------------------
-- 4. Folders
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION rec_folders_seed(p UUID) RETURNS VOID LANGUAGE sql SECURITY DEFINER SET search_path = mb, public AS $$
  INSERT INTO record_folders (patient_id, kind, system_key, sort)
  SELECT p, 'system', k, o * 10 FROM unnest(ARRAY['medical_reports','handwritten_prescriptions','printed_prescriptions','medicine_photos',
                                                   'discharge_summaries','consultation_notes','referral_letters','other']) WITH ORDINALITY AS t(k, o)
  ON CONFLICT (patient_id, system_key) DO NOTHING $$;

CREATE OR REPLACE FUNCTION rec_folders(p UUID) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE see BOOLEAN;
BEGIN
  PERFORM rec_need(p, 'folders');
  see := rec_can(p, 'view');
  PERFORM rec_folders_seed(p);
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', f.id, 'kind', f.kind, 'system_key', f.system_key,
      'name_enc', encode(f.name_enc, 'base64'), 'sort', f.sort,
      'count', CASE WHEN see THEN (SELECT count(*) FROM documents d WHERE d.folder_id = f.id AND d.deleted_at IS NULL AND d.storage_backend IS NOT NULL) END)
      ORDER BY f.sort, f.created_at) FROM record_folders f WHERE f.patient_id = p), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION rec_folder_add(p UUID, p_name BYTEA) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE fid UUID;
BEGIN
  PERFORM rec_need(p, 'manage');
  IF p_name IS NULL OR octet_length(p_name) < 10 OR octet_length(p_name) > 400 THEN RAISE EXCEPTION 'refused: please give the folder a name'; END IF;
  PERFORM rec_folders_seed(p);
  PERFORM pg_advisory_xact_lock(hashtextextended('rec_folders:' || p::text, 0));
  IF (SELECT count(*) FROM record_folders WHERE patient_id = p AND kind = 'custom') >= 30 THEN
    RAISE EXCEPTION 'refused: you can have up to 30 of your own folders';
  END IF;
  INSERT INTO record_folders (patient_id, kind, name_enc, sort, created_by)
    VALUES (p, 'custom', p_name, 1000 + (SELECT count(*) FROM record_folders WHERE patient_id = p AND kind = 'custom')::int, ctx_user()) RETURNING id INTO fid;
  PERFORM adm_audit(platform_tenant(), 'records.folder.add', 'record_folder', fid::text, jsonb_build_object('by', pt_rel(p)), p);
  RETURN jsonb_build_object('id', fid, 'kind', 'custom');
END $$;

CREATE OR REPLACE FUNCTION rec_folder_update(p_folder UUID, p_name BYTEA, p_sort INTEGER) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE f record_folders;
BEGIN
  SELECT * INTO f FROM record_folders WHERE id = p_folder;
  IF f.id IS NULL OR pt_rel(f.patient_id) IS NULL THEN RAISE EXCEPTION 'not_found: no such folder'; END IF;
  PERFORM rec_need(f.patient_id, 'manage');
  IF p_name IS NOT NULL THEN
    IF f.kind = 'system' THEN RAISE EXCEPTION 'refused: the standard folders keep their names'; END IF;
    IF octet_length(p_name) < 10 OR octet_length(p_name) > 400 THEN RAISE EXCEPTION 'refused: please give the folder a name'; END IF;
  END IF;
  UPDATE record_folders SET name_enc = coalesce(p_name, name_enc), sort = coalesce(p_sort, sort) WHERE id = f.id;
  PERFORM adm_audit(platform_tenant(), 'records.folder.update', 'record_folder', f.id::text,
    jsonb_build_object('renamed', p_name IS NOT NULL, 'sorted', p_sort IS NOT NULL), f.patient_id);
  RETURN jsonb_build_object('id', f.id, 'ok', true);
END $$;

-- A custom folder is removed; its files move to Other (nothing is deleted with a folder).
CREATE OR REPLACE FUNCTION rec_folder_delete(p_folder UUID) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE f record_folders; other UUID; n INT;
BEGIN
  SELECT * INTO f FROM record_folders WHERE id = p_folder;
  IF f.id IS NULL OR pt_rel(f.patient_id) IS NULL THEN RAISE EXCEPTION 'not_found: no such folder'; END IF;
  PERFORM rec_need(f.patient_id, 'manage');
  IF f.kind = 'system' THEN RAISE EXCEPTION 'refused: the standard folders cannot be removed'; END IF;
  PERFORM rec_folders_seed(f.patient_id);
  SELECT id INTO other FROM record_folders WHERE patient_id = f.patient_id AND system_key = 'other';
  UPDATE documents SET folder_id = other, updated_at = now() WHERE folder_id = f.id;
  GET DIAGNOSTICS n = ROW_COUNT;
  DELETE FROM record_folders WHERE id = f.id;
  PERFORM adm_audit(platform_tenant(), 'records.folder.delete', 'record_folder', f.id::text, jsonb_build_object('moved_to_other', n), f.patient_id);
  RETURN jsonb_build_object('ok', true, 'moved', n);
END $$;

-- ---------------------------------------------------------------------
-- 5. Encrypted originals (called only by the F0 BlobStore adapter postgres_sealed, blob_store.DefinerSealedBlobStore)
-- ---------------------------------------------------------------------
-- p_caps: {"max_file", "max_person", "platform_cap", "alert_at"} in bytes, from the API's configuration.
CREATE OR REPLACE FUNCTION rec_blob_put(p_owner UUID, p_id UUID, p_size INTEGER, p_sha BYTEA, p_type TEXT, p_key_ref TEXT, p_wrapped BYTEA, p_body BYTEA, p_caps JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE person BIGINT; platform BIGINT; mf BIGINT := (p_caps->>'max_file')::bigint; mp BIGINT := (p_caps->>'max_person')::bigint;
        pc BIGINT := (p_caps->>'platform_cap')::bigint; al BIGINT := (p_caps->>'alert_at')::bigint;
BEGIN
  PERFORM rec_need(p_owner, 'manage');
  IF mf IS NULL OR mp IS NULL OR pc IS NULL OR al IS NULL OR mf <= 0 OR mf > 26214400 OR mp < mf OR pc < mp OR al > pc THEN
    RAISE EXCEPTION 'refused: storage limits are not set up';
  END IF;
  PERFORM pg_advisory_xact_lock(2026122801);  -- the same lock key as the F0 adapter (blob_store.PostgresSealedBlobStore.LOCK_KEY)
  SELECT coalesce(sum(size_bytes), 0) INTO person FROM document_blobs WHERE owner_id = p_owner;
  SELECT coalesce(sum(size_bytes), 0) INTO platform FROM document_blobs;
  IF p_size > mf THEN RAISE EXCEPTION 'file_too_large: this file is larger than the limit for one file'; END IF;
  IF person + p_size > mp THEN RAISE EXCEPTION 'person_cap: the storage for this person is full. Please remove a file you no longer need first'; END IF;
  IF platform + p_size > pc THEN RAISE EXCEPTION 'platform_cap: new uploads are paused for a while. Your saved records can still be opened'; END IF;
  INSERT INTO document_blobs (id, tenant_id, owner_id, size_bytes, sha256, content_type, key_ref, wrapped_key, body_enc)
    VALUES (p_id, platform_tenant(), p_owner, p_size, p_sha, p_type, p_key_ref, p_wrapped, p_body);
  RETURN jsonb_build_object('alert', platform + p_size >= al, 'person_used', person + p_size, 'platform_used', platform + p_size);
END $$;

-- The sealed original, for the adapter to open. Allowed for a viewer of the person's library, or for a doctor whose
-- live documents grant covers a library document stored in this blob.
CREATE OR REPLACE FUNCTION rec_blob_may_read(p_owner UUID, p_id UUID) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT rec_can(p_owner, 'view') OR EXISTS (SELECT 1 FROM documents d WHERE d.object_key = 'pgs:' || p_id::text AND d.patient_id = p_owner
                                                AND d.deleted_at IS NULL AND rec_doc_grant(d.id) IS NOT NULL) $$;

CREATE OR REPLACE FUNCTION rec_blob_get(p_owner UUID, p_id UUID, p_body BOOLEAN)
RETURNS TABLE (id UUID, owner_id UUID, size_bytes INTEGER, sha256 BYTEA, content_type TEXT, key_ref TEXT, wrapped_key BYTEA, body_enc BYTEA)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  IF ctx_user() IS NULL THEN RAISE EXCEPTION 'forbidden: please sign in'; END IF;
  IF NOT EXISTS (SELECT 1 FROM document_blobs b WHERE b.id = p_id) THEN RAISE EXCEPTION 'not_found: no such file'; END IF;
  IF NOT EXISTS (SELECT 1 FROM document_blobs b WHERE b.id = p_id AND b.owner_id = p_owner) THEN RAISE EXCEPTION 'wrong_owner: no such file'; END IF;
  IF NOT rec_blob_may_read(p_owner, p_id) THEN RAISE EXCEPTION 'not_found: no such file'; END IF;
  RETURN QUERY SELECT b.id, b.owner_id, b.size_bytes, b.sha256, b.content_type, b.key_ref, b.wrapped_key, CASE WHEN p_body THEN b.body_enc END
    FROM document_blobs b WHERE b.id = p_id;
END $$;

CREATE OR REPLACE FUNCTION rec_blob_list(p_owner UUID) RETURNS TABLE (id UUID, size_bytes INTEGER, sha256 BYTEA, content_type TEXT)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  PERFORM rec_need(p_owner, 'view');
  RETURN QUERY SELECT b.id, b.size_bytes, b.sha256, b.content_type FROM document_blobs b WHERE b.owner_id = p_owner ORDER BY b.created_at, b.id;
END $$;

-- p_owner NULL: the platform total, for a platform admin only (the storage alert); otherwise the person's own use.
CREATE OR REPLACE FUNCTION rec_blob_usage(p_owner UUID) RETURNS BIGINT LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  IF p_owner IS NULL THEN
    IF NOT is_platform_admin() THEN RAISE EXCEPTION 'forbidden: platform admins only'; END IF;
    RETURN (SELECT coalesce(sum(size_bytes), 0) FROM document_blobs);
  END IF;
  PERFORM rec_need(p_owner, 'folders');
  RETURN (SELECT coalesce(sum(size_bytes), 0) FROM document_blobs WHERE owner_id = p_owner);
END $$;

-- Removal through the adapter: only an original that no live library document points to (an upload rolled back by
-- the API, or a document already purged). Library deletes go through the bin (rec_doc_delete, rec_doc_purge).
CREATE OR REPLACE FUNCTION rec_blob_delete(p_owner UUID, p_id UUID) RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE n INT;
BEGIN
  PERFORM rec_need(p_owner, 'manage');
  IF EXISTS (SELECT 1 FROM documents d WHERE d.object_key = 'pgs:' || p_id::text AND d.purged_at IS NULL) THEN
    RAISE EXCEPTION 'refused: this file is in the library; delete it there';
  END IF;
  DELETE FROM document_blobs b WHERE b.id = p_id AND b.owner_id = p_owner;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n = 1;
END $$;

-- Crypto-shredding keeps working for the library: the existing erasure paths (account close, single delete,
-- revocation records; 0021, 0023, 0024) set documents.wrapped_dek to '\x00'. For a library document that also
-- removes its encrypted original here.
CREATE OR REPLACE FUNCTION rec_shred_blob() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  IF NEW.storage_backend = 'postgres_sealed' AND NEW.wrapped_dek = '\x00'::bytea AND OLD.wrapped_dek IS DISTINCT FROM NEW.wrapped_dek
     AND NEW.object_key ~ '^pgs:[0-9a-f-]{36}$' THEN
    DELETE FROM document_blobs WHERE id = substr(NEW.object_key, 5)::uuid;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER documents_shred_blob AFTER UPDATE OF wrapped_dek ON documents FOR EACH ROW EXECUTE FUNCTION rec_shred_blob();

-- ---------------------------------------------------------------------
-- 6. Documents
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION rec_doc_json(d documents) RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT jsonb_build_object('id', d.id, 'patient_id', d.patient_id, 'folder_id', d.folder_id,
    'folder_key', (SELECT f.system_key FROM record_folders f WHERE f.id = d.folder_id), 'kind', d.kind, 'source_kind', d.source_kind,
    'mime', d.mime, 'bytes', d.bytes, 'page_count', d.page_count, 'doc_date', d.doc_date, 'uploaded_at', d.created_at,
    'updated_at', d.updated_at, 'deleted_at', d.deleted_at, 'purge_after', d.purge_after, 'scan_status', d.scan_status,
    'scan_reason', d.scan_reason, 'category_suggested', d.category_suggested, 'legal_hold', d.legal_hold,
    'retention_until', d.retention_until, 'uploaded_by_me', d.uploaded_by = ctx_user(), 'sha256', encode(d.sha256, 'hex'),
    'title_enc', encode(d.title_enc, 'base64'), 'hospital_enc', encode(d.hospital_enc, 'base64'), 'doctor_enc', encode(d.doctor_enc, 'base64')) $$;

CREATE OR REPLACE FUNCTION rec_doc_duplicate(p UUID, p_sha BYTEA) RETURNS UUID LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  PERFORM rec_need(p, 'manage');
  RETURN (SELECT d.id FROM documents d WHERE d.patient_id = p AND d.sha256 = p_sha AND d.storage_backend IS NOT NULL AND d.deleted_at IS NULL
          ORDER BY d.created_at LIMIT 1);
END $$;

-- p_meta: folder_id | folder_key, doc_date, source_kind, uploaded_via, page_count, category_suggested, keep_duplicate,
-- scan_status, scan_reason, scan_engine, mime, uploads_per_hour. The blob is the one the adapter just stored.
CREATE OR REPLACE FUNCTION rec_doc_add(p UUID, p_id UUID, p_blob_ref TEXT, p_meta JSONB, p_title BYTEA, p_hospital BYTEA, p_doctor BYTEA)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE b document_blobs; fid UUID; fkey TEXT; dup UUID; per_hour INT := coalesce((p_meta->>'uploads_per_hour')::int, 60); d documents; rel TEXT;
BEGIN
  rel := rec_need(p, 'manage');
  IF p_blob_ref !~ '^pgs:[0-9a-f-]{36}$' THEN RAISE EXCEPTION 'refused: unknown storage reference'; END IF;
  SELECT * INTO b FROM document_blobs WHERE id = substr(p_blob_ref, 5)::uuid;
  IF b.id IS NULL OR b.owner_id <> p THEN RAISE EXCEPTION 'refused: the file was not stored'; END IF;
  IF EXISTS (SELECT 1 FROM documents x WHERE x.object_key = p_blob_ref) THEN RAISE EXCEPTION 'refused: the file is already in the library'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('rec_docs:' || p::text, 0));
  IF (SELECT count(*) FROM documents x WHERE x.uploaded_by = ctx_user() AND x.storage_backend IS NOT NULL AND x.created_at > now() - interval '1 hour') >= per_hour THEN
    RAISE EXCEPTION 'rate_limited: you have added many files in the last hour. Please try again a little later';
  END IF;
  IF coalesce((p_meta->>'keep_duplicate')::boolean, false) IS NOT TRUE THEN
    SELECT x.id INTO dup FROM documents x WHERE x.patient_id = p AND x.sha256 = b.sha256 AND x.storage_backend IS NOT NULL AND x.deleted_at IS NULL LIMIT 1;
    IF dup IS NOT NULL THEN RAISE EXCEPTION 'duplicate: %', dup; END IF;
  END IF;
  PERFORM rec_folders_seed(p);
  IF nullif(p_meta->>'folder_id', '') IS NOT NULL THEN
    SELECT f.id, f.system_key INTO fid, fkey FROM record_folders f WHERE f.id = adm_uuid(p_meta->>'folder_id') AND f.patient_id = p;
    IF fid IS NULL THEN RAISE EXCEPTION 'not_found: no such folder'; END IF;
  ELSE
    SELECT f.id, f.system_key INTO fid, fkey FROM record_folders f
     WHERE f.patient_id = p AND f.system_key = coalesce(nullif(p_meta->>'folder_key', ''), nullif(p_meta->>'category_suggested', ''), 'other');
    IF fid IS NULL THEN RAISE EXCEPTION 'refused: unknown folder'; END IF;
  END IF;
  INSERT INTO documents (id, tenant_id, patient_id, kind, object_key, sha256, bytes, wrapped_dek, uploaded_by, storage_backend, mime, page_count,
                         title_enc, doc_date, hospital_enc, doctor_enc, folder_id, source_kind, category_suggested, scan_status, scan_reason,
                         scan_engine, uploaded_via, updated_at)
  VALUES (p_id, platform_tenant(), p, rec_folder_key_kind(coalesce(fkey, 'other')), p_blob_ref, b.sha256, b.size_bytes, '\x01'::bytea, ctx_user(),
          'postgres_sealed', b.content_type, nullif(p_meta->>'page_count', '')::int, p_title, nullif(p_meta->>'doc_date', '')::date, p_hospital, p_doctor,
          fid, coalesce(nullif(p_meta->>'source_kind', ''), rec_folder_source(coalesce(fkey, 'other'))), nullif(p_meta->>'category_suggested', ''),
          p_meta->>'scan_status', nullif(p_meta->>'scan_reason', ''), nullif(p_meta->>'scan_engine', ''), coalesce(nullif(p_meta->>'uploaded_via', ''), 'web'), now())
  RETURNING * INTO d;
  PERFORM adm_audit(platform_tenant(), 'records.document.upload', 'document', d.id::text,
    jsonb_build_object('by', rel, 'folder', coalesce(fkey, 'custom'), 'mime', d.mime, 'bytes', d.bytes, 'scan', d.scan_status,
                       'scan_reason', d.scan_reason, 'duplicate_kept', coalesce((p_meta->>'keep_duplicate')::boolean, false)), p);
  RETURN rec_doc_json(d);
END $$;

-- The library of a person (metadata; titles stay sealed for the API to open). Every listing is audited.
CREATE OR REPLACE FUNCTION rec_docs(p UUID, p_bin BOOLEAN) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE out JSONB; rel TEXT;
BEGIN
  rel := rec_need(p, 'view');
  SELECT coalesce(jsonb_agg(rec_doc_json(d) ORDER BY coalesce(d.doc_date, d.created_at::date) DESC, d.created_at DESC), '[]'::jsonb) INTO out
    FROM documents d WHERE d.patient_id = p AND d.storage_backend IS NOT NULL AND d.purged_at IS NULL
     AND (CASE WHEN p_bin THEN d.deleted_at IS NOT NULL ELSE d.deleted_at IS NULL END);
  PERFORM adm_audit(platform_tenant(), 'records.document.list', 'patient', p::text,
    jsonb_build_object('by', rel, 'bin', p_bin, 'count', jsonb_array_length(out)), p);
  RETURN out;
END $$;

-- One document's metadata, with the earlier documents of the same kind (the comparison hook for P5.1 and P5.Q).
CREATE OR REPLACE FUNCTION rec_doc_get(p_doc UUID) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE d documents; via TEXT; g UUID; prev JSONB;
BEGIN
  IF ctx_user() IS NULL THEN RAISE EXCEPTION 'forbidden: please sign in'; END IF;
  SELECT * INTO d FROM documents WHERE id = p_doc AND storage_backend IS NOT NULL AND purged_at IS NULL;
  IF d.id IS NULL THEN RAISE EXCEPTION 'not_found: no such file'; END IF;
  IF rec_can(d.patient_id, 'view') THEN via := pt_rel(d.patient_id);
  ELSE
    g := rec_doc_grant(d.id);
    IF g IS NULL OR d.deleted_at IS NOT NULL THEN RAISE EXCEPTION 'not_found: no such file'; END IF;
    via := 'grant';
  END IF;
  IF via <> 'grant' THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'doc_date', x.doc_date, 'uploaded_at', x.created_at) ORDER BY coalesce(x.doc_date, x.created_at::date) DESC, x.created_at DESC), '[]'::jsonb)
      INTO prev FROM (SELECT * FROM documents x WHERE x.patient_id = d.patient_id AND x.id <> d.id AND x.storage_backend IS NOT NULL AND x.deleted_at IS NULL
                        AND x.scan_status = 'clean' AND x.source_kind = d.source_kind
                        AND (coalesce(x.doc_date, x.created_at::date), x.created_at) < (coalesce(d.doc_date, d.created_at::date), d.created_at)
                      ORDER BY coalesce(x.doc_date, x.created_at::date) DESC, x.created_at DESC LIMIT 10) x;
  END IF;
  PERFORM adm_audit(CASE WHEN via = 'grant' THEN ctx_tenant() ELSE platform_tenant() END, 'records.document.read', 'document', d.id::text,
    jsonb_build_object('by', via, 'grant', g), d.patient_id);
  RETURN rec_doc_json(d) || jsonb_build_object('via', via, 'previous', prev);
END $$;

-- Before the bytes are served: who may, in which way; refused for a quarantined or binned file. p_mode view|download.
-- A refusal rolls this transaction back; the API then writes the denied audit row (records.py).
CREATE OR REPLACE FUNCTION rec_doc_open(p_doc UUID, p_mode TEXT) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE d documents; via TEXT; g UUID; t UUID;
BEGIN
  IF ctx_user() IS NULL THEN RAISE EXCEPTION 'forbidden: please sign in'; END IF;
  IF p_mode NOT IN ('view', 'download') THEN RAISE EXCEPTION 'refused: unknown mode'; END IF;
  SELECT * INTO d FROM documents WHERE id = p_doc AND storage_backend IS NOT NULL AND purged_at IS NULL;
  IF d.id IS NULL THEN RAISE EXCEPTION 'not_found: no such file'; END IF;
  IF rec_can(d.patient_id, 'view') THEN via := pt_rel(d.patient_id); t := platform_tenant();
  ELSE
    g := rec_doc_grant(d.id);
    IF g IS NULL THEN RAISE EXCEPTION 'not_found: no such file'; END IF;
    via := 'grant'; t := ctx_tenant();
  END IF;
  IF d.deleted_at IS NOT NULL THEN RAISE EXCEPTION 'not_found: this file is in the bin. Restore it to open it'; END IF;
  IF d.scan_status <> 'clean' THEN
    RAISE EXCEPTION 'quarantined: this file is held for a safety check and cannot be opened';
  END IF;
  PERFORM adm_audit(t, 'records.document.' || p_mode, 'document', d.id::text, jsonb_build_object('by', via, 'grant', g, 'bytes', d.bytes), d.patient_id);
  RETURN jsonb_build_object('id', d.id, 'patient_id', d.patient_id, 'blob_ref', d.object_key, 'mime', d.mime, 'bytes', d.bytes, 'sha256', encode(d.sha256, 'hex'));
END $$;

-- Rename, move, dates, hospital, doctor. p_meta keys present are changed: folder_id, doc_date, source_kind,
-- set_title, set_hospital, set_doctor (true: the matching sealed value replaces the old one; NULL clears it).
CREATE OR REPLACE FUNCTION rec_doc_update(p_doc UUID, p_meta JSONB, p_title BYTEA, p_hospital BYTEA, p_doctor BYTEA) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE d documents; fid UUID; fkey TEXT; changed TEXT[] := '{}';
BEGIN
  SELECT * INTO d FROM documents WHERE id = p_doc AND storage_backend IS NOT NULL AND purged_at IS NULL;
  IF d.id IS NULL OR pt_rel(d.patient_id) IS NULL THEN RAISE EXCEPTION 'not_found: no such file'; END IF;
  PERFORM rec_need(d.patient_id, 'manage');
  IF d.deleted_at IS NOT NULL THEN RAISE EXCEPTION 'refused: restore this file from the bin first'; END IF;
  IF p_meta ? 'folder_id' THEN
    SELECT f.id, f.system_key INTO fid, fkey FROM record_folders f WHERE f.id = adm_uuid(p_meta->>'folder_id') AND f.patient_id = d.patient_id;
    IF fid IS NULL THEN RAISE EXCEPTION 'not_found: no such folder'; END IF;
    UPDATE documents SET folder_id = fid, kind = CASE WHEN fkey IS NOT NULL THEN rec_folder_key_kind(fkey) ELSE kind END WHERE id = d.id;
    changed := changed || 'folder'::text;
  END IF;
  IF p_meta ? 'doc_date' THEN UPDATE documents SET doc_date = nullif(p_meta->>'doc_date', '')::date WHERE id = d.id; changed := changed || 'doc_date'::text; END IF;
  IF p_meta ? 'source_kind' THEN UPDATE documents SET source_kind = p_meta->>'source_kind' WHERE id = d.id; changed := changed || 'source_kind'::text; END IF;
  IF coalesce((p_meta->>'set_title')::boolean, false) THEN UPDATE documents SET title_enc = p_title WHERE id = d.id; changed := changed || 'title'::text; END IF;
  IF coalesce((p_meta->>'set_hospital')::boolean, false) THEN UPDATE documents SET hospital_enc = p_hospital WHERE id = d.id; changed := changed || 'hospital'::text; END IF;
  IF coalesce((p_meta->>'set_doctor')::boolean, false) THEN UPDATE documents SET doctor_enc = p_doctor WHERE id = d.id; changed := changed || 'doctor'::text; END IF;
  IF cardinality(changed) = 0 THEN RAISE EXCEPTION 'refused: nothing to change'; END IF;
  UPDATE documents SET updated_at = now() WHERE id = d.id RETURNING * INTO d;
  PERFORM adm_audit(platform_tenant(), 'records.document.update', 'document', d.id::text, jsonb_build_object('by', pt_rel(d.patient_id), 'changed', to_jsonb(changed)), d.patient_id);
  RETURN rec_doc_json(d);
END $$;

-- Delete: to the bin for 30 days (owner, or a family member with manage_records).
CREATE OR REPLACE FUNCTION rec_doc_delete(p_doc UUID) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE d documents;
BEGIN
  SELECT * INTO d FROM documents WHERE id = p_doc AND storage_backend IS NOT NULL AND purged_at IS NULL;
  IF d.id IS NULL OR pt_rel(d.patient_id) IS NULL THEN RAISE EXCEPTION 'not_found: no such file'; END IF;
  PERFORM rec_need(d.patient_id, 'manage');
  IF d.deleted_at IS NOT NULL THEN RAISE EXCEPTION 'refused: this file is already in the bin'; END IF;
  UPDATE documents SET deleted_at = now(), purge_after = now() + interval '30 days', updated_at = now() WHERE id = d.id RETURNING * INTO d;
  PERFORM adm_audit(platform_tenant(), 'records.document.delete', 'document', d.id::text, jsonb_build_object('by', pt_rel(d.patient_id), 'purge_after', d.purge_after), d.patient_id);
  RETURN jsonb_build_object('ok', true, 'id', d.id, 'purge_after', d.purge_after);
END $$;

CREATE OR REPLACE FUNCTION rec_doc_restore(p_doc UUID) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE d documents;
BEGIN
  SELECT * INTO d FROM documents WHERE id = p_doc AND storage_backend IS NOT NULL AND purged_at IS NULL;
  IF d.id IS NULL OR pt_rel(d.patient_id) IS NULL THEN RAISE EXCEPTION 'not_found: no such file'; END IF;
  PERFORM rec_need(d.patient_id, 'manage');
  IF d.deleted_at IS NULL THEN RAISE EXCEPTION 'refused: this file is not in the bin'; END IF;
  UPDATE documents SET deleted_at = NULL, purge_after = NULL, updated_at = now() WHERE id = d.id RETURNING * INTO d;
  PERFORM adm_audit(platform_tenant(), 'records.document.restore', 'document', d.id::text, jsonb_build_object('by', pt_rel(d.patient_id)), d.patient_id);
  RETURN rec_doc_json(d);
END $$;

-- Remove for good: the encrypted original (via the shred trigger) and the sealed metadata; the row stays as a
-- tombstone (id, size, checksum, dates) so the audit trail still resolves. Shared code of the owner path and the job.
CREATE OR REPLACE FUNCTION rec_doc_shred(d documents, p_by TEXT) RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  UPDATE documents SET wrapped_dek = '\x00'::bytea, title_enc = NULL, hospital_enc = NULL, doctor_enc = NULL, purged_at = now(),
                       purge_after = NULL, deleted_at = coalesce(deleted_at, now()), updated_at = now() WHERE id = d.id;
  UPDATE access_grants SET document_ids = array_remove(document_ids, d.id) WHERE document_ids @> ARRAY[d.id] AND cardinality(document_ids) > 1;
  UPDATE access_grants SET status = 'revoked', revoked_at = now() WHERE document_ids = ARRAY[d.id] AND status IN ('pending', 'active');
  PERFORM adm_audit(platform_tenant(), 'records.document.purge', 'document', d.id::text, jsonb_build_object('by', p_by, 'bytes', d.bytes), d.patient_id);
END $$;

CREATE OR REPLACE FUNCTION rec_doc_purge(p_doc UUID) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE d documents;
BEGIN
  SELECT * INTO d FROM documents WHERE id = p_doc AND storage_backend IS NOT NULL AND purged_at IS NULL;
  IF d.id IS NULL OR pt_rel(d.patient_id) IS NULL THEN RAISE EXCEPTION 'not_found: no such file'; END IF;
  PERFORM rec_need(d.patient_id, 'owner');
  IF d.deleted_at IS NULL THEN RAISE EXCEPTION 'refused: move the file to the bin first'; END IF;
  IF d.legal_hold THEN RAISE EXCEPTION 'retention: this file is on hold and cannot be removed now'; END IF;
  IF d.retention_until IS NOT NULL AND d.retention_until >= current_date THEN RAISE EXCEPTION 'retention: this file must be kept until %', d.retention_until; END IF;
  PERFORM rec_doc_shred(d, 'owner');
  RETURN jsonb_build_object('ok', true, 'id', d.id);
END $$;

-- Retention job (EXECUTE granted to mb_job only): files whose 30 days in the bin have passed, unless on hold or before a retention date.
CREATE OR REPLACE FUNCTION rec_purge_due(p_limit INTEGER DEFAULT 200) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE d documents; n INT := 0; held INT;
BEGIN
  FOR d IN SELECT * FROM documents WHERE storage_backend IS NOT NULL AND purged_at IS NULL AND deleted_at IS NOT NULL AND purge_after <= now()
             AND NOT legal_hold AND (retention_until IS NULL OR retention_until < current_date) ORDER BY purge_after LIMIT greatest(1, least(p_limit, 1000)) FOR UPDATE SKIP LOCKED LOOP
    PERFORM rec_doc_shred(d, 'retention_job');
    n := n + 1;
  END LOOP;
  SELECT count(*) INTO held FROM documents WHERE storage_backend IS NOT NULL AND purged_at IS NULL AND deleted_at IS NOT NULL AND purge_after <= now()
     AND (legal_hold OR (retention_until IS NOT NULL AND retention_until >= current_date));
  PERFORM adm_audit(platform_tenant(), 'records.retention.run', 'job', 'rec_purge_due', jsonb_build_object('purged', n, 'held', held));
  RETURN jsonb_build_object('purged', n, 'held', held);
END $$;

-- Storage use of a person (the API adds the configured limits).
CREATE OR REPLACE FUNCTION rec_storage(p UUID) RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  PERFORM rec_need(p, 'folders');
  RETURN jsonb_build_object('used', (SELECT coalesce(sum(size_bytes), 0) FROM document_blobs WHERE owner_id = p),
    'files', (SELECT count(*) FROM documents WHERE patient_id = p AND storage_backend IS NOT NULL AND deleted_at IS NULL),
    'in_bin', (SELECT count(*) FROM documents WHERE patient_id = p AND storage_backend IS NOT NULL AND deleted_at IS NOT NULL AND purged_at IS NULL),
    'held', (SELECT count(*) FROM documents WHERE patient_id = p AND storage_backend IS NOT NULL AND deleted_at IS NULL AND scan_status = 'quarantine'));
END $$;

-- History in one line of time: library files, saved reports and signed prescriptions, each only when shared.
CREATE OR REPLACE FUNCTION rec_timeline(p UUID) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE out JSONB; rel TEXT;
BEGIN
  rel := rec_need(p, 'view');
  SELECT coalesce(jsonb_agg(x.j ORDER BY x.at DESC, x.ts DESC), '[]'::jsonb) INTO out FROM (
    SELECT jsonb_build_object('type', 'document', 'id', d.id, 'date', coalesce(d.doc_date, d.created_at::date), 'folder_key',
             (SELECT f.system_key FROM record_folders f WHERE f.id = d.folder_id), 'source_kind', d.source_kind, 'title_enc', encode(d.title_enc, 'base64'),
             'scan_status', d.scan_status) AS j, coalesce(d.doc_date, d.created_at::date) AS at, d.created_at AS ts
      FROM documents d WHERE d.patient_id = p AND d.storage_backend IS NOT NULL AND d.deleted_at IS NULL
    UNION ALL
    SELECT jsonb_build_object('type', 'report', 'id', r.id, 'date', r.report_date, 'lab_name', r.lab_name, 'document_id', r.document_id), r.report_date, r.created_at
      FROM reports r WHERE r.patient_id = p AND pt_can(p, 'reports')
    UNION ALL
    SELECT jsonb_build_object('type', 'prescription', 'id', x.id, 'date', coalesce(x.signed_at, x.created_at)::date, 'status', x.status), coalesce(x.signed_at, x.created_at)::date, x.created_at
      FROM prescriptions x WHERE x.patient_id = p AND x.status IN ('signed', 'issued') AND pt_can(p, 'prescriptions')) x;
  PERFORM adm_audit(platform_tenant(), 'records.timeline.read', 'patient', p::text, jsonb_build_object('by', rel, 'count', jsonb_array_length(out)), p);
  RETURN out;
END $$;

-- ---------------------------------------------------------------------
-- 7. Sharing with a doctor (owner only): consent + an access grant limited to the listed documents
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION rec_share(p UUID, p_docs UUID[], p_doctor UUID, p_days INTEGER, p_lang TEXT, p_env TEXT) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE doc RECORD; cid UUID; gid UUID; ids UUID[]; until TIMESTAMPTZ; lang lang_code;
BEGIN
  PERFORM rec_need(p, 'owner');
  IF p_docs IS NULL OR cardinality(p_docs) = 0 OR cardinality(p_docs) > 50 THEN RAISE EXCEPTION 'refused: choose between 1 and 50 files to share'; END IF;
  IF p_days IS NULL OR p_days < 1 OR p_days > 30 THEN RAISE EXCEPTION 'refused: sharing lasts between 1 and 30 days'; END IF;
  SELECT d.id, d.tenant_id, d.user_id, d.is_synthetic INTO doc FROM doctors d WHERE d.id = p_doctor AND d.status = 'verified' AND d.user_id IS NOT NULL;
  IF doc.id IS NULL OR doc.is_synthetic <> (p_env <> 'prod') THEN RAISE EXCEPTION 'not_found: no such verified doctor'; END IF;
  SELECT array_agg(DISTINCT x) INTO ids FROM unnest(p_docs) x;
  IF (SELECT count(*) FROM documents d WHERE d.id = ANY (ids) AND d.patient_id = p AND d.storage_backend IS NOT NULL AND d.deleted_at IS NULL AND d.scan_status = 'clean') <> cardinality(ids) THEN
    RAISE EXCEPTION 'refused: a chosen file cannot be shared (it is in the bin, held for a safety check, or not this person''s)';
  END IF;
  until := now() + make_interval(days => p_days);
  lang := CASE WHEN p_lang IN ('te', 'hi') THEN p_lang::lang_code ELSE 'en' END;
  INSERT INTO consents (tenant_id, patient_id, given_by_user_id, purpose, scopes, notice_version, language, method, expires_at)
    VALUES (doc.tenant_id, p, ctx_user(), 'records_sharing', ARRAY['documents'], 'p5l-share-v1', lang, 'checkbox', until) RETURNING id INTO cid;
  INSERT INTO access_grants (tenant_id, patient_id, grantee_user_id, grantee_role, source, consent_id, scopes, document_ids, valid_from, valid_until, status)
    VALUES (doc.tenant_id, p, doc.user_id, 'doctor', 'ongoing_care', cid, ARRAY['documents'], ids, now(), until, 'active') RETURNING id INTO gid;
  PERFORM adm_audit(platform_tenant(), 'records.share', 'access_grant', gid::text,
    jsonb_build_object('doctor', p_doctor, 'tenant', doc.tenant_id, 'files', cardinality(ids), 'days', p_days, 'consent', cid), p);
  RETURN jsonb_build_object('grant_id', gid, 'consent_id', cid, 'valid_until', until, 'files', cardinality(ids));
END $$;

-- The owner's live document shares (revoke with the existing POST /patient/grants/{id}/revoke).
CREATE OR REPLACE FUNCTION rec_shares(p UUID) RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  PERFORM rec_need(p, 'owner');
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('grant_id', g.id, 'doctor_name', dr.display_name, 'clinic', t.name, 'files', cardinality(g.document_ids),
      'document_ids', to_jsonb(g.document_ids), 'valid_until', g.valid_until, 'status', g.status) ORDER BY g.created_at DESC)
    FROM access_grants g JOIN doctors dr ON dr.user_id = g.grantee_user_id AND dr.tenant_id = g.tenant_id JOIN tenants t ON t.id = g.tenant_id
    WHERE g.patient_id = p AND g.document_ids IS NOT NULL AND g.status = 'active' AND g.valid_until > now()), '[]'::jsonb);
END $$;

-- A doctor: the files shared with them in this clinic, while the grant lasts (audited).
CREATE OR REPLACE FUNCTION rec_shared_with_me() RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE out JSONB;
BEGIN
  IF ctx_user() IS NULL THEN RAISE EXCEPTION 'forbidden: please sign in'; END IF;
  IF NOT has_role('doctor') THEN RAISE EXCEPTION 'forbidden: doctors only'; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('grant_id', g.id, 'patient_id', g.patient_id, 'valid_until', g.valid_until,
      'documents', (SELECT coalesce(jsonb_agg(rec_doc_json(d) - 'uploaded_by_me' - 'legal_hold' - 'retention_until' - 'purge_after' ORDER BY d.doc_date DESC NULLS LAST), '[]'::jsonb)
                    FROM documents d WHERE d.id = ANY (g.document_ids) AND d.patient_id = g.patient_id AND d.deleted_at IS NULL AND d.scan_status = 'clean'))
      ORDER BY g.valid_until), '[]'::jsonb) INTO out
    FROM access_grants g WHERE g.grantee_user_id = ctx_user() AND g.tenant_id = ctx_tenant() AND g.status = 'active' AND now() >= g.valid_from
     AND now() < g.valid_until AND consent_live(g.consent_id) AND 'documents' = ANY (g.scopes) AND has_role(g.grantee_role);
  PERFORM adm_audit(ctx_tenant(), 'records.shared.list', 'access_grant', NULL, jsonb_build_object('grants', jsonb_array_length(out)));
  RETURN out;
END $$;

-- ---------------------------------------------------------------------
-- 8. Privileges
-- ---------------------------------------------------------------------
REVOKE ALL ON FUNCTION rec_can(UUID, TEXT), rec_need(UUID, TEXT), rec_doc_grant(UUID), rec_folders_seed(UUID), rec_folders(UUID),
  rec_folder_add(UUID, BYTEA), rec_folder_update(UUID, BYTEA, INTEGER), rec_folder_delete(UUID),
  rec_blob_put(UUID, UUID, INTEGER, BYTEA, TEXT, TEXT, BYTEA, BYTEA, JSONB), rec_blob_may_read(UUID, UUID), rec_blob_get(UUID, UUID, BOOLEAN),
  rec_blob_list(UUID), rec_blob_usage(UUID), rec_blob_delete(UUID, UUID), rec_shred_blob(), rec_doc_json(documents), rec_doc_duplicate(UUID, BYTEA),
  rec_doc_add(UUID, UUID, TEXT, JSONB, BYTEA, BYTEA, BYTEA), rec_docs(UUID, BOOLEAN), rec_doc_get(UUID), rec_doc_open(UUID, TEXT),
  rec_doc_update(UUID, JSONB, BYTEA, BYTEA, BYTEA), rec_doc_delete(UUID), rec_doc_restore(UUID), rec_doc_shred(documents, TEXT), rec_doc_purge(UUID),
  rec_purge_due(INTEGER), rec_storage(UUID), rec_timeline(UUID), rec_share(UUID, UUID[], UUID, INTEGER, TEXT, TEXT), rec_shares(UUID), rec_shared_with_me() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rec_folders(UUID), rec_folder_add(UUID, BYTEA), rec_folder_update(UUID, BYTEA, INTEGER), rec_folder_delete(UUID),
  rec_blob_put(UUID, UUID, INTEGER, BYTEA, TEXT, TEXT, BYTEA, BYTEA, JSONB), rec_blob_get(UUID, UUID, BOOLEAN), rec_blob_list(UUID), rec_blob_usage(UUID),
  rec_blob_delete(UUID, UUID), rec_doc_duplicate(UUID, BYTEA), rec_doc_add(UUID, UUID, TEXT, JSONB, BYTEA, BYTEA, BYTEA), rec_docs(UUID, BOOLEAN),
  rec_doc_get(UUID), rec_doc_open(UUID, TEXT), rec_doc_update(UUID, JSONB, BYTEA, BYTEA, BYTEA), rec_doc_delete(UUID), rec_doc_restore(UUID),
  rec_doc_purge(UUID), rec_storage(UUID), rec_timeline(UUID), rec_share(UUID, UUID[], UUID, INTEGER, TEXT, TEXT), rec_shares(UUID), rec_shared_with_me() TO mb_app;
GRANT EXECUTE ON FUNCTION rec_purge_due(INTEGER) TO mb_job;

SELECT mb_meta.apply_definer_exemptions();
