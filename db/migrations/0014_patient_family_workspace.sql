-- MedBridge SaaS | M5 migration 0014: Patient and Family workspace. Synthetic data only.
--
-- Design (same pattern as 0013): every new patient or family action is one SECURITY DEFINER function
-- (pt_* for the patient and the people they share with). Each one checks who the caller is to the
-- patient (owner or guardian, or a family member with an active link, a live consent and the scope the
-- action needs), validates the input, makes the change and writes its own audit row. The FastAPI routes
-- (backend/medbridge/saas/patient.py) and the in-browser demo (frontend/src/demo-env/pglitePatient.ts)
-- call the same functions, so the rules live in one place. No new table: the functions work on the
-- existing tables, which keep their forced RLS.
--
-- Refusals use the 0013 prefixes: 'forbidden: ' 403 | 'not_found: ' 404 | 'consent_required: ' 403 |
-- anything else ('refused: ') 409.
-- Names and booking reasons are encrypted columns: the functions never decrypt; the API (fieldcrypt)
-- and the demo adapter add names, and pass an already sealed reason.
SET search_path = mb, public;

-- ---------------------------------------------------------------------
-- 1. Appointments: a cancelled appointment no longer holds its slot, so the slot can be booked again
--    (rebooking after a clinic cancels, or after the patient cancels). One live appointment per slot.
-- ---------------------------------------------------------------------
ALTER TABLE appointments DROP CONSTRAINT appointments_slot_id_key;
CREATE UNIQUE INDEX appointments_one_live_per_slot ON appointments (slot_id)
  WHERE status NOT IN ('cancelled_by_patient','cancelled_by_clinic','refunded');
ALTER TABLE appointments ADD COLUMN rebooked_from UUID REFERENCES appointments(id);
ALTER TABLE appointments ADD COLUMN cancelled_at TIMESTAMPTZ;
CREATE UNIQUE INDEX appointments_rebooked_once ON appointments (rebooked_from)
  WHERE rebooked_from IS NOT NULL AND status NOT IN ('cancelled_by_patient','cancelled_by_clinic','refunded');

-- ---------------------------------------------------------------------
-- 2. Clinic cancellation frees the slot (M4 kept it blocked; rebooking is now possible). Same function
--    as 0013 otherwise: the doctor's access that came with the appointment ends with it.
--    Replaced as its owner, mb_definer (as 0013 section 3), so this runs on a non-superuser owner too.
-- ---------------------------------------------------------------------
SET LOCAL ROLE mb_definer;
CREATE OR REPLACE FUNCTION adm_set_appointment_status(p_appt UUID, p_status TEXT) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE a RECORD; g INT; freed BOOLEAN := false;
BEGIN
  PERFORM adm_need('appointment.read');
  IF NOT adm_has('front_desk','doctor_assistant','tenant_admin') THEN RAISE EXCEPTION 'forbidden: you do not have access to this'; END IF;
  SELECT ap.*, s.starts_at INTO a FROM appointments ap JOIN slots s ON s.id = ap.slot_id WHERE ap.id = p_appt AND ap.tenant_id = ctx_tenant() FOR UPDATE OF ap;
  IF a.id IS NULL THEN RAISE EXCEPTION 'not_found: no such appointment here'; END IF;
  IF p_status = 'no_show' THEN
    IF a.status NOT IN ('confirmed','checked_in') OR a.starts_at >= now() THEN RAISE EXCEPTION 'refused: mark a no-show only after the start time of a confirmed appointment'; END IF;
  ELSIF p_status = 'cancelled_by_clinic' THEN
    IF a.status NOT IN ('pending_payment','confirmed','checked_in') OR a.starts_at <= now() - interval '1 hour' THEN RAISE EXCEPTION 'refused: this appointment can no longer be cancelled'; END IF;
  ELSE
    RAISE EXCEPTION 'refused: the front desk can mark a no-show or cancel';
  END IF;
  UPDATE appointments SET status = p_status::appt_status, cancelled_at = CASE WHEN p_status = 'cancelled_by_clinic' THEN now() END WHERE id = a.id;
  UPDATE access_grants SET status = 'revoked', revoked_at = now() WHERE appointment_id = a.id AND status IN ('pending','active');
  GET DIAGNOSTICS g = ROW_COUNT;
  IF p_status = 'cancelled_by_clinic' THEN
    -- M5: a future slot goes back to open (the patient can rebook it or another one); a past one is blocked.
    UPDATE slots SET status = CASE WHEN starts_at > now() THEN 'open'::slot_status ELSE 'blocked'::slot_status END WHERE id = a.slot_id AND status = 'booked'
      RETURNING status = 'open' INTO freed;
  END IF;
  PERFORM adm_audit(ctx_tenant(), 'appointment.' || p_status, 'appointment', a.id::text, jsonb_build_object('from', a.status, 'grants_ended', g, 'slot_freed', coalesce(freed, false)), a.patient_id);
  RETURN jsonb_build_object('ok', true, 'status', p_status, 'grants_ended', g, 'slot_freed', coalesce(freed, false));
