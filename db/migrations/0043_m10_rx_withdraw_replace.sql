-- MedBridge SaaS | 0043 (M10 final, integration stage): withdraw and replace a signed prescription, so the
-- states the QR check, the PDF and the patient view already show (0031: withdrawn / replaced) can be reached.
-- Synthetic data only. Forward-only, idempotent.
--
--  * Withdraw: the signing doctor (aal2 + a fresh step-up, care grant still active) withdraws a signed or
--    issued prescription with a reason from a fixed list (never free text, so no health detail is stored).
--    status -> revoked (the existing enum value; shown as "Withdrawn"), revoked_at, withdraw_reason,
--    withdrawn_by_user_id. The 0024 revocation record trigger keeps it through a backup restore.
--  * Replace: like a note amendment. rx_replace makes a new draft (supersedes_id = the old one) with the
--    same diagnosis, advice and items (each item to be reviewed again). The old one stays valid until the
--    new one is signed; then it becomes superseded with replaced_by_id = the new one ("Replaced by a newer
--    version"). One open replacement at a time.
--  * rx_transition (0004) also allows signed -> superseded (before: only issued -> superseded) and locks the
--    new columns once set. mb.rx_public_facts (0031) counts only a SIGNED newer version as "replaced", so an
--    unsigned replacement draft never changes what the public check says.
--
-- Functions replaced here (later migrations that replace the same ones must keep these lines):
--   rx_transition (from 0004, adds signed -> superseded and the lock on the 0043 columns),
--   mb.rx_public_facts (from 0031, replaced_by_newer needs a signed newer version),
--   mb.rx_email_consent_set (from 0031, records notice version 2026-12-rx2).
--
-- Integration fix found by tests_saas/test_access.py: 0031's prescription email notices (2026-12-rx1) were
-- not held to the 0012 rules: Telugu and Hindi were not marked "AI-written, not medically or legally
-- reviewed" (ai_written false, no review_note, no marker sentence) and none said "synthetic data only".
-- Version 2026-12-rx2 is the same text with the 0012 marker sentence first (TE, HI) and the synthetic data
-- sentence last; new consents record rx2. rx1 rows stay (consents already given point at them).
SET search_path = mb, public;

ALTER TABLE prescriptions ADD COLUMN IF NOT EXISTS withdraw_reason TEXT;
ALTER TABLE prescriptions ADD COLUMN IF NOT EXISTS withdrawn_by_user_id UUID REFERENCES users(id);
ALTER TABLE prescriptions ADD COLUMN IF NOT EXISTS replaced_by_id UUID REFERENCES prescriptions(id);
ALTER TABLE prescriptions DROP CONSTRAINT IF EXISTS prescriptions_withdraw_reason_check;
ALTER TABLE prescriptions ADD CONSTRAINT prescriptions_withdraw_reason_check CHECK (
  withdraw_reason IS NULL OR (status = 'revoked' AND withdrawn_by_user_id IS NOT NULL
    AND withdraw_reason IN ('entered_in_error','wrong_patient','wrong_medicine_or_dose','no_longer_needed')));
ALTER TABLE prescriptions DROP CONSTRAINT IF EXISTS prescriptions_replaced_by_check;
ALTER TABLE prescriptions ADD CONSTRAINT prescriptions_replaced_by_check CHECK (
  replaced_by_id IS NULL OR (status = 'superseded' AND replaced_by_id <> id));
CREATE UNIQUE INDEX IF NOT EXISTS rx_one_replacement_uq ON prescriptions (supersedes_id)
  WHERE supersedes_id IS NOT NULL AND status <> 'discarded';

-- (as the table owner, like 0004) the 0004 body unchanged except the two marked lines.
CREATE OR REPLACE FUNCTION rx_transition() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE unreviewed INT; bad TEXT;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status NOT IN ('ai_draft','draft') THEN RAISE EXCEPTION 'prescription must start as ai_draft or draft'; END IF;
    IF NEW.status = 'ai_draft' AND current_user <> 'mb_ai' AND current_setting('app.allow_ai_insert', true) IS DISTINCT FROM 'on' THEN
      RAISE EXCEPTION 'only the AI worker creates ai_draft prescriptions';
    END IF;
    NEW.rule_check_passed := false;
    RETURN NEW;
  END IF;
  IF NEW.status <> OLD.status AND NOT (
       (OLD.status = 'ai_draft' AND NEW.status IN ('draft','discarded'))
    OR (OLD.status = 'draft'    AND NEW.status IN ('approved','discarded'))
    OR (OLD.status = 'approved' AND NEW.status IN ('draft','signed'))
    OR (OLD.status = 'signed'   AND NEW.status IN ('issued','revoked','superseded'))  -- 0043: + superseded
    OR (OLD.status = 'issued'   AND NEW.status IN ('revoked','superseded'))) THEN
    RAISE EXCEPTION 'illegal prescription transition % -> %', OLD.status, NEW.status;
  END IF;
  IF OLD.status IN ('approved','signed','issued','revoked','superseded','discarded')
     AND (NEW.diagnosis_enc, NEW.advice_enc, NEW.approved_by_user_id, NEW.checks_acknowledged, NEW.checks_snapshot)
         IS DISTINCT FROM (OLD.diagnosis_enc, OLD.advice_enc, OLD.approved_by_user_id, OLD.checks_acknowledged, OLD.checks_snapshot)
     AND NOT (OLD.status = 'approved' AND NEW.status = 'draft') THEN
    RAISE EXCEPTION 'prescription % is locked', OLD.id;
  END IF;
  IF OLD.status IN ('signed','issued','revoked','superseded')
     AND (NEW.signed_by_user_id, NEW.signed_at, NEW.signature_ref, NEW.signature_method) IS DISTINCT FROM (OLD.signed_by_user_id, OLD.signed_at, OLD.signature_ref, OLD.signature_method) THEN
    RAISE EXCEPTION 'prescription % is locked', OLD.id;
  END IF;
  -- 0043: the withdrawal and replacement links are written once, with the change of state, and never again
  IF (NEW.withdraw_reason, NEW.withdrawn_by_user_id, NEW.replaced_by_id, NEW.supersedes_id) IS DISTINCT FROM (OLD.withdraw_reason, OLD.withdrawn_by_user_id, OLD.replaced_by_id, OLD.supersedes_id)
     AND NOT (OLD.status IN ('signed','issued') AND NEW.status IN ('revoked','superseded') AND NEW.supersedes_id IS NOT DISTINCT FROM OLD.supersedes_id) THEN
    RAISE EXCEPTION 'prescription % is locked', OLD.id;
  END IF;
  IF NEW.status = 'approved' AND OLD.status = 'draft' THEN
    IF NOT doctor_can_approve_for(NEW.encounter_id, NEW.approved_by_user_id, 'prescriptions') THEN
      RAISE EXCEPTION 'approval needs the treating verified doctor with a fresh two-step check, an active care grant and live consent';
    END IF;
    IF NEW.diagnosis_enc IS NULL OR length(NEW.diagnosis_enc) = 0 THEN
      RAISE EXCEPTION 'add a diagnosis or provisional diagnosis before approving';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM prescription_items WHERE prescription_id = NEW.id) THEN
      RAISE EXCEPTION 'prescription has no items';
    END IF;
    SELECT count(*) INTO unreviewed FROM prescription_items WHERE prescription_id = NEW.id AND NOT doctor_reviewed;
    IF unreviewed > 0 THEN RAISE EXCEPTION '% item(s) not reviewed by the doctor', unreviewed; END IF;
    SELECT tpg_check(i.medicine_id, NEW.encounter_id) INTO bad FROM prescription_items i
      WHERE i.prescription_id = NEW.id AND tpg_check(i.medicine_id, NEW.encounter_id) IS NOT NULL LIMIT 1;
    IF bad IS NOT NULL THEN RAISE EXCEPTION '%', bad; END IF;
    IF jsonb_array_length(rx_checks(NEW.id)) > 0 AND NOT NEW.checks_acknowledged THEN
      RAISE EXCEPTION 'please review and acknowledge the safety checks before approving';
    END IF;
    NEW.rule_check_passed := true;
  END IF;
  IF NEW.status = 'draft' THEN NEW.approved_by_user_id := NULL; NEW.approved_at := NULL; NEW.rule_check_passed := false; END IF;
  IF NEW.status = 'signed' AND OLD.status = 'approved' AND NEW.signed_by_user_id IS DISTINCT FROM ctx_user() THEN
    RAISE EXCEPTION 'only the approving doctor signs';
  END IF;
  RETURN NEW;
