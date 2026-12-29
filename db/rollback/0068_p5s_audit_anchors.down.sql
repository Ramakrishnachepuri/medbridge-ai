-- MedBridge SaaS | down path for 0068 (P5.S audit anchors and security signal counts). NOT a migration: migrate.py
-- never runs this folder. Run it by hand, as the migration owner, in ONE transaction (-1), only after the owner
-- approves a rollback (ROLLBACK-P5S.md):
--
--   psql "$SAAS_DATABASE_URL" -v ON_ERROR_STOP=1 -1 -f db/rollback/0068_p5s_audit_anchors.down.sql
--
-- It refuses while audit_anchors holds a row (anchors are a security record). The signed anchor file kept outside
-- the database is the copy that matters; after keeping it, discard on purpose with, in the same transaction:
--   SET LOCAL mb.p5s_down = 'discard';
-- What it puts back: no audit_anchors table, no audit_anchor_take, audit_anchors_list, sec_signal_counts or
-- audit_anchor_no_change function, and the ledger row removed so migrate.py can apply 0068 again. Kept on purpose:
-- every 'audit.anchor' audit row (the audit log is append-only).
SET search_path = mb, public;

SET LOCAL ROLE mb_definer;
DO $$
DECLARE n BIGINT;
BEGIN
  SELECT count(*) INTO n FROM mb.audit_anchors;
  IF n > 0 AND coalesce(current_setting('mb.p5s_down', true), '') <> 'discard' THEN
    RAISE EXCEPTION 'p5s down refused: audit_anchors holds % anchors (keep the signed anchor file, then SET LOCAL mb.p5s_down = ''discard'')', n;
  END IF;
END $$;
RESET ROLE;

DROP FUNCTION IF EXISTS mb.audit_anchor_take(TEXT);
DROP FUNCTION IF EXISTS mb.audit_anchors_list(INTEGER);
DROP FUNCTION IF EXISTS mb.sec_signal_counts(INTEGER);
DROP TABLE IF EXISTS mb.audit_anchors;
DROP FUNCTION IF EXISTS mb.audit_anchor_no_change();
DELETE FROM mb_meta.schema_migrations WHERE version = 'migrations/0068_p5s_audit_anchors.sql';
