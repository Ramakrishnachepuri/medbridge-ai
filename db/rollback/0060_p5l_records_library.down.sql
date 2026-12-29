-- MedBridge SaaS | down path for 0060 (P5.L records library). NOT a migration: migrate.py never runs this folder.
-- Run it by hand, as the migration owner, in ONE transaction (-1), only after the owner approves a rollback
-- (ROLLBACK-P5L.md):
--
--   psql "$SAAS_DATABASE_URL" -v ON_ERROR_STOP=1 -1 -f db/rollback/0060_p5l_records_library.down.sql
--
-- It refuses while the library holds anything (files, own folders, shares), so no record is lost by accident. To
-- discard them on purpose (after an export), run it in one transaction after:  SET LOCAL mb.p5l_down = 'discard';
-- What it puts back: the documents and access_grants tables exactly as before 0060 (columns, checks, indexes), no
-- rec_* function, no shred trigger, no record_folders or document_blobs table (with its tenant_id column), and the 0060 ledger row removed so
-- migrate.py can apply 0060 again. Kept on purpose: the enum value consent_purpose 'records_sharing' (PostgreSQL
-- cannot drop an enum value; nothing uses it once the functions are gone) and any consent rows that used it.
SET search_path = mb, public;

-- The trigger belongs to the table owner (the migration user).
DROP TRIGGER IF EXISTS documents_shred_blob ON mb.documents;

-- Under FORCE RLS a non-superuser owner sees no rows; mb_definer (0010) sees every row and owns every rec_* function.
SET LOCAL ROLE mb_definer;
DO $$
DECLARE files BIGINT; folders BIGINT; shares BIGINT;
BEGIN
  -- files: library documents, or encrypted originals (document_blobs, platform tenant) not yet linked to one
  SELECT count(*) INTO files FROM (SELECT id FROM mb.documents WHERE storage_backend IS NOT NULL
                                   UNION ALL SELECT id FROM mb.document_blobs b
                                    WHERE NOT EXISTS (SELECT 1 FROM mb.documents d WHERE d.object_key = 'pgs:' || b.id::text)) x;
  SELECT count(*) INTO folders FROM mb.record_folders WHERE kind = 'custom';
  SELECT count(*) INTO shares FROM mb.access_grants WHERE document_ids IS NOT NULL;
  IF (files + folders + shares) > 0 AND coalesce(current_setting('mb.p5l_down', true), '') <> 'discard' THEN
    RAISE EXCEPTION 'p5l down refused: the library holds % files, % own folders and % shares; export them, then SET LOCAL mb.p5l_down = ''discard''', files, folders, shares;
  END IF;
  DELETE FROM mb.access_grants WHERE document_ids IS NOT NULL;
  DELETE FROM mb.documents WHERE storage_backend IS NOT NULL;
  DELETE FROM mb.document_blobs;
END $$;

