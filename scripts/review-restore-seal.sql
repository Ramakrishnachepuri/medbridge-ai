-- MedBridge SaaS | the restore seal (migration 0024). scripts/review-restore.sh runs this as the owner of the
-- NEW, empty database BEFORE pg_restore, so the restored data is sealed from its very first moment: the API
-- refuses to start, its health check says restore_pending and every request gets 503 until
-- scripts/review-replay.sh has replayed every deletion and revocation since the backup (mb.restore_replay)
-- and removed the seal. The schema mb_gate is outside the dumped schemas (mb, mb_auth, mb_meta), so a seal
-- never travels inside a backup. Same definitions as 0024; idempotent. Needs scripts/review-roles.sql first.
CREATE SCHEMA IF NOT EXISTS mb_gate;
CREATE TABLE IF NOT EXISTS mb_gate.restore_seal (
  id        INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  sealed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  note      TEXT NOT NULL DEFAULT 'restored from a backup: run scripts/review-replay.sh with the newest ledger'
);
GRANT USAGE ON SCHEMA mb_gate TO mb_definer;
GRANT SELECT, DELETE ON mb_gate.restore_seal TO mb_definer;
INSERT INTO mb_gate.restore_seal (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
SELECT 'sealed for restore at ' || sealed_at FROM mb_gate.restore_seal;
