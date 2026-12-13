-- MedBridge AI SaaS | M2 migration 0007: problem list, vitals, documents attached to a
-- consultation (reusing existing reports and documents), and the demo "issued" step for a signed
-- prescription (the PDF is generated in the browser; only its hash is stored). Synthetic data only.
SET search_path = mb, public;

-- True once any note of the encounter is signed (definer: family members cannot read notes).
CREATE OR REPLACE FUNCTION encounter_has_signed_note(enc UUID) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT EXISTS (SELECT 1 FROM clinical_notes WHERE encounter_id = enc AND status IN ('signed','amended')) $$;

-- Who may see the shared clinical summary of a patient (problems, vitals): the patient, family with
-- view_summary, a doctor inside a grant with the notes scope, or break-glass. Admins: never.
CREATE OR REPLACE FUNCTION can_read_summary(p UUID) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT is_owner(p) OR family_scope(p, 'view_summary') OR has_grant(p, 'notes') OR break_glass_ok(p) $$;

-- ---------------------------------------------------------------------
-- Problem list
-- ---------------------------------------------------------------------
CREATE TABLE patient_problems (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           UUID NOT NULL REFERENCES tenants(id),
  patient_id          UUID NOT NULL REFERENCES patients(id),
  encounter_id        UUID REFERENCES encounters(id),
  description         TEXT NOT NULL CHECK (length(description) BETWEEN 2 AND 200),
  code                TEXT,                        -- optional ICD-10 style code, synthetic
  status              TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','resolved','refuted')),
  onset_on            DATE,
  resolved_on         DATE,
  recorded_by_user_id UUID NOT NULL REFERENCES users(id),
  provenance          provenance NOT NULL DEFAULT 'human',
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (status <> 'resolved' OR resolved_on IS NOT NULL),
  CHECK (provenance IN ('human','imported'))       -- AI never writes the problem list directly
);
CREATE INDEX problems_patient_idx ON patient_problems (patient_id, status);
CREATE TRIGGER patient_problems_touch BEFORE UPDATE ON patient_problems FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

-- ---------------------------------------------------------------------
-- Vitals
-- ---------------------------------------------------------------------
CREATE TABLE patient_vitals (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           UUID NOT NULL REFERENCES tenants(id),
  patient_id          UUID NOT NULL REFERENCES patients(id),
  encounter_id        UUID REFERENCES encounters(id),
  kind                TEXT NOT NULL CHECK (kind IN ('bp_systolic','bp_diastolic','pulse','temperature_c','spo2','weight_kg','glucose_mg_dl')),
  value               NUMERIC(6,1) NOT NULL,
  measured_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  source              TEXT NOT NULL CHECK (source IN ('doctor','patient_reported','device')),
  recorded_by_user_id UUID NOT NULL REFERENCES users(id),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (measured_at <= now() + interval '5 minutes'),
  CHECK ((kind = 'bp_systolic' AND value BETWEEN 50 AND 260) OR (kind = 'bp_diastolic' AND value BETWEEN 30 AND 160)
      OR (kind = 'pulse' AND value BETWEEN 20 AND 250) OR (kind = 'temperature_c' AND value BETWEEN 30 AND 45)
      OR (kind = 'spo2' AND value BETWEEN 50 AND 100) OR (kind = 'weight_kg' AND value BETWEEN 0.5 AND 400)
      OR (kind = 'glucose_mg_dl' AND value BETWEEN 10 AND 1000))
);
CREATE INDEX vitals_patient_idx ON patient_vitals (patient_id, kind, measured_at DESC);
CREATE TRIGGER vitals_no_update BEFORE UPDATE ON patient_vitals FOR EACH ROW EXECUTE FUNCTION no_update();

