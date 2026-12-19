-- MedBridge SaaS | 0035 (M10 final, GAPS track): the six API gaps the redesigned screens were waiting on
-- (m10/review-deploy/OPEN-ITEMS-TRACKER.md items 1 to 6). Synthetic data only. Forward-only, idempotent.
--
--  1. Clinic Home counts: adm_overview also returns no_show_today and open_today (open times left today,
--     in the clinic's own zone). NULL on the platform (it has no clinic day).
--  2. Cancel reason: appointments.cancel_reason (a fixed code, never free text, so no health detail is
--     stored). The front desk picks one when it cancels (adm_set_appointment_status with 3 arguments; the
--     2-argument form stays and stores no reason). Shown on the clinic queue and to the patient.
--  3. Refuse emergency access: break_glass_sessions.refused_at / refused_by_user_id. The patient (owner or
--     guardian, never a family member) refuses a request that is waiting, or ends one that is open
--     (pt_emergency_refuse). A refused request can never be approved (trigger) and opens nothing
--     (break_glass_ok). Audited as break_glass.refused; platform admins see the state "refused".
--  4. Clinic-level doctor pause: doctors.paused_at / paused_by_user_id, set by the doctor's own clinic
--     admin (adm_doctor_pause). A paused doctor is not listed for booking (pt_listed), so no new visit can
--     be booked; booked visits stay. Separate from the platform's suspend (doctor_status).
--  5. Doctor checks Waiting / Done: no schema change (the API groups adm_doctors by status).
--  6. Doctor "My hours": dr_my_hours() returns the signed-in doctor's weekly hours, days off and open
--     times at this clinic, read only (the clinic admin changes them in Schedules).
--
-- Functions replaced here (later tracks that replace the same ones must keep these lines):
--   adm_overview (from 0027), adm_queue (0027), adm_set_appointment_status (0014), pt_appt_json (0014),
--   pt_listed (0014), break_glass_ok (0001), adm_break_glass_list (0013), adm_doctors (0013),
--   pt_access_history (0014).
SET search_path = mb, public;

ALTER TABLE appointments ADD COLUMN IF NOT EXISTS cancel_reason TEXT;
ALTER TABLE appointments DROP CONSTRAINT IF EXISTS appointments_cancel_reason_check;
ALTER TABLE appointments ADD CONSTRAINT appointments_cancel_reason_check
  CHECK (cancel_reason IS NULL OR (cancel_reason IN ('doctor_unavailable','clinic_closed','patient_asked','emergency','other') AND status = 'cancelled_by_clinic'));

ALTER TABLE break_glass_sessions ADD COLUMN IF NOT EXISTS refused_at TIMESTAMPTZ;
ALTER TABLE break_glass_sessions ADD COLUMN IF NOT EXISTS refused_by_user_id UUID REFERENCES users(id);
ALTER TABLE break_glass_sessions DROP CONSTRAINT IF EXISTS break_glass_refusal_check;
ALTER TABLE break_glass_sessions ADD CONSTRAINT break_glass_refusal_check CHECK ((refused_at IS NULL) = (refused_by_user_id IS NULL));

ALTER TABLE doctors ADD COLUMN IF NOT EXISTS paused_at TIMESTAMPTZ;
ALTER TABLE doctors ADD COLUMN IF NOT EXISTS paused_by_user_id UUID REFERENCES users(id);
ALTER TABLE doctors DROP CONSTRAINT IF EXISTS doctors_pause_check;
ALTER TABLE doctors ADD CONSTRAINT doctors_pause_check CHECK ((paused_at IS NULL) = (paused_by_user_id IS NULL));

-- (as the table owner) A refused request is never approved, and its refusal is never undone.
CREATE OR REPLACE FUNCTION bg_refusal_guard() RETURNS TRIGGER LANGUAGE plpgsql SET search_path = mb, public AS $$
BEGIN
  IF OLD.refused_at IS NOT NULL AND (NEW.refused_at IS DISTINCT FROM OLD.refused_at OR NEW.refused_by_user_id IS DISTINCT FROM OLD.refused_by_user_id) THEN
    RAISE EXCEPTION 'refused: a refusal cannot be changed';
  END IF;
  IF OLD.refused_at IS NOT NULL AND OLD.approved_at IS NULL AND NEW.approved_at IS NOT NULL THEN
    RAISE EXCEPTION 'refused: the patient refused this emergency access request';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS bg_refusal_guard ON break_glass_sessions;
CREATE TRIGGER bg_refusal_guard BEFORE UPDATE ON break_glass_sessions FOR EACH ROW EXECUTE FUNCTION bg_refusal_guard();

SET LOCAL ROLE mb_definer;

-- ---------------------------------------------------------------- 3. emergency access refusal
CREATE OR REPLACE FUNCTION break_glass_ok(p UUID) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT is_platform_admin() AND ctx_aal() = 'aal2' AND EXISTS (
    SELECT 1 FROM break_glass_sessions b
    WHERE b.id = nullif(current_setting('app.break_glass', true), '')::uuid
      AND b.patient_id = p AND b.requester_user_id = ctx_user()
      AND b.approved_at IS NOT NULL AND now() < b.expires_at AND b.refused_at IS NULL) $$;

-- The state of one request, the same words everywhere (platform list, patient history).
CREATE OR REPLACE FUNCTION bg_state(b break_glass_sessions) RETURNS TEXT LANGUAGE sql STABLE SET search_path = mb, public AS $$
  SELECT CASE WHEN b.reviewed_at IS NOT NULL THEN 'reviewed'
              WHEN b.refused_at IS NOT NULL THEN 'refused'
              WHEN b.approved_at IS NULL THEN 'awaiting_approval'
              WHEN b.expires_at > now() THEN 'active' ELSE 'ended' END $$;

CREATE OR REPLACE FUNCTION adm_break_glass_list() RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  PERFORM adm_need('break_glass.request');
  PERFORM adm_platform();
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'patient_id', b.patient_id, 'reason', b.reason,
      'requester_user_id', b.requester_user_id, 'requester_name', ru.display_name, 'approver_name', au.display_name,
      'created_at', b.created_at, 'approved_at', b.approved_at, 'expires_at', b.expires_at, 'reviewed_at', b.reviewed_at, 'patient_notified_at', b.patient_notified_at,
      'refused_at', b.refused_at,
      'mine', b.requester_user_id = ctx_user(),
      'state', bg_state(b),
      -- a request refused while open was approved and may have reads: it still gets its second-admin review
      'can_review', b.approved_at IS NOT NULL AND b.reviewed_at IS NULL AND b.expires_at <= now() AND b.requester_user_id <> ctx_user(),
      'reads', (SELECT count(*) FROM audit_log l WHERE l.break_glass_id = b.id)) ORDER BY b.created_at DESC)
    FROM break_glass_sessions b JOIN users ru ON ru.id = b.requester_user_id LEFT JOIN users au ON au.id = b.approver_user_id), '[]'::jsonb);