END $$;
-- keep its 0013 privileges
REVOKE ALL ON FUNCTION adm_set_appointment_status(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION adm_set_appointment_status(UUID, TEXT) TO mb_app, mb_definer;
RESET ROLE;

-- ---------------------------------------------------------------------
-- 3. Who the caller is to a patient
-- ---------------------------------------------------------------------
-- 'owner' (the person or their guardian), 'family' (active link, live consent, not expired), or NULL.
CREATE OR REPLACE FUNCTION pt_rel(p UUID) RETURNS TEXT LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT CASE WHEN ctx_user() IS NULL THEN NULL
              WHEN is_owner(p) THEN 'owner'
              WHEN EXISTS (SELECT 1 FROM family_links f WHERE f.patient_id = p AND f.member_user_id = ctx_user() AND f.status = 'active'
                             AND (f.expires_at IS NULL OR f.expires_at > now()) AND consent_live(f.consent_id)) THEN 'family'
         END $$;

-- The family scope each area needs (reads and writes). The owner always may.
CREATE OR REPLACE FUNCTION pt_can(p UUID, what TEXT) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT is_owner(p) OR family_scope(p, CASE what
      WHEN 'summary' THEN 'view_summary' WHEN 'reports' THEN 'view_reports' WHEN 'medicines' THEN 'view_medicines'
      WHEN 'prescriptions' THEN 'view_prescriptions' WHEN 'appointments' THEN 'view_appointments'
      WHEN 'add_report' THEN 'manage_records' WHEN 'add_medicine' THEN 'manage_medicines' WHEN 'book' THEN 'book_appointments'
      ELSE '-' END) $$;

CREATE OR REPLACE FUNCTION pt_need(p UUID, what TEXT DEFAULT NULL) RETURNS TEXT LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE r TEXT;
BEGIN
  IF ctx_user() IS NULL THEN RAISE EXCEPTION 'forbidden: please sign in'; END IF;
  r := pt_rel(p);
  IF r IS NULL THEN RAISE EXCEPTION 'not_found: no such person for you'; END IF;  -- a stranger sees nothing, not even that it exists
  IF what IS NOT NULL AND NOT pt_can(p, what) THEN
    RAISE EXCEPTION 'forbidden: this has not been shared with you';
  END IF;
  RETURN r;
END $$;

CREATE OR REPLACE FUNCTION pt_scopes(p UUID) RETURNS TEXT[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT CASE WHEN is_owner(p) THEN NULL ELSE (SELECT f.scopes FROM family_links f WHERE f.patient_id = p AND f.member_user_id = ctx_user() AND f.status = 'active') END $$;

-- ---------------------------------------------------------------------
-- 4. Home, records and reports
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION pt_profiles() RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  IF ctx_user() IS NULL THEN RAISE EXCEPTION 'forbidden: please sign in'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'dob', x.dob, 'sex', x.sex, 'language', x.language, 'in_india', x.in_india,
      'guardian', x.guardian_user_id = ctx_user() AND x.owner_user_id IS DISTINCT FROM ctx_user()) ORDER BY x.created_at)
    FROM patients x WHERE ctx_user() IN (x.owner_user_id, x.guardian_user_id) AND x.status = 'active'), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION pt_next_appointment(p UUID) RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT (SELECT jsonb_build_object('id', a.id, 'starts_at', s.starts_at, 'ends_at', s.ends_at, 'mode', a.mode, 'status', a.status, 'doctor_name', d.display_name, 'clinic', t.name)
          FROM appointments a JOIN slots s ON s.id = a.slot_id JOIN doctors d ON d.id = a.doctor_id JOIN tenants t ON t.id = a.tenant_id
          WHERE a.patient_id = p AND a.status IN ('pending_payment','confirmed','checked_in','in_progress') AND s.ends_at > now()
          ORDER BY s.starts_at LIMIT 1) $$;

CREATE OR REPLACE FUNCTION pt_home(p UUID) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE r TEXT; own BOOLEAN; out JSONB;
BEGIN
  r := pt_need(p);
  own := r = 'owner';
  out := jsonb_build_object(
    'patient_id', p, 'relation', r, 'my_scopes', to_jsonb(pt_scopes(p)),
    'show_name', own OR pt_can(p, 'summary'),
    'in_india', (SELECT in_india FROM patients WHERE id = p),
    'reports', CASE WHEN pt_can(p, 'reports') THEN to_jsonb((SELECT count(*) FROM reports WHERE patient_id = p)) END,
    'medicines', CASE WHEN pt_can(p, 'medicines') THEN to_jsonb((SELECT count(*) FROM patient_medications WHERE patient_id = p AND (end_on IS NULL OR end_on >= current_date))) END,
    'prescriptions', CASE WHEN pt_can(p, 'prescriptions') THEN to_jsonb((SELECT count(*) FROM prescriptions WHERE patient_id = p AND status IN ('signed','issued'))) END,
    'next_appointment', CASE WHEN pt_can(p, 'appointments') THEN pt_next_appointment(p) END,
    'active_consents', CASE WHEN own THEN to_jsonb((SELECT count(*) FROM consents WHERE patient_id = p AND withdrawn_at IS NULL)) END,
    'family_links', CASE WHEN own THEN to_jsonb((SELECT count(*) FROM family_links WHERE patient_id = p AND status IN ('invited','active'))) END,
    'doctors_with_access', CASE WHEN own THEN to_jsonb((SELECT count(*) FROM access_grants WHERE patient_id = p AND status = 'active' AND now() < valid_until)) END,
    'emergency_notices', CASE WHEN own THEN to_jsonb((SELECT count(*) FROM break_glass_sessions WHERE patient_id = p AND approved_at IS NOT NULL)) END);
  IF NOT own THEN PERFORM adm_audit(platform_tenant(), 'family.summary.read', 'patient', p::text, jsonb_build_object('scopes', to_jsonb(pt_scopes(p))), p); END IF;
  RETURN out;
END $$;

-- Reports with their values, medicines and signed prescriptions: each part only when it is shared.
-- A part that is not shared is NULL (the screen says "not shared with you"), never an empty list.
CREATE OR REPLACE FUNCTION pt_records(p UUID) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE r TEXT; out JSONB;
BEGIN
  r := pt_need(p);
  out := jsonb_build_object('patient_id', p, 'relation', r, 'my_scopes', to_jsonb(pt_scopes(p)),
    'reports', CASE WHEN pt_can(p, 'reports') THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'report_date', x.report_date, 'lab_name', x.lab_name, 'source', x.source,
        'label', CASE x.source WHEN 'manual' THEN 'patient_entered' WHEN 'demo' THEN 'patient_entered' ELSE 'device_ocr_confirmed' END,
        'values', coalesce((SELECT jsonb_agg(jsonb_build_object('name', v.name, 'value', v.value, 'value_text', v.value_text, 'unit', v.unit, 'ref_low', v.ref_low, 'ref_high', v.ref_high,
              'ref_text', v.ref_text, 'unreadable', v.unreadable, 'flag', v.flag, 'provenance', v.provenance) ORDER BY v.created_at, v.name) FROM report_values v WHERE v.report_id = x.id), '[]'::jsonb))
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

