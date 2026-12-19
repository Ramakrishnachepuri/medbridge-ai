-- MedBridge SaaS | 0031 (M10 batch, track RX): signed prescription notification, public verification,
-- secure email link and delivery status (plan m10/docfix/RX-NOTIFY-PLAN.md). Synthetic data only.
--
-- Every new table lives in mb_auth: the API role mb_app never reads them. The API first proves the
-- caller may see the prescription (RLS as mb_app: the patient, a family member with view_prescriptions,
-- the treating doctor), then reads or writes these rows as mb_auth. Nothing here holds a health detail:
-- ids, random opaque codes (or only the SHA-256 of a link token), states and times. No email address,
-- no medicine, no diagnosis. Every row goes with its prescription or patient (ON DELETE CASCADE), so
-- "Delete my data" and the account-close purge take them too.
SET search_path = mb, public;

-- Opaque verification id per signed prescription (printed on the PDF and in its QR code, together with
-- a server-key signature computed by the API; the id alone verifies nothing).
CREATE TABLE mb_auth.rx_verifications (
  prescription_id UUID PRIMARY KEY REFERENCES mb.prescriptions(id) ON DELETE CASCADE,
  verify_id       TEXT NOT NULL UNIQUE CHECK (verify_id ~ '^[A-Za-z0-9_-]{22}$'),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- One row per prescription and channel: what the patient was told and how far the email got.
CREATE TABLE mb_auth.rx_notifications (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           UUID NOT NULL REFERENCES mb.tenants(id),
  prescription_id     UUID NOT NULL REFERENCES mb.prescriptions(id) ON DELETE CASCADE,
  patient_id          UUID NOT NULL REFERENCES mb.patients(id) ON DELETE CASCADE,
  channel             TEXT NOT NULL CHECK (channel IN ('in_app','email')),
  status              TEXT NOT NULL CHECK (status IN ('queued','sent','delivered','delayed','bounced','complained','failed',
                                                       'suppressed','email_off','opted_out','email_busy','not_sent')),
  provider_message_id TEXT UNIQUE CHECK (provider_message_id IS NULL OR provider_message_id ~ '^[A-Za-z0-9_-]{1,100}$'),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_event_at       TIMESTAMPTZ,
  UNIQUE (prescription_id, channel)
);
CREATE INDEX rx_notifications_patient_idx ON mb_auth.rx_notifications (patient_id, created_at);

-- Single-purpose links. Only the SHA-256 of the 32-byte random token is kept.
--   rx_view:      opens one prescription for its patient after sign-in (72 hours, several uses until then)
--   email_optout: one-tap "stop these emails" without sign-in (30 days)
CREATE TABLE mb_auth.rx_links (
  token_hash      BYTEA PRIMARY KEY CHECK (length(token_hash) = 32),
  purpose         TEXT NOT NULL CHECK (purpose IN ('rx_view','email_optout')),
  patient_id      UUID NOT NULL REFERENCES mb.patients(id) ON DELETE CASCADE,
  prescription_id UUID REFERENCES mb.prescriptions(id) ON DELETE CASCADE,
  notification_id UUID REFERENCES mb_auth.rx_notifications(id) ON DELETE CASCADE,
  expires_at      TIMESTAMPTZ NOT NULL,
  last_used_at    TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (purpose <> 'rx_view' OR prescription_id IS NOT NULL),
  CHECK (expires_at > created_at AND expires_at <= created_at + interval '31 days')
);
CREATE INDEX rx_links_patient_idx ON mb_auth.rx_links (patient_id);

-- Prescription email state per patient beyond the consent itself: a one-tap opt-out and a bounce or
-- complaint (the address is then not used again for prescription mail until the person turns it on).
CREATE TABLE mb_auth.rx_email_settings (
  patient_id    UUID PRIMARY KEY REFERENCES mb.patients(id) ON DELETE CASCADE,
  opted_out_at  TIMESTAMPTZ,
  suppressed_at TIMESTAMPTZ,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Webhook replay guard (svix-id of every accepted Resend event). No body is kept, only its type.
CREATE TABLE mb_auth.rx_webhook_events (
  svix_id     TEXT PRIMARY KEY CHECK (svix_id ~ '^[A-Za-z0-9_.:-]{1,100}$'),
  event_type  TEXT NOT NULL CHECK (event_type ~ '^[a-z_.]{1,40}$'),
  received_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON mb_auth.rx_verifications, mb_auth.rx_notifications, mb_auth.rx_links,
  mb_auth.rx_email_settings, mb_auth.rx_webhook_events TO mb_auth;

-- Consent notice for prescription email (purpose email_updates, exists since 0001). TE and HI need a
-- human review before real patients.
INSERT INTO consent_notices (version, purpose, language, title, body) VALUES
('2026-12-rx1','email_updates','en','Emails when a new prescription is ready',
 'MedBridge sends you a short email when your doctor signs a new prescription. The email has no medicine, no diagnosis and no doctor name, only a link that opens MedBridge after you sign in. You can stop these emails at any time.'),
('2026-12-rx1','email_updates','te','కొత్త ప్రిస్క్రిప్షన్ సిద్ధమైనప్పుడు ఈమెయిల్',
 'మీ డాక్టర్ కొత్త ప్రిస్క్రిప్షన్‌పై సంతకం చేసినప్పుడు MedBridge మీకు చిన్న ఈమెయిల్ పంపుతుంది. అందులో మందు పేరు, వ్యాధి నిర్ధారణ, డాక్టర్ పేరు ఉండవు. మీరు సైన్ ఇన్ చేసిన తర్వాత MedBridge తెరిచే లింక్ మాత్రమే ఉంటుంది. ఈ ఈమెయిల్స్‌ను ఎప్పుడైనా ఆపవచ్చు.'),
('2026-12-rx1','email_updates','hi','नया पर्चा तैयार होने पर ईमेल',
 'जब आपके डॉक्टर नए पर्चे पर हस्ताक्षर करते हैं, MedBridge आपको एक छोटा ईमेल भेजता है। उसमें कोई दवा, निदान या डॉक्टर का नाम नहीं होता, सिर्फ़ एक लिंक होता है जो साइन इन के बाद MedBridge खोलता है। आप ये ईमेल कभी भी बंद कर सकते हैं।');

-- What the notifier needs about one prescription (role mb_auth only): who receives the email (the
-- patient's own account, or their guardian), in which language, and whether email consent is live.
CREATE OR REPLACE FUNCTION mb.rx_notify_facts(p_rx UUID) RETURNS JSONB
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT jsonb_build_object('tenant_id', r.tenant_id, 'patient_id', r.patient_id, 'status', r.status,
    'recipient_user_id', u.id, 'email', u.email::text, 'language', coalesce(u.language::text, p.language::text, 'en'),
    'consent_live', EXISTS (SELECT 1 FROM consents c WHERE c.patient_id = r.patient_id AND c.purpose = 'email_updates'
                            AND c.withdrawn_at IS NULL AND (c.expires_at IS NULL OR c.expires_at > now())))
  FROM prescriptions r JOIN patients p ON p.id = r.patient_id
  LEFT JOIN users u ON u.id = coalesce(p.owner_user_id, p.guardian_user_id) AND u.status = 'active'
  WHERE r.id = p_rx $$;

-- What the public verification may show (role mb_auth only): never the patient, a medicine, the
-- diagnosis or the advice. intact = the stored signature still matches the content.
CREATE OR REPLACE FUNCTION mb.rx_public_facts(p_rx UUID) RETURNS JSONB
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT jsonb_build_object('status', r.status, 'signed_at', r.signed_at, 'signature_ref', r.signature_ref,
    'intact', r.signature_ref IS NOT NULL AND rx_content_hash(r.id) = r.signature_ref,
    'doctor_name', d.display_name, 'council', d.council, 'registration', d.registration_number, 'clinic', t.name,
    'replaced_by_newer', EXISTS (SELECT 1 FROM prescriptions n WHERE n.supersedes_id = r.id))
  FROM prescriptions r JOIN doctors d ON d.id = r.doctor_id JOIN tenants t ON t.id = r.tenant_id
  WHERE r.id = p_rx AND r.status IN ('signed','issued','revoked','superseded') $$;

-- Patient setting "Email me when a new prescription is ready" (owner only; the API asks for a fresh
-- identity check first, as for every consent change). On = a live email_updates consent and no opt-out
-- or bounce block; off = the consent withdrawn and the opt-out time kept.
CREATE OR REPLACE FUNCTION mb.rx_email_consent_set(p_patient UUID, p_on BOOLEAN, p_lang TEXT) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE cid UUID; lang lang_code; n INT;
BEGIN
  IF pt_need(p_patient) <> 'owner' THEN RAISE EXCEPTION 'forbidden: only the person can change this'; END IF;
  lang := CASE WHEN p_lang IN ('te','hi') THEN p_lang ELSE 'en' END;
  IF p_on THEN
    SELECT id INTO cid FROM consents WHERE patient_id = p_patient AND purpose = 'email_updates' AND withdrawn_at IS NULL
      AND (expires_at IS NULL OR expires_at > now()) LIMIT 1;
    IF cid IS NULL THEN
      INSERT INTO consents (tenant_id, patient_id, given_by_user_id, purpose, scopes, notice_version, language, method)
        VALUES (platform_tenant(), p_patient, ctx_user(), 'email_updates', '{rx_ready}', '2026-12-rx1', lang, 'checkbox') RETURNING id INTO cid;
    END IF;
    INSERT INTO mb_auth.rx_email_settings AS s (patient_id, opted_out_at, suppressed_at) VALUES (p_patient, NULL, NULL)
      ON CONFLICT (patient_id) DO UPDATE SET opted_out_at = NULL, suppressed_at = NULL, updated_at = now();
  ELSE
    UPDATE consents SET withdrawn_at = now() WHERE patient_id = p_patient AND purpose = 'email_updates' AND withdrawn_at IS NULL;
    GET DIAGNOSTICS n = ROW_COUNT;
    INSERT INTO mb_auth.rx_email_settings AS s (patient_id, opted_out_at) VALUES (p_patient, now())
      ON CONFLICT (patient_id) DO UPDATE SET opted_out_at = now(), updated_at = now();
  END IF;
  PERFORM adm_audit(platform_tenant(), 'rx.email.consent', 'patient', p_patient::text, jsonb_build_object('on', p_on, 'method', 'settings'), p_patient);
  RETURN mb.rx_email_consent_get(p_patient);
END $$;

CREATE OR REPLACE FUNCTION mb.rx_email_consent_get(p_patient UUID) RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE s mb_auth.rx_email_settings; live BOOLEAN;
BEGIN
  IF pt_need(p_patient) <> 'owner' THEN RAISE EXCEPTION 'forbidden: only the person can see this'; END IF;
  SELECT * INTO s FROM mb_auth.rx_email_settings WHERE patient_id = p_patient;
  live := EXISTS (SELECT 1 FROM consents c WHERE c.patient_id = p_patient AND c.purpose = 'email_updates'
                  AND c.withdrawn_at IS NULL AND (c.expires_at IS NULL OR c.expires_at > now()));
  RETURN jsonb_build_object('on', live AND s.opted_out_at IS NULL AND s.suppressed_at IS NULL,
    'opted_out_at', s.opted_out_at, 'suppressed', s.suppressed_at IS NOT NULL);
END $$;

-- One-tap opt-out from the link in the email (role mb_auth only, no sign-in): withdraw the consent.
CREATE OR REPLACE FUNCTION mb.rx_email_optout(p_patient UUID) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  UPDATE consents SET withdrawn_at = now() WHERE patient_id = p_patient AND purpose = 'email_updates' AND withdrawn_at IS NULL;
  INSERT INTO mb_auth.rx_email_settings AS s (patient_id, opted_out_at) VALUES (p_patient, now())
    ON CONFLICT (patient_id) DO UPDATE SET opted_out_at = now(), updated_at = now();
  PERFORM adm_audit(platform_tenant(), 'rx.email.consent', 'patient', p_patient::text, jsonb_build_object('on', false, 'method', 'email_link'), p_patient);
END $$;

-- In-app notice templates: 0015's closed list plus rx_ready (the notice at signing, flag SAAS_FLAG_RX_PATIENT_NOTIFY).
-- Replaced as its owner, mb_definer (as 0013 section 3), so this runs on a non-superuser owner too.
SET LOCAL ROLE mb_definer;
CREATE OR REPLACE FUNCTION ntf_notify_patient(p_patient UUID, p_template TEXT, p_subject TEXT, p_body TEXT, p_provider TEXT)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE v_user UUID; v_id UUID;
BEGIN
  IF ctx_user() IS NULL THEN RAISE EXCEPTION 'forbidden: sign in first'; END IF;
  IF p_template NOT IN ('rx_issued','rx_ready','appointment_reminder','record_shared','break_glass_reviewed','test_notice') THEN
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
RESET ROLE;

REVOKE ALL ON FUNCTION mb.rx_notify_facts(UUID), mb.rx_public_facts(UUID), mb.rx_email_optout(UUID),
  mb.rx_email_consent_set(UUID, BOOLEAN, TEXT), mb.rx_email_consent_get(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION mb.rx_notify_facts(UUID), mb.rx_public_facts(UUID), mb.rx_email_optout(UUID) TO mb_auth;
GRANT EXECUTE ON FUNCTION mb.rx_email_consent_set(UUID, BOOLEAN, TEXT), mb.rx_email_consent_get(UUID) TO mb_app;

SELECT mb_meta.apply_definer_exemptions();
