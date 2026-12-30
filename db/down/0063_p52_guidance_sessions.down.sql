-- MedBridge SaaS | down script for 0063 (P5.2 guidance_sessions). Development and test databases only; never run on
-- production without the owner's written approval (ROLLBACK-P52.md). Removes the two functions and the table, and
-- forgets the migration so it can be applied again. guidance_sessions holds codes only (no free text); a sealed
-- voice summary (P5.V) would be lost with the table, so take a backup first if any row has summary_enc.

SET search_path = mb, public;

DROP FUNCTION IF EXISTS guidance_outcome(UUID, UUID, TEXT);
DROP FUNCTION IF EXISTS guidance_recent(UUID, INTEGER);
DROP FUNCTION IF EXISTS guidance_record(UUID, UUID, TEXT, TEXT, TEXT, JSONB, TEXT, TEXT, UUID);
DROP TABLE IF EXISTS guidance_sessions;
DELETE FROM mb_meta.schema_migrations WHERE version = 'migrations/0063_p52_guidance_sessions.sql';
