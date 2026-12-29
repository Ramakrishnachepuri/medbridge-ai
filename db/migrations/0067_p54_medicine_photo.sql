-- MedBridge SaaS | 0067 (P5.4, provisional number: final number assigned at merge in merge order, EXECUTION-PLAN 6
-- and 9; 0057 to 0066 belong to P4, P5.L, MD, P5.2 and P5.C): a medicine the person confirmed from a read of
-- a prescription or medicine photo keeps a link to that document (requirement 3.9).
--
-- * patient_medications.document_id (the stored prescription or package document) and source value 'photo';
-- * pt_medicine_from_read(analysis, item): adds one confirmed item through the existing pt_medicine_save (same
--   checks, same audit, same reminders code), then links it to the analysis's document. The analysis must be a
--   finished 'prescription' or 'medicine' analysis of a live document of the same patient;
-- * pt_med_json also returns document_id.
-- No new table. Medicine reads themselves are document_analyses rows (kind prescription or medicine, 0061),
-- sealed by the API. Down path: db/rollback/0067_p54_medicine_photo.down.sql and ROLLBACK-P54.md.

SET search_path = mb, public;

ALTER TABLE patient_medications ADD COLUMN document_id UUID REFERENCES documents(id) ON DELETE SET NULL;
ALTER TABLE patient_medications DROP CONSTRAINT patient_medications_source_check;
ALTER TABLE patient_medications ADD CONSTRAINT patient_medications_source_check CHECK (source IN ('self', 'prescription', 'imported', 'photo'));
ALTER TABLE patient_medications ADD CONSTRAINT patient_medications_photo_document CHECK (source <> 'photo' OR document_id IS NOT NULL);
CREATE INDEX patient_medications_by_document ON patient_medications (document_id) WHERE document_id IS NOT NULL;

-- pt_med_json (0019) belongs to mb_definer (0010): replaced as mb_definer, like 0051 and 0053.
SET LOCAL ROLE mb_definer;
CREATE OR REPLACE FUNCTION pt_med_json(m patient_medications, p_edit BOOLEAN) RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT jsonb_build_object('id', m.id, 'name', m.name_as_written, 'strength', coalesce(m.strength, ''), 'instructions', m.schedule_text,
    'times', coalesce((SELECT jsonb_agg(to_char(x, 'HH24:MI') ORDER BY x) FROM unnest(m.times_local) x), '[]'::jsonb),
    'start_on', m.start_on, 'end_on', m.end_on, 'notes', coalesce(m.notes, ''), 'source', m.source, 'provenance', m.provenance,
    'can_edit', p_edit AND m.source <> 'prescription',
    'reminder_on', EXISTS (SELECT 1 FROM reminders r WHERE r.medication_id = m.id AND r.recipient_user_id = ctx_user() AND r.active),
    'document_id', m.document_id,
    'created_at', m.created_at) $$;
REVOKE ALL ON FUNCTION pt_med_json(patient_medications, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pt_med_json(patient_medications, BOOLEAN) TO mb_app, mb_definer;
RESET ROLE;

-- One confirmed item from a medicine read. p: the same body as pt_medicine_save (name, strength, instructions,
-- times, start_on, end_on, notes); origin is always prescription_photo here.
CREATE OR REPLACE FUNCTION pt_medicine_from_read(p_analysis UUID, p JSONB) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE a document_analyses; d documents; res JSONB; mid UUID;
BEGIN
  IF ctx_user() IS NULL THEN RAISE EXCEPTION 'forbidden: please sign in'; END IF;
  SELECT * INTO a FROM document_analyses x WHERE x.id = p_analysis;
  IF a.id IS NULL OR pt_rel(a.patient_id) IS NULL THEN RAISE EXCEPTION 'not_found: no such medicine read'; END IF;
  SELECT * INTO d FROM documents x WHERE x.id = a.document_id AND x.deleted_at IS NULL;
  IF d.id IS NULL OR d.patient_id IS DISTINCT FROM a.patient_id THEN RAISE EXCEPTION 'not_found: no such medicine read'; END IF;
  IF a.kind NOT IN ('prescription', 'medicine') THEN RAISE EXCEPTION 'refused: this is not a prescription or medicine read'; END IF;
  IF a.status NOT IN ('succeeded', 'incomplete') THEN RAISE EXCEPTION 'refused: this medicine read is not finished'; END IF;
  res := pt_medicine_save(a.patient_id, NULL, (coalesce(p, '{}'::jsonb) - 'origin') || jsonb_build_object('origin', 'prescription_photo'));
  mid := (res->>'id')::uuid;
  UPDATE patient_medications SET document_id = d.id, source = 'photo' WHERE id = mid;
  PERFORM adm_audit(platform_tenant(), 'medicine.from_read', 'medicine', mid::text, jsonb_build_object('analysis_id', a.id, 'document_id', d.id), a.patient_id);
  RETURN jsonb_build_object('id', mid, 'document_id', d.id, 'analysis_id', a.id);
END $$;

REVOKE ALL ON FUNCTION pt_medicine_from_read(UUID, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pt_medicine_from_read(UUID, JSONB) TO mb_app, mb_definer;

SELECT mb_meta.apply_definer_exemptions();