END $$;

-- Withdraw (doctor). Invoker rights: the doctor's own RLS (rx_doctor_upd: tenant, doctor role, active grant).
CREATE OR REPLACE FUNCTION rx_withdraw(p_rx UUID, p_reason TEXT) RETURNS VOID LANGUAGE plpgsql SET search_path = mb, public AS $$
DECLARE r prescriptions;
BEGIN
  SELECT * INTO r FROM prescriptions WHERE id = p_rx;
  IF r.id IS NULL THEN RAISE EXCEPTION 'prescription not found' USING ERRCODE = 'no_data_found'; END IF;
  IF r.status NOT IN ('signed','issued') THEN RAISE EXCEPTION 'only a signed prescription can be withdrawn'; END IF;
  IF r.signed_by_user_id IS DISTINCT FROM ctx_user() THEN RAISE EXCEPTION 'only the signing doctor can withdraw this prescription'; END IF;
  IF ctx_aal() IS DISTINCT FROM 'aal2' OR NOT ctx_step_up() THEN RAISE EXCEPTION 'withdrawing needs a fresh two-step check'; END IF;
  IF p_reason IS NULL OR p_reason NOT IN ('entered_in_error','wrong_patient','wrong_medicine_or_dose','no_longer_needed') THEN
    RAISE EXCEPTION 'choose a reason from the list';
  END IF;
  UPDATE prescriptions SET status = 'revoked', revoked_at = now(), withdraw_reason = p_reason, withdrawn_by_user_id = ctx_user(), updated_at = now()
   WHERE id = p_rx;
  IF NOT FOUND THEN RAISE EXCEPTION 'withdrawing needs an active care grant for this patient'; END IF;