CREATE OR REPLACE FUNCTION pt_flag(v NUMERIC, lo NUMERIC, hi NUMERIC) RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN v IS NULL OR (lo IS NULL AND hi IS NULL) THEN 'unknown' WHEN lo IS NOT NULL AND v < lo THEN 'low' WHEN hi IS NOT NULL AND v > hi THEN 'high' ELSE 'normal' END $$;

-- A report the person typed in and confirmed (OCR stays on the device; only confirmed values arrive).
-- p: {report_date, lab_name, values: [{name, value_text, unit, ref_low, ref_high, unreadable}]}
CREATE OR REPLACE FUNCTION pt_report_add(p_patient UUID, p JSONB) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE r TEXT; rid UUID; d DATE; v JSONB; n INT := 0; num NUMERIC; txt TEXT; lo NUMERIC; hi NUMERIC; unread BOOLEAN; src TEXT;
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
    INSERT INTO report_values (tenant_id, report_id, patient_id, name, value, value_text, comparator, unit, ref_low, ref_high, unreadable, flag, provenance)
      VALUES (platform_tenant(), rid, p_patient, trim(v->>'name'), num, txt, CASE WHEN txt ~ '^<' THEN '<' WHEN txt ~ '^>' THEN '>' END,
              coalesce(v->>'unit', ''), lo, hi, unread, CASE WHEN unread THEN 'unknown' ELSE pt_flag(num, lo, hi) END,
              CASE WHEN src = 'manual' THEN 'human'::provenance ELSE 'device_ocr'::provenance END);
    n := n + 1;
  END LOOP;
  PERFORM adm_audit(platform_tenant(), 'report.add', 'report', rid::text, jsonb_build_object('values', n, 'by', r), p_patient);
  RETURN jsonb_build_object('id', rid, 'values', n);
END $$;

CREATE OR REPLACE FUNCTION pt_medicine_add(p_patient UUID, p_name TEXT, p_schedule TEXT) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE r TEXT; mid UUID;
BEGIN
  r := pt_need(p_patient, 'add_medicine');
  IF length(trim(coalesce(p_name, ''))) NOT BETWEEN 2 AND 120 THEN RAISE EXCEPTION 'refused: type the medicine name as written on the strip or prescription'; END IF;
  IF length(trim(coalesce(p_schedule, ''))) NOT BETWEEN 2 AND 200 THEN RAISE EXCEPTION 'refused: type when to take it, as written'; END IF;
  INSERT INTO patient_medications (tenant_id, patient_id, name_as_written, schedule_text, source, provenance)
    VALUES (platform_tenant(), p_patient, trim(p_name), trim(p_schedule), 'self', 'human') RETURNING id INTO mid;
  PERFORM adm_audit(platform_tenant(), 'medicine.add', 'medicine', mid::text, jsonb_build_object('by', r), p_patient);
  RETURN jsonb_build_object('id', mid);
END $$;

-- ---------------------------------------------------------------------
-- 5. Consents: give (the newest notice in the person's language) and the list with notice titles
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION pt_consent_give(p_patient UUID, p_purpose TEXT, p_lang TEXT) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE cid UUID; ver TEXT; lang lang_code;
BEGIN
  IF pt_need(p_patient) <> 'owner' THEN RAISE EXCEPTION 'forbidden: only the person can give this consent'; END IF;
  IF p_purpose NOT IN ('health_record_storage') THEN
    RAISE EXCEPTION 'refused: this consent is given when you book a doctor or invite a family member';
  END IF;
  IF EXISTS (SELECT 1 FROM consents WHERE patient_id = p_patient AND purpose = p_purpose::consent_purpose AND withdrawn_at IS NULL) THEN
    RAISE EXCEPTION 'refused: this consent is already given';
  END IF;
  lang := CASE WHEN p_lang IN ('te','hi') THEN p_lang ELSE 'en' END;
  SELECT max(version) INTO ver FROM consent_notices WHERE purpose = p_purpose::consent_purpose AND language = lang;
  INSERT INTO consents (tenant_id, patient_id, given_by_user_id, purpose, scopes, notice_version, language, method)
    VALUES (platform_tenant(), p_patient, ctx_user(), p_purpose::consent_purpose, '{}', coalesce(ver, '2026-12-m1'), lang, 'checkbox') RETURNING id INTO cid;
  PERFORM adm_audit(platform_tenant(), 'consent.give', 'consent', cid::text, jsonb_build_object('purpose', p_purpose, 'notice', ver), p_patient);
  RETURN jsonb_build_object('id', cid, 'notice_version', ver);
END $$;

CREATE OR REPLACE FUNCTION pt_consents(p_patient UUID) RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  IF pt_need(p_patient) <> 'owner' THEN RAISE EXCEPTION 'forbidden: only the person can see their consents'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'tenant_id', c.tenant_id, 'tenant_name', t.name, 'purpose', c.purpose, 'scopes', to_jsonb(c.scopes),
      'notice_version', c.notice_version, 'language', c.language, 'given_at', c.given_at, 'withdrawn_at', c.withdrawn_at,
      'given_by_me', c.given_by_user_id = ctx_user(),
      'title', (SELECT n.title FROM consent_notices n WHERE n.version = c.notice_version AND n.purpose = c.purpose AND n.language = c.language),
      'used_by', (SELECT count(*) FROM family_links f WHERE f.consent_id = c.id AND f.status IN ('invited','active'))
               + (SELECT count(*) FROM access_grants g WHERE g.consent_id = c.id AND g.status = 'active' AND now() < g.valid_until))
      ORDER BY c.withdrawn_at IS NOT NULL, c.given_at DESC, c.purpose) FROM consents c JOIN tenants t ON t.id = c.tenant_id WHERE c.patient_id = p_patient), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION pt_consent_withdraw(p_consent UUID) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE pid UUID;
