-- MedBridge SaaS | down path for 0061 (P5.1 document analyses). NOT a migration: migrate.py never runs this folder.
-- It is the down path of ROLLBACK-P51.md, unchanged. Run it by hand as the database owner, only with the owner's
-- written approval, on a database where 0061 was applied (review or local, never production without a separate
-- approved plan); take a backup first if any analysis rows exist (they hold sealed results the person may want).
-- The script holds its own transaction:
--
--   psql "$SAAS_DATABASE_URL" -v ON_ERROR_STOP=1 -f db/rollback/0061_p51_document_analyses.down.sql
--
-- On saas-int run the down scripts of later migrations first, newest first (0067 pt_medicine_from_read reads these analyses).
-- What it removes: the table mb.document_analyses (its policies, indexes and grants go with it) and the seven
-- functions, and the 0061 ledger row so migrate.py can apply 0061 again. Audit rows written by 0061
-- (document_analysis.*) stay in the append-only audit log by design.
BEGIN;
SET search_path = mb, public;
SET LOCAL ROLE mb_definer;  -- the definer functions belong to mb_definer after apply_definer_exemptions()
DROP FUNCTION IF EXISTS doc_analysis_confirm(UUID), doc_analyses_for_document(UUID), doc_analysis_get(UUID),
  doc_analysis_finish(UUID, TEXT, TEXT, JSONB, BYTEA), doc_analysis_start(UUID, UUID, TEXT, TEXT, TEXT),
  doc_analysis_document(UUID, BOOLEAN);
RESET ROLE;
DROP FUNCTION IF EXISTS doc_analysis_row(document_analyses, BOOLEAN);
DROP TABLE IF EXISTS document_analyses;  -- policies, indexes and grants go with it
DELETE FROM mb_meta.schema_migrations WHERE version = 'migrations/0061_p51_document_analyses.sql';
COMMIT;
