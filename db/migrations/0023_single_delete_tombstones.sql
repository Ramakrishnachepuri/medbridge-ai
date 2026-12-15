-- MedBridge SaaS | 0023: the single deletes outside "Your data" write a deletion tombstone too (M9 int).
--
-- Owner rule (14 Dec 2026, 23:06, m9/DATA-DELETION-POLICY.md "Backups"): every delete writes a
-- deletion_tombstones row, and rights_replay_tombstones(list) after any restore brings nothing back.
-- 0021 did this for Your data (items, one person, all, account) but the two single deletes a person
-- can make elsewhere wrote none, so a restore of an older backup brought them back:
--   * pt_report_delete (0017, Records: "remove a report saved by mistake"), and
--   * pt_medicine_delete (0019, Records > Medicines: remove one medicine with its reminders).
-- These are the only patient-initiated deletes of saved records (checked over every function in
-- 0001..0022; the rest are revocations or a clinic's own settings, see INTEGRATION-REPORT.md).
--
-- After:
--   * deletion_tombstones takes scope 'record': one record, by its id (record_id) and its kind
--     (kinds = {report} or {medicine}), with the person and who asked. Still no health details.
--   * rights_record_core(kind, id) does the delete itself; pt_report_delete and pt_medicine_delete keep
--     every check they had (who may, a report a doctor added to a visit stays, a prescribed medicine stays),
--     then call it and write the tombstone. A single report delete now also makes the stored file
--     unreadable, as the Your data report delete does (0021 rights_items_core).
--   * rights_replay_tombstones replays 'record' tombstones (and matches them by record id, so a replay
--     stays idempotent); a record that is not in the restored copy, or a person deleted since, is skipped.
--
-- Forward-only and idempotent. The table change runs as the migration owner (it owns the table, 0021);
-- the functions are created as their owner mb_definer (as 0018 and 0022 do), so this also runs on a
-- non-superuser owner (0010) and in PGlite. rights_record_core is callable by mb_definer only.
SET search_path = mb, public;

ALTER TABLE deletion_tombstones ADD COLUMN IF NOT EXISTS record_id UUID;  -- scope 'record' only; no foreign key (it outlives the row)
ALTER TABLE deletion_tombstones DROP CONSTRAINT IF EXISTS deletion_tombstones_scope_check;
ALTER TABLE deletion_tombstones ADD CONSTRAINT deletion_tombstones_scope_check CHECK (scope IN ('items','person','account','record'));
ALTER TABLE deletion_tombstones DROP CONSTRAINT IF EXISTS deletion_tombstones_record_shape;
ALTER TABLE deletion_tombstones ADD CONSTRAINT deletion_tombstones_record_shape CHECK (
  (scope = 'record') = (record_id IS NOT NULL)
  AND (scope <> 'record' OR (patient_id IS NOT NULL AND cardinality(kinds) = 1 AND kinds[1] IN ('report','medicine'))));

SET LOCAL ROLE mb_definer;

-- One saved record of one person. No identity checks here: only pt_report_delete, pt_medicine_delete and
-- the tombstone replay call it. Returns whether a row was deleted.
CREATE OR REPLACE FUNCTION rights_record_core(p_kind TEXT, p_id UUID) RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE n INT;
BEGIN
  IF p_kind = 'report' THEN
    -- a report a doctor added to a visit belongs to that visit and stays (same rule as 0017 and 0021)
    IF EXISTS (SELECT 1 FROM encounter_attachments WHERE report_id = p_id) THEN RETURN false; END IF;
    UPDATE documents SET wrapped_dek = '\x00'::bytea, deleted_at = coalesce(deleted_at, now())
     WHERE id = (SELECT document_id FROM reports WHERE id = p_id) AND NOT legal_hold AND deleted_at IS NULL;
    DELETE FROM ocr_results WHERE report_id = p_id;
    DELETE FROM reports WHERE id = p_id;  -- values go with it (ON DELETE CASCADE)
    GET DIAGNOSTICS n = ROW_COUNT;
  ELSIF p_kind = 'medicine' THEN
    -- a medicine from a doctor's signed prescription stays (same rule as 0019 and 0021)
    IF EXISTS (SELECT 1 FROM patient_medications WHERE id = p_id AND source = 'prescription') THEN RETURN false; END IF;
    DELETE FROM reminders WHERE medication_id = p_id;
    DELETE FROM patient_medications WHERE id = p_id;
    GET DIAGNOSTICS n = ROW_COUNT;
  ELSE
    RAISE EXCEPTION 'refused: unknown record kind';
  END IF;
  RETURN n > 0;
END $$;

-- 0017 pt_report_delete: the same checks and reply; the delete goes through rights_record_core and writes a tombstone.
CREATE OR REPLACE FUNCTION pt_report_delete(p_report UUID) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE o RECORD; r TEXT; n INT;
BEGIN
  SELECT * INTO o FROM reports WHERE id = p_report FOR UPDATE;
  IF o.id IS NULL OR pt_rel(o.patient_id) IS NULL THEN RAISE EXCEPTION 'not_found: no such report'; END IF;
  r := pt_need(o.patient_id, 'add_report');
  IF EXISTS (SELECT 1 FROM encounter_attachments a WHERE a.report_id = o.id) THEN
    RAISE EXCEPTION 'refused: a doctor added this report to a visit, so it stays. You can correct a value instead';
  END IF;
  SELECT count(*) INTO n FROM report_values WHERE report_id = o.id;
  PERFORM rights_record_core('report', o.id);
  INSERT INTO deletion_tombstones (tenant_id, scope, patient_id, record_id, kinds, requested_by)
    VALUES (platform_tenant(), 'record', o.patient_id, o.id, '{report}', ctx_user());
  PERFORM adm_audit(platform_tenant(), 'report.deleted', 'report', o.id::text, jsonb_build_object('values', n, 'by', r), o.patient_id);
  RETURN jsonb_build_object('ok', true, 'values', n);
END $$;

-- 0019 pt_medicine_delete: the same checks and reply; the delete goes through rights_record_core and writes a tombstone.
CREATE OR REPLACE FUNCTION pt_medicine_delete(p_mid UUID) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE m patient_medications; r TEXT; n INT;
BEGIN
  SELECT * INTO m FROM patient_medications WHERE id = p_mid;
  IF m.id IS NULL OR pt_rel(m.patient_id) IS NULL THEN RAISE EXCEPTION 'not_found: no such medicine'; END IF;
  r := pt_need(m.patient_id, 'add_medicine');
  IF m.source = 'prescription' THEN RAISE EXCEPTION 'refused: a medicine from a doctor''s signed prescription can only be changed by the doctor'; END IF;
  SELECT count(*) INTO n FROM reminders WHERE medication_id = m.id;
  PERFORM rights_record_core('medicine', m.id);
  INSERT INTO deletion_tombstones (tenant_id, scope, patient_id, record_id, kinds, requested_by)
    VALUES (platform_tenant(), 'record', m.patient_id, m.id, '{medicine}', ctx_user());
  PERFORM adm_audit(platform_tenant(), 'medicine.delete', 'medicine', m.id::text, jsonb_build_object('by', r, 'reminders_removed', n), m.patient_id);
  RETURN jsonb_build_object('ok', true, 'reminders_removed', n);
END $$;

-- 0021 rights_replay_tombstones, plus scope 'record' (input carries record_id) and the record id in the
-- already-done match. Everything else as in 0021.
CREATE OR REPLACE FUNCTION rights_replay_tombstones(p JSONB) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE t JSONB; done INT := 0; skipped INT := 0; pid UUID; uid UUID; who UUID; rec UUID;
BEGIN
  FOR t IN SELECT * FROM jsonb_array_elements(coalesce(p, '[]')) LOOP
    pid := nullif(t->>'patient_id', '')::uuid; uid := nullif(t->>'user_id', '')::uuid; who := (t->>'requested_by')::uuid;
    rec := nullif(t->>'record_id', '')::uuid;
    IF NOT EXISTS (SELECT 1 FROM users WHERE id = who)
       OR EXISTS (SELECT 1 FROM deletion_tombstones d WHERE d.scope = t->>'scope' AND d.patient_id IS NOT DISTINCT FROM pid AND d.user_id IS NOT DISTINCT FROM uid
                    AND d.record_id IS NOT DISTINCT FROM rec AND d.created_at = (t->>'created_at')::timestamptz) THEN  -- already done in this database
      skipped := skipped + 1; CONTINUE;
    END IF;
    IF t->>'scope' = 'person' AND EXISTS (SELECT 1 FROM patients WHERE id = pid AND status <> 'deleted') THEN
      PERFORM rights_erase_core(pid, who, false); done := done + 1;
    ELSIF t->>'scope' = 'items' AND EXISTS (SELECT 1 FROM patients WHERE id = pid AND status <> 'deleted') THEN
      PERFORM rights_items_core(pid, who, ARRAY(SELECT jsonb_array_elements_text(t->'kinds')), false); done := done + 1;
    ELSIF t->>'scope' = 'account' AND EXISTS (SELECT 1 FROM users WHERE id = uid AND status <> 'deleted') THEN
      PERFORM rights_close_core(uid, false); done := done + 1;
    ELSIF t->>'scope' = 'record' AND rec IS NOT NULL AND EXISTS (SELECT 1 FROM patients WHERE id = pid AND status <> 'deleted')
          AND rights_record_core(t->'kinds'->>0, rec) THEN
      done := done + 1;
    ELSE skipped := skipped + 1; CONTINUE;
    END IF;
    INSERT INTO deletion_tombstones (tenant_id, scope, patient_id, user_id, record_id, kinds, requested_by, created_at)
      VALUES (platform_tenant(), t->>'scope', pid, uid, rec, ARRAY(SELECT jsonb_array_elements_text(coalesce(t->'kinds', '[]'))), who, coalesce((t->>'created_at')::timestamptz, now()));
  END LOOP;
  PERFORM adm_audit(platform_tenant(), 'tombstones.replay', 'deletion', NULL, jsonb_build_object('replayed', done, 'skipped', skipped), NULL);
  RETURN jsonb_build_object('replayed', done, 'skipped', skipped);
END $$;

-- The core is never callable by the API role (only through the two pt_ functions above or a restore).
REVOKE ALL ON FUNCTION rights_record_core(TEXT, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rights_record_core(TEXT, UUID) TO mb_definer;

RESET ROLE;

SELECT mb_meta.apply_definer_exemptions();
