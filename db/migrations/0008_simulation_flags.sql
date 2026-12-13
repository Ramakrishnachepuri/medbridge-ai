-- MedBridge AI SaaS | M2 migration 0008: simulated AI output is labelled and can never be signed
-- as is. Every AI output row carries is_simulated; a doctor must edit a simulated note (or every
-- simulated prescription item) themself before approval, and that edit is recorded. Gemini is
-- not part of the SaaS architecture: the database refuses it as an AI provider in every lane.
SET search_path = mb, public;

ALTER TABLE ai_runs ADD COLUMN is_simulated BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE ai_runs ADD CONSTRAINT ai_runs_no_gemini CHECK (provider NOT ILIKE '%gemini%');
ALTER TABLE scribe_transcripts ADD COLUMN is_simulated BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE clinical_notes ADD COLUMN is_simulated BOOLEAN NOT NULL DEFAULT false,
                           ADD COLUMN doctor_edited_at TIMESTAMPTZ,
                           ADD COLUMN doctor_edited_by_user_id UUID REFERENCES users(id);
ALTER TABLE prescriptions ADD COLUMN is_simulated BOOLEAN NOT NULL DEFAULT false;

-- Notes: record the doctor's own edit; keep the simulated flag forever; refuse approval of a
-- simulated draft the doctor has not edited. (Trigger names sort before note_transition_trg.)
-- A save that leaves the content the same (same JSON, any key order or spacing) is not an edit.
CREATE OR REPLACE FUNCTION note_body_changed(a BYTEA, b BYTEA) RETURNS BOOLEAN LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
  IF a IS NOT DISTINCT FROM b THEN RETURN false; END IF;
  BEGIN
    RETURN convert_from(a, 'UTF8')::jsonb IS DISTINCT FROM convert_from(b, 'UTF8')::jsonb;
  EXCEPTION WHEN others THEN
    RETURN true;  -- not JSON on one side: the bytes differ, so it changed
  END;
END $$;
CREATE OR REPLACE FUNCTION note_simulation_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.is_simulated AND NOT NEW.is_simulated THEN RAISE EXCEPTION 'the simulated flag cannot be removed'; END IF;
  IF note_body_changed(OLD.body_enc, NEW.body_enc) AND current_user <> 'mb_ai' AND OLD.status IN ('ai_draft','draft') THEN
    NEW.doctor_edited_at := now();
    NEW.doctor_edited_by_user_id := ctx_user();
  END IF;
  IF NEW.status = 'approved' AND OLD.status <> 'approved' AND NEW.is_simulated AND NEW.doctor_edited_at IS NULL THEN
    RAISE EXCEPTION 'This note is a simulated AI draft. Edit it yourself before you approve it.';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER note_simulation_trg BEFORE UPDATE ON clinical_notes FOR EACH ROW EXECUTE FUNCTION note_simulation_guard();

CREATE OR REPLACE FUNCTION rx_simulation_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE n INT;
BEGIN
  IF OLD.is_simulated AND NOT NEW.is_simulated THEN RAISE EXCEPTION 'the simulated flag cannot be removed'; END IF;
  IF NEW.status = 'approved' AND OLD.status <> 'approved' AND NEW.is_simulated THEN
    SELECT count(*) INTO n FROM prescription_items WHERE prescription_id = NEW.id AND provenance = 'ai';
    IF n > 0 THEN
      RAISE EXCEPTION 'This prescription has % simulated AI item(s). Edit each one yourself before you approve it.', n;
    END IF;
  END IF;
  RETURN NEW;
END $$;
-- Named to sort after rx_transition_trg: an unreviewed item is reported first, then a reviewed
-- but unedited simulated item.
CREATE TRIGGER rx_z_simulation_trg BEFORE UPDATE ON prescriptions FOR EACH ROW EXECUTE FUNCTION rx_simulation_guard();

-- Simulated is sticky through every version: an amendment of a simulated note is simulated too.
CREATE OR REPLACE FUNCTION simulation_inherit() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  IF NEW.supersedes_id IS NOT NULL THEN
    IF TG_TABLE_NAME = 'clinical_notes' THEN
      NEW.is_simulated := NEW.is_simulated OR coalesce((SELECT is_simulated FROM clinical_notes WHERE id = NEW.supersedes_id), false);
    ELSE
      NEW.is_simulated := NEW.is_simulated OR coalesce((SELECT is_simulated FROM prescriptions WHERE id = NEW.supersedes_id), false);
    END IF;
  END IF;
  IF NEW.ai_run_id IS NOT NULL THEN
    NEW.is_simulated := NEW.is_simulated OR coalesce((SELECT is_simulated FROM ai_runs WHERE id = NEW.ai_run_id), false);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER note_simulation_inherit_trg BEFORE INSERT ON clinical_notes FOR EACH ROW EXECUTE FUNCTION simulation_inherit();
CREATE TRIGGER rx_simulation_inherit_trg BEFORE INSERT ON prescriptions FOR EACH ROW EXECUTE FUNCTION simulation_inherit();
-- a transcript is simulated when its AI run is
CREATE OR REPLACE FUNCTION transcript_simulation_inherit() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  NEW.is_simulated := NEW.is_simulated OR coalesce((SELECT is_simulated FROM ai_runs WHERE id = NEW.ai_run_id), false);
  RETURN NEW;
END $$;
CREATE TRIGGER transcript_simulation_inherit_trg BEFORE INSERT ON scribe_transcripts FOR EACH ROW EXECUTE FUNCTION transcript_simulation_inherit();

-- Every AI output names its provider, model and model version.
ALTER TABLE ai_runs ADD COLUMN model_version TEXT NOT NULL DEFAULT 'unversioned';
CREATE OR REPLACE FUNCTION ai_run_simulated_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'ai_runs rows are immutable'; END $$;
CREATE TRIGGER ai_runs_no_update BEFORE UPDATE ON ai_runs FOR EACH ROW EXECUTE FUNCTION ai_run_simulated_immutable();

-- Tenant-level synthetic flag (boundary rules in 0009). Default TRUE: fail safe.
ALTER TABLE tenants ADD COLUMN is_synthetic BOOLEAN NOT NULL DEFAULT true;

-- The only records a real-record export (FHIR, ABDM, patient download of clinical records) may
-- read: signed, not simulated, from a real (non-synthetic) tenant. Runs with the caller's RLS.
CREATE VIEW v_exportable_notes WITH (security_invoker = true) AS
  SELECT n.* FROM clinical_notes n JOIN tenants t ON t.id = n.tenant_id
  WHERE n.status = 'signed' AND NOT n.is_simulated AND NOT t.is_synthetic;
CREATE VIEW v_exportable_prescriptions WITH (security_invoker = true) AS
  SELECT r.* FROM prescriptions r JOIN tenants t ON t.id = r.tenant_id
  WHERE r.status IN ('signed','issued') AND NOT r.is_simulated AND NOT t.is_synthetic;
GRANT SELECT ON v_exportable_notes, v_exportable_prescriptions TO mb_app;