END $$;

-- Replace (doctor): a new draft with the same content, linked to the signed one. Returns the open
-- replacement when there already is one (the doctor carries on with it).
CREATE OR REPLACE FUNCTION rx_replace(p_rx UUID) RETURNS UUID LANGUAGE plpgsql SET search_path = mb, public AS $$
DECLARE r prescriptions; nid UUID;
BEGIN
  SELECT * INTO r FROM prescriptions WHERE id = p_rx;
  IF r.id IS NULL THEN RAISE EXCEPTION 'prescription not found' USING ERRCODE = 'no_data_found'; END IF;
  IF r.status NOT IN ('signed','issued') THEN RAISE EXCEPTION 'only a signed prescription can be replaced'; END IF;
  IF r.signed_by_user_id IS DISTINCT FROM ctx_user() THEN RAISE EXCEPTION 'only the signing doctor can replace this prescription'; END IF;
  IF ctx_aal() IS DISTINCT FROM 'aal2' OR NOT ctx_step_up() THEN RAISE EXCEPTION 'replacing needs a fresh two-step check'; END IF;
  SELECT id INTO nid FROM prescriptions WHERE supersedes_id = p_rx AND status IN ('ai_draft','draft','approved');
  IF nid IS NOT NULL THEN RETURN nid; END IF;
  INSERT INTO prescriptions (tenant_id, encounter_id, patient_id, doctor_id, status, provenance, ai_run_id, diagnosis_enc, advice_enc, supersedes_id)
  VALUES (r.tenant_id, r.encounter_id, r.patient_id, r.doctor_id, 'draft', r.provenance, r.ai_run_id, r.diagnosis_enc, r.advice_enc, r.id)
  RETURNING id INTO nid;
  INSERT INTO prescription_items (tenant_id, prescription_id, medicine_id, name_as_written, strength, dose_text, frequency_text, duration_days,
                                  instructions, tm_list_at_issue, provenance, ai_run_id, doctor_reviewed)
  SELECT i.tenant_id, nid, i.medicine_id, i.name_as_written, i.strength, i.dose_text, i.frequency_text, i.duration_days,
         i.instructions, i.tm_list_at_issue, i.provenance, i.ai_run_id, false
    FROM prescription_items i WHERE i.prescription_id = p_rx ORDER BY i.created_at, i.id;
  RETURN nid;
END $$;

