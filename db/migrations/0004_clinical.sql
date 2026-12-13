-- MedBridge AI SaaS | M2 migration 0004: clinical workspace. Encounters guard, per-encounter
-- recording consent, scribe transcripts (no raw audio), note versions with a demo signature hash,
-- prescriptions with Telemedicine Practice Guidelines 2020 gating (List O / A / B, prohibited),
-- allergy and interaction checks, care plans, fresh step-up enforced in the database,
-- Telugu and Hindi consent notices (AI-written, not reviewed). Synthetic data only.
-- No CREATE ROLE here: it only uses the roles 0001 created.
SET search_path = mb, public;

-- ---------------------------------------------------------------------
-- 1. Fresh step-up (re-entered authenticator code within 5 minutes) checked in the DB too.
--    The API sets app.step_up = 'on' only when its own window check passed.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION ctx_step_up() RETURNS BOOLEAN LANGUAGE sql STABLE AS $$
  SELECT coalesce(current_setting('app.step_up', true), '') = 'on' $$;

-- Approval (note sign, prescription approve) also needs an ACTIVE care grant covering the area and
-- a LIVE telemedicine consent of this patient for this tenant, checked at the moment of approval.
CREATE OR REPLACE FUNCTION doctor_can_approve_for(enc UUID, approver UUID, area TEXT) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT approver = ctx_user() AND ctx_aal() = 'aal2' AND ctx_step_up() AND EXISTS (
    SELECT 1 FROM encounters e JOIN doctors d ON d.id = e.doctor_id
    WHERE e.id = enc AND d.user_id = approver AND d.status = 'verified' AND e.tenant_id = ctx_tenant()
      AND has_grant(e.patient_id, area)
      AND EXISTS (SELECT 1 FROM consents c WHERE c.patient_id = e.patient_id AND c.tenant_id = e.tenant_id
                    AND c.purpose = 'telemedicine_consult' AND c.withdrawn_at IS NULL AND (c.expires_at IS NULL OR c.expires_at > now()))) $$;

CREATE OR REPLACE FUNCTION doctor_can_approve(enc UUID, approver UUID) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT doctor_can_approve_for(enc, approver, 'notes') $$;

-- The doctor row of the signed-in user in the current tenant (NULL if none).
CREATE OR REPLACE FUNCTION my_doctor_id() RETURNS UUID LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT id FROM doctors WHERE user_id = ctx_user() AND tenant_id = ctx_tenant() LIMIT 1 $$;

-- ---------------------------------------------------------------------
-- 2. Encounters: only the signed-in, verified doctor opens one for themself; closed is final.
-- ---------------------------------------------------------------------
-- Runs as the caller (not SECURITY DEFINER) so current_user is the API role.
CREATE OR REPLACE FUNCTION encounter_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_user = 'mb_app' THEN
    IF TG_OP = 'INSERT' THEN
      IF NOT EXISTS (SELECT 1 FROM doctors d WHERE d.id = NEW.doctor_id AND d.user_id = ctx_user() AND d.tenant_id = ctx_tenant() AND d.status = 'verified') THEN
        RAISE EXCEPTION 'only a verified doctor opens an encounter, for themself';
      END IF;
      IF NEW.status <> 'open' THEN RAISE EXCEPTION 'encounter must start open'; END IF;
    ELSE
      IF OLD.status = 'closed' THEN RAISE EXCEPTION 'encounter % is closed', OLD.id; END IF;
      IF (NEW.tenant_id, NEW.patient_id, NEW.doctor_id, NEW.appointment_id, NEW.mode_used, NEW.started_at)
         IS DISTINCT FROM (OLD.tenant_id, OLD.patient_id, OLD.doctor_id, OLD.appointment_id, OLD.mode_used, OLD.started_at) THEN
        RAISE EXCEPTION 'encounter identity fields cannot change';
      END IF;
    END IF;
  END IF;
  IF NEW.appointment_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM appointments a WHERE a.id = NEW.appointment_id AND a.patient_id = NEW.patient_id AND a.doctor_id = NEW.doctor_id) THEN
    RAISE EXCEPTION 'appointment does not match this patient and doctor';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER encounter_guard_trg BEFORE INSERT OR UPDATE ON encounters FOR EACH ROW EXECUTE FUNCTION encounter_guard();

-- TPG 2020: a follow-up is a consult with the same practitioner within six months of an earlier one
-- (or an appointment booked as a follow-up).
CREATE OR REPLACE FUNCTION encounter_is_follow_up(enc UUID) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT EXISTS (
    SELECT 1 FROM encounters e JOIN doctors d ON d.id = e.doctor_id
    JOIN encounters p ON p.patient_id = e.patient_id AND p.id <> e.id AND p.status = 'closed'
    JOIN doctors pd ON pd.id = p.doctor_id AND pd.user_id = d.user_id
    WHERE e.id = enc AND p.started_at < e.started_at AND p.started_at >= e.started_at - interval '6 months')
  OR EXISTS (SELECT 1 FROM encounters e JOIN appointments a ON a.id = e.appointment_id WHERE e.id = enc AND a.kind = 'follow_up') $$;

-- Notes and prescriptions must match their encounter (patient, doctor, tenant), whoever writes them.
CREATE OR REPLACE FUNCTION clinical_matches_encounter() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE e encounters; doc UUID;
BEGIN
  SELECT * INTO e FROM encounters WHERE id = NEW.encounter_id;
  doc := coalesce(to_jsonb(NEW)->>'author_doctor_id', to_jsonb(NEW)->>'doctor_id')::uuid;
  IF e.id IS NULL OR e.patient_id <> NEW.patient_id OR e.tenant_id <> NEW.tenant_id OR e.doctor_id <> doc THEN
    RAISE EXCEPTION 'record does not match its encounter';
  END IF;
  RETURN NEW;
