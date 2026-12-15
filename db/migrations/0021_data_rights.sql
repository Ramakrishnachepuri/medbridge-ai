-- MedBridge SaaS | M9 restore (WP-D), migration 0021: the v1.1.1 data controls in the patient workspace.
-- Synthetic data only. No new table: deletion_requests (0001) records each deletion, feature_flags holds
-- the one owner setting, every other table keeps its forced RLS.
--
--   * One setting, privacy.keep_doctor_signed_records (default ON). When a person deletes their data,
--     the records doctors wrote and signed for them (visit notes, prescriptions, care plans, problems,
--     readings, attachments) are kept by default, because they are the doctor's record of care. Whether
--     and how long they must be kept is an OWNER DECISION (legal advice needed); MedBridge makes no legal
--     claim here. A platform admin changes the setting through the existing flag screen (step-up, audited).
--   * pt_erase_person(env, patient): the person (or the guardian of a family profile) deletes one person
--     at once. Removed: reports and their values, read-on-phone results, the medicine list (not the
--     doctor's prescriptions), reminders, family and caregiver links, profile notes and conditions, the
--     reason typed for visits; future visits are cancelled; consents are withdrawn (which ends every
--     doctor's and family member's access straight away); files the person uploaded are made unreadable.
--     Kept: visit times and payments (clinic business records), the audit trail (who did what and when,
--     no health details), files under legal hold, and, with the setting on, doctor-signed records. With
--     nothing kept the name and date of birth are erased too; with doctor records kept they stay so the
--     doctor's record still says whose it is (owner decision). The profile disappears from the person's list.
--   * pt_erase_all(env): the same for every person the caller owns or looks after.
--   * pt_import(patient, payload): confirmed import of reports and medicines from a backup file (a FHIR
--     export or a v1.1.1 backup, read on the device); the same rules as typing them in; the same backup
--     twice adds nothing twice (legacy ids).
SET search_path = mb, public;

INSERT INTO feature_flags (key, description, default_value) VALUES
 ('privacy.keep_doctor_signed_records', 'When a person deletes their data, keep the records doctors signed for them (notes, prescriptions, care plans, readings). On by default; the owner decides with legal advice.', 'true')
ON CONFLICT (key) DO NOTHING;

-- The setting's value in this environment (an environment-wide override, else the default).
CREATE OR REPLACE FUNCTION flag_eff(p_key TEXT, p_env TEXT) RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT coalesce((SELECT o.value FROM flag_overrides o WHERE o.flag_key = p_key AND o.environment = p_env AND o.tenant_id IS NULL ORDER BY o.created_at DESC LIMIT 1),
                  (SELECT f.default_value FROM feature_flags f WHERE f.key = p_key)) $$;

CREATE OR REPLACE FUNCTION pt_keep_signed(p_env TEXT) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT coalesce((flag_eff('privacy.keep_doctor_signed_records', p_env) #>> '{}')::boolean, true) $$;

-- 0014 pt_rel, one change: a deleted person is nobody's any more. Every patient route asks pt_need (which
-- asks pt_rel) first, so after a delete nobody, not even the person or their guardian, reads or adds
-- anything for that profile again. Doctors' kept records stay readable only under their own rules.
-- It belongs to mb_definer (0010), so it is replaced as its owner, which also works on a non-superuser owner.
SET LOCAL ROLE mb_definer;
CREATE OR REPLACE FUNCTION pt_rel(p UUID) RETURNS TEXT LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT CASE WHEN ctx_user() IS NULL THEN NULL
              WHEN NOT EXISTS (SELECT 1 FROM patients x WHERE x.id = p AND x.status <> 'deleted') THEN NULL
              WHEN is_owner(p) THEN 'owner'
              WHEN EXISTS (SELECT 1 FROM family_links f WHERE f.patient_id = p AND f.member_user_id = ctx_user() AND f.status = 'active'
                             AND (f.expires_at IS NULL OR f.expires_at > now()) AND consent_live(f.consent_id)) THEN 'family'
         END $$;
RESET ROLE;

-- 0004 rx_item_guard (the current version: tenant match, TPG check, list at issue, ai_edited), unchanged
-- except one case: the erasure function (running as mb_definer, inside rights_erase_core, which sets
-- app.erasing to the patient for this transaction only) may delete the items of that patient's
-- prescriptions when the owner turned the keep setting off. The API role mb_app can never take this
-- path, and no other function deletes prescription items.
CREATE OR REPLACE FUNCTION rx_item_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r prescriptions; lst tm_list; v TEXT;
BEGIN
  SELECT * INTO r FROM prescriptions WHERE id = coalesce(NEW.prescription_id, OLD.prescription_id);
  IF TG_OP = 'DELETE' AND current_user = 'mb_definer' AND current_setting('app.erasing', true) = r.patient_id::text THEN RETURN OLD; END IF;
  IF r.status NOT IN ('ai_draft','draft') THEN RAISE EXCEPTION 'items are locked once a prescription is approved'; END IF;
  IF TG_OP <> 'DELETE' THEN
    IF NEW.tenant_id <> r.tenant_id THEN RAISE EXCEPTION 'item tenant does not match its prescription'; END IF;
    v := tpg_check(NEW.medicine_id, r.encounter_id);
    IF v IS NOT NULL THEN RAISE EXCEPTION '%', v; END IF;
    SELECT tm_list INTO lst FROM medicine_catalog WHERE id = NEW.medicine_id;
    NEW.tm_list_at_issue := lst;
    IF TG_OP = 'UPDATE' AND NEW.provenance = 'ai' AND (NEW.dose_text, NEW.frequency_text, NEW.name_as_written, NEW.medicine_id) IS DISTINCT FROM (OLD.dose_text, OLD.frequency_text, OLD.name_as_written, OLD.medicine_id) THEN
      NEW.provenance := 'ai_edited';
    END IF;
  END IF;
  RETURN coalesce(NEW, OLD);
END $$;

CREATE OR REPLACE FUNCTION rights_erase_core(p_env TEXT, p UUID) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE keep BOOLEAN; rid UUID; c JSONB := '{}'::jsonb; n INT; kept TEXT[] := ARRAY['audit']; signed INT; held INT; enc UUID[];
BEGIN
  keep := pt_keep_signed(p_env);
  INSERT INTO deletion_requests (tenant_id, patient_id, requested_by, status) VALUES (platform_tenant(), p, ctx_user(), 'in_progress') RETURNING id INTO rid;
  PERFORM set_config('app.erasing', p::text, true);
  SELECT coalesce(array_agg(id), '{}') INTO enc FROM encounters WHERE patient_id = p;

  -- what doctors wrote: kept with the setting on, removed with it off
  SELECT (SELECT count(*) FROM clinical_notes WHERE patient_id = p AND status IN ('signed','amended'))
       + (SELECT count(*) FROM prescriptions WHERE patient_id = p AND status IN ('signed','issued','revoked'))
       + (SELECT count(*) FROM care_plan_items WHERE patient_id = p) + (SELECT count(*) FROM patient_problems WHERE patient_id = p)
       + (SELECT count(*) FROM patient_vitals WHERE patient_id = p) + (SELECT count(*) FROM encounter_attachments WHERE patient_id = p)
    INTO signed;
  IF NOT keep THEN
    DELETE FROM care_plan_items WHERE patient_id = p; GET DIAGNOSTICS n = ROW_COUNT; c := c || jsonb_build_object('care_plan_items', n);
    DELETE FROM encounter_attachments WHERE patient_id = p; GET DIAGNOSTICS n = ROW_COUNT; c := c || jsonb_build_object('attachments', n);
    DELETE FROM patient_vitals WHERE patient_id = p; GET DIAGNOSTICS n = ROW_COUNT; c := c || jsonb_build_object('readings', n);
    DELETE FROM patient_problems WHERE patient_id = p; GET DIAGNOSTICS n = ROW_COUNT; c := c || jsonb_build_object('problems', n);
    DELETE FROM patient_allergies WHERE patient_id = p;
    DELETE FROM scribe_transcripts WHERE patient_id = p;
    DELETE FROM patient_medications WHERE patient_id = p AND source = 'prescription';
    DELETE FROM prescription_items WHERE prescription_id IN (SELECT id FROM prescriptions WHERE patient_id = p);
    DELETE FROM prescriptions WHERE patient_id = p; GET DIAGNOSTICS n = ROW_COUNT; c := c || jsonb_build_object('prescriptions', n);
    DELETE FROM clinical_notes WHERE patient_id = p; GET DIAGNOSTICS n = ROW_COUNT; c := c || jsonb_build_object('notes', n);
    DELETE FROM recording_consents WHERE patient_id = p;
    DELETE FROM ai_runs WHERE encounter_id = ANY (enc);
    DELETE FROM encounters WHERE patient_id = p; GET DIAGNOSTICS n = ROW_COUNT; c := c || jsonb_build_object('encounters', n);
    signed := 0;
  ELSIF signed > 0 THEN
    kept := kept || 'doctor_signed_records'::text;
  END IF;

  -- what the person and their family entered
  DELETE FROM reminders WHERE patient_id = p; GET DIAGNOSTICS n = ROW_COUNT; c := c || jsonb_build_object('reminders', n);
  DELETE FROM patient_medications WHERE patient_id = p AND source <> 'prescription'; GET DIAGNOSTICS n = ROW_COUNT; c := c || jsonb_build_object('medicines', n);
  DELETE FROM ocr_results WHERE patient_id = p AND (report_id IS NULL OR report_id NOT IN (SELECT report_id FROM encounter_attachments WHERE report_id IS NOT NULL));
  DELETE FROM reports WHERE patient_id = p AND id NOT IN (SELECT report_id FROM encounter_attachments WHERE report_id IS NOT NULL); GET DIAGNOSTICS n = ROW_COUNT; c := c || jsonb_build_object('reports', n);
  IF EXISTS (SELECT 1 FROM reports WHERE patient_id = p) THEN kept := kept || 'reports_attached_by_a_doctor'::text; END IF;
  -- files: unreadable (the wrapped key is erased) unless under legal hold or kept as a doctor's record
  UPDATE documents SET wrapped_dek = '\x00'::bytea, deleted_at = coalesce(deleted_at, now())
   WHERE patient_id = p AND NOT legal_hold AND deleted_at IS NULL
     AND (NOT keep OR kind NOT IN ('prescription_pdf','discharge_summary','imaging'))
     AND id NOT IN (SELECT document_id FROM encounter_attachments WHERE document_id IS NOT NULL);
  GET DIAGNOSTICS n = ROW_COUNT; c := c || jsonb_build_object('files', n);
  SELECT count(*) INTO held FROM documents WHERE patient_id = p AND legal_hold;
  IF held > 0 THEN kept := kept || 'files_under_legal_hold'::text; END IF;
  -- access ends now: family and caregiver links go, doctor access ends, consents are withdrawn
  DELETE FROM family_links WHERE patient_id = p; GET DIAGNOSTICS n = ROW_COUNT; c := c || jsonb_build_object('family_links', n);
  UPDATE access_grants SET status = 'revoked', revoked_at = now() WHERE patient_id = p AND status IN ('pending','active');
  GET DIAGNOSTICS n = ROW_COUNT; c := c || jsonb_build_object('doctor_access_ended', n);
  UPDATE appointments SET status = 'cancelled_by_patient', cancelled_at = now()
   WHERE patient_id = p AND status IN ('pending_payment','confirmed') AND slot_id IN (SELECT id FROM slots WHERE starts_at > now());
  GET DIAGNOSTICS n = ROW_COUNT; c := c || jsonb_build_object('future_visits_cancelled', n);
  UPDATE slots SET status = 'open' WHERE status = 'booked' AND starts_at > now() AND id IN (SELECT slot_id FROM appointments WHERE patient_id = p AND status = 'cancelled_by_patient');
  UPDATE appointments SET reason_enc = NULL WHERE patient_id = p AND reason_enc IS NOT NULL;
  IF EXISTS (SELECT 1 FROM appointments WHERE patient_id = p) THEN kept := kept || 'visit_times_and_payments'::text; END IF;
  UPDATE consents SET withdrawn_at = now() WHERE patient_id = p AND withdrawn_at IS NULL; GET DIAGNOSTICS n = ROW_COUNT; c := c || jsonb_build_object('consents_withdrawn', n);
  -- the profile: details always go; the name and date of birth too when nothing a doctor signed is kept
  UPDATE patients SET notes_enc = NULL, abha_number_enc = NULL, sex = NULL, relationship = NULL, status = 'deleted',
         display_name_enc = CASE WHEN signed > 0 THEN display_name_enc ELSE '\x'::bytea END,
         dob = CASE WHEN signed > 0 THEN dob END, age_years = CASE WHEN signed > 0 THEN age_years END
   WHERE id = p;
  UPDATE deletion_requests SET status = CASE WHEN array_length(kept, 1) > 1 THEN 'partially_retained' ELSE 'done' END,
         retained_reason = array_to_string(kept, ',') WHERE id = rid;
  PERFORM set_config('app.erasing', '', true);
  PERFORM adm_audit(platform_tenant(), 'patient.erase', 'patient', p::text, jsonb_build_object('deleted', c, 'kept', to_jsonb(kept), 'keep_signed', keep, 'request', rid), p);
  RETURN jsonb_build_object('patient_id', p, 'request_id', rid, 'status', CASE WHEN array_length(kept, 1) > 1 THEN 'partially_retained' ELSE 'done' END,
                            'deleted', c, 'kept', to_jsonb(kept), 'keep_signed', keep);
END $$;

CREATE OR REPLACE FUNCTION pt_erase_person(p_env TEXT, p_patient UUID) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  IF pt_need(p_patient) <> 'owner' THEN RAISE EXCEPTION 'forbidden: only the person, or the one who looks after their profile, can delete it'; END IF;
  IF NOT EXISTS (SELECT 1 FROM patients WHERE id = p_patient AND status = 'active') THEN RAISE EXCEPTION 'not_found: this person was already deleted'; END IF;
  RETURN rights_erase_core(p_env, p_patient);
END $$;

CREATE OR REPLACE FUNCTION pt_erase_all(p_env TEXT) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE x RECORD; out JSONB := '[]'::jsonb;
BEGIN
  IF ctx_user() IS NULL THEN RAISE EXCEPTION 'forbidden: please sign in'; END IF;
  FOR x IN SELECT id FROM patients WHERE ctx_user() IN (owner_user_id, guardian_user_id) AND status = 'active' ORDER BY created_at LOOP
    out := out || jsonb_build_array(rights_erase_core(p_env, x.id));
  END LOOP;
  IF jsonb_array_length(out) = 0 THEN RAISE EXCEPTION 'refused: there is nothing of yours to delete'; END IF;
  RETURN out;
END $$;

-- Confirmed import into one person. p: {format: fhir | v1_backup, reports: [{legacy_id, report_date,
-- lab_name, values: [...]}], medicines: [{legacy_id, name, strength, instructions, times, start_on,
-- end_on, notes}]}. The person ticked what to add; every value is checked as if typed.
CREATE OR REPLACE FUNCTION pt_import(p_patient UUID, p JSONB) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE r TEXT; rep JSONB; m JSONB; v JSONB; rid UUID; d DATE; nr INT := 0; nv INT := 0; nm INT := 0; skip INT := 0; num NUMERIC; txt TEXT; lo NUMERIC; hi NUMERIC; unread BOOLEAN; lid TEXT; mid UUID;
BEGIN
  r := pt_need(p_patient);
  IF coalesce(p->>'format', '') NOT IN ('fhir','v1_backup') THEN RAISE EXCEPTION 'refused: this is not a MedBridge or FHIR backup file'; END IF;
  IF jsonb_array_length(coalesce(p->'reports', '[]')) > 200 OR jsonb_array_length(coalesce(p->'medicines', '[]')) > 200 THEN RAISE EXCEPTION 'refused: a backup can add at most 200 reports and 200 medicines at a time'; END IF;
  IF jsonb_array_length(coalesce(p->'reports', '[]')) > 0 THEN PERFORM pt_need(p_patient, 'add_report'); END IF;
  IF jsonb_array_length(coalesce(p->'medicines', '[]')) > 0 THEN PERFORM pt_need(p_patient, 'add_medicine'); END IF;
  FOR rep IN SELECT * FROM jsonb_array_elements(coalesce(p->'reports', '[]')) LOOP
    lid := nullif(left(rep->>'legacy_id', 80), '');
    IF lid IS NOT NULL AND EXISTS (SELECT 1 FROM reports WHERE patient_id = p_patient AND legacy_device_id = lid) THEN skip := skip + 1; CONTINUE; END IF;
    BEGIN d := (rep->>'report_date')::date; EXCEPTION WHEN others THEN RAISE EXCEPTION 'refused: a report in the file has no real date'; END;
    IF d IS NULL OR d > current_date OR d < DATE '1900-01-01' THEN RAISE EXCEPTION 'refused: a report date in the file is in the future or missing'; END IF;
    IF jsonb_typeof(rep->'values') IS DISTINCT FROM 'array' OR jsonb_array_length(rep->'values') NOT BETWEEN 1 AND 60 THEN RAISE EXCEPTION 'refused: each report needs between 1 and 60 values'; END IF;
    INSERT INTO reports (tenant_id, patient_id, report_date, lab_name, source, confirmed_by, confirmed_at, legacy_device_id)
      VALUES (platform_tenant(), p_patient, d, nullif(left(trim(coalesce(rep->>'lab_name', '')), 120), ''), 'imported', ctx_user(), now(), lid) RETURNING id INTO rid;
    nr := nr + 1;
    FOR v IN SELECT * FROM jsonb_array_elements(rep->'values') LOOP
      IF length(trim(coalesce(v->>'name', ''))) NOT BETWEEN 1 AND 80 THEN RAISE EXCEPTION 'refused: every value needs a test name'; END IF;
      unread := coalesce((v->>'unreadable')::boolean, false);
      txt := trim(coalesce(v->>'value_text', ''));
      IF length(txt) > 40 OR length(coalesce(v->>'unit', '')) > 20 THEN RAISE EXCEPTION 'refused: a value or unit in the file is too long'; END IF;
      num := NULL;
      IF NOT unread THEN
        IF txt ~ '^[<>]?\s*-?[0-9]+(\.[0-9]+)?$' THEN num := regexp_replace(txt, '[<>\s]', '', 'g')::numeric;
        ELSIF txt = '' THEN unread := true; END IF;  -- never guessed: an empty value is kept as unreadable
      ELSE txt := ''; END IF;
      BEGIN lo := nullif(v->>'ref_low', '')::numeric; hi := nullif(v->>'ref_high', '')::numeric;
      EXCEPTION WHEN others THEN RAISE EXCEPTION 'refused: a range in the file is not a number'; END;
      IF lo IS NOT NULL AND hi IS NOT NULL AND lo > hi THEN lo := NULL; hi := NULL; END IF;
      INSERT INTO report_values (tenant_id, report_id, patient_id, name, value, value_text, comparator, unit, ref_low, ref_high, unreadable, flag, provenance)
        VALUES (platform_tenant(), rid, p_patient, trim(v->>'name'), num, CASE WHEN unread THEN '' ELSE txt END, CASE WHEN txt ~ '^<' THEN '<' WHEN txt ~ '^>' THEN '>' END,
                coalesce(v->>'unit', ''), lo, hi, unread, CASE WHEN unread THEN 'unknown' ELSE pt_flag(num, lo, hi) END, 'imported');
      nv := nv + 1;
    END LOOP;
  END LOOP;
  FOR m IN SELECT * FROM jsonb_array_elements(coalesce(p->'medicines', '[]')) LOOP
    lid := nullif(left(m->>'legacy_id', 80), '');
    IF lid IS NOT NULL AND EXISTS (SELECT 1 FROM patient_medications WHERE patient_id = p_patient AND legacy_device_id = lid) THEN skip := skip + 1; CONTINUE; END IF;
    mid := (pt_medicine_save(p_patient, NULL, (m - 'legacy_id') || jsonb_build_object('origin', 'imported'))->>'id')::uuid;
    UPDATE patient_medications SET legacy_device_id = lid WHERE id = mid;
    nm := nm + 1;
  END LOOP;
  PERFORM adm_audit(platform_tenant(), 'record.import', 'patient', p_patient::text, jsonb_build_object('format', p->>'format', 'reports', nr, 'values', nv, 'medicines', nm, 'skipped', skip, 'by', r), p_patient);
  RETURN jsonb_build_object('reports', nr, 'values', nv, 'medicines', nm, 'skipped', skip);
END $$;

DO $$ DECLARE f RECORD; BEGIN
  FOR f IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'mb' AND p.proname IN ('flag_eff','pt_keep_signed','pt_erase_person','pt_erase_all','pt_import') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO mb_app, mb_definer', f.sig);
  END LOOP;
END $$;
-- The erasure itself is never callable by the API role: only through pt_erase_person / pt_erase_all,
-- which check who the caller is to the person first.
REVOKE ALL ON FUNCTION rights_erase_core(TEXT, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rights_erase_core(TEXT, UUID) TO mb_definer;

SELECT mb_meta.apply_definer_exemptions();
