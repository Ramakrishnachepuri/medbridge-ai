-- MedBridge SaaS | down path for 0062 (Message a Doctor). NOT a migration: migrate.py never runs this folder.
-- Run it by hand, as the migration owner, in ONE transaction (-1), only after the owner approves a rollback
-- (ROLLBACK-MAD.md):
--
--   psql "$SAAS_DATABASE_URL" -v ON_ERROR_STOP=1 -1 -f db/rollback/0062_mad_message_a_doctor.down.sql
--
-- It refuses while messaging holds anything (conversations, file shares made in a conversation, family links with the
-- message_doctors scope, doctors taking messages), so nothing is lost by accident. To discard them on purpose (after an
-- export), run it in one transaction after:  SET LOCAL mb.mad_down = 'discard';
-- What it puts back: doctors and family_links exactly as before 0062 (columns, checks), no msg_* function, no
-- pt_reschedule, no message_threads or messages table, and the 0062 ledger row removed so migrate.py can apply 0062
-- again. Kept on purpose: the enum value consent_purpose 'messaging' (PostgreSQL cannot drop an enum value; nothing
-- uses it once the functions are gone), the consent rows that used it, the notification_outbox rows (fixed words
-- only, no content) and every audit row.
SET search_path = mb, public;

-- The triggers belong to the table owner (the migration user).
DROP TRIGGER IF EXISTS messages_append_only ON mb.messages;
DROP TRIGGER IF EXISTS message_threads_touch ON mb.message_threads;

-- Under FORCE RLS a non-superuser owner sees no rows; mb_definer (0010) sees every row and owns every msg_* function.
SET LOCAL ROLE mb_definer;
DO $$
DECLARE threads BIGINT; shares BIGINT; links BIGINT; doctors_on BIGINT; gids UUID[];
BEGIN
  SELECT count(*) INTO threads FROM mb.message_threads;
  SELECT count(*) INTO shares FROM mb.messages WHERE grant_id IS NOT NULL;
  SELECT count(*) INTO links FROM mb.family_links WHERE 'message_doctors' = ANY (scopes);
  SELECT count(*) INTO doctors_on FROM mb.doctors WHERE accepts_messages OR reply_days IS NOT NULL;
  IF (threads + shares + links + doctors_on) > 0 AND coalesce(current_setting('mb.mad_down', true), '') <> 'discard' THEN
    RAISE EXCEPTION 'mad down refused: messaging holds % conversations, % file shares, % family links with message_doctors and % doctors taking messages; export them, then SET LOCAL mb.mad_down = ''discard''',
      threads, shares, links, doctors_on;
  END IF;
  gids := ARRAY(SELECT grant_id FROM mb.messages WHERE grant_id IS NOT NULL);
  DELETE FROM mb.messages;
  DELETE FROM mb.message_threads;
  DELETE FROM mb.access_grants WHERE id = ANY (gids);
  UPDATE mb.doctors SET accepts_messages = false, reply_days = NULL WHERE accepts_messages OR reply_days IS NOT NULL;
  UPDATE mb.family_links SET scopes = array_remove(scopes, 'message_doctors') WHERE 'message_doctors' = ANY (scopes);
END $$;

DROP FUNCTION IF EXISTS mb.pt_reschedule(TEXT, UUID, JSONB, BYTEA);
DROP FUNCTION IF EXISTS mb.msg_report(UUID, TEXT, BOOLEAN);
DROP FUNCTION IF EXISTS mb.msg_mark_read(UUID);
DROP FUNCTION IF EXISTS mb.msg_send(UUID, BYTEA, UUID[], INTEGER, TEXT, JSONB, JSONB);
DROP FUNCTION IF EXISTS mb.msg_thread_get(UUID);
DROP FUNCTION IF EXISTS mb.msg_threads(UUID);
DROP FUNCTION IF EXISTS mb.msg_thread_open(UUID, UUID, TEXT, INTEGER, JSONB);
DROP FUNCTION IF EXISTS mb.msg_settings_set(JSONB);
DROP FUNCTION IF EXISTS mb.msg_settings_get();
DROP FUNCTION IF EXISTS mb.msg_doctors(TEXT, TEXT, TEXT);
DROP FUNCTION IF EXISTS mb.msg_person_json(UUID);
DROP FUNCTION IF EXISTS mb.msg_thread_json(mb.message_threads, TEXT);
DROP FUNCTION IF EXISTS mb.msg_my_doctor();
DROP FUNCTION IF EXISTS mb.msg_thread_side(UUID);
DROP FUNCTION IF EXISTS mb.msg_thread_need(UUID);
DROP FUNCTION IF EXISTS mb.msg_side(mb.message_threads);
DROP FUNCTION IF EXISTS mb.msg_need(UUID);
DROP FUNCTION IF EXISTS mb.msg_can(UUID);
RESET ROLE;
-- the plain (not definer) trigger function belongs to the migration user
DROP FUNCTION IF EXISTS mb.msg_append_only();

ALTER TABLE mb.family_links DROP CONSTRAINT family_links_scopes_check;
ALTER TABLE mb.family_links ADD CONSTRAINT family_links_scopes_check
  CHECK (scopes <@ ARRAY['view_summary','view_reports','view_medicines','view_prescriptions','view_appointments','manage_records','manage_medicines','book_appointments','pay','join_consult','receive_notifications','ask_ai_on_behalf']::text[]);

ALTER TABLE mb.doctors DROP COLUMN IF EXISTS reply_days, DROP COLUMN IF EXISTS accepts_messages;

DROP TABLE IF EXISTS mb.messages;
DROP TABLE IF EXISTS mb.message_threads;

DELETE FROM mb_meta.schema_migrations WHERE version = 'migrations/0062_mad_message_a_doctor.sql';