END $$;

-- Requests the person can still refuse: waiting for a second admin, or open now. Owner or guardian only.
CREATE OR REPLACE FUNCTION pt_emergency_waiting(p UUID) RETURNS INT LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT CASE WHEN is_owner(p) THEN (SELECT count(*)::int FROM break_glass_sessions b
    WHERE b.patient_id = p AND b.refused_at IS NULL AND b.reviewed_at IS NULL AND (b.approved_at IS NULL OR b.expires_at > now())) END $$;

CREATE OR REPLACE FUNCTION pt_emergency_refuse(p_id UUID) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE b break_glass_sessions; was TEXT;
BEGIN
  IF ctx_user() IS NULL THEN RAISE EXCEPTION 'forbidden: please sign in'; END IF;
  SELECT * INTO b FROM break_glass_sessions WHERE id = p_id FOR UPDATE;
  -- the same answer for "no such request" and "not your record": nothing is said about other people
  IF b.id IS NULL OR NOT is_owner(b.patient_id) THEN RAISE EXCEPTION 'not_found: no such emergency access request'; END IF;
  IF b.refused_at IS NOT NULL THEN RAISE EXCEPTION 'refused: you already refused this request'; END IF;
  IF b.reviewed_at IS NOT NULL OR (b.approved_at IS NOT NULL AND b.expires_at <= now()) THEN
    RAISE EXCEPTION 'refused: this emergency access has already ended';
  END IF;
  was := bg_state(b);
  UPDATE break_glass_sessions SET refused_at = now(), refused_by_user_id = ctx_user(),
         expires_at = CASE WHEN approved_at IS NOT NULL THEN least(expires_at, now()) ELSE expires_at END
   WHERE id = b.id;
  PERFORM adm_audit(platform_tenant(), 'break_glass.refused', 'break_glass', b.id::text, jsonb_build_object('was', was), b.patient_id);
  RETURN jsonb_build_object('ok', true, 'state', 'refused', 'was', was);
