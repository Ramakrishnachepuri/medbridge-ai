-- MedBridge SaaS | 0041 (M10 final, INTEG track): a $0 video fallback when Google Meet is off or not
-- available: the doctor's own video room link (SAAS_VIDEO_FALLBACK=doctor_link, OFF by default).
--
-- A doctor saves one https link to a video room they already have on a service they choose (for
-- example a personal Google Meet, Zoom or Microsoft Teams room with a waiting room). MedBridge pays
-- nothing for it. The link is sealed with secretbox (bound to the doctor's user id) in mb_auth; at
-- booking it is copied, sealed for the patient, into appointments.video_ref_enc with the provider
-- 'doctor_link', and handed out only by GET /appointments/{id}/join in the join window (0030 rules).
SET search_path = mb, public;

ALTER TABLE appointments DROP CONSTRAINT IF EXISTS appointments_video_provider_check;
ALTER TABLE appointments ADD CONSTRAINT appointments_video_provider_check
  CHECK (video_provider IS NULL OR video_provider IN ('native','google_meet','jitsi','doctor_link'));

-- The functions are replaced as their owner mb_definer (as 0018, 0022, 0023 do), so this also runs on a
-- non-superuser owner (0010).
SET LOCAL ROLE mb_definer;

CREATE OR REPLACE FUNCTION mb.appt_video_set(p_appt UUID, p_provider TEXT, p_ref BYTEA) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  IF p_provider IS NOT NULL AND p_provider NOT IN ('native','google_meet','jitsi','doctor_link') THEN
    RAISE EXCEPTION 'invalid: video provider';
  END IF;
  UPDATE appointments SET video_provider = p_provider, video_ref_enc = p_ref, updated_at = now() WHERE id = p_appt;
  IF NOT FOUND THEN RAISE EXCEPTION 'not_found: appointment'; END IF;
END $$;
REVOKE ALL ON FUNCTION mb.appt_video_set(UUID, TEXT, BYTEA) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION mb.appt_video_set(UUID, TEXT, BYTEA) TO mb_auth;

RESET ROLE;

CREATE TABLE mb_auth.doctor_video_links (
  user_id     UUID PRIMARY KEY REFERENCES mb.users(id),
  link_enc    BYTEA NOT NULL,                  -- secretbox.seal, aad "vlink:<user id>"
  host        TEXT NOT NULL CHECK (host ~ '^[a-z0-9.-]{3,253}$'),  -- shown to the doctor; no path, no room id
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON mb_auth.doctor_video_links TO mb_auth;

SET LOCAL ROLE mb_definer;

-- Closing an account also removes the doctor's saved room link (adds one line to the 0029 purge).
CREATE OR REPLACE FUNCTION mb_auth.m10_purge_closed_account() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  DELETE FROM mb_auth.webauthn_challenges WHERE user_id = NEW.id OR flow_id IN (SELECT id FROM mb_auth.login_flows WHERE user_id = NEW.id);
  DELETE FROM mb_auth.webauthn_credentials WHERE user_id = NEW.id;
  DELETE FROM mb_auth.google_link_tickets WHERE user_id = NEW.id;
  DELETE FROM mb_auth.google_identities WHERE user_id = NEW.id;
  DELETE FROM mb_auth.passwords WHERE user_id = NEW.id;
  DELETE FROM mb_auth.known_devices WHERE user_id = NEW.id;
  DELETE FROM mb_auth.email_tokens WHERE user_id = NEW.id OR email = OLD.email;
  DELETE FROM mb_auth.login_flows WHERE user_id = NEW.id;
  DELETE FROM mb_auth.recoveries WHERE user_id = NEW.id;
  DELETE FROM mb_auth.gcal_states WHERE user_id = NEW.id;
  DELETE FROM mb_auth.gcal_connections WHERE user_id = NEW.id;
  DELETE FROM mb_auth.doctor_video_links WHERE user_id = NEW.id;
  RETURN NEW;
END $$;

RESET ROLE;

SELECT mb_meta.apply_definer_exemptions();
