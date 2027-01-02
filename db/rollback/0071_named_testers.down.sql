-- MedBridge SaaS | down path for 0071 (named testers). NOT a migration: migrate.py never runs this folder. Run it by
-- hand, as the migration owner, in ONE transaction (-1), only after the owner approves a rollback:
--
--   psql "$SAAS_DATABASE_URL" -v ON_ERROR_STOP=1 -1 -f db/rollback/0071_named_testers.down.sql
--
-- It refuses while a named tester is open (not revoked and not expired): revoke them first in Platform Admin, or
-- discard on purpose with, in the same transaction:  SET LOCAL mb.testers_down = 'discard';
-- What it puts back: no named_testers table, no tester or adm_tester functions, no patients.tester_made column, and
-- the ledger row removed so migrate.py can apply 0071 again. Kept on purpose: every tester.* audit row (the audit
-- log is append-only).
SET search_path = mb, public;

SET LOCAL ROLE mb_definer;
DO $$
DECLARE n BIGINT;
BEGIN
  SELECT count(*) INTO n FROM mb.named_testers WHERE revoked_at IS NULL AND expires_at > now();
  IF n > 0 AND coalesce(current_setting('mb.testers_down', true), '') <> 'discard' THEN
    RAISE EXCEPTION 'testers down refused: % named tester(s) still open (revoke them, or SET LOCAL mb.testers_down = ''discard'')', n;
  END IF;
END $$;
RESET ROLE;

DROP TRIGGER IF EXISTS patients_tester_made_trg ON mb.patients;
DROP FUNCTION IF EXISTS mb.patients_tester_made();
ALTER TABLE mb.patients DROP COLUMN IF EXISTS tester_made;
DROP FUNCTION IF EXISTS mb.adm_tester_add(TEXT, TEXT, TIMESTAMPTZ);
DROP FUNCTION IF EXISTS mb.adm_tester_revoke(UUID, TEXT);
DROP FUNCTION IF EXISTS mb.adm_testers_list();
DROP FUNCTION IF EXISTS mb.adm_tester_row(mb.named_testers);
DROP FUNCTION IF EXISTS mb.adm_tester_gate();
DROP FUNCTION IF EXISTS mb.tester_until(UUID);
DROP FUNCTION IF EXISTS mb.tester_active(UUID);
DROP FUNCTION IF EXISTS mb.tester_mfa_on(UUID);
DROP TABLE IF EXISTS mb.named_testers;
DROP FUNCTION IF EXISTS mb.named_testers_guard();
DELETE FROM mb_meta.schema_migrations WHERE version = 'migrations/0071_named_testers.sql';