END $$;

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
    -- approved sessions as before, plus (M10 final) requests still waiting and requests the person refused
    'emergency', coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'reason', b.reason, 'approved_at', b.approved_at, 'expires_at', b.expires_at,
        'reviewed_at', b.reviewed_at, 'notified_at', b.patient_notified_at, 'created_at', b.created_at, 'refused_at', b.refused_at,
        'state', CASE WHEN bg_state(b) = 'awaiting_approval' THEN 'waiting' ELSE bg_state(b) END,
        'can_refuse', b.refused_at IS NULL AND b.reviewed_at IS NULL AND (b.approved_at IS NULL OR b.expires_at > now()),
        'reads', (SELECT count(*) FROM audit_log x WHERE x.break_glass_id = b.id)) ORDER BY coalesce(b.approved_at, b.created_at) DESC)
      FROM break_glass_sessions b WHERE b.patient_id = p_patient), '[]'::jsonb));
END $$;

-- ---------------------------------------------------------------- 1. clinic Home counts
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
    -- M10 final (gap 1): the clinic's no-shows today and the open times still bookable today
    'no_show_today', CASE WHEN plat THEN NULL ELSE (SELECT count(*) FROM appointments a JOIN slots s ON s.id = a.slot_id WHERE a.tenant_id = t
                            AND a.status = 'no_show' AND zone_day(s.starts_at, tenant_tz(t)) = tenant_today(t)) END,
    'open_today', CASE WHEN plat THEN NULL ELSE (SELECT count(*) FROM slots s JOIN doctors d ON d.id = s.doctor_id WHERE s.tenant_id = t AND s.status = 'open'
                            AND s.starts_at > now() AND zone_day(s.starts_at, tenant_tz(t)) = tenant_today(t) AND d.paused_at IS NULL) END,
    'doctors_paused', CASE WHEN plat THEN NULL ELSE (SELECT count(*) FROM doctors d WHERE d.tenant_id = t AND d.paused_at IS NOT NULL) END,
    'break_glass_waiting', CASE WHEN plat THEN (SELECT count(*) FROM break_glass_sessions b WHERE b.approved_at IS NULL AND b.refused_at IS NULL) ELSE NULL END,
    'break_glass_to_review', CASE WHEN plat THEN (SELECT count(*) FROM break_glass_sessions b WHERE b.approved_at IS NOT NULL AND b.reviewed_at IS NULL AND b.expires_at <= now()) ELSE NULL END,
    'tenants', CASE WHEN plat THEN (SELECT count(*) FROM tenants x WHERE x.kind <> 'platform') ELSE NULL END
  ) INTO r;
  RETURN r;
END $$;