-- Doctor-entered rows must belong to the doctor's own open encounter for the same patient.
CREATE OR REPLACE FUNCTION clinical_entry_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE e encounters;
BEGIN
  IF NEW.encounter_id IS NOT NULL THEN
    SELECT * INTO e FROM encounters WHERE id = NEW.encounter_id;
    IF e.id IS NULL OR e.patient_id <> NEW.patient_id OR e.tenant_id <> NEW.tenant_id THEN
      RAISE EXCEPTION 'entry does not match its consultation';
    END IF;
    IF TG_OP = 'INSERT' AND e.status <> 'open' THEN RAISE EXCEPTION 'the consultation is closed'; END IF;
    IF TG_OP = 'INSERT' AND NOT EXISTS (SELECT 1 FROM doctors d WHERE d.id = e.doctor_id AND d.user_id = NEW.recorded_by_user_id) THEN
      RAISE EXCEPTION 'only the treating doctor records entries for this consultation';
    END IF;
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.patient_id, NEW.tenant_id, NEW.encounter_id, NEW.recorded_by_user_id, NEW.created_at)
                          IS DISTINCT FROM (OLD.patient_id, OLD.tenant_id, OLD.encounter_id, OLD.recorded_by_user_id, OLD.created_at) THEN
    RAISE EXCEPTION 'who and where of an entry cannot change';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER problems_guard_trg BEFORE INSERT OR UPDATE ON patient_problems FOR EACH ROW EXECUTE FUNCTION clinical_entry_guard();
CREATE TRIGGER vitals_guard_trg BEFORE INSERT ON patient_vitals FOR EACH ROW EXECUTE FUNCTION clinical_entry_guard();

-- ---------------------------------------------------------------------
-- Documents and reports attached to a consultation (reuse, no copy)
-- ---------------------------------------------------------------------
CREATE TABLE encounter_attachments (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           UUID NOT NULL REFERENCES tenants(id),
  encounter_id        UUID NOT NULL REFERENCES encounters(id),
  patient_id          UUID NOT NULL REFERENCES patients(id),
  report_id           UUID REFERENCES reports(id),
  document_id         UUID REFERENCES documents(id),
  note                TEXT CHECK (note IS NULL OR length(note) <= 300),
  attached_by_user_id UUID NOT NULL REFERENCES users(id),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(report_id, document_id) = 1),
  UNIQUE (encounter_id, report_id),
  UNIQUE (encounter_id, document_id)
);
CREATE OR REPLACE FUNCTION attachment_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE e encounters;
BEGIN
  -- runs as the caller: the doctor must be able to read the report or document right now (RLS)
  SELECT * INTO e FROM encounters WHERE id = NEW.encounter_id;
  IF e.id IS NULL OR e.patient_id <> NEW.patient_id OR e.tenant_id <> NEW.tenant_id OR e.status <> 'open' THEN
    RAISE EXCEPTION 'attach only to an open consultation of this patient';
  END IF;
  IF NEW.report_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM reports r WHERE r.id = NEW.report_id AND r.patient_id = NEW.patient_id) THEN
    RAISE EXCEPTION 'report not found or not shared with you';
  END IF;
  IF NEW.document_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM documents d WHERE d.id = NEW.document_id AND d.patient_id = NEW.patient_id AND d.deleted_at IS NULL) THEN
    RAISE EXCEPTION 'document not found or not shared with you';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER attachment_guard_trg BEFORE INSERT ON encounter_attachments FOR EACH ROW EXECUTE FUNCTION attachment_guard();
CREATE TRIGGER attachment_no_update BEFORE UPDATE ON encounter_attachments FOR EACH ROW EXECUTE FUNCTION no_update();

