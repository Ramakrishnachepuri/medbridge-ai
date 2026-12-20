-- MedBridge SaaS | 0048 (UAT fix batch, track B, owner feedback 2026-12-19 item 3): weekly hours and the
-- times patients can book become one step. Synthetic data only. Forward-only, idempotent, additive.
--
--  * adm_schedule_open_times(schedule, weeks): after a session is added or edited, the times patients can
--    book follow it at once. Open times of that session that no longer fit its hours (another day, other
--    hours, another visit length or mode, or the session turned off) and that nobody ever booked are taken
--    away; then the next `weeks` weeks are opened (adm_generate_slots for this one session). Booked times
--    are never touched. Answers what became bookable: created, removed, still open, the first and the last
--    open time of the session, and doctors skipped because MedBridge has not finished checking them.
--  * adm_schedule_remove(schedule): removes a weekly session: it is turned off (schedules.active = false,
--    the row stays, as audit needs) and its open, never booked future times are taken away. Booked visits
--    stay as they are and are counted (kept_booked) so the clinic can contact those patients.
--
-- New functions only: no table, column, index or existing function changes, so code-only rollback to
-- 1a35c3e works on this schema (the old code never calls these). Backup role and table counts unchanged
-- (no new table).
SET search_path = mb, public;
SET LOCAL ROLE mb_definer;

-- A slot still fits its session: same weekday and inside the hours on the session's wall clock, the
-- session's visit length and first mode, and the session is on.
CREATE OR REPLACE FUNCTION adm_slot_fits_schedule(s slots, sc schedules) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT sc.active
     AND extract(isodow FROM (s.starts_at AT TIME ZONE sc.timezone))::int = sc.weekday
     AND (s.starts_at AT TIME ZONE sc.timezone)::time >= sc.start_local
     AND (s.ends_at AT TIME ZONE sc.timezone)::time <= sc.end_local
     AND (s.ends_at AT TIME ZONE sc.timezone)::date = (s.starts_at AT TIME ZONE sc.timezone)::date
     AND s.ends_at - s.starts_at = make_interval(mins => sc.slot_minutes)
     AND s.mode = sc.modes[1] $$;

CREATE OR REPLACE FUNCTION adm_schedule_open_times(p_schedule UUID, p_weeks INT DEFAULT 2) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE t UUID := ctx_tenant(); sc schedules; removed INT := 0; g JSONB; first_open TIMESTAMPTZ; last_open TIMESTAMPTZ; still INT;
BEGIN
  PERFORM adm_need('schedule.manage');
  IF NOT adm_has('tenant_admin','front_desk','doctor_assistant') THEN RAISE EXCEPTION 'forbidden: you do not have access to this'; END IF;
  IF p_weeks IS NULL OR p_weeks NOT BETWEEN 1 AND 8 THEN RAISE EXCEPTION 'refused: generate 1 to 8 weeks at a time'; END IF;
  SELECT * INTO sc FROM schedules WHERE id = p_schedule AND tenant_id = t FOR UPDATE;
  IF sc.id IS NULL THEN RAISE EXCEPTION 'not_found: no such schedule here'; END IF;
  -- one change at a time per doctor, so two presses never open the same hours twice
  PERFORM 1 FROM doctors WHERE id = sc.doctor_id FOR UPDATE;
  WITH gone AS (
    DELETE FROM slots s WHERE s.schedule_id = sc.id AND s.tenant_id = t AND s.status = 'open' AND s.starts_at > now()
       AND NOT adm_slot_fits_schedule(s, sc)
       AND NOT EXISTS (SELECT 1 FROM appointments a WHERE a.slot_id = s.id)
    RETURNING 1)
  SELECT count(*) INTO removed FROM gone;
  g := CASE WHEN sc.active THEN adm_generate_slots(p_weeks, sc.id) ELSE jsonb_build_object('created', 0, 'weeks', p_weeks, 'skipped_doctors', '[]'::jsonb) END;
  SELECT min(starts_at), max(starts_at), count(*) INTO first_open, last_open, still FROM slots
   WHERE schedule_id = sc.id AND status = 'open' AND starts_at > now() + interval '15 minutes';
  PERFORM adm_audit(t, 'schedule.open_times', 'schedule', sc.id::text, jsonb_build_object('weeks', p_weeks, 'created', g->'created', 'removed', removed));
  RETURN g || jsonb_build_object('schedule_id', sc.id, 'removed', removed, 'open', still, 'first_open', first_open, 'last_open', last_open);
END $$;

CREATE OR REPLACE FUNCTION adm_schedule_remove(p_schedule UUID) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE t UUID := ctx_tenant(); sc schedules; removed INT := 0; kept INT := 0;
BEGIN
  PERFORM adm_need('schedule.manage');
  IF NOT adm_has('tenant_admin','front_desk','doctor_assistant') THEN RAISE EXCEPTION 'forbidden: you do not have access to this'; END IF;
  SELECT * INTO sc FROM schedules WHERE id = p_schedule AND tenant_id = t FOR UPDATE;
  IF sc.id IS NULL THEN RAISE EXCEPTION 'not_found: no such schedule here'; END IF;
  PERFORM 1 FROM doctors WHERE id = sc.doctor_id FOR UPDATE;
  UPDATE schedules SET active = false WHERE id = sc.id;
  WITH gone AS (
    DELETE FROM slots s WHERE s.schedule_id = sc.id AND s.tenant_id = t AND s.status IN ('open','blocked','expired') AND s.starts_at > now()
       AND NOT EXISTS (SELECT 1 FROM appointments a WHERE a.slot_id = s.id)
    RETURNING 1)
  SELECT count(*) INTO removed FROM gone;
  SELECT count(*) INTO kept FROM slots s JOIN appointments a ON a.slot_id = s.id
   WHERE s.schedule_id = sc.id AND s.starts_at > now() AND a.status IN ('pending_payment','confirmed');
  PERFORM adm_audit(t, 'schedule.remove', 'schedule', sc.id::text, jsonb_build_object('doctor', sc.doctor_id, 'weekday', sc.weekday, 'removed', removed, 'kept_booked', kept));
  RETURN jsonb_build_object('ok', true, 'id', sc.id, 'removed', removed, 'kept_booked', kept);
END $$;

REVOKE ALL ON FUNCTION adm_slot_fits_schedule(slots, schedules) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION adm_slot_fits_schedule(slots, schedules) TO mb_definer;
REVOKE ALL ON FUNCTION adm_schedule_open_times(UUID, INT) FROM PUBLIC;
REVOKE ALL ON FUNCTION adm_schedule_remove(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION adm_schedule_open_times(UUID, INT), adm_schedule_remove(UUID) TO mb_app, mb_definer;

RESET ROLE;

SELECT mb_meta.apply_definer_exemptions();