BEGIN
  SELECT patient_id INTO pid FROM consents WHERE id = p_consent;
  IF pid IS NULL OR pt_rel(pid) IS DISTINCT FROM 'owner' THEN RAISE EXCEPTION 'not_found: no such consent'; END IF;
  UPDATE consents SET withdrawn_at = now() WHERE id = p_consent AND withdrawn_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'refused: this consent was already withdrawn'; END IF;
  PERFORM adm_audit(platform_tenant(), 'consent.withdraw', 'consent', p_consent::text, '{}'::jsonb, pid);
  RETURN jsonb_build_object('ok', true);
END $$;

-- ---------------------------------------------------------------------
-- 6. Doctors with access, family and caregiver links (owner side)
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION pt_grants(p_patient UUID) RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  IF pt_need(p_patient) <> 'owner' THEN RAISE EXCEPTION 'forbidden: only the person can see who has access'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', g.id, 'tenant_name', t.name, 'doctor_name', coalesce(d.display_name, 'Clinic staff'), 'role', g.grantee_role,
      'scopes', to_jsonb(g.scopes), 'source', g.source, 'valid_from', g.valid_from, 'valid_until', g.valid_until,
      'state', CASE WHEN g.status = 'revoked' THEN 'revoked' WHEN g.status = 'active' AND now() < g.valid_until AND now() >= g.valid_from THEN 'active'
                    WHEN g.status = 'active' AND now() < g.valid_from THEN 'upcoming' ELSE 'ended' END,
      'revoked_at', g.revoked_at) ORDER BY (g.status = 'active' AND now() < g.valid_until) DESC, g.valid_until DESC)
    FROM access_grants g JOIN tenants t ON t.id = g.tenant_id LEFT JOIN doctors d ON d.user_id = g.grantee_user_id AND d.tenant_id = g.tenant_id
    WHERE g.patient_id = p_patient AND (g.status = 'active' OR coalesce(g.revoked_at, g.valid_until) > now() - interval '30 days')), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION pt_grant_revoke(p_grant UUID) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE pid UUID;
BEGIN
  SELECT patient_id INTO pid FROM access_grants WHERE id = p_grant;
  IF pid IS NULL OR pt_rel(pid) IS DISTINCT FROM 'owner' THEN RAISE EXCEPTION 'not_found: no such access'; END IF;
  UPDATE access_grants SET status = 'revoked', revoked_at = now() WHERE id = p_grant AND status IN ('pending','active');
  IF NOT FOUND THEN RAISE EXCEPTION 'refused: this access has already ended'; END IF;
  PERFORM adm_audit(platform_tenant(), 'grant.revoke', 'access_grant', p_grant::text, '{}'::jsonb, pid);
  RETURN jsonb_build_object('ok', true);
END $$;

CREATE OR REPLACE FUNCTION pt_family_links(p_patient UUID) RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  IF pt_need(p_patient) <> 'owner' THEN RAISE EXCEPTION 'forbidden: only the person can see who they share with'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', f.id, 'member_name', u.display_name, 'member_email', u.email, 'relationship', f.relationship,
      'scopes', to_jsonb(f.scopes), 'is_nri', f.is_nri, 'status', f.status, 'invited_at', f.invited_at, 'revoked_at', f.revoked_at,
      'consent_live', consent_live(f.consent_id)) ORDER BY f.status = 'revoked', f.created_at)
    FROM family_links f JOIN users u ON u.id = f.member_user_id WHERE f.patient_id = p_patient
      AND (f.status IN ('invited','active') OR f.revoked_at > now() - interval '30 days')), '[]'::jsonb);
END $$;

-- Invite a family member or caregiver (they need an account). The patient's family_sharing consent
-- records exactly the scopes; the link stays 'invited' until the member accepts (E1).
CREATE OR REPLACE FUNCTION pt_family_invite(p_patient UUID, p_email TEXT, p_relationship TEXT, p_scopes TEXT[], p_is_nri BOOLEAN, p_lang TEXT DEFAULT 'en') RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE mem UUID; cid UUID; lid UUID; sc TEXT[]; lang lang_code; ver TEXT;
BEGIN
  IF pt_need(p_patient) <> 'owner' THEN RAISE EXCEPTION 'forbidden: only the person can share their records'; END IF;
  IF length(trim(coalesce(p_relationship, ''))) NOT BETWEEN 2 AND 40 THEN RAISE EXCEPTION 'refused: say how this person is related to you'; END IF;
  sc := ARRAY(SELECT DISTINCT unnest(p_scopes) ORDER BY 1);
  IF cardinality(sc) = 0 THEN RAISE EXCEPTION 'refused: tick at least one thing to share'; END IF;
  IF NOT sc <@ ARRAY['view_summary','view_reports','view_medicines','view_prescriptions','view_appointments','manage_records','manage_medicines','book_appointments','pay','join_consult','receive_notifications','ask_ai_on_behalf'] THEN
    RAISE EXCEPTION 'refused: unknown sharing choice';
  END IF;
  SELECT id INTO mem FROM users WHERE email = lower(trim(p_email)) AND status = 'active';
  IF mem IS NULL OR mem = ctx_user() THEN RAISE EXCEPTION 'refused: we could not find an account with that email. Ask them to sign up first'; END IF;
  IF EXISTS (SELECT 1 FROM family_links WHERE patient_id = p_patient AND member_user_id = mem AND status IN ('invited','active')) THEN
    RAISE EXCEPTION 'refused: this person is already invited or linked; change what they see instead';
  END IF;
  lang := CASE WHEN p_lang IN ('te','hi') THEN p_lang ELSE 'en' END;
  SELECT max(version) INTO ver FROM consent_notices WHERE purpose = 'family_sharing' AND language = lang;
  INSERT INTO consents (tenant_id, patient_id, given_by_user_id, purpose, scopes, notice_version, language, method)
    VALUES (platform_tenant(), p_patient, ctx_user(), 'family_sharing', sc, coalesce(ver, '2026-12-m1'), lang, 'checkbox') RETURNING id INTO cid;
  -- an earlier, revoked link to the same person is reused (one row per pair)
  UPDATE family_links SET status = 'invited', scopes = sc, consent_id = cid, relationship = trim(p_relationship), is_nri = coalesce(p_is_nri, false), invited_at = now(), revoked_at = NULL
    WHERE patient_id = p_patient AND member_user_id = mem RETURNING id INTO lid;
  IF lid IS NULL THEN
    INSERT INTO family_links (tenant_id, patient_id, member_user_id, relationship, scopes, is_nri, status, consent_id)
      VALUES (platform_tenant(), p_patient, mem, trim(p_relationship), sc, coalesce(p_is_nri, false), 'invited', cid) RETURNING id INTO lid;
  END IF;
  PERFORM adm_audit(platform_tenant(), 'family.invite', 'family_link', lid::text, jsonb_build_object('scopes', to_jsonb(sc)), p_patient);
  RETURN jsonb_build_object('id', lid, 'status', 'invited', 'consent_id', cid);