-- ---------------------------------------------------------------- 2. cancel reason
CREATE OR REPLACE FUNCTION adm_set_appointment_status(p_appt UUID, p_status TEXT, p_reason TEXT) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE a RECORD; g INT; freed BOOLEAN := false; why TEXT := nullif(trim(coalesce(p_reason, '')), '');
BEGIN
  PERFORM adm_need('appointment.read');
  IF NOT adm_has('front_desk','doctor_assistant','tenant_admin') THEN RAISE EXCEPTION 'forbidden: you do not have access to this'; END IF;
  SELECT ap.*, s.starts_at INTO a FROM appointments ap JOIN slots s ON s.id = ap.slot_id WHERE ap.id = p_appt AND ap.tenant_id = ctx_tenant() FOR UPDATE OF ap;
  IF a.id IS NULL THEN RAISE EXCEPTION 'not_found: no such appointment here'; END IF;
  IF why IS NOT NULL AND (p_status <> 'cancelled_by_clinic' OR why NOT IN ('doctor_unavailable','clinic_closed','patient_asked','emergency','other')) THEN
    RAISE EXCEPTION 'refused: please pick one of the cancel reasons';
  END IF;
  IF p_status = 'no_show' THEN
    IF a.status NOT IN ('confirmed','checked_in') OR a.starts_at >= now() THEN RAISE EXCEPTION 'refused: mark a no-show only after the start time of a confirmed appointment'; END IF;
  ELSIF p_status = 'cancelled_by_clinic' THEN
    IF a.status NOT IN ('pending_payment','confirmed','checked_in') OR a.starts_at <= now() - interval '1 hour' THEN RAISE EXCEPTION 'refused: this appointment can no longer be cancelled'; END IF;
  ELSE
    RAISE EXCEPTION 'refused: the front desk can mark a no-show or cancel';
  END IF;
  UPDATE appointments SET status = p_status::appt_status, cancelled_at = CASE WHEN p_status = 'cancelled_by_clinic' THEN now() END,
         cancel_reason = CASE WHEN p_status = 'cancelled_by_clinic' THEN why END WHERE id = a.id;
  UPDATE access_grants SET status = 'revoked', revoked_at = now() WHERE appointment_id = a.id AND status IN ('pending','active');
  GET DIAGNOSTICS g = ROW_COUNT;
  IF p_status = 'cancelled_by_clinic' THEN
    UPDATE slots SET status = CASE WHEN starts_at > now() THEN 'open'::slot_status ELSE 'blocked'::slot_status END WHERE id = a.slot_id AND status = 'booked'
      RETURNING status = 'open' INTO freed;
  END IF;
  PERFORM adm_audit(ctx_tenant(), 'appointment.' || p_status, 'appointment', a.id::text,
    jsonb_build_object('from', a.status, 'grants_ended', g, 'slot_freed', coalesce(freed, false)) || CASE WHEN why IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('reason', why) END, a.patient_id);
  RETURN jsonb_build_object('ok', true, 'status', p_status, 'grants_ended', g, 'slot_freed', coalesce(freed, false), 'cancel_reason', why);
END $$;

CREATE OR REPLACE FUNCTION adm_set_appointment_status(p_appt UUID, p_status TEXT) RETURNS JSONB LANGUAGE sql SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT adm_set_appointment_status(p_appt, p_status, NULL) $$;

