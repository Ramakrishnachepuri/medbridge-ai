-- MedBridge SaaS | M6 migration 0015: notification outbox for the provider adapters. Synthetic data only.
--
-- One table, mb.notification_outbox, written only through SECURITY DEFINER functions (ntf_*):
--   * channel 'in_app': notices for a signed-in person (the "outbox" notification adapter). The text
--     comes from fixed templates in medbridge.saas.integrations.notify and never names a medicine,
--     a diagnosis or a test value (api.md 8.2 rule for outbound messages).
--   * channel 'email': a copy of an email the "outbox" email adapter accepted instead of sending it
--     (review and demo environments have no mail delivery; the person reads it in the app).
-- The API role mb_app can only read its own rows (RLS) and call the ntf_* functions; direct writes are
-- not granted. M5 uses migration 0014; this file is numbered 0015 so a later merge keeps both.
SET search_path = mb, public;

CREATE TABLE notification_outbox (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         UUID NOT NULL REFERENCES tenants(id),
  channel           TEXT NOT NULL CHECK (channel IN ('in_app','email')),
  recipient_user_id UUID REFERENCES users(id),
  recipient_email   CITEXT CHECK (recipient_email IS NULL OR (recipient_email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' AND length(recipient_email) <= 254)),
  template          TEXT NOT NULL CHECK (template ~ '^[a-z][a-z_]{1,39}$'),
  subject           TEXT NOT NULL CHECK (length(subject) BETWEEN 1 AND 200),
  body              TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 5000),
  provider          TEXT NOT NULL CHECK (provider ~ '^[a-z][a-z0-9_]{1,39}$'),
  status            TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','read')),
  created_by        UUID REFERENCES users(id),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  read_at           TIMESTAMPTZ,
  CHECK (recipient_user_id IS NOT NULL OR recipient_email IS NOT NULL),
  CHECK (channel <> 'email' OR recipient_email IS NOT NULL),
  CHECK (channel <> 'in_app' OR recipient_user_id IS NOT NULL),
  CHECK ((status = 'read') = (read_at IS NOT NULL))
);
CREATE INDEX ntf_user_idx ON notification_outbox (recipient_user_id, created_at DESC);
CREATE INDEX ntf_email_idx ON notification_outbox (recipient_email, created_at DESC) WHERE channel = 'email';

ALTER TABLE notification_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE notification_outbox FORCE ROW LEVEL SECURITY;
GRANT SELECT ON notification_outbox TO mb_app;

-- A person reads only what was addressed to them: in-app notices by user id, emails by their address.
CREATE POLICY ntf_read_own ON notification_outbox FOR SELECT USING (
  recipient_user_id = ctx_user()
  OR (channel = 'email' AND recipient_email = (SELECT u.email FROM users u WHERE u.id = ctx_user())));

-- In-app notice to the person behind a patient record (owner, else guardian). The caller must be that
-- person or hold an active care grant on the patient in the current tenant. Templates are a closed list.
CREATE OR REPLACE FUNCTION ntf_notify_patient(p_patient UUID, p_template TEXT, p_subject TEXT, p_body TEXT, p_provider TEXT)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE v_user UUID; v_id UUID;
BEGIN
  IF ctx_user() IS NULL THEN RAISE EXCEPTION 'forbidden: sign in first'; END IF;
  IF p_template NOT IN ('rx_issued','appointment_reminder','record_shared','break_glass_reviewed','test_notice') THEN
    RAISE EXCEPTION 'refused: unknown notification template';
  END IF;
  IF NOT (is_owner(p_patient) OR has_grant(p_patient, 'prescriptions') OR has_grant(p_patient, 'notes') OR has_grant(p_patient, 'appointments')) THEN
    RAISE EXCEPTION 'not_found: no such patient';
  END IF;
  SELECT coalesce(x.owner_user_id, x.guardian_user_id) INTO v_user FROM patients x WHERE x.id = p_patient;
  IF v_user IS NULL THEN RAISE EXCEPTION 'not_found: no such patient'; END IF;
  INSERT INTO notification_outbox (tenant_id, channel, recipient_user_id, template, subject, body, provider, created_by)
  VALUES (coalesce(ctx_tenant(), platform_tenant()), 'in_app', v_user, p_template, p_subject, p_body, p_provider, ctx_user())
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

-- Email kept in the outbox instead of being delivered. Outside prod only synthetic addresses
-- (@example.test) are accepted, so a review or demo database never holds a real address.
CREATE OR REPLACE FUNCTION ntf_enqueue_email(p_to CITEXT, p_template TEXT, p_subject TEXT, p_body TEXT, p_provider TEXT, p_synthetic_only BOOLEAN)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE v_id UUID;
BEGIN
  IF p_synthetic_only AND p_to::text !~* '@example\.test$' THEN RAISE EXCEPTION 'refused: synthetic addresses only here'; END IF;
  INSERT INTO notification_outbox (tenant_id, channel, recipient_user_id, recipient_email, template, subject, body, provider, created_by)
  VALUES (coalesce(ctx_tenant(), platform_tenant()), 'email', (SELECT u.id FROM users u WHERE u.email = p_to), p_to, p_template, p_subject, p_body, p_provider, ctx_user())
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION ntf_mark_read(p_id UUID) RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  UPDATE notification_outbox SET status = 'read', read_at = coalesce(read_at, now())
  WHERE id = p_id AND (recipient_user_id = ctx_user()
        OR (channel = 'email' AND recipient_email = (SELECT u.email FROM users u WHERE u.id = ctx_user())));
  RETURN FOUND;
END $$;

-- Calendar file (.ics) data for one appointment: time, mode, status and clinic only (no reason, no
-- doctor speciality). Visible to exactly who may read the appointment row (appt_patient and
-- appt_tenant_staff policies); the booked slot itself is not readable by the patient side under RLS,
-- so this function returns just the fields a calendar entry needs.
CREATE OR REPLACE FUNCTION int_appointment_calendar(p_appt UUID) RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE r RECORD;
BEGIN
  SELECT a.id, a.patient_id, a.tenant_id, a.doctor_id, a.mode::text AS mode, a.status::text AS status, s.starts_at, s.ends_at, c.name AS clinic_name, c.city AS clinic_city
    INTO r FROM appointments a JOIN slots s ON s.id = a.slot_id LEFT JOIN clinics c ON c.id = s.clinic_id WHERE a.id = p_appt;
  IF r.id IS NULL OR NOT (can_read(r.patient_id, 'appointments')
       OR (r.tenant_id = ctx_tenant() AND (has_role('front_desk') OR has_role('doctor_assistant')
           OR EXISTS (SELECT 1 FROM doctors d WHERE d.id = r.doctor_id AND d.user_id = ctx_user())))) THEN
    RETURN NULL;
  END IF;
  RETURN jsonb_build_object('id', r.id, 'patient_id', r.patient_id, 'mode', r.mode, 'status', r.status, 'starts_at', r.starts_at, 'ends_at', r.ends_at,
                            'clinic_name', r.clinic_name, 'clinic_city', r.clinic_city);
END $$;

DO $$ DECLARE f RECORD; BEGIN
  FOR f IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'mb' AND (p.proname LIKE 'ntf\_%' OR p.proname = 'int_appointment_calendar') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO mb_app, mb_definer', f.sig);
  END LOOP;
END $$;

SELECT mb_meta.apply_definer_exemptions();