END $$;

-- ---------------------------------------------------------------------
-- 3. Recording consent per encounter, scribe transcripts (never raw audio)
-- ---------------------------------------------------------------------
-- The doctor records the patient's spoken yes during the consult; it is a consents row
-- (purpose consult_recording, method verbal_recorded_by_doctor) linked to the encounter.
CREATE POLICY consents_doctor_recording ON consents FOR INSERT WITH CHECK (
  purpose = 'consult_recording' AND method = 'verbal_recorded_by_doctor' AND tenant_id = ctx_tenant()
  AND has_role('doctor') AND has_grant(patient_id, 'notes')
  AND given_by_user_id = (SELECT coalesce(p.owner_user_id, p.guardian_user_id) FROM patients p WHERE p.id = patient_id));
CREATE POLICY consents_doctor_recording_withdraw ON consents FOR UPDATE
  USING (purpose = 'consult_recording' AND tenant_id = ctx_tenant() AND has_grant(patient_id, 'notes'))
  WITH CHECK (purpose = 'consult_recording' AND tenant_id = ctx_tenant());
CREATE POLICY consents_doctor_recording_read ON consents FOR SELECT
  USING (purpose = 'consult_recording' AND tenant_id = ctx_tenant() AND has_grant(patient_id, 'notes'));

CREATE TABLE recording_consents (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           UUID NOT NULL REFERENCES tenants(id),
  encounter_id        UUID NOT NULL REFERENCES encounters(id),
  patient_id          UUID NOT NULL REFERENCES patients(id),
  consent_id          UUID NOT NULL UNIQUE REFERENCES consents(id),
  recorded_by_user_id UUID NOT NULL REFERENCES users(id),
  audio_retained      BOOLEAN NOT NULL DEFAULT false CHECK (NOT audio_retained),  -- raw audio is never kept
  audio_deleted_at    TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX rec_consent_enc_idx ON recording_consents (encounter_id);

CREATE OR REPLACE FUNCTION recording_consent_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE e encounters; c consents;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF (NEW.id, NEW.tenant_id, NEW.encounter_id, NEW.patient_id, NEW.consent_id, NEW.recorded_by_user_id, NEW.created_at)
       IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.encounter_id, OLD.patient_id, OLD.consent_id, OLD.recorded_by_user_id, OLD.created_at) THEN
      RAISE EXCEPTION 'recording consent rows are immutable';
    END IF;
    RETURN NEW;
  END IF;
  SELECT * INTO e FROM encounters WHERE id = NEW.encounter_id;
  SELECT * INTO c FROM consents WHERE id = NEW.consent_id;
  IF e.id IS NULL OR e.status <> 'open' OR e.patient_id <> NEW.patient_id OR e.tenant_id <> NEW.tenant_id THEN
    RAISE EXCEPTION 'recording consent needs an open encounter for this patient';
  END IF;
  IF c.id IS NULL OR c.purpose <> 'consult_recording' OR c.patient_id <> NEW.patient_id OR c.withdrawn_at IS NOT NULL THEN
    RAISE EXCEPTION 'recording consent must be a live consult_recording consent of this patient';
  END IF;
  IF current_user = 'mb_app' AND NOT EXISTS (SELECT 1 FROM doctors d WHERE d.id = e.doctor_id AND d.user_id = ctx_user()) THEN
    RAISE EXCEPTION 'only the treating doctor records consent for this encounter';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER recording_consent_guard_trg BEFORE INSERT OR UPDATE ON recording_consents FOR EACH ROW EXECUTE FUNCTION recording_consent_guard();

CREATE TABLE scribe_transcripts (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        UUID NOT NULL REFERENCES tenants(id),
  encounter_id     UUID NOT NULL REFERENCES encounters(id),
  patient_id       UUID NOT NULL REFERENCES patients(id),
  consent_id       UUID NOT NULL REFERENCES consents(id),
  ai_run_id        UUID NOT NULL REFERENCES ai_runs(id),
  language         lang_code NOT NULL,
  source           TEXT NOT NULL CHECK (source IN ('mock_script','whisper_self','browser_audio_mock')),
  script_id        TEXT,
  segments_enc     BYTEA NOT NULL,          -- JSON [{speaker, text, tag}], text only
  audio_seconds    INT CHECK (audio_seconds >= 0),
  raw_audio_stored BOOLEAN NOT NULL DEFAULT false CHECK (NOT raw_audio_stored),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX transcripts_enc_idx ON scribe_transcripts (encounter_id);

CREATE OR REPLACE FUNCTION transcript_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM recording_consents r JOIN consents c ON c.id = r.consent_id
                 WHERE r.consent_id = NEW.consent_id AND r.encounter_id = NEW.encounter_id AND r.patient_id = NEW.patient_id
                   AND c.withdrawn_at IS NULL) THEN
    RAISE EXCEPTION 'no live recording consent for this encounter';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER transcript_guard_trg BEFORE INSERT ON scribe_transcripts FOR EACH ROW EXECUTE FUNCTION transcript_guard();
CREATE OR REPLACE FUNCTION no_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION '% rows are immutable', TG_TABLE_NAME; END $$;
CREATE TRIGGER transcript_no_update BEFORE UPDATE ON scribe_transcripts FOR EACH ROW EXECUTE FUNCTION no_update();