CREATE OR REPLACE FUNCTION adm_queue(p_day DATE DEFAULT NULL) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE tz TEXT := tenant_tz(ctx_tenant()); dd DATE := coalesce(p_day, tenant_today(ctx_tenant()));
BEGIN
  PERFORM adm_need('appointment.read');
  IF NOT adm_has('front_desk','doctor_assistant','tenant_admin') THEN RAISE EXCEPTION 'forbidden: you do not have access to this'; END IF;
  RETURN jsonb_build_object('day', dd, 'timezone', tz, 'items', coalesce((SELECT jsonb_agg(jsonb_build_object('id', a.id, 'starts_at', s.starts_at, 'ends_at', s.ends_at,
      'doctor_name', d.display_name, 'mode', a.mode, 'kind', a.kind, 'status', a.status, 'token', c.token_label, 'checked_in_at', c.checked_in_at,
      'cancel_reason', a.cancel_reason,
      'can_check_in', a.status = 'confirmed' AND s.starts_at BETWEEN now() - interval '12 hours' AND now() + interval '12 hours',
      'can_no_show', a.status IN ('confirmed','checked_in') AND s.starts_at < now(),
      'can_cancel', a.status IN ('pending_payment','confirmed','checked_in') AND s.starts_at > now() - interval '1 hour') ORDER BY s.starts_at, d.display_name)
    FROM appointments a JOIN slots s ON s.id = a.slot_id JOIN doctors d ON d.id = a.doctor_id LEFT JOIN appointment_checkins c ON c.appointment_id = a.id
    WHERE a.tenant_id = ctx_tenant() AND zone_day(s.starts_at, tz) = dd), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION pt_appt_json(a appointments) RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT jsonb_build_object('id', a.id, 'patient_id', a.patient_id, 'doctor_id', a.doctor_id, 'doctor_name', d.display_name, 'organisation', t.name, 'clinic', c.name, 'city', c.city,
    'starts_at', s.starts_at, 'ends_at', s.ends_at, 'mode', a.mode, 'status', a.status, 'kind', a.kind, 'fee_paise', a.fee_paise,
    'booked_by_me', a.booked_by_user_id = ctx_user(),
    'booked_by', CASE WHEN a.booked_by_user_id = ctx_user() THEN 'me'
                      WHEN EXISTS (SELECT 1 FROM patients x WHERE x.id = a.patient_id AND a.booked_by_user_id IN (x.owner_user_id, x.guardian_user_id)) THEN 'patient'
                      WHEN EXISTS (SELECT 1 FROM family_links f WHERE f.patient_id = a.patient_id AND f.member_user_id = a.booked_by_user_id) THEN 'family'
                      ELSE 'clinic' END,
    'rebooked_from', a.rebooked_from, 'cancelled_at', a.cancelled_at, 'cancel_reason', a.cancel_reason,
    'can_cancel', a.status IN ('pending_payment','confirmed') AND s.starts_at > now() AND pt_can(a.patient_id, 'book'),
    'can_rebook', a.status IN ('cancelled_by_clinic','confirmed') AND pt_can(a.patient_id, 'book')
                  AND (a.status = 'cancelled_by_clinic' OR s.starts_at > now())
                  AND NOT EXISTS (SELECT 1 FROM appointments n WHERE n.rebooked_from = a.id AND n.status NOT IN ('cancelled_by_patient','cancelled_by_clinic','refunded')))
  FROM slots s JOIN doctors d ON d.id = a.doctor_id JOIN tenants t ON t.id = a.tenant_id LEFT JOIN clinics c ON c.id = s.clinic_id WHERE s.id = a.slot_id $$;

-- ---------------------------------------------------------------- 4. clinic-level doctor pause
CREATE OR REPLACE FUNCTION pt_listed(p_doctor UUID, p_env TEXT) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT EXISTS (SELECT 1 FROM doctors d JOIN tenants t ON t.id = d.tenant_id
    WHERE d.id = p_doctor AND d.status = 'verified' AND t.status = 'active' AND t.kind <> 'platform' AND d.paused_at IS NULL
      AND CASE WHEN p_env = 'prod' THEN NOT d.is_synthetic AND NOT t.is_synthetic AND NOT t.is_demo
               ELSE d.is_synthetic AND t.is_synthetic END) $$;

CREATE OR REPLACE FUNCTION adm_doctor_pause(p_doctor UUID, p_paused BOOLEAN) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE d doctors;
BEGIN
  PERFORM adm_need('workspace.admin');
  IF NOT adm_has('tenant_admin') OR ctx_tenant() = platform_tenant() THEN RAISE EXCEPTION 'forbidden: only the clinic admin can pause a doctor at this clinic'; END IF;
  SELECT * INTO d FROM doctors WHERE id = p_doctor AND tenant_id = ctx_tenant() FOR UPDATE;
  IF d.id IS NULL THEN RAISE EXCEPTION 'not_found: no such doctor here'; END IF;
  IF p_paused IS NULL THEN RAISE EXCEPTION 'refused: say pause or resume'; END IF;
  IF p_paused = (d.paused_at IS NOT NULL) THEN
    RETURN jsonb_build_object('ok', true, 'paused', p_paused, 'paused_at', d.paused_at, 'changed', false);
  END IF;
  UPDATE doctors SET paused_at = CASE WHEN p_paused THEN now() END, paused_by_user_id = CASE WHEN p_paused THEN ctx_user() END WHERE id = d.id
    RETURNING * INTO d;
  PERFORM adm_audit(ctx_tenant(), CASE WHEN p_paused THEN 'doctor.paused' ELSE 'doctor.resumed' END, 'doctor', d.id::text,
    jsonb_build_object('booked_visits_kept', (SELECT count(*) FROM appointments a JOIN slots s ON s.id = a.slot_id
      WHERE a.doctor_id = d.id AND a.status IN ('pending_payment','confirmed') AND s.starts_at > now())));
  RETURN jsonb_build_object('ok', true, 'paused', p_paused, 'paused_at', d.paused_at, 'changed', true);
END $$;

CREATE OR REPLACE FUNCTION adm_doctors(p_status TEXT DEFAULT NULL) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE plat BOOLEAN;
BEGIN
  PERFORM adm_need('workspace.admin');
  plat := is_platform_admin() AND ctx_tenant() = platform_tenant();
  IF p_status IS NOT NULL AND p_status NOT IN ('applied','under_review','verified','suspended','rejected') THEN RAISE EXCEPTION 'refused: unknown status'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'tenant_id', d.tenant_id, 'tenant_name', t.name, 'display_name', d.display_name,
      'council', d.council, 'registration_number', d.registration_number, 'specialties', to_jsonb(d.specialties), 'languages', to_jsonb(d.languages),
      'status', d.status, 'verified_at', d.verified_at, 'recheck_due_on', d.recheck_due_on, 'is_synthetic', d.is_synthetic,
      'paused_at', d.paused_at,
      'upcoming_visits', (SELECT count(*) FROM appointments a JOIN slots s ON s.id = a.slot_id WHERE a.doctor_id = d.id AND a.status IN ('pending_payment','confirmed') AND s.starts_at > now()),
      'checks_passed', (SELECT count(*) FROM unnest(required_doctor_checks()) k WHERE EXISTS (
          SELECT 1 FROM (SELECT DISTINCT ON (v.check_kind) v.result FROM doctor_verifications v WHERE v.doctor_id = d.id AND v.check_kind = k
                         ORDER BY v.check_kind, v.checked_at DESC NULLS LAST, v.created_at DESC) l WHERE l.result = 'pass')),
      'checks_required', cardinality(required_doctor_checks()),
      'clinics', coalesce((SELECT jsonb_agg(c.name ORDER BY c.name) FROM clinic_doctors cd JOIN clinics c ON c.id = cd.clinic_id WHERE cd.doctor_id = d.id), '[]'::jsonb))
      ORDER BY t.name, d.display_name)
    FROM doctors d JOIN tenants t ON t.id = d.tenant_id
    WHERE (plat OR d.tenant_id = ctx_tenant()) AND (p_status IS NULL OR d.status::text = p_status)), '[]'::jsonb);