DROP FUNCTION IF EXISTS mb.rec_shred_blob();
DROP FUNCTION IF EXISTS mb.rec_shared_with_me();
DROP FUNCTION IF EXISTS mb.rec_shares(UUID);
DROP FUNCTION IF EXISTS mb.rec_share(UUID, UUID[], UUID, INTEGER, TEXT, TEXT);
DROP FUNCTION IF EXISTS mb.rec_timeline(UUID);
DROP FUNCTION IF EXISTS mb.rec_storage(UUID);
DROP FUNCTION IF EXISTS mb.rec_purge_due(INTEGER);
DROP FUNCTION IF EXISTS mb.rec_doc_purge(UUID);
DROP FUNCTION IF EXISTS mb.rec_doc_shred(mb.documents, TEXT);
DROP FUNCTION IF EXISTS mb.rec_doc_restore(UUID);
DROP FUNCTION IF EXISTS mb.rec_doc_delete(UUID);
DROP FUNCTION IF EXISTS mb.rec_doc_update(UUID, JSONB, BYTEA, BYTEA, BYTEA);
DROP FUNCTION IF EXISTS mb.rec_doc_open(UUID, TEXT);
DROP FUNCTION IF EXISTS mb.rec_doc_get(UUID);
DROP FUNCTION IF EXISTS mb.rec_docs(UUID, BOOLEAN);
DROP FUNCTION IF EXISTS mb.rec_doc_add(UUID, UUID, TEXT, JSONB, BYTEA, BYTEA, BYTEA);
DROP FUNCTION IF EXISTS mb.rec_doc_duplicate(UUID, BYTEA);
DROP FUNCTION IF EXISTS mb.rec_doc_json(mb.documents);
DROP FUNCTION IF EXISTS mb.rec_blob_delete(UUID, UUID);
DROP FUNCTION IF EXISTS mb.rec_blob_usage(UUID);
DROP FUNCTION IF EXISTS mb.rec_blob_list(UUID);
DROP FUNCTION IF EXISTS mb.rec_blob_get(UUID, UUID, BOOLEAN);
DROP FUNCTION IF EXISTS mb.rec_blob_may_read(UUID, UUID);
DROP FUNCTION IF EXISTS mb.rec_blob_put(UUID, UUID, INTEGER, BYTEA, TEXT, TEXT, BYTEA, BYTEA, JSONB);
DROP FUNCTION IF EXISTS mb.rec_folder_delete(UUID);
DROP FUNCTION IF EXISTS mb.rec_folder_update(UUID, BYTEA, INTEGER);
DROP FUNCTION IF EXISTS mb.rec_folder_add(UUID, BYTEA);
DROP FUNCTION IF EXISTS mb.rec_folders(UUID);
DROP FUNCTION IF EXISTS mb.rec_folders_seed(UUID);
DROP FUNCTION IF EXISTS mb.rec_doc_grant(UUID);
DROP FUNCTION IF EXISTS mb.rec_need(UUID, TEXT);
DROP FUNCTION IF EXISTS mb.rec_can(UUID, TEXT);
RESET ROLE;
-- the two plain (not definer) helpers belong to the migration user
DROP FUNCTION IF EXISTS mb.rec_folder_source(TEXT);
DROP FUNCTION IF EXISTS mb.rec_folder_key_kind(TEXT);

DROP INDEX IF EXISTS mb.grants_documents_idx;
ALTER TABLE mb.access_grants DROP CONSTRAINT IF EXISTS access_grants_documents_shape;
ALTER TABLE mb.access_grants DROP COLUMN IF EXISTS document_ids;
ALTER TABLE mb.access_grants DROP CONSTRAINT access_grants_scopes_check;
ALTER TABLE mb.access_grants ADD CONSTRAINT access_grants_scopes_check
  CHECK (scopes <@ ARRAY['demographics','reports','medicines','notes','prescriptions','appointments']::text[]);

DROP INDEX IF EXISTS mb.documents_purge_due_idx;
DROP INDEX IF EXISTS mb.documents_library_sha_idx;
DROP INDEX IF EXISTS mb.documents_library_idx;
ALTER TABLE mb.documents DROP CONSTRAINT IF EXISTS documents_library_shape;
ALTER TABLE mb.documents
  DROP COLUMN IF EXISTS storage_backend,
  DROP COLUMN IF EXISTS mime,
  DROP COLUMN IF EXISTS page_count,
  DROP COLUMN IF EXISTS title_enc,
  DROP COLUMN IF EXISTS doc_date,
  DROP COLUMN IF EXISTS hospital_enc,
  DROP COLUMN IF EXISTS doctor_enc,
  DROP COLUMN IF EXISTS folder_id,
  DROP COLUMN IF EXISTS source_kind,
  DROP COLUMN IF EXISTS category_suggested,
  DROP COLUMN IF EXISTS scan_status,
  DROP COLUMN IF EXISTS scan_reason,
  DROP COLUMN IF EXISTS scan_engine,
  DROP COLUMN IF EXISTS uploaded_via,
  DROP COLUMN IF EXISTS purge_after,
  DROP COLUMN IF EXISTS purged_at,
  DROP COLUMN IF EXISTS updated_at;

DROP TABLE IF EXISTS mb.document_blobs;
DROP TABLE IF EXISTS mb.record_folders;

DELETE FROM mb_meta.schema_migrations WHERE version = 'migrations/0060_p5l_records_library.sql';
