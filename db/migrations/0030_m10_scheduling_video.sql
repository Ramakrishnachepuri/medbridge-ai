-- MedBridge SaaS | 0030 (M10 Phase 3): Join consultation data on appointments and the optional Google
-- Calendar / Meet sync (flag GOOGLE_CALENDAR, OFF by default). Synthetic data only.
--
-- appointments.video_provider and appointments.video_ref_enc exist since 0001 and were unused. They now
-- hold the consultation's video provider (native | google_meet | jitsi) and its join link, sealed with
-- the field key (fieldcrypt column "appointments.video_ref_enc", bound to the patient id). The link is
-- only handed out by GET /api/v2/appointments/{id}/join, to the patient (or a family member with the
-- join_consult scope) and the appointment's doctor, from 10 minutes before the start until the end.
SET search_path = mb, public;

ALTER TABLE appointments DROP CONSTRAINT IF EXISTS appointments_video_provider_check;
ALTER TABLE appointments ADD CONSTRAINT appointments_video_provider_check
  CHECK (video_provider IS NULL OR video_provider IN ('native','google_meet','jitsi'));

-- Calendar event bookkeeping per appointment (event id in the doctor's MedBridge calendar, sync state).
-- mb_auth only: the API role mb_app never reads it; no health details are stored (ids and states only).
CREATE TABLE mb_auth.gcal_events (
  appointment_id  UUID PRIMARY KEY REFERENCES mb.appointments(id) ON DELETE CASCADE,  -- a whole-person erase may delete the row
  doctor_user_id  UUID NOT NULL REFERENCES mb.users(id),
  event_id        TEXT NOT NULL CHECK (event_id ~ '^[a-v0-9]+$' AND length(event_id) BETWEEN 5 AND 1024),   -- base32hex, derived from the appointment id
  status          TEXT NOT NULL CHECK (status IN ('pending','ready','failed','cancelled')),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE ON mb_auth.gcal_events TO mb_auth;

-- The only writer of the two video columns. Called by the API (role mb_auth) right after it booked,
-- rebooked or cancelled the appointment in the caller's own context; the link arrives sealed.
CREATE OR REPLACE FUNCTION mb.appt_video_set(p_appt UUID, p_provider TEXT, p_ref BYTEA) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  IF p_provider IS NOT NULL AND p_provider NOT IN ('native','google_meet','jitsi') THEN
    RAISE EXCEPTION 'invalid: video provider';
  END IF;
  UPDATE appointments SET video_provider = p_provider, video_ref_enc = p_ref, updated_at = now() WHERE id = p_appt;
  IF NOT FOUND THEN RAISE EXCEPTION 'not_found: appointment'; END IF;
END $$;
REVOKE ALL ON FUNCTION mb.appt_video_set(UUID, TEXT, BYTEA) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION mb.appt_video_set(UUID, TEXT, BYTEA) TO mb_auth;

-- What the sync needs to know about one appointment (times, mode, doctor's account, status, the
-- patient id for the sealed link). No names, no reason, no health details.
CREATE OR REPLACE FUNCTION mb.appt_sync_facts(p_appt UUID) RETURNS JSONB
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT jsonb_build_object('id', a.id, 'patient_id', a.patient_id, 'tenant_id', a.tenant_id, 'doctor_user_id', d.user_id,
    'mode', a.mode, 'status', a.status, 'starts_at', s.starts_at, 'ends_at', s.ends_at, 'video_provider', a.video_provider)
  FROM appointments a JOIN slots s ON s.id = a.slot_id JOIN doctors d ON d.id = a.doctor_id WHERE a.id = p_appt $$;
REVOKE ALL ON FUNCTION mb.appt_sync_facts(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION mb.appt_sync_facts(UUID) TO mb_auth;

-- Busy-time checks (doctor's Google free/busy) need the doctor's account for a slot or a doctor id.
CREATE OR REPLACE FUNCTION mb.slot_sync_facts(p_slot UUID) RETURNS JSONB
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT jsonb_build_object('doctor_user_id', d.user_id, 'starts_at', s.starts_at, 'ends_at', s.ends_at, 'mode', s.mode)
  FROM slots s JOIN doctors d ON d.id = s.doctor_id WHERE s.id = p_slot $$;
CREATE OR REPLACE FUNCTION mb.doctor_user_of(p_doctor UUID) RETURNS UUID
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$ SELECT user_id FROM doctors WHERE id = p_doctor $$;
REVOKE ALL ON FUNCTION mb.slot_sync_facts(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION mb.doctor_user_of(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION mb.slot_sync_facts(UUID), mb.doctor_user_of(UUID) TO mb_auth;

SELECT mb_meta.apply_definer_exemptions();