END $$;

-- ---------------------------------------------------------------- 6. doctor "My hours"
-- The signed-in doctor's own hours at the current clinic (tenant): weekly hours, days off ahead (the
-- doctor's own and the whole clinic's), open times in the next 14 days. Read only; audited.
CREATE OR REPLACE FUNCTION dr_my_hours() RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE d doctors; tz TEXT; today DATE;
BEGIN
  IF ctx_user() IS NULL OR ctx_tenant() IS NULL THEN RAISE EXCEPTION 'forbidden: please sign in'; END IF;
  IF ctx_aal() <> 'aal2' THEN RAISE EXCEPTION 'forbidden: please finish two-step sign-in first'; END IF;
  IF NOT has_role('doctor') THEN RAISE EXCEPTION 'forbidden: only doctors can do this'; END IF;
  SELECT * INTO d FROM doctors WHERE user_id = ctx_user() AND tenant_id = ctx_tenant();
  IF d.id IS NULL THEN RAISE EXCEPTION 'not_found: you are not a doctor at this clinic'; END IF;
  tz := tenant_tz(ctx_tenant()); today := tenant_today(ctx_tenant());
  PERFORM adm_audit(ctx_tenant(), 'doctor.hours_read', 'doctor', d.id::text);
  RETURN jsonb_build_object(
    'doctor_id', d.id, 'doctor_name', d.display_name, 'status', d.status, 'paused_at', d.paused_at, 'timezone', tz, 'today', today,
    'weekly', coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'weekday', s.weekday, 'start_local', to_char(s.start_local, 'HH24:MI'), 'end_local', to_char(s.end_local, 'HH24:MI'),
        'slot_minutes', s.slot_minutes, 'modes', to_jsonb(s.modes), 'clinic_name', c.name, 'active', s.active) ORDER BY s.weekday, s.start_local)
      FROM schedules s LEFT JOIN clinics c ON c.id = s.clinic_id WHERE s.doctor_id = d.id AND s.tenant_id = ctx_tenant()), '[]'::jsonb),
    'days_off', coalesce((SELECT jsonb_agg(jsonb_build_object('id', e.id, 'on_date', e.on_date, 'reason', e.reason, 'whole_clinic', e.doctor_id IS NULL) ORDER BY e.on_date)
      FROM schedule_exceptions e WHERE e.tenant_id = ctx_tenant() AND (e.doctor_id = d.id OR e.doctor_id IS NULL) AND e.on_date >= today), '[]'::jsonb),
    'open_times', (SELECT count(*) FROM slots s WHERE s.doctor_id = d.id AND s.status = 'open' AND s.starts_at > now() AND s.starts_at < now() + interval '14 days'),
    'booked_times', (SELECT count(*) FROM slots s WHERE s.doctor_id = d.id AND s.status = 'booked' AND s.starts_at > now() AND s.starts_at < now() + interval '14 days'),
    'next_open', (SELECT min(s.starts_at) FROM slots s WHERE s.doctor_id = d.id AND s.status = 'open' AND s.starts_at > now()));
END $$;

REVOKE ALL ON FUNCTION adm_set_appointment_status(UUID, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION adm_doctor_pause(UUID, BOOLEAN) FROM PUBLIC;
REVOKE ALL ON FUNCTION pt_emergency_refuse(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION pt_emergency_waiting(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION dr_my_hours() FROM PUBLIC;
REVOKE ALL ON FUNCTION bg_state(break_glass_sessions) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION adm_set_appointment_status(UUID, TEXT, TEXT), adm_set_appointment_status(UUID, TEXT), adm_doctor_pause(UUID, BOOLEAN),
  adm_overview(), adm_queue(DATE), adm_doctors(TEXT), adm_break_glass_list(), pt_emergency_refuse(UUID), pt_emergency_waiting(UUID),
  pt_access_history(UUID), dr_my_hours() TO mb_app, mb_definer;
GRANT EXECUTE ON FUNCTION bg_state(break_glass_sessions) TO mb_definer;

RESET ROLE;

SELECT mb_meta.apply_definer_exemptions();