-- When the replacement is signed, the version it replaces is marked superseded and linked to it.
CREATE OR REPLACE FUNCTION rx_replaced_on_sign() RETURNS trigger LANGUAGE plpgsql SET search_path = mb, public AS $$
BEGIN
  UPDATE prescriptions SET status = 'superseded', replaced_by_id = NEW.id, updated_at = now()
   WHERE id = NEW.supersedes_id AND status IN ('signed','issued');
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS rx_replaced_on_sign_trg ON prescriptions;
CREATE TRIGGER rx_replaced_on_sign_trg AFTER UPDATE OF status ON prescriptions FOR EACH ROW
  WHEN (NEW.status = 'signed' AND OLD.status IS DISTINCT FROM 'signed' AND NEW.supersedes_id IS NOT NULL)
  EXECUTE FUNCTION rx_replaced_on_sign();

REVOKE ALL ON FUNCTION rx_withdraw(UUID, TEXT), rx_replace(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rx_withdraw(UUID, TEXT), rx_replace(UUID) TO mb_app;

-- Prescription email notices, version 2026-12-rx2 (see the header). The marker sentences are 0012's.
INSERT INTO consent_notices (version, purpose, language, title, body, ai_written, review_note)
SELECT '2026-12-rx2', n.purpose, n.language, n.title,
  CASE n.language
    WHEN 'te' THEN 'ఈ నోటీసును AI సహాయంతో రాశారు; దీనిని వైద్య నిపుణులు గానీ న్యాయ నిపుణులు గానీ ఇంకా సమీక్షించలేదు. ఆంగ్ల నోటీసే ప్రామాణికం. '
                   || n.body || ' ఇది కృత్రిమ (సింథటిక్) డేటాతో మాత్రమే నడిచే పరీక్షా వాతావరణం.'
    WHEN 'hi' THEN 'यह सूचना AI की मदद से लिखी गई है; इसकी अभी किसी चिकित्सा या कानूनी विशेषज्ञ ने समीक्षा नहीं की है। अंग्रेज़ी सूचना ही मान्य है। '
                   || n.body || ' यह केवल कृत्रिम (सिंथेटिक) डेटा वाला परीक्षण वातावरण है।'
    ELSE n.body || ' This is a test environment with synthetic data only.' END,
  n.language <> 'en', CASE WHEN n.language <> 'en' THEN 'AI-written, not medically or legally reviewed' END
FROM consent_notices n WHERE n.version = '2026-12-rx1' AND n.purpose = 'email_updates'
ON CONFLICT (version, purpose, language) DO NOTHING;

-- 0031's public facts, replaced as its owner mb_definer (as 0041 does): the same lines, except that
-- replaced_by_newer needs a signed newer version.
SET LOCAL ROLE mb_definer;
CREATE OR REPLACE FUNCTION mb.rx_public_facts(p_rx UUID) RETURNS JSONB
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT jsonb_build_object('status', r.status, 'signed_at', r.signed_at, 'signature_ref', r.signature_ref,
    'intact', r.signature_ref IS NOT NULL AND rx_content_hash(r.id) = r.signature_ref,
    'doctor_name', d.display_name, 'council', d.council, 'registration', d.registration_number, 'clinic', t.name,
    'replaced_by_newer', EXISTS (SELECT 1 FROM prescriptions n WHERE n.supersedes_id = r.id AND n.status IN ('signed','issued','revoked','superseded')))
  FROM prescriptions r JOIN doctors d ON d.id = r.doctor_id JOIN tenants t ON t.id = r.tenant_id
  WHERE r.id = p_rx AND r.status IN ('signed','issued','revoked','superseded') $$;
REVOKE ALL ON FUNCTION mb.rx_public_facts(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION mb.rx_public_facts(UUID) TO mb_auth;

-- 0031's consent setter, the same lines except the notice version (2026-12-rx2).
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
        VALUES (platform_tenant(), p_patient, ctx_user(), 'email_updates', '{rx_ready}', '2026-12-rx2', lang, 'checkbox') RETURNING id INTO cid;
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
REVOKE ALL ON FUNCTION mb.rx_email_consent_set(UUID, BOOLEAN, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION mb.rx_email_consent_set(UUID, BOOLEAN, TEXT) TO mb_app;
RESET ROLE;

SELECT mb_meta.apply_definer_exemptions();