-- ---------------------------------------------------------------------
-- Demo issue step: signed -> issued. The browser makes the watermarked PDF; the database keeps
-- its SHA-256 and size as a documents row marked demo (nothing is uploaded).
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION rx_issue_demo(p_rx UUID, p_sha256 BYTEA, p_bytes BIGINT) RETURNS UUID LANGUAGE plpgsql AS $$
DECLARE r prescriptions; did UUID;
BEGIN
  SELECT * INTO r FROM prescriptions WHERE id = p_rx;
  IF r.id IS NULL THEN RAISE EXCEPTION 'prescription not found' USING ERRCODE = 'no_data_found'; END IF;
  IF r.status <> 'signed' THEN RAISE EXCEPTION 'only a signed prescription can be issued'; END IF;
  IF r.signed_by_user_id <> ctx_user() THEN RAISE EXCEPTION 'only the signing doctor issues the prescription'; END IF;
  IF length(p_sha256) <> 32 THEN RAISE EXCEPTION 'bad PDF hash'; END IF;
  INSERT INTO documents (tenant_id, patient_id, kind, object_key, sha256, bytes, wrapped_dek, uploaded_by)
  VALUES (r.tenant_id, r.patient_id, 'prescription_pdf', 'demo-not-stored/' || r.tenant_id || '/rx/' || r.id || '.pdf', p_sha256, p_bytes, '\x00'::bytea, ctx_user())
  RETURNING id INTO did;
  UPDATE prescriptions SET status = 'issued', issued_at = now(), pdf_document_id = did WHERE id = p_rx;
  IF NOT FOUND THEN RAISE EXCEPTION 'issuing needs an active care grant for this patient'; END IF;
  RETURN did;
END $$;

-- ---------------------------------------------------------------------
-- Grants and RLS
-- ---------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE ON patient_problems, patient_vitals, encounter_attachments TO mb_app;
DO $$ DECLARE t TEXT; BEGIN
  FOREACH t IN ARRAY ARRAY['patient_problems','patient_vitals','encounter_attachments'] LOOP
    EXECUTE format('ALTER TABLE mb.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE mb.%I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;

-- A doctor's entries from a consultation reach the patient and family once a note of it is signed.
CREATE POLICY problems_read ON patient_problems FOR SELECT USING (
  (tenant_id = ctx_tenant() AND has_grant(patient_id, 'notes'))
  OR (can_read_summary(patient_id) AND (encounter_id IS NULL OR encounter_has_signed_note(encounter_id))));
CREATE POLICY problems_doctor_ins ON patient_problems FOR INSERT WITH CHECK (
  tenant_id = ctx_tenant() AND has_role('doctor') AND has_grant(patient_id, 'notes') AND recorded_by_user_id = ctx_user());
CREATE POLICY problems_doctor_upd ON patient_problems FOR UPDATE USING (tenant_id = ctx_tenant() AND has_role('doctor') AND has_grant(patient_id, 'notes'));

CREATE POLICY vitals_read ON patient_vitals FOR SELECT USING (
  (tenant_id = ctx_tenant() AND has_grant(patient_id, 'notes'))
  OR (can_read_summary(patient_id) AND (encounter_id IS NULL OR encounter_has_signed_note(encounter_id))));
CREATE POLICY vitals_doctor_ins ON patient_vitals FOR INSERT WITH CHECK (
  tenant_id = ctx_tenant() AND has_role('doctor') AND has_grant(patient_id, 'notes') AND recorded_by_user_id = ctx_user() AND source = 'doctor');
-- Patients (or family who manage medicines) add their own home readings, never linked to a consultation.
CREATE POLICY vitals_patient_ins ON patient_vitals FOR INSERT WITH CHECK (
  encounter_id IS NULL AND source = 'patient_reported' AND recorded_by_user_id = ctx_user() AND tenant_id = platform_tenant()
  AND (is_owner(patient_id) OR family_scope(patient_id, 'manage_medicines')));

CREATE POLICY attach_read ON encounter_attachments FOR SELECT USING (is_owner(patient_id) OR (tenant_id = ctx_tenant() AND has_grant(patient_id, 'notes')));
CREATE POLICY attach_ins ON encounter_attachments FOR INSERT WITH CHECK (
  tenant_id = ctx_tenant() AND has_role('doctor') AND has_grant(patient_id, 'notes') AND attached_by_user_id = ctx_user());