END $$;

-- Change what a linked person sees: a new consent with exactly the new scopes, the old one withdrawn.
CREATE OR REPLACE FUNCTION pt_family_scopes(p_link UUID, p_scopes TEXT[]) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE l family_links; sc TEXT[]; cid UUID;
BEGIN
  SELECT * INTO l FROM family_links WHERE id = p_link FOR UPDATE;
  IF l.id IS NULL OR pt_rel(l.patient_id) IS DISTINCT FROM 'owner' OR l.status NOT IN ('invited','active') THEN RAISE EXCEPTION 'not_found: no such link'; END IF;
  sc := ARRAY(SELECT DISTINCT unnest(p_scopes) ORDER BY 1);
  IF cardinality(sc) = 0 THEN RAISE EXCEPTION 'refused: tick at least one thing, or remove the person instead'; END IF;
  IF NOT sc <@ ARRAY['view_summary','view_reports','view_medicines','view_prescriptions','view_appointments','manage_records','manage_medicines','book_appointments','pay','join_consult','receive_notifications','ask_ai_on_behalf'] THEN
    RAISE EXCEPTION 'refused: unknown sharing choice';
  END IF;
  INSERT INTO consents (tenant_id, patient_id, given_by_user_id, purpose, scopes, notice_version, language, method)
    SELECT platform_tenant(), l.patient_id, ctx_user(), 'family_sharing', sc, c.notice_version, c.language, 'checkbox' FROM consents c WHERE c.id = l.consent_id
    RETURNING id INTO cid;
  UPDATE family_links SET scopes = sc, consent_id = cid WHERE id = p_link;
  UPDATE consents SET withdrawn_at = now() WHERE id = l.consent_id AND withdrawn_at IS NULL;  -- the cascade skips this link: it points at the new consent
  PERFORM adm_audit(platform_tenant(), 'family.scopes', 'family_link', p_link::text, jsonb_build_object('from', to_jsonb(l.scopes), 'to', to_jsonb(sc)), l.patient_id);
  RETURN jsonb_build_object('ok', true, 'scopes', to_jsonb(sc));
END $$;

-- Remove a link (the patient), or leave or decline it (the member).
CREATE OR REPLACE FUNCTION pt_family_revoke(p_link UUID) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE l family_links;
BEGIN
  SELECT * INTO l FROM family_links WHERE id = p_link FOR UPDATE;
  IF l.id IS NULL OR NOT (is_owner(l.patient_id) OR l.member_user_id = ctx_user()) OR l.status NOT IN ('invited','active') THEN RAISE EXCEPTION 'not_found: no such link'; END IF;
  UPDATE family_links SET status = 'revoked', revoked_at = now() WHERE id = p_link;
  PERFORM adm_audit(platform_tenant(), CASE WHEN is_owner(l.patient_id) THEN 'family.revoke' ELSE 'family.leave' END, 'family_link', p_link::text, '{}'::jsonb, l.patient_id);
  RETURN jsonb_build_object('ok', true);
END $$;

-- ---------------------------------------------------------------------
-- 7. Family side: people I care for, accept an invitation
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fam_people() RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  IF ctx_user() IS NULL THEN RAISE EXCEPTION 'forbidden: please sign in'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', f.id, 'patient_id', f.patient_id, 'relationship', f.relationship, 'scopes', to_jsonb(f.scopes),
      'status', f.status, 'is_nri', f.is_nri, 'invited_at', f.invited_at, 'show_name', f.status = 'active' AND 'view_summary' = ANY (f.scopes) AND consent_live(f.consent_id),
      'next_appointment', CASE WHEN f.status = 'active' AND 'view_appointments' = ANY (f.scopes) AND consent_live(f.consent_id) THEN pt_next_appointment(f.patient_id) END)
      ORDER BY f.status <> 'active', f.created_at)
    FROM family_links f WHERE f.member_user_id = ctx_user() AND f.status IN ('invited','active')), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION fam_accept(p_link UUID) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE l family_links;
BEGIN
  SELECT * INTO l FROM family_links WHERE id = p_link FOR UPDATE;
  IF l.id IS NULL OR l.member_user_id IS DISTINCT FROM ctx_user() OR l.status <> 'invited' THEN RAISE EXCEPTION 'not_found: no such invitation'; END IF;
  UPDATE family_links SET status = 'active' WHERE id = p_link;  -- family_link_guard: only with the patient's live consent covering the scopes
  PERFORM adm_audit(platform_tenant(), 'family.accept', 'family_link', p_link::text, '{}'::jsonb, l.patient_id);
  RETURN jsonb_build_object('ok', true, 'status', 'active');
END $$;

