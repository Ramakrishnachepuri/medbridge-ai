-- MedBridge AI SaaS | M2 migration 0009: synthetic and real tenants are kept strictly apart.
-- tenants.is_synthetic (added in 0008) defaults to TRUE: fail safe, anything not explicitly real is
-- synthetic and never leaves through a real-record export. The API refuses synthetic tenants in
-- prod and real tenants outside prod. Every row that joins a patient to a tenant must carry the
-- same flag on both sides, so no data moves between synthetic and real.
SET search_path = mb, public;

CREATE OR REPLACE FUNCTION tenant_is_synthetic(t UUID) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT is_synthetic FROM tenants WHERE id = t $$;

-- Tenants: the flag never changes after creation; a child clinic matches its parent.
CREATE OR REPLACE FUNCTION tenant_synthetic_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.is_synthetic IS DISTINCT FROM OLD.is_synthetic THEN
    RAISE EXCEPTION 'a tenant cannot switch between synthetic and real';
  END IF;
  IF NEW.parent_tenant_id IS NOT NULL AND tenant_is_synthetic(NEW.parent_tenant_id) IS DISTINCT FROM NEW.is_synthetic THEN
    RAISE EXCEPTION 'a child tenant must match its parent (synthetic or real)';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER tenant_synthetic_guard_trg BEFORE INSERT OR UPDATE ON tenants FOR EACH ROW EXECUTE FUNCTION tenant_synthetic_guard();

-- Patients: a patient in a synthetic tenant is synthetic; the flag never changes.
CREATE OR REPLACE FUNCTION patient_synthetic_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.is_synthetic IS DISTINCT FROM OLD.is_synthetic THEN
    RAISE EXCEPTION 'a patient cannot switch between synthetic and real';
  END IF;
  IF TG_OP = 'INSERT' AND tenant_is_synthetic(NEW.tenant_id) THEN NEW.is_synthetic := true; END IF;
  IF NEW.is_synthetic IS DISTINCT FROM tenant_is_synthetic(NEW.tenant_id) THEN
    RAISE EXCEPTION 'a synthetic patient cannot live in a real tenant (or the other way round)';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER patient_synthetic_guard_trg BEFORE INSERT OR UPDATE ON patients FOR EACH ROW EXECUTE FUNCTION patient_synthetic_guard();

-- Any table that links a patient to a tenant: both sides must agree.
CREATE OR REPLACE FUNCTION synthetic_boundary() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  IF NEW.patient_id IS NOT NULL AND (SELECT p.is_synthetic FROM patients p WHERE p.id = NEW.patient_id) IS DISTINCT FROM tenant_is_synthetic(NEW.tenant_id) THEN
    RAISE EXCEPTION 'no data moves between synthetic and real tenants (%)', TG_TABLE_NAME;
  END IF;
  RETURN NEW;
END $$;
DO $$ DECLARE t TEXT; BEGIN
  FOR t IN SELECT c.table_name FROM information_schema.columns c
           JOIN information_schema.columns c2 ON c2.table_schema = c.table_schema AND c2.table_name = c.table_name AND c2.column_name = 'tenant_id'
           JOIN information_schema.tables tb ON tb.table_schema = c.table_schema AND tb.table_name = c.table_name AND tb.table_type = 'BASE TABLE'
           WHERE c.table_schema = 'mb' AND c.column_name = 'patient_id' AND c.table_name NOT IN ('patients', 'audit_log') LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE INSERT OR UPDATE OF tenant_id, patient_id ON mb.%I FOR EACH ROW EXECUTE FUNCTION mb.synthetic_boundary()', t || '_synthetic_boundary', t);
  END LOOP;
END $$;
