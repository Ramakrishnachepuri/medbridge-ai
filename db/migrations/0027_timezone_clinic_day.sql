-- MedBridge SaaS | 0027: one clock, named zones (M9-TZ, m9/TIMEZONE-REPORT.md).
--
-- Rule: every moment is a timestamptz (UTC instant). A calendar day only exists in a named zone:
--   * clinic schedules, the front desk queue, check-in tokens, days off and "today at the clinic" use the
--     clinic's zone (clinics.timezone of the tenant's clinic; Asia/Kolkata when it has none, which is also
--     the only zone adm_clinic_save accepts for now);
--   * a date a person types about themselves (a report date) is refused only when it is later than the
--     latest calendar day in effect anywhere on Earth now (UTC+14), because the server does not know the
--     person's zone; the screen caps it at today on the person's own device.
-- Before this migration those days were taken from a hardcoded 'Asia/Kolkata' (0013) or from current_date,
-- which is the day in the database SESSION's zone (UTC on Render, CI and PGlite; the machine's zone on a
-- laptop), so "today" changed meaning with the server. Two of them were wrong for India right now:
--   * pt_report_add / pt_import refused a report dated today between 00:00 and 05:30 India time
--     (current_date in UTC was still yesterday);
--   * adm_generate_slots made a slot that ran past the doctor's end of day on the morning the clocks go
--     forward, in a zone with summer time (the wall time was moved an hour on, not skipped).
-- The doctor's "today" and "next visit" (clinical.py, pgliteClinical.ts) now use ctx_today() as well.
--
-- Functions re-created below keep their bodies exactly, except the lines named in their header comment
-- (generated from their latest definition in 0013..0026 by the M9-TZ script; m9/TIMEZONE-REPORT.md says how
-- to re-apply the same one-line changes if a later branch re-creates one of them).
-- Forward-only and idempotent. Created as mb_definer (their owner, 0010), so this also runs on a
-- non-superuser owner and in PGlite.
SET search_path = mb, public;

SET LOCAL ROLE mb_definer;

-- The calendar day of an instant in a zone.
CREATE OR REPLACE FUNCTION zone_day(p_at TIMESTAMPTZ, p_tz TEXT) RETURNS DATE LANGUAGE sql STABLE SET search_path = mb, public AS $$
  SELECT (p_at AT TIME ZONE p_tz)::date $$;

-- The UTC instant of a wall-clock time (day + minutes after midnight) in a zone, or NULL when that wall
-- time does not exist there (the hour skipped when the clocks go forward). A wall time that happens twice
-- (clocks go back) gives the later, standard-time instant (PostgreSQL's own rule for AT TIME ZONE).
CREATE OR REPLACE FUNCTION local_instant(p_day DATE, p_minutes INT, p_tz TEXT) RETURNS TIMESTAMPTZ LANGUAGE plpgsql STABLE SET search_path = mb, public AS $$
DECLARE w TIMESTAMP := p_day + make_interval(mins => p_minutes); a TIMESTAMPTZ;
BEGIN
  a := w AT TIME ZONE p_tz;
  IF (a AT TIME ZONE p_tz) <> w THEN RETURN NULL; END IF;  -- moved by a gap: not a real wall time here
  RETURN a;
END $$;

-- The instant minus the minutes and seconds the zone's wall clock shows past the hour.
CREATE OR REPLACE FUNCTION floor_hour_in(p_at TIMESTAMPTZ, p_tz TEXT) RETURNS TIMESTAMPTZ LANGUAGE sql STABLE SET search_path = mb, public AS $$
  SELECT p_at - ((p_at AT TIME ZONE p_tz) - date_trunc('hour', p_at AT TIME ZONE p_tz)) $$;

-- The latest calendar day in effect anywhere right now (UTC+14). For "not in the future" checks on a date
-- a person typed, when their own zone is unknown here.
CREATE OR REPLACE FUNCTION latest_today() RETURNS DATE LANGUAGE sql STABLE SET search_path = mb, public AS $$
  SELECT (now() AT TIME ZONE 'Etc/GMT-14')::date $$;

-- The zone of a tenant's clinic (its first active one); Asia/Kolkata for a tenant without a clinic
-- (a doctor who only sees people online, the personal tenants).
CREATE OR REPLACE FUNCTION tenant_tz(p_tenant UUID) RETURNS TEXT LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT coalesce((SELECT c.timezone FROM clinics c WHERE c.tenant_id = p_tenant AND c.status = 'active' ORDER BY c.created_at, c.id LIMIT 1), 'Asia/Kolkata') $$;

CREATE OR REPLACE FUNCTION tenant_today(p_tenant UUID) RETURNS DATE LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT zone_day(now(), tenant_tz(p_tenant)) $$;

-- The caller's clinic zone and today there (the API roles call these; they read only the caller's tenant).
CREATE OR REPLACE FUNCTION ctx_tz() RETURNS TEXT LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT tenant_tz(ctx_tenant()) $$;
CREATE OR REPLACE FUNCTION ctx_today() RETURNS DATE LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT tenant_today(ctx_tenant()) $$;

