-- MedBridge SaaS | 0022: a booking key is handled by one request at a time (M9 booking duplicates RCA).
-- Numbered 0022 (not 0019): 0019-0021 belong to saas-m9-restore (0019 medicines, 0020 profiles, 0021 data rights);
-- this file touches only pt_book_core and pt_rebook, which none of those redefine.
--
-- Before: two requests with the SAME Idempotency-Key arriving together (a double press that got past
-- the button, or a network retry sent while the first request was still running) both missed the key
-- lookup in pt_book_core (0014), because the first one had not committed yet. The second then waited on
-- the slot lock and, once the first committed, found the slot booked: 409 "this time was just taken",
-- although the time was taken by that same person's own booking. No duplicate row was ever possible
-- (UNIQUE (tenant_id, idempotency_key) 0001, appointments_one_live_per_slot 0014); the reply was wrong.
-- A rebook sent again with its key (lost reply) was refused as "already rebooked" for the same reason.
--
-- After: pt_book_core takes a transaction-scoped advisory lock on (tenant, key) before the key lookup,
-- so the second request waits for the first and then replays its appointment (201, replayed: true).
-- pt_rebook returns the appointment it already made for that key. Nothing else changes: the slot lock,
-- the open/15-minute check, consent, India check and the grants are exactly as in 0014.
--
-- Forward-only and idempotent (CREATE OR REPLACE, same signatures, so grants are kept). Created as the
-- owner mb_definer (as 0018 does), so it also runs on a non-superuser owner (0010) and in PGlite.
SET search_path = mb, public;
SET LOCAL ROLE mb_definer;

CREATE OR REPLACE FUNCTION pt_book_core(p_env TEXT, p JSONB, p_reason BYTEA, p_rebook_of UUID) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE pid UUID; sid UUID; k TEXT; rel TEXT; s RECORD; prev appointments; aid UUID; cid UUID; ver TEXT; lang lang_code; sc TEXT[]; ap appointments; old appointments;
BEGIN
  pid := adm_uuid(p->>'patient_id'); sid := adm_uuid(p->>'slot_id'); k := p->>'idempotency_key';
  IF pid IS NULL OR sid IS NULL THEN RAISE EXCEPTION 'refused: choose who the visit is for and a time'; END IF;
  IF k IS NULL OR k !~ '^[A-Za-z0-9_-]{8,80}$' THEN RAISE EXCEPTION 'refused: a booking needs an Idempotency-Key'; END IF;
  rel := pt_need(pid, 'book');
  SELECT sl.*, d.tenant_id AS d_tenant INTO s FROM slots sl JOIN doctors d ON d.id = sl.doctor_id WHERE sl.id = sid;
  IF s.id IS NULL OR NOT pt_listed(s.doctor_id, p_env) THEN RAISE EXCEPTION 'not_found: this time is not open for booking'; END IF;
  -- M9: one booking key is worked on by one request at a time. Two requests with the same key that
  -- arrive together (a double press, a retry while the first is still running) wait here for each
  -- other; the second then sees the first one's committed appointment below and replays it, instead
  -- of reaching the slot lock and being told the time was just taken. Released at commit/rollback.
  PERFORM pg_advisory_xact_lock(hashtextextended('mb.pt_book|' || s.tenant_id::text || '|' || k, 0));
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

CREATE OR REPLACE FUNCTION pt_rebook(p_env TEXT, p_appt UUID, p JSONB, p_reason BYTEA DEFAULT NULL) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE a RECORD; again appointments;
BEGIN
  SELECT ap.*, s.starts_at INTO a FROM appointments ap JOIN slots s ON s.id = ap.slot_id WHERE ap.id = p_appt FOR UPDATE OF ap;
  IF a.id IS NULL OR pt_rel(a.patient_id) IS NULL THEN RAISE EXCEPTION 'not_found: no such appointment'; END IF;
  IF NOT pt_can(a.patient_id, 'book') THEN RAISE EXCEPTION 'forbidden: booking is not shared with you'; END IF;
  -- M9: the same rebook sent again with its key (a lost reply, a double press that got through) gets the
  -- new appointment back instead of 'already rebooked'. The row lock above makes simultaneous ones wait.
  SELECT * INTO again FROM appointments WHERE rebooked_from = a.id AND tenant_id = a.tenant_id AND idempotency_key = p->>'idempotency_key';
  IF again.id IS NOT NULL THEN
    IF again.slot_id = adm_uuid(p->>'slot_id') AND again.booked_by_user_id = ctx_user() THEN
      RETURN pt_appt_json(again) || jsonb_build_object('replayed', true);
    END IF;
    RAISE EXCEPTION 'refused: this booking key was already used for a different booking';
  END IF;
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

RESET ROLE;

SELECT mb_meta.apply_definer_exemptions();