-- Withdrawing (or the doctor pressing Stop and delete) deletes the transcript and blanks AI drafts
-- made from it. Notes the doctor already signed stay: they are the doctor's record.
CREATE OR REPLACE FUNCTION recording_withdraw_cascade() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE enc UUID;
BEGIN
  IF NEW.purpose <> 'consult_recording' THEN RETURN NEW; END IF;
  SELECT encounter_id INTO enc FROM recording_consents WHERE consent_id = NEW.id;
  DELETE FROM scribe_transcripts WHERE consent_id = NEW.id;
  UPDATE recording_consents SET audio_deleted_at = coalesce(audio_deleted_at, now()) WHERE consent_id = NEW.id;
  UPDATE clinical_notes SET status = 'discarded', body_enc = '\x'::bytea WHERE encounter_id = enc AND status = 'ai_draft';
  RETURN NEW;
END $$;
CREATE TRIGGER recording_withdraw_trg AFTER UPDATE OF withdrawn_at ON consents FOR EACH ROW
  WHEN (OLD.withdrawn_at IS NULL AND NEW.withdrawn_at IS NOT NULL) EXECUTE FUNCTION recording_withdraw_cascade();

-- ---------------------------------------------------------------------
-- 4. Notes: version numbers, encounter match, signature hash, approve+sign, amend
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION note_version() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  NEW.version := coalesce((SELECT max(version) FROM clinical_notes WHERE encounter_id = NEW.encounter_id), 0) + 1;
  RETURN NEW;
END $$;
CREATE TRIGGER note_version_trg BEFORE INSERT ON clinical_notes FOR EACH ROW EXECUTE FUNCTION note_version();
CREATE TRIGGER note_matches_trg BEFORE INSERT ON clinical_notes FOR EACH ROW EXECUTE FUNCTION clinical_matches_encounter();

CREATE OR REPLACE FUNCTION note_content_hash(p_note UUID) RETURNS TEXT LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT encode(digest(n.id::text || '|' || n.version || '|' || n.patient_id || '|' || n.author_doctor_id || '|' || encode(n.body_enc, 'hex'), 'sha256'), 'hex')
  FROM clinical_notes n WHERE n.id = p_note $$;

-- Approve and sign in one step: treating verified doctor, aal2 and a fresh step-up (doctor_can_approve).
CREATE OR REPLACE FUNCTION note_approve_sign(p_note UUID) RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE prev UUID; h TEXT;
BEGIN
  UPDATE clinical_notes SET status = 'approved', approved_by_user_id = ctx_user(), approved_at = now() WHERE id = p_note;
  IF NOT FOUND THEN RAISE EXCEPTION 'note not found or no active care grant for this patient'; END IF;
  h := note_content_hash(p_note);
  UPDATE clinical_notes SET status = 'signed', signed_by_user_id = ctx_user(), signed_at = now(), signature_method = 'demo_hash', signature_ref = h
   WHERE id = p_note RETURNING supersedes_id INTO prev;
  IF NOT FOUND THEN RAISE EXCEPTION 'signing needs an active care grant for this patient'; END IF;
  IF prev IS NOT NULL THEN UPDATE clinical_notes SET status = 'amended' WHERE id = prev AND status = 'signed'; END IF;
  RETURN h;
END $$;

-- An amendment is a new version (draft) that replaces a signed one once it is signed itself.
CREATE OR REPLACE FUNCTION note_amend(p_note UUID, p_body BYTEA) RETURNS UUID LANGUAGE plpgsql AS $$
DECLARE n clinical_notes; nid UUID;
BEGIN
  SELECT * INTO n FROM clinical_notes WHERE id = p_note;
  IF n.id IS NULL THEN RAISE EXCEPTION 'note not found' USING ERRCODE = 'no_data_found'; END IF;
  IF n.status <> 'signed' THEN RAISE EXCEPTION 'only a signed note can be amended'; END IF;
  INSERT INTO clinical_notes (tenant_id, encounter_id, patient_id, author_doctor_id, supersedes_id, status, provenance, body_enc)
  VALUES (n.tenant_id, n.encounter_id, n.patient_id, n.author_doctor_id, n.id, 'draft', 'human', p_body) RETURNING id INTO nid;
  RETURN nid;
END $$;

CREATE OR REPLACE FUNCTION note_verify(p_note UUID, p_hash TEXT) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT EXISTS (SELECT 1 FROM clinical_notes WHERE id = p_note AND status IN ('signed','amended') AND signature_ref = p_hash AND note_content_hash(id) = p_hash) $$;

-- ---------------------------------------------------------------------
-- 5. Medicines catalogue (synthetic tags), allergies, interactions
-- ---------------------------------------------------------------------
ALTER TABLE medicine_catalog
  ADD COLUMN drug_class TEXT,
  ADD COLUMN allergy_class TEXT,
  ADD COLUMN default_strength TEXT,
  ADD COLUMN tag_note TEXT,
  ADD COLUMN is_synthetic BOOLEAN NOT NULL DEFAULT false;
CREATE UNIQUE INDEX medicine_generic_uq ON medicine_catalog (lower(generic_name));

CREATE TABLE medicine_interactions (
  a_key      TEXT NOT NULL,   -- generic name, or class:<drug_class>
  b_key      TEXT NOT NULL,
  severity   TEXT NOT NULL CHECK (severity IN ('major','moderate')),
  message    TEXT NOT NULL,
  source_url TEXT NOT NULL,
  PRIMARY KEY (a_key, b_key)
);
GRANT SELECT ON medicine_interactions TO mb_app, mb_ai, mb_job;