-- The seed clock: every relative time in the synthetic seed comes from this one moment (db/seed/0005).
-- The migrate script (MB_SEED_NOW) and the demo's database worker (the page's clock) can set it, so a
-- test knows the exact moment the seed used; otherwise it is now().
CREATE OR REPLACE FUNCTION seed_now() RETURNS TIMESTAMPTZ LANGUAGE sql STABLE SET search_path = mb, public AS $$
  SELECT coalesce(nullif(current_setting('mb.seed_now', true), '')::timestamptz, now()) $$;

-- The synthetic clinic's "visit later today": its wall-clock hour at the seed moment, plus two hours
-- (frontend/src/saas/shell/zone.ts seedVisitStart is the same formula, for the tests).
CREATE OR REPLACE FUNCTION seed_visit_start(p_at TIMESTAMPTZ, p_tz TEXT) RETURNS TIMESTAMPTZ LANGUAGE sql STABLE SET search_path = mb, public AS $$
  SELECT floor_hour_in(p_at, p_tz) + interval '2 hours' $$;

-- One working day's slots on a schedule's wall clock: from start_local, every slot_minutes, while the slot
-- ends by end_local. A slot starts at a wall time that exists there and lasts exactly slot_minutes. On the
-- day the clocks go forward, the skipped wall times get no slot and no slot runs past end_local on the
-- wall clock; on the day they go back, each wall time gets one slot (the standard-time one). In India
-- (no summer time) this is every step, exactly as before. frontend/src/saas/shell/zone.ts daySlots is the
-- same rule, for the tests.
CREATE OR REPLACE FUNCTION schedule_day_slots(p_day DATE, p_start TIME, p_end TIME, p_minutes INT, p_tz TEXT)
RETURNS TABLE (starts_at TIMESTAMPTZ, ends_at TIMESTAMPTZ) LANGUAGE plpgsql STABLE SET search_path = mb, public AS $$
DECLARE m INT := (extract(epoch FROM p_start) / 60)::int; em INT := (extract(epoch FROM p_end) / 60)::int; a TIMESTAMPTZ; b TIMESTAMPTZ;
BEGIN
  IF p_minutes IS NULL OR p_minutes < 5 THEN RETURN; END IF;
  WHILE m + p_minutes <= em LOOP
    a := local_instant(p_day, m, p_tz);
    b := a + make_interval(mins => p_minutes);
    IF a IS NOT NULL AND (b AT TIME ZONE p_tz) <= p_day + p_end THEN
      starts_at := a; ends_at := b; RETURN NEXT;
    END IF;
    m := m + p_minutes;
  END LOOP;
END $$;

