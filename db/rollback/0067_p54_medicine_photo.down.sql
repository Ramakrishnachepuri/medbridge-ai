-- Down script for 0067_p54_medicine_photo.sql (P5.4). Run by hand as the schema owner, in one transaction,
-- only after the P5.4 code is rolled back (ROLLBACK-P54.md). Medicines added from a photo stay, as source
-- 'self' with provenance device_ocr (what 0019 recorded for prescription_photo before P5.4); only the link
-- to the document is dropped. Then the 0019 pt_med_json is restored and the migration row removed.
BEGIN;
SET search_path = mb, public;
SET LOCAL ROLE mb_definer;  -- the definer functions belong to mb_definer after apply_definer_exemptions()
DROP FUNCTION IF EXISTS pt_medicine_from_read(UUID, JSONB);
UPDATE patient_medications SET source = 'self' WHERE source = 'photo';  -- as mb_definer (FORCE RLS on the table)
RESET ROLE;
ALTER TABLE patient_medications DROP CONSTRAINT IF EXISTS patient_medications_photo_document;
DROP INDEX IF EXISTS patient_medications_by_document;
ALTER TABLE patient_medications DROP COLUMN IF EXISTS document_id;
ALTER TABLE patient_medications DROP CONSTRAINT patient_medications_source_check;
ALTER TABLE patient_medications ADD CONSTRAINT patient_medications_source_check CHECK (source IN ('self', 'prescription', 'imported'));
SET LOCAL ROLE mb_definer;
CREATE OR REPLACE FUNCTION pt_med_json(m patient_medications, p_edit BOOLEAN) RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT jsonb_build_object('id', m.id, 'name', m.name_as_written, 'strength', coalesce(m.strength, ''), 'instructions', m.schedule_text,
    'times', coalesce((SELECT jsonb_agg(to_char(x, 'HH24:MI') ORDER BY x) FROM unnest(m.times_local) x), '[]'::jsonb),
    'start_on', m.start_on, 'end_on', m.end_on, 'notes', coalesce(m.notes, ''), 'source', m.source, 'provenance', m.provenance,
    'can_edit', p_edit AND m.source <> 'prescription',
    'reminder_on', EXISTS (SELECT 1 FROM reminders r WHERE r.medication_id = m.id AND r.recipient_user_id = ctx_user() AND r.active),
    'created_at', m.created_at) $$;
RESET ROLE;
DELETE FROM mb_meta.schema_migrations WHERE version = 'migrations/0067_p54_medicine_photo.sql';
COMMIT;