CREATE TABLE patient_allergies (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     UUID NOT NULL REFERENCES tenants(id),
  patient_id    UUID NOT NULL REFERENCES patients(id),
  substance     TEXT NOT NULL,
  allergy_class TEXT NOT NULL,
  reaction      TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Illustrative tags only, set for this synthetic catalogue from the TPG 2020 examples; not
-- reviewed by a pharmacist (reviewed_by_pharmacist = false) and not for real prescribing.
INSERT INTO medicine_catalog (generic_name, brand_names, tm_list, schedule_x, ndps, drug_class, allergy_class, default_strength, tag_note, is_synthetic) VALUES
 ('paracetamol','{}','O',false,false,'analgesic',NULL,'500 mg','List O example in TPG 2020 (OTC type)',true),
 ('oral rehydration salts','{}','O',false,false,'electrolyte',NULL,'1 sachet in 1 litre','List O example in TPG 2020',true),
 ('cetirizine','{}','O',false,false,'antihistamine',NULL,'10 mg','OTC type, tagged List O for this demo',true),
 ('ibuprofen','{}','O',false,false,'nsaid','nsaid','400 mg','OTC type, tagged List O for this demo',true),
 ('amoxicillin','{}','A',false,false,'antibiotic','penicillin','500 mg','Antibiotic, tagged List A for this demo',true),
 ('clotrimazole cream','{}','A',false,false,'antifungal',NULL,'1%','List A example in TPG 2020',true),
 ('metformin','{}','A',false,false,'antidiabetic',NULL,'500 mg','List A (chronic refill) example in TPG 2020',true),
 ('lisinopril','{}','A',false,false,'ace_inhibitor',NULL,'5 mg','Chronic refill, tagged List A for this demo',true),
 ('losartan','{}','A',false,false,'arb',NULL,'50 mg','Chronic refill, tagged List A for this demo',true),
 ('amlodipine','{}','A',false,false,'calcium_channel_blocker',NULL,'5 mg','Chronic refill, tagged List A for this demo',true),
 ('atorvastatin','{}','A',false,false,'statin',NULL,'10 mg','Chronic refill, tagged List A for this demo',true),
 ('levothyroxine','{}','A',false,false,'thyroid',NULL,'50 mcg','Chronic refill, tagged List A for this demo',true),
 ('sitagliptin','{}','B',false,false,'antidiabetic',NULL,'50 mg','List B example in TPG 2020 (add-on to metformin)',true),
 ('spironolactone','{}','B',false,false,'potassium_sparing_diuretic',NULL,'25 mg','Add-on, tagged List B for this demo',true),
 ('morphine','{}','prohibited',false,true,'opioid',NULL,NULL,'NDPS: cannot be prescribed by telemedicine',true),
 ('amphetamine','{}','prohibited',true,false,'stimulant',NULL,NULL,'Schedule X: cannot be prescribed by telemedicine',true);

-- Interactions taken from the FDA labels already cached in data/cache/medicines (section 7, Drug Interactions).
INSERT INTO medicine_interactions (a_key, b_key, severity, message, source_url) VALUES
 ('lisinopril','losartan','major','Dual blocking of the renin-angiotensin system: higher risk of low blood pressure, high potassium and kidney problems (lisinopril label, section 7).','https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=cfd31165-5902-4c94-8fff-2940faa983c1'),
 ('lisinopril','class:nsaid','moderate','NSAIDs: higher risk of kidney problems and less blood pressure control (lisinopril label, section 7.3).','https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=cfd31165-5902-4c94-8fff-2940faa983c1'),
 ('losartan','class:nsaid','moderate','NSAIDs: higher risk of kidney problems and less blood pressure control (losartan label, section 7.3).','https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=372ba4ad-26ca-4675-8475-4b664fbecba9'),
 ('lisinopril','spironolactone','major','Potassium-sparing diuretics can raise potassium (lisinopril label, section 7).','https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=cfd31165-5902-4c94-8fff-2940faa983c1'),
 ('losartan','spironolactone','major','Agents that raise potassium: risk of high potassium (losartan label, section 7.1).','https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid=372ba4ad-26ca-4675-8475-4b664fbecba9');

-- TPG gate for one medicine in one encounter. NULL means allowed.
CREATE OR REPLACE FUNCTION tpg_check(med UUID, enc UUID) RETURNS TEXT LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE lst tm_list; m consult_mode; fu BOOLEAN;
BEGIN
  SELECT tm_list INTO lst FROM medicine_catalog WHERE id = med;
  IF lst IS NULL THEN RETURN 'Pick the medicine from the catalogue so the telemedicine rules can be checked.'; END IF;
  IF lst = 'prohibited' THEN RETURN 'This medicine cannot be prescribed by telemedicine (Schedule X or NDPS).'; END IF;
  SELECT mode_used INTO m FROM encounters WHERE id = enc;
  IF m = 'in_person' THEN RETURN NULL; END IF;
  fu := encounter_is_follow_up(enc);
  IF lst = 'A' AND NOT fu AND m <> 'video' THEN RETURN 'List A medicine: a first consultation must be by video.'; END IF;
  IF lst = 'B' AND NOT fu THEN RETURN 'List B medicine: it can only be added at a follow-up consultation.'; END IF;
  RETURN NULL;
END $$;

-- Safety checks for a prescription, as the caller can see them (RLS applies). Every entry needs
-- the doctor to acknowledge it before approval.
CREATE OR REPLACE FUNCTION rx_checks(p_rx UUID) RETURNS JSONB LANGUAGE plpgsql STABLE AS $$
DECLARE pid UUID; out JSONB := '[]'::jsonb; can_meds BOOLEAN;
BEGIN
  SELECT patient_id INTO pid FROM prescriptions WHERE id = p_rx;
  IF pid IS NULL THEN RETURN out; END IF;
  can_meds := can_read(pid, 'medicines');
  IF NOT can_meds THEN
    out := out || jsonb_build_array(jsonb_build_object('kind','data_gap','severity','info','item',NULL,
      'message','The patient''s medicines and allergies are not shared with you, so allergy and interaction checks against them could not run.','source_url',NULL));
  END IF;
  -- allergies
  out := out || coalesce((SELECT jsonb_agg(jsonb_build_object('kind','allergy','severity','major','item',i.name_as_written,
      'message', format('Recorded allergy: %s (%s). %s is in the same group.', a.substance, coalesce(a.reaction,'reaction not recorded'), i.name_as_written),'source_url',NULL))
    FROM prescription_items i JOIN medicine_catalog c ON c.id = i.medicine_id
    JOIN patient_allergies a ON a.patient_id = pid AND a.allergy_class = c.allergy_class
    WHERE i.prescription_id = p_rx AND can_meds), '[]'::jsonb);
  -- interactions between the new items and with current medicines
  out := out || coalesce((SELECT jsonb_agg(DISTINCT jsonb_build_object('kind','interaction','severity',x.severity,'item',x.item,'message',x.message,'source_url',x.source_url))
    FROM (
      WITH items AS (SELECT i.name_as_written AS item, c.generic_name AS g, 'class:' || c.drug_class AS k FROM prescription_items i JOIN medicine_catalog c ON c.id = i.medicine_id WHERE i.prescription_id = p_rx),
           cur AS (SELECT c.generic_name AS g, 'class:' || c.drug_class AS k FROM patient_medications pm JOIN medicine_catalog c ON lower(pm.name_as_written) LIKE lower(c.generic_name) || '%'
                   WHERE pm.patient_id = pid AND can_meds AND (pm.end_on IS NULL OR pm.end_on >= current_date)),
           pool AS (SELECT g, k FROM items UNION SELECT g, k FROM cur)
      SELECT it.item, mi.severity, mi.message, mi.source_url
      FROM items it JOIN pool o ON o.g <> it.g
      JOIN medicine_interactions mi ON (mi.a_key IN (it.g, it.k) AND mi.b_key IN (o.g, o.k)) OR (mi.b_key IN (it.g, it.k) AND mi.a_key IN (o.g, o.k))
    ) x), '[]'::jsonb);
  -- the same medicine already being taken
  out := out || coalesce((SELECT jsonb_agg(jsonb_build_object('kind','duplicate','severity','moderate','item',i.name_as_written,
      'message', format('%s is already in the patient''s medicines (%s).', c.generic_name, pm.name_as_written),'source_url',NULL))
    FROM prescription_items i JOIN medicine_catalog c ON c.id = i.medicine_id
    JOIN patient_medications pm ON pm.patient_id = pid AND lower(pm.name_as_written) LIKE lower(c.generic_name) || '%'
    WHERE i.prescription_id = p_rx AND can_meds AND (pm.end_on IS NULL OR pm.end_on >= current_date)), '[]'::jsonb);
  RETURN out;
END $$;

-- ---------------------------------------------------------------------
-- 6. Prescriptions: TPG gating on items, checks acknowledged, diagnosis, hash, approve+sign
-- ---------------------------------------------------------------------
ALTER TABLE prescriptions ADD COLUMN checks_acknowledged BOOLEAN NOT NULL DEFAULT false,
                          ADD COLUMN checks_snapshot JSONB;
CREATE TRIGGER rx_matches_trg BEFORE INSERT ON prescriptions FOR EACH ROW EXECUTE FUNCTION clinical_matches_encounter();

CREATE OR REPLACE FUNCTION rx_item_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r prescriptions; lst tm_list; v TEXT;
BEGIN
  SELECT * INTO r FROM prescriptions WHERE id = coalesce(NEW.prescription_id, OLD.prescription_id);
  IF r.status NOT IN ('ai_draft','draft') THEN RAISE EXCEPTION 'items are locked once a prescription is approved'; END IF;
  IF TG_OP <> 'DELETE' THEN
    IF NEW.tenant_id <> r.tenant_id THEN RAISE EXCEPTION 'item tenant does not match its prescription'; END IF;
    v := tpg_check(NEW.medicine_id, r.encounter_id);
    IF v IS NOT NULL THEN RAISE EXCEPTION '%', v; END IF;
    SELECT tm_list INTO lst FROM medicine_catalog WHERE id = NEW.medicine_id;
    NEW.tm_list_at_issue := lst;
    IF TG_OP = 'UPDATE' AND NEW.provenance = 'ai' AND (NEW.dose_text, NEW.frequency_text, NEW.name_as_written, NEW.medicine_id) IS DISTINCT FROM (OLD.dose_text, OLD.frequency_text, OLD.name_as_written, OLD.medicine_id) THEN
      NEW.provenance := 'ai_edited';
    END IF;
  END IF;
  RETURN coalesce(NEW, OLD);
END $$;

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
    OR (OLD.status = 'signed'   AND NEW.status IN ('issued','revoked'))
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

CREATE OR REPLACE FUNCTION rx_content_hash(p_rx UUID) RETURNS TEXT LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT encode(digest(r.id::text || '|' || r.patient_id || '|' || r.doctor_id || '|' || encode(coalesce(r.diagnosis_enc, '\x'::bytea), 'hex') || '|' ||
         encode(coalesce(r.advice_enc, '\x'::bytea), 'hex') || '|' ||
         coalesce((SELECT string_agg(concat_ws('~', i.name_as_written, i.strength, i.dose_text, i.frequency_text, i.duration_days, i.instructions), '||' ORDER BY i.id)
                   FROM prescription_items i WHERE i.prescription_id = r.id), ''), 'sha256'), 'hex')
  FROM prescriptions r WHERE r.id = p_rx $$;

CREATE OR REPLACE FUNCTION rx_approve_sign(p_rx UUID, p_ack BOOLEAN) RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE h TEXT; st rx_status;
BEGIN
  SELECT status INTO st FROM prescriptions WHERE id = p_rx;
  IF st IS NULL THEN RAISE EXCEPTION 'prescription not found' USING ERRCODE = 'no_data_found'; END IF;
  IF st <> 'draft' THEN RAISE EXCEPTION 'illegal prescription transition % -> approved (review the AI draft first)', st; END IF;
  -- every step must touch the row: RLS hides it (0 rows) when the grant is no longer active
  UPDATE prescriptions SET checks_acknowledged = p_ack, checks_snapshot = rx_checks(p_rx) WHERE id = p_rx;
  IF NOT FOUND THEN RAISE EXCEPTION 'approval needs an active care grant and live consent for this patient'; END IF;
  UPDATE prescriptions SET status = 'approved', approved_by_user_id = ctx_user(), approved_at = now() WHERE id = p_rx;
  IF NOT FOUND THEN RAISE EXCEPTION 'approval needs an active care grant and live consent for this patient'; END IF;
  h := rx_content_hash(p_rx);
  UPDATE prescriptions SET status = 'signed', signed_by_user_id = ctx_user(), signed_at = now(), signature_method = 'demo_hash', signature_ref = h WHERE id = p_rx;
  IF NOT FOUND THEN RAISE EXCEPTION 'approval needs an active care grant and live consent for this patient'; END IF;
  RETURN h;
END $$;

CREATE OR REPLACE FUNCTION rx_verify(p_rx UUID, p_hash TEXT) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT EXISTS (SELECT 1 FROM prescriptions WHERE id = p_rx AND status IN ('signed','issued') AND signature_ref = p_hash AND rx_content_hash(id) = p_hash) $$;

-- ---------------------------------------------------------------------
-- 7. Care plans (follow-up tasks and reminders for the patient)
-- ---------------------------------------------------------------------
CREATE TABLE care_plan_items (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          UUID NOT NULL REFERENCES tenants(id),
  patient_id         UUID NOT NULL REFERENCES patients(id),
  encounter_id       UUID NOT NULL REFERENCES encounters(id),
  note_id            UUID NOT NULL REFERENCES clinical_notes(id),
  kind               TEXT NOT NULL CHECK (kind IN ('follow_up','test','medicine','lifestyle','task')),
  title              TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  due_on             DATE,
  status             TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','done','cancelled')),
  created_by_user_id UUID NOT NULL REFERENCES users(id),
  done_at            TIMESTAMPTZ,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (status <> 'done' OR done_at IS NOT NULL)
);
CREATE INDEX care_plan_patient_idx ON care_plan_items (patient_id, due_on);
CREATE TRIGGER care_plan_items_touch BEFORE UPDATE ON care_plan_items FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE OR REPLACE FUNCTION note_is_signed(n UUID) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT EXISTS (SELECT 1 FROM clinical_notes WHERE id = n AND status IN ('signed','amended')) $$;

CREATE OR REPLACE FUNCTION care_plan_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE n clinical_notes;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT * INTO n FROM clinical_notes WHERE id = NEW.note_id;
    IF n.id IS NULL OR n.encounter_id <> NEW.encounter_id OR n.patient_id <> NEW.patient_id OR n.tenant_id <> NEW.tenant_id THEN
      RAISE EXCEPTION 'care plan item does not match its note';
    END IF;
    IF n.status IN ('signed','amended','discarded') THEN RAISE EXCEPTION 'add care plan items before the note is signed'; END IF;
    RETURN NEW;
  END IF;
  -- patients and family only tick items done (or reopen); doctors may also cancel
  IF (NEW.id, NEW.tenant_id, NEW.patient_id, NEW.encounter_id, NEW.note_id, NEW.kind, NEW.title, NEW.due_on, NEW.created_by_user_id)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.patient_id, OLD.encounter_id, OLD.note_id, OLD.kind, OLD.title, OLD.due_on, OLD.created_by_user_id)
     AND note_is_signed(OLD.note_id) THEN
    RAISE EXCEPTION 'care plan items are locked once the note is signed';
  END IF;
  IF NEW.status = 'done' AND NEW.done_at IS NULL THEN NEW.done_at := now(); END IF;
  IF NEW.status <> 'done' THEN NEW.done_at := NULL; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER care_plan_guard_trg BEFORE INSERT OR UPDATE ON care_plan_items FOR EACH ROW EXECUTE FUNCTION care_plan_guard();