-- adm_overview: from 0013_clinic_admin_workspace.sql, the day now in the clinic's zone (see the header)
CREATE OR REPLACE FUNCTION adm_overview() RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE t UUID := ctx_tenant(); r JSONB; plat BOOLEAN;
BEGIN
  PERFORM adm_need('workspace.admin');
  plat := is_platform_admin() AND t = platform_tenant();
  SELECT jsonb_build_object(
    'tenant', (SELECT jsonb_build_object('id', x.id, 'name', x.name, 'kind', x.kind, 'status', x.status, 'is_synthetic', x.is_synthetic, 'parent_name', p.name)
               FROM tenants x LEFT JOIN tenants p ON p.id = x.parent_tenant_id WHERE x.id = t),
    'roles', to_jsonb(adm_roles()),
    'platform', plat,
    'members', (SELECT count(*) FROM memberships m WHERE m.tenant_id = t AND m.status = 'active' AND m.role_code NOT IN ('patient','family_member')),
    'open_invites', (SELECT count(*) FROM member_invitations i WHERE i.tenant_id = t AND i.status = 'invited' AND i.expires_at > now()),
    'clinics', (SELECT count(*) FROM clinics c WHERE c.tenant_id = t AND c.status = 'active'),
    'doctors', coalesce((SELECT jsonb_object_agg(s, n) FROM (SELECT d.status::text s, count(*) n FROM doctors d WHERE plat OR d.tenant_id = t GROUP BY 1) x), '{}'::jsonb),
    'appointments_today', (SELECT count(*) FROM appointments a JOIN slots s ON s.id = a.slot_id WHERE a.tenant_id = t
                            AND zone_day(s.starts_at, tenant_tz(t)) = tenant_today(t)),
    'checked_in_today', (SELECT count(*) FROM appointment_checkins c WHERE c.tenant_id = t AND c.token_date = tenant_today(t)),
    'break_glass_waiting', CASE WHEN plat THEN (SELECT count(*) FROM break_glass_sessions b WHERE b.approved_at IS NULL) ELSE NULL END,
    'break_glass_to_review', CASE WHEN plat THEN (SELECT count(*) FROM break_glass_sessions b WHERE b.approved_at IS NOT NULL AND b.reviewed_at IS NULL AND b.expires_at <= now()) ELSE NULL END,
    'tenants', CASE WHEN plat THEN (SELECT count(*) FROM tenants x WHERE x.kind <> 'platform') ELSE NULL END
  ) INTO r;
  RETURN r;
END $$;

-- adm_schedules: from 0013_clinic_admin_workspace.sql, the day now in the clinic's zone (see the header)
CREATE OR REPLACE FUNCTION adm_schedules() RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  PERFORM adm_need('workspace.admin');
  RETURN jsonb_build_object(
    'schedules', coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'doctor_id', s.doctor_id, 'doctor_name', d.display_name, 'doctor_status', d.status,
        'clinic_id', s.clinic_id, 'clinic_name', c.name, 'weekday', s.weekday, 'start_local', to_char(s.start_local, 'HH24:MI'), 'end_local', to_char(s.end_local, 'HH24:MI'),
        'slot_minutes', s.slot_minutes, 'modes', to_jsonb(s.modes), 'fee_paise', s.fee_paise, 'active', s.active) ORDER BY d.display_name, s.weekday, s.start_local)
      FROM schedules s JOIN doctors d ON d.id = s.doctor_id LEFT JOIN clinics c ON c.id = s.clinic_id WHERE s.tenant_id = ctx_tenant()), '[]'::jsonb),
    'exceptions', coalesce((SELECT jsonb_agg(jsonb_build_object('id', e.id, 'doctor_id', e.doctor_id, 'doctor_name', d.display_name, 'clinic_id', e.clinic_id, 'on_date', e.on_date, 'reason', e.reason) ORDER BY e.on_date)
      FROM schedule_exceptions e LEFT JOIN doctors d ON d.id = e.doctor_id WHERE e.tenant_id = ctx_tenant() AND e.on_date >= tenant_today(ctx_tenant())), '[]'::jsonb),
    'open_slots', (SELECT count(*) FROM slots s WHERE s.tenant_id = ctx_tenant() AND s.status = 'open' AND s.starts_at > now()),
    'doctors', coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'name', d.display_name, 'status', d.status) ORDER BY d.display_name) FROM doctors d WHERE d.tenant_id = ctx_tenant()), '[]'::jsonb));
END $$;