-- ---------------------------------------------------------------------
-- 8. Access history: who looked at or changed the person's records, and emergency (break-glass) notices
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION pt_access_history(p_patient UUID) RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  IF pt_need(p_patient) <> 'owner' THEN RAISE EXCEPTION 'forbidden: only the person can see their access history'; END IF;
  RETURN jsonb_build_object(
    'events', coalesce((SELECT jsonb_agg(jsonb_build_object('id', l.id, 'occurred_at', l.occurred_at, 'action', l.action, 'outcome', l.outcome,
        'actor_kind', CASE WHEN l.break_glass_id IS NOT NULL OR l.action LIKE 'break_glass.%' THEN 'emergency'
                           WHEN d.id IS NOT NULL THEN 'doctor' WHEN f.id IS NOT NULL THEN 'family'
                           WHEN l.actor_user_id IS NULL THEN 'system' WHEN l.actor_roles ~ 'platform_admin|platform_support|auditor' THEN 'platform' ELSE 'clinic' END,
        'actor_name', d.display_name, 'relationship', f.relationship, 'roles', l.actor_roles, 'organisation', t.name,
        'break_glass_id', l.break_glass_id) ORDER BY l.id DESC)
      FROM (SELECT * FROM audit_log a WHERE a.patient_id = p_patient AND a.actor_user_id IS DISTINCT FROM ctx_user() ORDER BY a.id DESC LIMIT 200) l
      LEFT JOIN tenants t ON t.id = l.tenant_id
      LEFT JOIN doctors d ON d.user_id = l.actor_user_id AND d.tenant_id = l.tenant_id
      LEFT JOIN family_links f ON f.patient_id = p_patient AND f.member_user_id = l.actor_user_id), '[]'::jsonb),
    'emergency', coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'reason', b.reason, 'approved_at', b.approved_at, 'expires_at', b.expires_at,
        'reviewed_at', b.reviewed_at, 'notified_at', b.patient_notified_at,
        'state', CASE WHEN b.reviewed_at IS NOT NULL THEN 'reviewed' WHEN b.expires_at > now() THEN 'active' ELSE 'ended' END,
        'reads', (SELECT count(*) FROM audit_log x WHERE x.break_glass_id = b.id)) ORDER BY b.approved_at DESC)
      FROM break_glass_sessions b WHERE b.patient_id = p_patient AND b.approved_at IS NOT NULL), '[]'::jsonb));
END $$;

-- ---------------------------------------------------------------------
-- 9. Doctor directory, open slots, booking, cancelling and rebooking
-- ---------------------------------------------------------------------
-- K4: production lists only verified doctors of active, real (non-synthetic, non-demo) organisations.
-- Every other environment lists only verified synthetic doctors of synthetic organisations, labelled.
CREATE OR REPLACE FUNCTION pt_listed(p_doctor UUID, p_env TEXT) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT EXISTS (SELECT 1 FROM doctors d JOIN tenants t ON t.id = d.tenant_id
    WHERE d.id = p_doctor AND d.status = 'verified' AND t.status = 'active' AND t.kind <> 'platform'
      AND CASE WHEN p_env = 'prod' THEN NOT d.is_synthetic AND NOT t.is_synthetic AND NOT t.is_demo
               ELSE d.is_synthetic AND t.is_synthetic END) $$;

CREATE OR REPLACE FUNCTION pt_slot_fee(p_slot UUID) RETURNS BIGINT LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT coalesce((SELECT sc.fee_paise FROM slots s JOIN schedules sc ON sc.id = s.schedule_id WHERE s.id = p_slot),
                  (SELECT cs.default_fee_paise FROM slots s JOIN clinic_settings cs ON cs.clinic_id = s.clinic_id WHERE s.id = p_slot)) $$;

CREATE OR REPLACE FUNCTION pt_directory(p_env TEXT, p_specialty TEXT DEFAULT NULL, p_language TEXT DEFAULT NULL) RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  IF p_env NOT IN ('dev','test','demo','review','prod') THEN RAISE EXCEPTION 'refused: unknown environment'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'display_name', d.display_name, 'specialties', to_jsonb(d.specialties), 'languages', to_jsonb(d.languages),
      'council', d.council, 'registration_number', d.registration_number, 'verified_at', d.verified_at, 'organisation', t.name,
      'cities', coalesce((SELECT jsonb_agg(DISTINCT c.city) FROM clinic_doctors cd JOIN clinics c ON c.id = cd.clinic_id WHERE cd.doctor_id = d.id), '[]'::jsonb),
      'synthetic', d.is_synthetic,
      'label', CASE WHEN d.is_synthetic THEN 'synthetic_verified' ELSE 'verified' END,
      'next_slot', (SELECT min(s.starts_at) FROM slots s WHERE s.doctor_id = d.id AND s.status = 'open' AND s.starts_at > now() + interval '15 minutes'),
      'modes', coalesce((SELECT jsonb_agg(DISTINCT s.mode) FROM slots s WHERE s.doctor_id = d.id AND s.status = 'open' AND s.starts_at > now() + interval '15 minutes'), '[]'::jsonb))
      ORDER BY d.display_name, t.name)
    FROM doctors d JOIN tenants t ON t.id = d.tenant_id
    WHERE pt_listed(d.id, p_env)
      AND (nullif(p_specialty, '') IS NULL OR p_specialty = ANY (d.specialties))
      AND (nullif(p_language, '') IS NULL OR p_language = ANY (d.languages::text[]))), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION pt_slots(p_env TEXT, p_doctor UUID, p_days INT DEFAULT 14) RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  IF NOT pt_listed(p_doctor, p_env) THEN RAISE EXCEPTION 'not_found: this doctor is not open for booking'; END IF;
  IF p_days NOT BETWEEN 1 AND 60 THEN RAISE EXCEPTION 'refused: look up to 60 days ahead'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'starts_at', s.starts_at, 'ends_at', s.ends_at, 'mode', s.mode,
      'clinic', c.name, 'city', c.city, 'fee_paise', pt_slot_fee(s.id)) ORDER BY s.starts_at)
    FROM slots s LEFT JOIN clinics c ON c.id = s.clinic_id
    WHERE s.doctor_id = p_doctor AND s.status = 'open' AND s.starts_at > now() + interval '15 minutes' AND s.starts_at < now() + make_interval(days => p_days)), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION pt_appt_json(a appointments) RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT jsonb_build_object('id', a.id, 'patient_id', a.patient_id, 'doctor_id', a.doctor_id, 'doctor_name', d.display_name, 'organisation', t.name, 'clinic', c.name, 'city', c.city,
    'starts_at', s.starts_at, 'ends_at', s.ends_at, 'mode', a.mode, 'status', a.status, 'kind', a.kind, 'fee_paise', a.fee_paise,
    'booked_by_me', a.booked_by_user_id = ctx_user(),
    'booked_by', CASE WHEN a.booked_by_user_id = ctx_user() THEN 'me'
                      WHEN EXISTS (SELECT 1 FROM patients x WHERE x.id = a.patient_id AND a.booked_by_user_id IN (x.owner_user_id, x.guardian_user_id)) THEN 'patient'
                      WHEN EXISTS (SELECT 1 FROM family_links f WHERE f.patient_id = a.patient_id AND f.member_user_id = a.booked_by_user_id) THEN 'family'
                      ELSE 'clinic' END,
    'rebooked_from', a.rebooked_from, 'cancelled_at', a.cancelled_at,
    'can_cancel', a.status IN ('pending_payment','confirmed') AND s.starts_at > now() AND pt_can(a.patient_id, 'book'),
    'can_rebook', a.status IN ('cancelled_by_clinic','confirmed') AND pt_can(a.patient_id, 'book')
                  AND (a.status = 'cancelled_by_clinic' OR s.starts_at > now())
                  AND NOT EXISTS (SELECT 1 FROM appointments n WHERE n.rebooked_from = a.id AND n.status NOT IN ('cancelled_by_patient','cancelled_by_clinic','refunded')))
  FROM slots s JOIN doctors d ON d.id = a.doctor_id JOIN tenants t ON t.id = a.tenant_id LEFT JOIN clinics c ON c.id = s.clinic_id WHERE s.id = a.slot_id $$;

