-- MedBridge SaaS | M9 restore (WP-M), migration 0019: the v1.1.1 medicine list in the patient and
-- family workspaces. Synthetic data only.
--
-- Numbering (owner correction 14 Dec): 0015 and 0016 exist on saas-m9, 0017 is reports, 0018 is
-- membership security; this package uses 0019 (medicines), 0020 (profiles) and 0021 (data rights).
-- It does not depend on 0017 or 0018.
--
-- What it adds:
--   * patient_medications.strength and .notes (v1 fields; times_local, start_on and end_on already exist).
--   * pt_medicines / pt_medicine_save / pt_medicine_delete: the full list, add and edit (name, strength,
--     the doctor's instructions as written, times of day, start and end dates, notes) and delete. Owner
--     or guardian, or a family member with view_medicines (read) and manage_medicines (write). Medicines
--     from a doctor's signed prescription are read only here (ask the doctor). Every change is audited.
--   * In-app medicine reminders in the existing reminders table (channel 'in_app', no SMS or WhatsApp,
--     $0): pt_reminder_set turns one on or off for the caller; pt_reminders_fire posts the due ones to
--     the caller's in-app notices (notification_outbox) and moves next_fire_at on. The notice text never
--     names the medicine (lock-screen rule of 0015). A family member needs receive_notifications.
-- MedBridge never suggests, changes or checks a dose: these functions keep what the person typed.
SET search_path = mb, public;

ALTER TYPE notify_channel ADD VALUE IF NOT EXISTS 'in_app';

ALTER TABLE patient_medications ADD COLUMN strength TEXT CHECK (strength IS NULL OR length(strength) <= 40);
ALTER TABLE patient_medications ADD COLUMN notes TEXT CHECK (notes IS NULL OR length(notes) <= 300);
ALTER TABLE patient_medications ADD CONSTRAINT meds_times_max CHECK (cardinality(times_local) <= 8);

-- The next reminder time after p_after: the medicine's times of day in the person's time zone, from the
-- start date (or today) to the end date. NULL when there is none left.
CREATE OR REPLACE FUNCTION rem_next(p_times TIME[], p_tz TEXT, p_start DATE, p_end DATE, p_after TIMESTAMPTZ) RETURNS TIMESTAMPTZ
LANGUAGE plpgsql STABLE SET search_path = mb, public AS $$
DECLARE d DATE; t TIME; ts TIMESTAMPTZ; i INT;
BEGIN
  IF p_times IS NULL OR cardinality(p_times) = 0 THEN RETURN NULL; END IF;
  d := greatest((p_after AT TIME ZONE p_tz)::date, coalesce(p_start, (p_after AT TIME ZONE p_tz)::date));
  FOR i IN 0..2 LOOP
    IF p_end IS NOT NULL AND d + i > p_end THEN RETURN NULL; END IF;
    FOR t IN SELECT x FROM unnest(p_times) x ORDER BY x LOOP
      ts := ((d + i) + t) AT TIME ZONE p_tz;
      IF ts > p_after THEN RETURN ts; END IF;
    END LOOP;
  END LOOP;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION pt_med_json(m patient_medications, p_edit BOOLEAN) RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT jsonb_build_object('id', m.id, 'name', m.name_as_written, 'strength', coalesce(m.strength, ''), 'instructions', m.schedule_text,
    'times', coalesce((SELECT jsonb_agg(to_char(x, 'HH24:MI') ORDER BY x) FROM unnest(m.times_local) x), '[]'::jsonb),
    'start_on', m.start_on, 'end_on', m.end_on, 'notes', coalesce(m.notes, ''), 'source', m.source, 'provenance', m.provenance,
    'can_edit', p_edit AND m.source <> 'prescription',
    'reminder_on', EXISTS (SELECT 1 FROM reminders r WHERE r.medication_id = m.id AND r.recipient_user_id = ctx_user() AND r.active),
    'created_at', m.created_at) $$;

-- The whole list, each part only when it is shared (view_medicines); NULL-safe for the screen.
CREATE OR REPLACE FUNCTION pt_medicines(p UUID) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE r TEXT; edit BOOLEAN; out JSONB;
BEGIN
  r := pt_need(p, 'medicines');
  edit := pt_can(p, 'add_medicine');
  out := jsonb_build_object('patient_id', p, 'relation', r, 'can_edit', edit,
    'can_remind', is_owner(p) OR family_scope(p, 'receive_notifications'),
    'items', coalesce((SELECT jsonb_agg(pt_med_json(m, edit) ORDER BY m.created_at, m.id) FROM patient_medications m WHERE m.patient_id = p), '[]'::jsonb));
  PERFORM adm_audit(platform_tenant(), CASE WHEN r = 'owner' THEN 'medicines.read' ELSE 'family.medicines.read' END, 'patient', p::text,
    jsonb_build_object('count', jsonb_array_length(out->'items')), p);
  RETURN out;
END $$;

-- Add (p_mid NULL) or edit one medicine. p: {name, strength, instructions, times: ["08:00"], start_on,
-- end_on, notes, origin: typed | prescription_photo | imported}
CREATE OR REPLACE FUNCTION pt_medicine_save(p_patient UUID, p_mid UUID, p JSONB) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE r TEXT; m patient_medications; mid UUID; nm TEXT; st TEXT; ins TEXT; nt TEXT; tms TIME[]; s DATE; e DATE; v TEXT; org TEXT;
BEGIN
  r := pt_need(p_patient, 'add_medicine');
  nm := trim(coalesce(p->>'name', ''));
  st := trim(coalesce(p->>'strength', ''));
  ins := trim(coalesce(p->>'instructions', ''));
  nt := trim(coalesce(p->>'notes', ''));
  IF length(nm) NOT BETWEEN 2 AND 120 THEN RAISE EXCEPTION 'refused: type the medicine name as written on the strip or prescription'; END IF;
  IF length(st) > 40 THEN RAISE EXCEPTION 'refused: the strength is too long'; END IF;
  IF length(ins) > 200 THEN RAISE EXCEPTION 'refused: the instructions are too long'; END IF;
  IF length(nt) > 300 THEN RAISE EXCEPTION 'refused: the notes are too long'; END IF;
  tms := '{}';
  IF jsonb_typeof(p->'times') = 'array' THEN
    IF jsonb_array_length(p->'times') > 8 THEN RAISE EXCEPTION 'refused: add at most 8 times a day'; END IF;
    FOR v IN SELECT jsonb_array_elements_text(p->'times') LOOP
      IF v !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN RAISE EXCEPTION 'refused: a time must look like 08:00'; END IF;
      IF NOT v::time = ANY (tms) THEN tms := tms || v::time; END IF;
    END LOOP;
  END IF;
  BEGIN s := nullif(p->>'start_on', '')::date; e := nullif(p->>'end_on', '')::date;
  EXCEPTION WHEN others THEN RAISE EXCEPTION 'refused: please give real dates'; END;
  IF s IS NOT NULL AND e IS NOT NULL AND e < s THEN RAISE EXCEPTION 'refused: the end date must be after the start date'; END IF;
  IF (s IS NOT NULL AND s < DATE '1900-01-01') OR (e IS NOT NULL AND e > current_date + 3650) THEN RAISE EXCEPTION 'refused: please give real dates'; END IF;
  org := coalesce(p->>'origin', 'typed');
  IF org NOT IN ('typed','prescription_photo','imported') THEN RAISE EXCEPTION 'refused: unknown way of adding a medicine'; END IF;
  IF p_mid IS NULL THEN
    INSERT INTO patient_medications (tenant_id, patient_id, name_as_written, strength, schedule_text, times_local, start_on, end_on, notes, source, provenance)
      VALUES (platform_tenant(), p_patient, nm, nullif(st, ''), ins, tms, s, e, nullif(nt, ''),
              CASE WHEN org = 'imported' THEN 'imported' ELSE 'self' END,
              CASE org WHEN 'prescription_photo' THEN 'device_ocr'::provenance WHEN 'imported' THEN 'imported'::provenance ELSE 'human'::provenance END)
      RETURNING id INTO mid;
    PERFORM adm_audit(platform_tenant(), 'medicine.add', 'medicine', mid::text, jsonb_build_object('by', r, 'origin', org, 'times', cardinality(tms)), p_patient);
  ELSE
    SELECT * INTO m FROM patient_medications WHERE id = p_mid AND patient_id = p_patient FOR UPDATE;
    IF m.id IS NULL THEN RAISE EXCEPTION 'not_found: no such medicine for this person'; END IF;
    IF m.source = 'prescription' THEN RAISE EXCEPTION 'refused: a medicine from a doctor''s signed prescription can only be changed by the doctor'; END IF;
    UPDATE patient_medications SET name_as_written = nm, strength = nullif(st, ''), schedule_text = ins, times_local = tms, start_on = s, end_on = e, notes = nullif(nt, '')
      WHERE id = m.id;
    mid := m.id;
    -- reminders follow the new times (or stop when there are none left)
    UPDATE reminders SET next_fire_at = rem_next(tms, timezone, s, e, now()), active = active AND rem_next(tms, timezone, s, e, now()) IS NOT NULL
      WHERE medication_id = mid;
    PERFORM adm_audit(platform_tenant(), 'medicine.update', 'medicine', mid::text, jsonb_build_object('by', r, 'times', cardinality(tms)), p_patient);
  END IF;
  RETURN jsonb_build_object('id', mid);
END $$;

CREATE OR REPLACE FUNCTION pt_medicine_delete(p_mid UUID) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE m patient_medications; r TEXT; n INT;
BEGIN
  SELECT * INTO m FROM patient_medications WHERE id = p_mid;
  IF m.id IS NULL OR pt_rel(m.patient_id) IS NULL THEN RAISE EXCEPTION 'not_found: no such medicine'; END IF;
  r := pt_need(m.patient_id, 'add_medicine');
  IF m.source = 'prescription' THEN RAISE EXCEPTION 'refused: a medicine from a doctor''s signed prescription can only be changed by the doctor'; END IF;
  DELETE FROM reminders WHERE medication_id = m.id;
  GET DIAGNOSTICS n = ROW_COUNT;
  DELETE FROM patient_medications WHERE id = m.id;
  PERFORM adm_audit(platform_tenant(), 'medicine.delete', 'medicine', m.id::text, jsonb_build_object('by', r, 'reminders_removed', n), m.patient_id);
  RETURN jsonb_build_object('ok', true, 'reminders_removed', n);
END $$;

-- Turn the caller's own in-app reminder for one medicine on or off. p_tz: an IANA time zone name.
CREATE OR REPLACE FUNCTION pt_reminder_set(p_mid UUID, p_on BOOLEAN, p_tz TEXT) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE m patient_medications; nxt TIMESTAMPTZ; rid UUID; tz TEXT;
BEGIN
  SELECT * INTO m FROM patient_medications WHERE id = p_mid;
  IF m.id IS NULL OR pt_rel(m.patient_id) IS NULL THEN RAISE EXCEPTION 'not_found: no such medicine'; END IF;
  PERFORM pt_need(m.patient_id, 'medicines');
  IF NOT (is_owner(m.patient_id) OR family_scope(m.patient_id, 'receive_notifications')) THEN
    RAISE EXCEPTION 'forbidden: reminders for this person have not been shared with you';
  END IF;
  tz := coalesce(nullif(p_tz, ''), 'Asia/Kolkata');
  IF length(tz) > 64 OR NOT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = tz) THEN RAISE EXCEPTION 'refused: unknown time zone'; END IF;
  SELECT id INTO rid FROM reminders WHERE medication_id = m.id AND recipient_user_id = ctx_user() ORDER BY created_at LIMIT 1;
  IF NOT p_on THEN
    UPDATE reminders SET active = false WHERE id = rid;
    PERFORM adm_audit(platform_tenant(), 'reminder.off', 'reminder', rid::text, '{}'::jsonb, m.patient_id);
    RETURN jsonb_build_object('ok', true, 'on', false);
  END IF;
  IF cardinality(m.times_local) = 0 THEN RAISE EXCEPTION 'refused: add the times the doctor said to take it first'; END IF;
  nxt := rem_next(m.times_local, tz, m.start_on, m.end_on, now());
  IF nxt IS NULL THEN RAISE EXCEPTION 'refused: the end date has passed, so there is nothing left to remind'; END IF;
  IF rid IS NULL THEN
    INSERT INTO reminders (tenant_id, patient_id, recipient_user_id, medication_id, channel, timezone, rrule, next_fire_at, active)
      VALUES (platform_tenant(), m.patient_id, ctx_user(), m.id, 'in_app', tz, 'FREQ=DAILY', nxt, true) RETURNING id INTO rid;
  ELSE
    UPDATE reminders SET active = true, timezone = tz, next_fire_at = nxt WHERE id = rid;
  END IF;
  PERFORM adm_audit(platform_tenant(), 'reminder.on', 'reminder', rid::text, jsonb_build_object('channel', 'in_app'), m.patient_id);
  RETURN jsonb_build_object('ok', true, 'on', true, 'next_at', nxt);