-- adm_exception_add: from 0013_clinic_admin_workspace.sql, the day now in the clinic's zone (see the header)
CREATE OR REPLACE FUNCTION adm_exception_add(p JSONB) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE t UUID := ctx_tenant(); doc UUID := adm_uuid(p->>'doctor_id'); cl UUID := adm_uuid(p->>'clinic_id'); dt DATE; v_reason TEXT := trim(coalesce(p->>'reason', '')); eid UUID;
        today DATE := tenant_today(ctx_tenant());
BEGIN
  PERFORM adm_need('schedule.manage');
  IF NOT adm_has('tenant_admin','front_desk','doctor_assistant') THEN RAISE EXCEPTION 'forbidden: you do not have access to this'; END IF;
  IF coalesce(p->>'on_date', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN RAISE EXCEPTION 'refused: the date is YYYY-MM-DD'; END IF;
  dt := (p->>'on_date')::date;
  IF dt < today OR dt > today + 366 THEN RAISE EXCEPTION 'refused: pick a date from today to one year ahead'; END IF;
  IF length(v_reason) NOT BETWEEN 2 AND 80 THEN RAISE EXCEPTION 'refused: please give a short reason, for example Holiday'; END IF;
  IF doc IS NOT NULL AND NOT EXISTS (SELECT 1 FROM doctors WHERE id = doc AND tenant_id = t) THEN RAISE EXCEPTION 'not_found: no such doctor here'; END IF;
  IF cl IS NOT NULL AND NOT EXISTS (SELECT 1 FROM clinics WHERE id = cl AND tenant_id = t) THEN RAISE EXCEPTION 'not_found: no such clinic here'; END IF;
  BEGIN
    INSERT INTO schedule_exceptions (tenant_id, doctor_id, clinic_id, on_date, reason, created_by) VALUES (t, doc, cl, dt, v_reason, ctx_user()) RETURNING id INTO eid;
  EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'refused: that day is already marked';
  END;
  PERFORM adm_audit(t, 'schedule.exception_add', 'schedule_exception', eid::text, jsonb_build_object('on_date', dt, 'doctor', doc));
  RETURN jsonb_build_object('id', eid);
END $$;

-- adm_generate_slots: from 0013_clinic_admin_workspace.sql, the day now in the clinic's zone (see the header)
CREATE OR REPLACE FUNCTION adm_generate_slots(p_weeks INT, p_schedule UUID DEFAULT NULL) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE t UUID := ctx_tenant(); s RECORD; d DATE; i INT; m INT; sm INT; em INT; a TIMESTAMPTZ; b TIMESTAMPTZ; made INT := 0; skipped TEXT[] := '{}'; n INT;
        today DATE := tenant_today(ctx_tenant());
BEGIN
  PERFORM adm_need('schedule.manage');
  IF NOT adm_has('tenant_admin','front_desk','doctor_assistant') THEN RAISE EXCEPTION 'forbidden: you do not have access to this'; END IF;
  IF p_weeks IS NULL OR p_weeks NOT BETWEEN 1 AND 8 THEN RAISE EXCEPTION 'refused: generate 1 to 8 weeks at a time'; END IF;
  IF p_schedule IS NOT NULL AND NOT EXISTS (SELECT 1 FROM schedules WHERE id = p_schedule AND tenant_id = t) THEN RAISE EXCEPTION 'not_found: no such schedule here'; END IF;
  FOR s IN SELECT sc.*, dr.status AS dstatus, dr.display_name FROM schedules sc JOIN doctors dr ON dr.id = sc.doctor_id
           WHERE sc.tenant_id = t AND sc.active AND (p_schedule IS NULL OR sc.id = p_schedule) ORDER BY sc.id LOOP
    IF s.dstatus <> 'verified' THEN
      IF NOT s.display_name = ANY (skipped) THEN skipped := array_append(skipped, s.display_name); END IF;
      CONTINUE;
    END IF;
    sm := (extract(epoch FROM s.start_local) / 60)::int;
    em := (extract(epoch FROM s.end_local) / 60)::int;
    FOR i IN 1 .. 7 * p_weeks LOOP
      d := today + i;
      CONTINUE WHEN extract(isodow FROM d)::int <> s.weekday;
      CONTINUE WHEN EXISTS (SELECT 1 FROM schedule_exceptions e WHERE e.tenant_id = t AND e.on_date = d
                            AND (e.doctor_id IS NULL OR e.doctor_id = s.doctor_id) AND (e.clinic_id IS NULL OR e.clinic_id IS NOT DISTINCT FROM s.clinic_id));
      -- M9-TZ: the day's slots on the schedule's wall clock, clock changes handled (schedule_day_slots)
      FOR a, b IN SELECT x.starts_at, x.ends_at FROM schedule_day_slots(d, s.start_local, s.end_local, s.slot_minutes, s.timezone) x LOOP
        IF NOT EXISTS (SELECT 1 FROM slots x WHERE x.doctor_id = s.doctor_id AND x.starts_at < b AND a < x.ends_at) THEN
          INSERT INTO slots (tenant_id, doctor_id, schedule_id, clinic_id, starts_at, ends_at, mode, status)
          VALUES (t, s.doctor_id, s.id, s.clinic_id, a, b, s.modes[1], 'open') ON CONFLICT (doctor_id, starts_at) DO NOTHING;
          GET DIAGNOSTICS n = ROW_COUNT;
          made := made + n;
        END IF;
      END LOOP;
    END LOOP;
  END LOOP;
  PERFORM adm_audit(t, 'schedule.generate_slots', 'slots', NULL, jsonb_build_object('weeks', p_weeks, 'created', made, 'skipped_unverified', cardinality(skipped)));
  RETURN jsonb_build_object('created', made, 'weeks', p_weeks, 'skipped_doctors', to_jsonb(skipped));
END $$;

-- adm_queue: from 0013_clinic_admin_workspace.sql, the day now in the clinic's zone (see the header)
CREATE OR REPLACE FUNCTION adm_queue(p_day DATE DEFAULT NULL) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE tz TEXT := tenant_tz(ctx_tenant()); dd DATE := coalesce(p_day, tenant_today(ctx_tenant()));
BEGIN
  PERFORM adm_need('appointment.read');
  IF NOT adm_has('front_desk','doctor_assistant','tenant_admin') THEN RAISE EXCEPTION 'forbidden: you do not have access to this'; END IF;
  RETURN jsonb_build_object('day', dd, 'timezone', tz, 'items', coalesce((SELECT jsonb_agg(jsonb_build_object('id', a.id, 'starts_at', s.starts_at, 'ends_at', s.ends_at,
      'doctor_name', d.display_name, 'mode', a.mode, 'kind', a.kind, 'status', a.status, 'token', c.token_label, 'checked_in_at', c.checked_in_at,
      'can_check_in', a.status = 'confirmed' AND s.starts_at BETWEEN now() - interval '12 hours' AND now() + interval '12 hours',
      'can_no_show', a.status IN ('confirmed','checked_in') AND s.starts_at < now(),
      'can_cancel', a.status IN ('pending_payment','confirmed','checked_in') AND s.starts_at > now() - interval '1 hour') ORDER BY s.starts_at, d.display_name)
    FROM appointments a JOIN slots s ON s.id = a.slot_id JOIN doctors d ON d.id = a.doctor_id LEFT JOIN appointment_checkins c ON c.appointment_id = a.id
    WHERE a.tenant_id = ctx_tenant() AND zone_day(s.starts_at, tz) = dd), '[]'::jsonb));
END $$;

-- adm_check_in: from 0013_clinic_admin_workspace.sql, the day now in the clinic's zone (see the header)
CREATE OR REPLACE FUNCTION adm_check_in(p_appt UUID) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE a RECORD; dd DATE; v_no INT; lbl TEXT; pre TEXT;
BEGIN
  PERFORM adm_need('appointment.read');
  IF NOT adm_has('front_desk','doctor_assistant','tenant_admin') THEN RAISE EXCEPTION 'forbidden: you do not have access to this'; END IF;
  SELECT ap.*, s.starts_at, s.clinic_id AS slot_clinic INTO a FROM appointments ap JOIN slots s ON s.id = ap.slot_id WHERE ap.id = p_appt AND ap.tenant_id = ctx_tenant() FOR UPDATE OF ap;
  IF a.id IS NULL THEN RAISE EXCEPTION 'not_found: no such appointment here'; END IF;
  IF a.status <> 'confirmed' THEN RAISE EXCEPTION 'refused: only a confirmed appointment can be checked in (this one is %)', a.status; END IF;
  IF a.starts_at NOT BETWEEN now() - interval '12 hours' AND now() + interval '12 hours' THEN RAISE EXCEPTION 'refused: check-in opens 12 hours before the appointment'; END IF;
  dd := zone_day(a.starts_at, tenant_tz(ctx_tenant()));
  PERFORM pg_advisory_xact_lock(hashtext('mb.checkin:' || ctx_tenant()::text || dd::text));
  SELECT coalesce(max(token_no), 0) + 1 INTO v_no FROM appointment_checkins WHERE tenant_id = ctx_tenant() AND token_date = dd;
  SELECT coalesce((SELECT cs.token_prefix FROM clinic_settings cs WHERE cs.clinic_id = a.slot_clinic), 'A') INTO pre;
  lbl := pre || '-' || v_no;
  INSERT INTO appointment_checkins (tenant_id, appointment_id, token_date, token_no, token_label, checked_in_by) VALUES (ctx_tenant(), a.id, dd, v_no, lbl, ctx_user());
  UPDATE appointments SET status = 'checked_in' WHERE id = a.id;
  PERFORM adm_audit(ctx_tenant(), 'appointment.check_in', 'appointment', a.id::text, jsonb_build_object('token', lbl), a.patient_id);
  RETURN jsonb_build_object('ok', true, 'token', lbl);
END $$;

-- pt_report_add: from 0017_patient_report_review.sql, the day now in the clinic's zone (see the header)
CREATE OR REPLACE FUNCTION pt_report_add(p_patient UUID, p JSONB) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE r TEXT; rid UUID; d DATE; v JSONB; c JSONB; n INT := 0; src TEXT;
BEGIN
  r := pt_need(p_patient, 'add_report');
  BEGIN d := (p->>'report_date')::date; EXCEPTION WHEN others THEN RAISE EXCEPTION 'refused: please give the date on the report'; END;
  IF d IS NULL OR d > latest_today() OR d < DATE '1900-01-01' THEN RAISE EXCEPTION 'refused: the report date must be today or earlier'; END IF;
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

-- pt_import: from 0021_data_rights.sql, the day now in the clinic's zone (see the header)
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
    IF d IS NULL OR d > latest_today() OR d < DATE '1900-01-01' THEN RAISE EXCEPTION 'refused: a report date in the file is in the future or missing'; END IF;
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

-- tenant_tz / tenant_today take any tenant: only the definer functions above and the jobs call them.
REVOKE ALL ON FUNCTION tenant_tz(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION tenant_today(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tenant_tz(UUID), tenant_today(UUID) TO mb_definer;

RESET ROLE;

-- A date of birth may be today for a baby born today in India while the session's day (UTC) is still
-- yesterday: the check compares with the latest day in effect anywhere (pt_profile_* keep their own,
-- stricter India-day check). The table belongs to the migration owner, so this runs as the owner.
DO $$ DECLARE c TEXT; BEGIN
  FOR c IN SELECT conname FROM pg_constraint WHERE conrelid = 'mb.patients'::regclass AND contype = 'c'
           AND pg_get_constraintdef(oid) ILIKE '%dob <= CURRENT_DATE%' LOOP
    EXECUTE format('ALTER TABLE mb.patients DROP CONSTRAINT %I', c);
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'mb.patients'::regclass AND conname = 'patients_dob_not_future') THEN
    ALTER TABLE mb.patients ADD CONSTRAINT patients_dob_not_future CHECK (dob IS NULL OR dob <= mb.latest_today());
  END IF;
END $$;

SELECT mb_meta.apply_definer_exemptions();