CREATE OR REPLACE FUNCTION pt_appointments(p_patient UUID) RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  PERFORM pt_need(p_patient, 'appointments');
  RETURN coalesce((SELECT jsonb_agg(pt_appt_json(a) ORDER BY s.starts_at DESC) FROM appointments a JOIN slots s ON s.id = a.slot_id WHERE a.patient_id = p_patient), '[]'::jsonb);
END $$;

-- One booking. p: {patient_id, slot_id, idempotency_key, consent: true, language, share_reports, share_medicines}.
-- J1: exactly one of two people booking the same slot wins (row lock + one live appointment per slot).
-- J2: the same Idempotency-Key with the same patient and slot returns the same appointment; else 409.
-- E4: a caregiver's booking records their explicit consent; the patient must be in India for a consult.
CREATE OR REPLACE FUNCTION pt_book_core(p_env TEXT, p JSONB, p_reason BYTEA, p_rebook_of UUID) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE pid UUID; sid UUID; k TEXT; rel TEXT; s RECORD; prev appointments; aid UUID; cid UUID; ver TEXT; lang lang_code; sc TEXT[]; ap appointments; old appointments;
BEGIN
  pid := adm_uuid(p->>'patient_id'); sid := adm_uuid(p->>'slot_id'); k := p->>'idempotency_key';
  IF pid IS NULL OR sid IS NULL THEN RAISE EXCEPTION 'refused: choose who the visit is for and a time'; END IF;
  IF k IS NULL OR k !~ '^[A-Za-z0-9_-]{8,80}$' THEN RAISE EXCEPTION 'refused: a booking needs an Idempotency-Key'; END IF;
  rel := pt_need(pid, 'book');
  SELECT sl.*, d.tenant_id AS d_tenant INTO s FROM slots sl JOIN doctors d ON d.id = sl.doctor_id WHERE sl.id = sid;
  IF s.id IS NULL OR NOT pt_listed(s.doctor_id, p_env) THEN RAISE EXCEPTION 'not_found: this time is not open for booking'; END IF;
  SELECT * INTO prev FROM appointments WHERE tenant_id = s.tenant_id AND idempotency_key = k;
  IF prev.id IS NOT NULL THEN
    IF prev.patient_id = pid AND prev.slot_id = sid AND prev.booked_by_user_id = ctx_user() THEN
      RETURN pt_appt_json(prev) || jsonb_build_object('replayed', true);
    END IF;
    RAISE EXCEPTION 'refused: this booking key was already used for a different booking';
  END IF;
  IF NOT (SELECT in_india FROM patients WHERE id = pid) THEN
    RAISE EXCEPTION 'refused: online consults are only for patients who are in India at the time of the consult. Please book when they are in India';
  END IF;
  IF coalesce((p->>'consent')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'consent_required: please read and accept the online consultation notice first';
  END IF;
  IF p_rebook_of IS NOT NULL THEN
    SELECT * INTO old FROM appointments WHERE id = p_rebook_of;
    IF old.id IS NULL OR old.patient_id <> pid THEN RAISE EXCEPTION 'not_found: no such appointment'; END IF;
    IF s.tenant_id <> old.tenant_id THEN RAISE EXCEPTION 'refused: rebook with the same clinic, or make a new booking'; END IF;
  END IF;
  -- the slot: lock it, it must still be open and in the future
  PERFORM 1 FROM slots WHERE id = sid FOR UPDATE;
  UPDATE slots SET status = 'booked' WHERE id = sid AND status = 'open' AND starts_at > now() + interval '15 minutes';
  IF NOT FOUND THEN RAISE EXCEPTION 'refused: sorry, this time was just taken or is no longer open. Please pick another time'; END IF;
  lang := CASE WHEN p->>'language' IN ('te','hi') THEN (p->>'language')::lang_code ELSE 'en' END;
  SELECT max(version) INTO ver FROM consent_notices WHERE purpose = 'telemedicine_consult' AND language = lang;
  INSERT INTO consents (tenant_id, patient_id, given_by_user_id, purpose, scopes, notice_version, language, method)
    VALUES (s.tenant_id, pid, ctx_user(), 'telemedicine_consult', '{}', coalesce(ver, '2026-12-m1'), lang, 'checkbox') RETURNING id INTO cid;
  INSERT INTO appointments (tenant_id, patient_id, doctor_id, slot_id, booked_by_user_id, kind, follow_up_of, mode, status, fee_paise, reason_enc, consent_id, idempotency_key, rebooked_from)
    VALUES (s.tenant_id, pid, s.doctor_id, sid, ctx_user(), 'first', NULL, s.mode, 'confirmed', pt_slot_fee(sid), p_reason, cid, k, p_rebook_of)
    RETURNING id INTO aid;
  sc := ARRAY['demographics','appointments','notes','prescriptions']
        || CASE WHEN coalesce((p->>'share_reports')::boolean, true) THEN ARRAY['reports'] ELSE '{}'::text[] END
        || CASE WHEN coalesce((p->>'share_medicines')::boolean, true) THEN ARRAY['medicines'] ELSE '{}'::text[] END;
  INSERT INTO access_grants (tenant_id, patient_id, grantee_user_id, grantee_role, source, appointment_id, consent_id, scopes, valid_from, valid_until, status)
    SELECT s.tenant_id, pid, d.user_id, 'doctor', 'appointment', aid, cid, sc, now(), s.ends_at + interval '3 days', 'active' FROM doctors d WHERE d.id = s.doctor_id;
  PERFORM adm_audit(platform_tenant(), CASE WHEN p_rebook_of IS NULL THEN 'appointment.book' ELSE 'appointment.rebook' END, 'appointment', aid::text,
    jsonb_build_object('by', rel, 'mode', s.mode, 'shared', to_jsonb(sc), 'rebooked_from', p_rebook_of), pid);
  SELECT * INTO ap FROM appointments WHERE id = aid;
  RETURN pt_appt_json(ap) || jsonb_build_object('replayed', false);
END $$;

CREATE OR REPLACE FUNCTION pt_book(p_env TEXT, p JSONB, p_reason BYTEA DEFAULT NULL) RETURNS JSONB LANGUAGE sql SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT pt_book_core(p_env, p, p_reason, NULL) $$;

-- The patient (or a caregiver with book_appointments) cancels: the slot opens again, the doctor's access ends.
CREATE OR REPLACE FUNCTION pt_cancel(p_appt UUID) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE a RECORD; g INT;
BEGIN
  SELECT ap.*, s.starts_at INTO a FROM appointments ap JOIN slots s ON s.id = ap.slot_id WHERE ap.id = p_appt FOR UPDATE OF ap;
  IF a.id IS NULL OR pt_rel(a.patient_id) IS NULL THEN RAISE EXCEPTION 'not_found: no such appointment'; END IF;
  IF NOT pt_can(a.patient_id, 'book') THEN RAISE EXCEPTION 'forbidden: booking and cancelling are not shared with you'; END IF;
  IF a.status NOT IN ('pending_payment','confirmed') OR a.starts_at <= now() THEN RAISE EXCEPTION 'refused: this appointment can no longer be cancelled here. Please call the clinic'; END IF;
  UPDATE appointments SET status = 'cancelled_by_patient', cancelled_at = now() WHERE id = a.id;
  UPDATE access_grants SET status = 'revoked', revoked_at = now() WHERE appointment_id = a.id AND status IN ('pending','active');
  GET DIAGNOSTICS g = ROW_COUNT;
  UPDATE slots SET status = 'open' WHERE id = a.slot_id AND status = 'booked' AND starts_at > now();
  PERFORM adm_audit(platform_tenant(), 'appointment.cancelled_by_patient', 'appointment', a.id::text, jsonb_build_object('grants_ended', g), a.patient_id);
  RETURN jsonb_build_object('ok', true, 'status', 'cancelled_by_patient', 'grants_ended', g);
END $$;

-- Rebook: after the clinic cancelled, pick a new time with the same clinic; a confirmed future visit
-- is moved (cancelled and booked again in one step). The new appointment points at the old one.
CREATE OR REPLACE FUNCTION pt_rebook(p_env TEXT, p_appt UUID, p JSONB, p_reason BYTEA DEFAULT NULL) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE a RECORD;
BEGIN
  SELECT ap.*, s.starts_at INTO a FROM appointments ap JOIN slots s ON s.id = ap.slot_id WHERE ap.id = p_appt FOR UPDATE OF ap;
  IF a.id IS NULL OR pt_rel(a.patient_id) IS NULL THEN RAISE EXCEPTION 'not_found: no such appointment'; END IF;
  IF NOT pt_can(a.patient_id, 'book') THEN RAISE EXCEPTION 'forbidden: booking is not shared with you'; END IF;
  IF EXISTS (SELECT 1 FROM appointments n WHERE n.rebooked_from = a.id AND n.status NOT IN ('cancelled_by_patient','cancelled_by_clinic','refunded')) THEN
    RAISE EXCEPTION 'refused: this visit was already rebooked';
  END IF;
  IF a.status = 'confirmed' AND a.starts_at > now() THEN
    PERFORM pt_cancel(a.id);
  ELSIF a.status <> 'cancelled_by_clinic' THEN
    RAISE EXCEPTION 'refused: only a visit the clinic cancelled, or a confirmed future visit, can be rebooked';
  END IF;
  RETURN pt_book_core(p_env, p || jsonb_build_object('patient_id', a.patient_id), p_reason, a.id);
END $$;

-- ---------------------------------------------------------------------
-- 10. Function privileges: the API role may call the patient actions; nothing else may.
-- ---------------------------------------------------------------------
DO $$ DECLARE f RECORD; BEGIN
  FOR f IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'mb' AND (p.proname LIKE 'pt\_%' OR p.proname LIKE 'fam\_%') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO mb_app, mb_definer', f.sig);
  END LOOP;
END $$;

SELECT mb_meta.apply_definer_exemptions();
