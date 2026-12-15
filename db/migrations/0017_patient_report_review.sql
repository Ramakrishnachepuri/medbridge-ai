-- MedBridge SaaS | 0017: patient reports read on the person's own device (PDF, photo, phone camera),
-- reviewed, saved, corrected later and removed (v1 parity, UAT-03). The file never leaves the device:
-- pdf.js and tesseract.js run in the browser and only the values the person confirms arrive here.
-- No new table: report_values gains who corrected a value and when, so the existing row security and
-- the zz_definer_all policies (0010) cover everything. Every action is one SECURITY DEFINER function
-- with the same checks as 0014 (owner, or a family member with manage_records) and an audit row.
SET search_path = mb, public;

ALTER TABLE report_values ADD COLUMN IF NOT EXISTS corrected_at TIMESTAMPTZ;
ALTER TABLE report_values ADD COLUMN IF NOT EXISTS corrected_by UUID REFERENCES users(id);

-- One value as the person confirmed it. Shared by add and correct so both validate the same way.
-- v: {name, value_text, unit, ref_low, ref_high, ref_text, unreadable, test_id}
CREATE OR REPLACE FUNCTION pt_value_checked(v JSONB) RETURNS JSONB LANGUAGE plpgsql IMMUTABLE SET search_path = mb, public AS $$
DECLARE num NUMERIC; txt TEXT; lo NUMERIC; hi NUMERIC; unread BOOLEAN; tid TEXT; rtext TEXT;
BEGIN
  IF jsonb_typeof(v) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'refused: every value needs a test name'; END IF;
  IF length(trim(coalesce(v->>'name', ''))) NOT BETWEEN 1 AND 80 THEN RAISE EXCEPTION 'refused: every value needs a test name'; END IF;
  unread := coalesce((v->>'unreadable')::boolean, false);
  txt := trim(coalesce(v->>'value_text', ''));
  IF length(txt) > 40 OR length(coalesce(v->>'unit', '')) > 20 THEN RAISE EXCEPTION 'refused: a value or unit is too long'; END IF;
  num := NULL;
  IF NOT unread THEN
    IF txt ~ '^[<>]?\s*-?[0-9]+(\.[0-9]+)?$' THEN num := regexp_replace(txt, '[<>\s]', '', 'g')::numeric;
    ELSIF txt = '' THEN RAISE EXCEPTION 'refused: type the value, or mark it unreadable'; END IF;
  ELSE txt := ''; END IF;  -- unreadable values are never guessed
  BEGIN lo := nullif(v->>'ref_low', '')::numeric; hi := nullif(v->>'ref_high', '')::numeric;
  EXCEPTION WHEN others THEN RAISE EXCEPTION 'refused: the range on the report must be numbers'; END;
  IF lo IS NOT NULL AND hi IS NOT NULL AND lo > hi THEN RAISE EXCEPTION 'refused: the low end of the range is above the high end'; END IF;
  tid := CASE WHEN coalesce(v->>'test_id', '') ~ '^[a-z0-9_]{1,40}$' THEN v->>'test_id' END;
  rtext := nullif(left(trim(coalesce(v->>'ref_text', '')), 60), '');
  RETURN jsonb_build_object('name', trim(v->>'name'), 'value', num, 'value_text', txt,
    'comparator', CASE WHEN txt ~ '^<' THEN '<' WHEN txt ~ '^>' THEN '>' END, 'unit', trim(coalesce(v->>'unit', '')),
    'ref_low', lo, 'ref_high', hi, 'ref_text', rtext,
    'unreadable', unread, 'flag', CASE WHEN unread THEN 'unknown' ELSE pt_flag(num, lo, hi) END, 'test_id', tid);
END $$;