-- ---------------------------------------------------------------------
-- 8. Grants and row-level security for the new tables
-- ---------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE ON recording_consents, scribe_transcripts, patient_allergies, care_plan_items TO mb_app;
GRANT SELECT ON recording_consents, scribe_transcripts TO mb_ai;

DO $$ DECLARE t TEXT; BEGIN
  FOREACH t IN ARRAY ARRAY['recording_consents','scribe_transcripts','patient_allergies','care_plan_items'] LOOP
    EXECUTE format('ALTER TABLE mb.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE mb.%I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;

CREATE POLICY rc_read ON recording_consents FOR SELECT USING (is_owner(patient_id) OR (tenant_id = ctx_tenant() AND has_grant(patient_id, 'notes')));
CREATE POLICY rc_ins ON recording_consents FOR INSERT WITH CHECK (tenant_id = ctx_tenant() AND has_role('doctor') AND has_grant(patient_id, 'notes') AND recorded_by_user_id = ctx_user());
CREATE POLICY rc_ai_read ON recording_consents FOR SELECT TO mb_ai USING (true);

CREATE POLICY st_read ON scribe_transcripts FOR SELECT USING (tenant_id = ctx_tenant() AND has_grant(patient_id, 'notes'));
CREATE POLICY st_ins ON scribe_transcripts FOR INSERT WITH CHECK (tenant_id = ctx_tenant() AND has_role('doctor') AND has_grant(patient_id, 'notes'));
CREATE POLICY st_ai_read ON scribe_transcripts FOR SELECT TO mb_ai USING (true);

CREATE POLICY allergies_read ON patient_allergies FOR SELECT USING (can_read(patient_id, 'medicines'));
CREATE POLICY allergies_write ON patient_allergies FOR INSERT WITH CHECK (can_write(patient_id, 'medicines'));
CREATE POLICY allergies_upd ON patient_allergies FOR UPDATE USING (can_write(patient_id, 'medicines'));

-- Care plan: patients and family (view_summary) see it once the note is signed; the doctor inside the grant.
CREATE POLICY cp_patient ON care_plan_items FOR SELECT USING (note_is_signed(note_id)
  AND (is_owner(patient_id) OR family_scope(patient_id, 'view_summary') OR break_glass_ok(patient_id)));
CREATE POLICY cp_doctor ON care_plan_items FOR SELECT USING (tenant_id = ctx_tenant() AND has_grant(patient_id, 'notes'));
CREATE POLICY cp_doctor_ins ON care_plan_items FOR INSERT WITH CHECK (tenant_id = ctx_tenant() AND has_role('doctor') AND has_grant(patient_id, 'notes') AND created_by_user_id = ctx_user());
CREATE POLICY cp_update ON care_plan_items FOR UPDATE USING (
  (note_is_signed(note_id) AND (is_owner(patient_id) OR family_scope(patient_id, 'view_summary')))
  OR (tenant_id = ctx_tenant() AND has_role('doctor') AND has_grant(patient_id, 'notes')));

-- Doctors in the tenant may create AI runs only for themselves.
DROP POLICY ai_runs_ins ON ai_runs;
CREATE POLICY ai_runs_ins ON ai_runs FOR INSERT WITH CHECK ((tenant_id = ctx_tenant() AND (user_id IS NULL OR user_id = ctx_user())) OR current_user = 'mb_ai');

-- ---------------------------------------------------------------------
-- 9. Consent notices: recording notice (EN) and Telugu / Hindi versions.
--    Telugu and Hindi texts were written with AI help and are NOT reviewed by a translator or
--    a lawyer (ai_written = true). The app shows that note next to them.
-- ---------------------------------------------------------------------
ALTER TABLE consent_notices ADD COLUMN ai_written BOOLEAN NOT NULL DEFAULT false;

INSERT INTO consent_notices (version, purpose, language, title, body, ai_written) VALUES
('2026-12-m2','consult_recording','en','Recording this consultation',
 'Your doctor would like to use the AI scribe for this consultation. It turns what is said into text so the doctor can write the notes faster. The audio is not kept: only the text is saved, and only for this consultation. The doctor reads and corrects every note before it is final. You can say no, and you can ask the doctor to stop at any time; the text is then deleted. This is a test environment with synthetic data only.', false),
('2026-12-m2','consult_recording','te','ఈ సంప్రదింపును రికార్డ్ చేయడం',
 'ఈ సంప్రదింపులో మీ డాక్టర్ AI స్క్రైబ్‌ను ఉపయోగించాలనుకుంటున్నారు. మాట్లాడిన మాటలను ఇది అక్షరాలుగా మారుస్తుంది, దాంతో డాక్టర్ నోట్స్ త్వరగా రాయగలరు. ఆడియో దాచబడదు: అక్షరాలు మాత్రమే, ఈ సంప్రదింపుకు మాత్రమే సేవ్ అవుతాయి. ప్రతి నోట్‌ను డాక్టర్ చదివి సరిచేసిన తర్వాతే అది తుది రూపం పొందుతుంది. మీరు వద్దు అనవచ్చు, ఎప్పుడైనా ఆపమని డాక్టర్‌ను అడగవచ్చు; అప్పుడు ఆ అక్షరాలు తొలగించబడతాయి. ఇది కృత్రిమ (సింథటిక్) డేటాతో మాత్రమే నడిచే పరీక్షా వాతావరణం.', true),
('2026-12-m2','consult_recording','hi','इस परामर्श की रिकॉर्डिंग',
 'आपके डॉक्टर इस परामर्श में AI स्क्राइब का उपयोग करना चाहते हैं। यह बोली गई बातों को लिखित शब्दों में बदलता है ताकि डॉक्टर नोट्स जल्दी लिख सकें। ऑडियो नहीं रखा जाता: केवल लिखा हुआ पाठ, केवल इस परामर्श के लिए सहेजा जाता है। हर नोट को डॉक्टर पढ़कर और सुधारकर ही अंतिम बनाते हैं। आप मना कर सकते हैं, और किसी भी समय डॉक्टर से रुकने के लिए कह सकते हैं; तब वह पाठ मिटा दिया जाता है। यह केवल कृत्रिम (सिंथेटिक) डेटा वाला परीक्षण वातावरण है।', true),
('2026-12-m1','health_record_storage','te','మీ ఆరోగ్య రికార్డులను భద్రపరచడం',
 'మీరు జోడించిన రిపోర్టులు, మందులు, నోట్స్‌ను మీరు మళ్లీ చూడటానికి, మీరు కోరినప్పుడు పంచుకోవడానికి మేము భద్రపరుస్తాము. వాటిని మీకు, మీరు అనుమతించిన వ్యక్తులు మరియు డాక్టర్లకు చూపించడానికి మాత్రమే ఉపయోగిస్తాము. My data నుండి ఎప్పుడైనా వాటిని డౌన్‌లోడ్ చేసుకోవచ్చు లేదా తొలగించమని అడగవచ్చు. ఈ అనుమతిని ఎప్పుడైనా వెనక్కి తీసుకోవచ్చు. ఇది కృత్రిమ (సింథటిక్) డేటాతో మాత్రమే నడిచే పరీక్షా వాతావరణం.', true),
('2026-12-m1','health_record_storage','hi','आपके स्वास्थ्य रिकॉर्ड रखना',
 'आपकी जोड़ी गई रिपोर्ट, दवाइयाँ और नोट्स हम इसलिए रखते हैं ताकि आप उन्हें फिर देख सकें और जब चाहें साझा कर सकें। हम उनका उपयोग केवल आपको और उन लोगों और डॉक्टरों को दिखाने के लिए करते हैं जिन्हें आप अनुमति देते हैं। My data से आप कभी भी उन्हें डाउनलोड कर सकते हैं या मिटाने के लिए कह सकते हैं। आप यह सहमति कभी भी वापस ले सकते हैं। यह केवल कृत्रिम (सिंथेटिक) डेटा वाला परीक्षण वातावरण है।', true),
('2026-12-m1','family_sharing','te','కుటుంబ సభ్యులతో పంచుకోవడం',
 'కింద మీరు టిక్ చేసిన వాటిని మాత్రమే, ఉదాహరణకు రిపోర్టులు చూడటం లేదా అపాయింట్‌మెంట్ బుక్ చేయడం, ఒక కుటుంబ సభ్యుడు చేయడానికి మీరు అనుమతిస్తున్నారు. వారు మరేదీ చూడలేరు. వారు ఏమి చూడగలరో ఎప్పుడైనా మార్చవచ్చు లేదా వారిని తొలగించవచ్చు; మార్పు వెంటనే అమలవుతుంది. మీ సమాచారాన్ని ఎవరు చూశారో Access history లో చూడవచ్చు. ఇది కృత్రిమ (సింథటిక్) డేటాతో మాత్రమే నడిచే పరీక్షా వాతావరణం.', true),
('2026-12-m1','family_sharing','hi','परिवार के सदस्य के साथ साझा करना',
 'आप एक परिवार के सदस्य को केवल वही देखने या करने की अनुमति दे रहे हैं जो आप नीचे चुनते हैं, जैसे रिपोर्ट देखना या अपॉइंटमेंट बुक करना। वे और कुछ नहीं देख पाएँगे। आप कभी भी बदल सकते हैं कि वे क्या देखें, या उन्हें हटा सकते हैं; बदलाव तुरंत लागू होता है। आपकी जानकारी किसने देखी, यह आप Access history में देख सकते हैं। यह केवल कृत्रिम (सिंथेटिक) डेटा वाला परीक्षण वातावरण है।', true),
('2026-12-m1','telemedicine_consult','te','ఆన్‌లైన్‌లో డాక్టర్‌ను సంప్రదించడం',
 'మీరు ఆన్‌లైన్‌లో డాక్టర్‌ను సంప్రదించడానికి అంగీకరిస్తున్నారు. మీరు పంచుకోవాలని ఎంచుకున్న సమాచారాన్ని మాత్రమే, చూపిన సమయం వరకు మాత్రమే డాక్టర్ చూస్తారు. ఎప్పుడైనా పంచుకోవడం ఆపవచ్చు. మీ చికిత్సపై నిర్ణయం డాక్టర్‌దే; AI సహాయకుడిది కాదు. ఇది కృత్రిమ (సింథటిక్) డేటాతో మాత్రమే నడిచే పరీక్షా వాతావరణం, నిజమైన సంప్రదింపు జరగదు.', true),
('2026-12-m1','telemedicine_consult','hi','ऑनलाइन डॉक्टर से परामर्श',
 'आप ऑनलाइन डॉक्टर से परामर्श के लिए सहमति दे रहे हैं। डॉक्टर केवल वही जानकारी देखेंगे जो आप साझा करना चुनते हैं, और केवल दिखाए गए समय तक। आप कभी भी साझा करना बंद कर सकते हैं। आपके इलाज का फ़ैसला डॉक्टर करते हैं, AI सहायक नहीं। यह केवल कृत्रिम (सिंथेटिक) डेटा वाला परीक्षण वातावरण है, कोई असली परामर्श नहीं होता।', true);