END $$;

-- Posts the caller's due reminders to their in-app notices (one notice per reminder, however many times
-- were missed) and moves each one on. Called when the person opens their notices or their medicines.
-- No scheduler is needed and nothing leaves the server.
CREATE OR REPLACE FUNCTION pt_reminders_fire() RETURNS INT LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE r RECORD; n INT := 0; nxt TIMESTAMPTZ;
BEGIN
  IF ctx_user() IS NULL THEN RETURN 0; END IF;
  FOR r IN SELECT x.id, x.patient_id, x.timezone, m.times_local, m.start_on, m.end_on FROM reminders x JOIN patient_medications m ON m.id = x.medication_id
           WHERE x.recipient_user_id = ctx_user() AND x.active AND x.channel = 'in_app' AND x.next_fire_at <= now() FOR UPDATE OF x LOOP
    -- the person may have lost access since (a family link ended): then the reminder stops quietly
    IF is_owner(r.patient_id) OR (family_scope(r.patient_id, 'view_medicines') AND family_scope(r.patient_id, 'receive_notifications')) THEN
      INSERT INTO notification_outbox (tenant_id, channel, recipient_user_id, template, subject, body, provider, created_by)
        VALUES (platform_tenant(), 'in_app', ctx_user(), 'medicine_reminder', 'Medicine reminder',
                'It is time for a medicine on your list. Open MedBridge to see which one.', 'outbox', ctx_user());
      n := n + 1;
      nxt := rem_next(r.times_local, r.timezone, r.start_on, r.end_on, now());
      UPDATE reminders SET next_fire_at = nxt, active = nxt IS NOT NULL WHERE id = r.id;
    ELSE
      UPDATE reminders SET active = false WHERE id = r.id;
    END IF;
  END LOOP;
  IF n > 0 THEN PERFORM adm_audit(platform_tenant(), 'reminder.fired', 'reminder', NULL, jsonb_build_object('count', n)); END IF;
  RETURN n;
END $$;

DO $$ DECLARE f RECORD; BEGIN
  FOR f IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'mb' AND p.proname IN ('pt_med_json','pt_medicines','pt_medicine_save','pt_medicine_delete','pt_reminder_set','pt_reminders_fire','rem_next') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO mb_app, mb_definer', f.sig);
  END LOOP;
END $$;

SELECT mb_meta.apply_definer_exemptions();