-- Correct one saved value (a misread number, a wrong unit or range). The audit row names which parts
-- changed, never the values themselves.
CREATE OR REPLACE FUNCTION pt_report_value_correct(p_value UUID, p JSONB) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE o RECORD; r TEXT; c JSONB; changed TEXT[] := '{}';
BEGIN
  SELECT * INTO o FROM report_values WHERE id = p_value FOR UPDATE;
  IF o.id IS NULL OR pt_rel(o.patient_id) IS NULL THEN RAISE EXCEPTION 'not_found: no such value'; END IF;
  r := pt_need(o.patient_id, 'add_report');
  c := pt_value_checked(p || jsonb_build_object('test_id', coalesce(p->>'test_id', o.test_id)));
  IF c->>'name' IS DISTINCT FROM o.name THEN changed := array_append(changed, 'name'); END IF;
  IF c->>'value_text' IS DISTINCT FROM o.value_text OR (c->>'unreadable')::boolean IS DISTINCT FROM o.unreadable THEN changed := array_append(changed, 'value'); END IF;
  IF c->>'unit' IS DISTINCT FROM o.unit THEN changed := array_append(changed, 'unit'); END IF;
  IF (c->>'ref_low')::numeric IS DISTINCT FROM o.ref_low OR (c->>'ref_high')::numeric IS DISTINCT FROM o.ref_high THEN changed := array_append(changed, 'range'); END IF;
  IF cardinality(changed) = 0 THEN RAISE EXCEPTION 'refused: nothing was changed'; END IF;
  UPDATE report_values SET name = c->>'name', value = (c->>'value')::numeric, value_text = c->>'value_text', comparator = c->>'comparator',
         unit = c->>'unit', ref_low = (c->>'ref_low')::numeric, ref_high = (c->>'ref_high')::numeric,
         ref_text = CASE WHEN 'range' = ANY(changed) THEN NULL ELSE o.ref_text END, unreadable = (c->>'unreadable')::boolean,
         flag = c->>'flag', test_id = c->>'test_id', provenance = 'human', corrected_at = now(), corrected_by = ctx_user()
   WHERE id = o.id;
  UPDATE reports SET updated_at = now() WHERE id = o.report_id;
  PERFORM adm_audit(platform_tenant(), 'report.value.corrected', 'report', o.report_id::text, jsonb_build_object('value', o.id, 'changed', to_jsonb(changed), 'by', r), o.patient_id);
  RETURN jsonb_build_object('id', o.id, 'flag', c->>'flag', 'changed', to_jsonb(changed));
END $$;

-- Remove a report the person saved by mistake (v1 had Delete report). A report a doctor attached to a
-- consultation stays, so the visit record keeps what the doctor saw.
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
  DELETE FROM ocr_results WHERE report_id = o.id;
  DELETE FROM reports WHERE id = o.id;  -- values go with it (ON DELETE CASCADE)
  PERFORM adm_audit(platform_tenant(), 'report.deleted', 'report', o.id::text, jsonb_build_object('values', n, 'by', r), o.patient_id);
  RETURN jsonb_build_object('ok', true, 'values', n);
END $$;

-- pt_report_add and pt_records already exist (0014) and belong to mb_definer, so they are replaced as
-- their owner (as 0014 section 2), which also works on a non-superuser owner.
SET LOCAL ROLE mb_definer;
-- Add: as 0014, plus where the values were read (pdf, image or typed), the lab catalog id of each test
-- (for trends and explanations) and, per value, whether the person changed what the reader found.
-- p: {report_date, lab_name, source, values: [{name, value_text, unit, ref_low, ref_high, unreadable, test_id, edited}]}
CREATE OR REPLACE FUNCTION pt_report_add(p_patient UUID, p JSONB) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE r TEXT; rid UUID; d DATE; v JSONB; c JSONB; n INT := 0; src TEXT;
BEGIN
  r := pt_need(p_patient, 'add_report');
  BEGIN d := (p->>'report_date')::date; EXCEPTION WHEN others THEN RAISE EXCEPTION 'refused: please give the date on the report'; END;
  IF d IS NULL OR d > current_date OR d < DATE '1900-01-01' THEN RAISE EXCEPTION 'refused: the report date must be today or earlier'; END IF;
  IF length(coalesce(p->>'lab_name', '')) > 120 THEN RAISE EXCEPTION 'refused: the lab name is too long'; END IF;
  IF jsonb_typeof(p->'values') IS DISTINCT FROM 'array' OR jsonb_array_length(p->'values') NOT BETWEEN 1 AND 60 THEN
    RAISE EXCEPTION 'refused: add between 1 and 60 values';
  END IF;
  src := CASE WHEN p->>'source' IN ('pdf','image') THEN p->>'source' ELSE 'manual' END;
  INSERT INTO reports (tenant_id, patient_id, report_date, lab_name, source, confirmed_by, confirmed_at)
    VALUES (platform_tenant(), p_patient, d, nullif(trim(p->>'lab_name'), ''), src, ctx_user(), now()) RETURNING id INTO rid;
  FOR v IN SELECT * FROM jsonb_array_elements(p->'values') LOOP
    c := pt_value_checked(v);
    INSERT INTO report_values (tenant_id, report_id, patient_id, test_id, name, value, value_text, comparator, unit, ref_low, ref_high, ref_text, unreadable, flag, provenance)
      VALUES (platform_tenant(), rid, p_patient, c->>'test_id', c->>'name', (c->>'value')::numeric, c->>'value_text', c->>'comparator', c->>'unit',
              (c->>'ref_low')::numeric, (c->>'ref_high')::numeric, c->>'ref_text', (c->>'unreadable')::boolean, c->>'flag',
              CASE WHEN src = 'manual' OR coalesce((v->>'edited')::boolean, false) THEN 'human'::provenance ELSE 'device_ocr'::provenance END);
    n := n + 1;
  END LOOP;
  PERFORM adm_audit(platform_tenant(), 'report.add', 'report', rid::text, jsonb_build_object('values', n, 'by', r, 'source', src), p_patient);
  RETURN jsonb_build_object('id', rid, 'values', n);
