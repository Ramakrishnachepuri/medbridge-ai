-- MedBridge SaaS | down script for 0069 (P5.V voice summary functions). Development and test databases only; never
-- run on production without the owner's written approval (ROLLBACK-P5V.md). Removes the three functions and forgets
-- the migration so it can be applied again. Saved summaries stay in guidance_sessions.summary_enc (sealed); delete
-- them first (guidance_voice_summary_clear, or the person's Delete) if they must go too.

SET search_path = mb, public;

DROP FUNCTION IF EXISTS guidance_voice_summary_clear(UUID, UUID);
DROP FUNCTION IF EXISTS guidance_voice_summary_get(UUID, UUID);
DROP FUNCTION IF EXISTS guidance_voice_summary_set(UUID, UUID, BYTEA, BOOLEAN);
DELETE FROM mb_meta.schema_migrations WHERE version = 'migrations/0069_p5v_voice_summary.sql';