END $$;

-- Records: as 0014, plus each value's id (to correct it), its lab catalog id and whether it was corrected.
-- Seeded review data (source 'demo') is labelled as made-up sample data.
CREATE OR REPLACE FUNCTION pt_records(p UUID) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE r TEXT; out JSONB;
BEGIN
  r := pt_need(p);
  out := jsonb_build_object('patient_id', p, 'relation', r, 'my_scopes', to_jsonb(pt_scopes(p)),
    'reports', CASE WHEN pt_can(p, 'reports') THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'report_date', x.report_date, 'lab_name', x.lab_name, 'source', x.source,
        'label', CASE x.source WHEN 'manual' THEN 'patient_entered' WHEN 'demo' THEN 'sample_data' ELSE 'device_ocr_confirmed' END,
        'values', coalesce((SELECT jsonb_agg(jsonb_build_object('id', v.id, 'test_id', v.test_id, 'name', v.name, 'value', v.value, 'value_text', v.value_text, 'comparator', v.comparator,
              'unit', v.unit, 'ref_low', v.ref_low, 'ref_high', v.ref_high, 'ref_text', v.ref_text, 'unreadable', v.unreadable, 'flag', v.flag, 'provenance', v.provenance,
              'corrected', v.corrected_at IS NOT NULL) ORDER BY v.created_at, v.name) FROM report_values v WHERE v.report_id = x.id), '[]'::jsonb))
        ORDER BY x.report_date DESC, x.created_at DESC) FROM reports x WHERE x.patient_id = p), '[]'::jsonb) END,
    'medicines', CASE WHEN pt_can(p, 'medicines') THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id', m.id, 'name_as_written', m.name_as_written, 'schedule_text', m.schedule_text,
        'source', m.source, 'start_on', m.start_on, 'end_on', m.end_on, 'provenance', m.provenance) ORDER BY m.created_at) FROM patient_medications m WHERE m.patient_id = p), '[]'::jsonb) END,
    'prescriptions', CASE WHEN pt_can(p, 'prescriptions') THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'status', x.status, 'signed_at', x.signed_at,
        'doctor_name', d.display_name, 'registration', d.council || ' ' || d.registration_number, 'items', (SELECT count(*) FROM prescription_items i WHERE i.prescription_id = x.id)) ORDER BY x.signed_at DESC)
        FROM prescriptions x JOIN doctors d ON d.id = x.doctor_id WHERE x.patient_id = p AND x.status IN ('signed','issued')), '[]'::jsonb) END);
  PERFORM adm_audit(platform_tenant(), CASE WHEN r = 'owner' THEN 'records.read' ELSE 'family.records.read' END, 'patient', p::text,
    jsonb_build_object('reports', out->'reports' IS NOT NULL AND out->'reports' <> 'null'::jsonb, 'medicines', out->'medicines' <> 'null'::jsonb), p);
  RETURN out;
END $$;

REVOKE ALL ON FUNCTION pt_report_add(UUID, JSONB) FROM PUBLIC;
REVOKE ALL ON FUNCTION pt_records(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pt_report_add(UUID, JSONB) TO mb_app, mb_definer;
GRANT EXECUTE ON FUNCTION pt_records(UUID) TO mb_app, mb_definer;
RESET ROLE;

DO $$ DECLARE f RECORD; BEGIN
  FOR f IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'mb' AND p.proname IN ('pt_value_checked', 'pt_report_value_correct', 'pt_report_delete') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO mb_app, mb_definer', f.sig);
  END LOOP;
END $$;

SELECT mb_meta.apply_definer_exemptions();
