-- MedBridge AI SaaS | M1 migration 0003: permission matrix, consent notices, consent and
-- family-link guards (DB-level enforcement of architecture.md 6.2 and 7.2). Synthetic data only.
SET search_path = mb, public;

-- ---------------------------------------------------------------------
-- Permission matrix (architecture.md 6.2). Qualifier: Y allowed, G grant, S family scope,
-- B break-glass, M metadata only, own, aggregates, step_up.
-- ---------------------------------------------------------------------
INSERT INTO permissions (code, description) VALUES
 ('profile.read','Read a profile (own or linked)'),
 ('reports.read','Read health reports'),
 ('reports.write','Add or change health reports'),
 ('medicines.read','Read medicines'),
 ('medicines.write','Add or change medicines'),
 ('ai.ask_personal','Ask the assistant with personal context'),
 ('appointment.book','Book an appointment'),
 ('appointment.read','Read appointments'),
 ('payment.create','Start a payment'),
 ('payment.refund','Refund a payment'),
 ('encounter.read','Read encounters'),
 ('encounter.write','Write encounters'),
 ('note.ai_draft.create','Create an AI note draft'),
 ('note.approve','Approve or sign a clinical note'),
 ('rx.draft.create','Create a prescription draft'),
 ('rx.approve','Approve or sign a prescription'),
 ('rx.read','Read signed prescriptions'),
 ('family.link.manage','Invite, change or remove family members'),
 ('consent.manage','Give or withdraw consent'),
 ('schedule.manage','Manage schedules'),
 ('doctor.verify','Verify doctors (two-person)'),
 ('tenant.manage','Manage tenant and members'),
 ('plan.manage','Manage plan (no billing)'),
 ('flags.manage','Manage feature flags'),
 ('analytics.read','Read aggregates'),
 ('audit.read','Read audit log'),
 ('break_glass.request','Request or approve break-glass access'),
 ('workspace.patient','Open the Patient workspace'),
 ('workspace.family','Open the Family workspace'),
 ('workspace.doctor','Open the Doctor workspace'),
 ('workspace.admin','Open the Admin and Clinic workspace');

INSERT INTO role_permissions (role_code, permission_code, qualifier) VALUES
 ('patient','profile.read','Y'),('patient','reports.read','Y'),('patient','reports.write','Y'),
 ('patient','medicines.read','Y'),('patient','medicines.write','Y'),('patient','ai.ask_personal','Y'),
 ('patient','appointment.book','Y'),('patient','appointment.read','Y'),('patient','payment.create','Y'),
 ('patient','encounter.read','Y'),('patient','rx.read','Y'),('patient','family.link.manage','Y'),
 ('patient','consent.manage','Y'),('patient','audit.read','own'),('patient','workspace.patient','Y'),
 ('family_member','profile.read','S'),('family_member','reports.read','S'),('family_member','reports.write','S'),
 ('family_member','medicines.read','S'),('family_member','medicines.write','S'),('family_member','ai.ask_personal','S'),
 ('family_member','appointment.book','S'),('family_member','appointment.read','S'),('family_member','payment.create','S'),
 ('family_member','encounter.read','S'),('family_member','rx.read','S'),('family_member','consent.manage','own'),
 ('family_member','audit.read','own'),('family_member','workspace.family','Y'),
 ('doctor','profile.read','G'),('doctor','reports.read','G'),('doctor','reports.write','G'),
 ('doctor','medicines.read','G'),('doctor','medicines.write','G'),('doctor','ai.ask_personal','own'),
 ('doctor','appointment.book','own'),('doctor','appointment.read','G'),('doctor','encounter.read','G'),
 ('doctor','encounter.write','G'),('doctor','note.ai_draft.create','G'),('doctor','note.approve','step_up'),
 ('doctor','rx.draft.create','G'),('doctor','rx.approve','step_up'),('doctor','rx.read','G'),
 ('doctor','schedule.manage','own'),('doctor','analytics.read','own'),('doctor','audit.read','own'),
 ('doctor','workspace.doctor','Y'),
 ('doctor_assistant','profile.read','M'),('doctor_assistant','appointment.book','Y'),('doctor_assistant','appointment.read','M'),
 ('doctor_assistant','schedule.manage','Y'),('doctor_assistant','workspace.admin','M'),
 ('front_desk','profile.read','M'),('front_desk','appointment.book','Y'),('front_desk','appointment.read','M'),
 ('front_desk','payment.create','Y'),('front_desk','schedule.manage','Y'),('front_desk','workspace.admin','M'),
 ('tenant_admin','appointment.read','M'),('tenant_admin','schedule.manage','Y'),('tenant_admin','tenant.manage','Y'),
 ('tenant_admin','plan.manage','Y'),('tenant_admin','flags.manage','own'),('tenant_admin','analytics.read','aggregates'),
 ('tenant_admin','audit.read','own'),('tenant_admin','workspace.admin','Y'),
 ('billing_admin','appointment.read','M'),('billing_admin','payment.refund','step_up'),('billing_admin','plan.manage','Y'),
 ('billing_admin','analytics.read','aggregates'),('billing_admin','workspace.admin','M'),
 ('platform_admin','reports.read','B'),('platform_admin','medicines.read','B'),('platform_admin','appointment.read','M'),
 ('platform_admin','payment.refund','step_up'),('platform_admin','encounter.read','B'),('platform_admin','rx.read','B'),
 ('platform_admin','doctor.verify','Y'),('platform_admin','tenant.manage','Y'),('platform_admin','plan.manage','Y'),
 ('platform_admin','flags.manage','step_up'),('platform_admin','analytics.read','aggregates'),('platform_admin','audit.read','Y'),
 ('platform_admin','break_glass.request','step_up'),('platform_admin','workspace.admin','Y'),
 ('platform_support','profile.read','M'),('platform_support','appointment.read','M'),('platform_support','workspace.admin','M'),
 ('auditor','audit.read','Y'),('auditor','workspace.admin','M');

-- ---------------------------------------------------------------------
-- Consent notices (DPDP-style, plain Indian English). Versioned, read-only reference.
-- Telugu and Hindi versions are added after translation review (M2); until then the
-- English text is shown with a note, never a machine translation.
-- ---------------------------------------------------------------------
CREATE TABLE consent_notices (
  version    TEXT NOT NULL,
  purpose    consent_purpose NOT NULL,
  language   lang_code NOT NULL,
  title      TEXT NOT NULL,
  body       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (version, purpose, language)
);
GRANT SELECT ON consent_notices TO mb_app, mb_ai, mb_job;

INSERT INTO consent_notices (version, purpose, language, title, body) VALUES
('2026-12-m1','health_record_storage','en','Keeping your health records',
 'We keep the reports, medicines and notes you add so that you can see them again and share them when you choose. We use them only to show them to you and to the people and doctors you allow. You can download them or ask us to delete them at any time from My data. You can withdraw this consent at any time; we will then stop using your records for new purposes. If you have a complaint, you can write to our grievance officer, and you may also approach the Data Protection Board of India. This is a test environment with synthetic data only.'),
('2026-12-m1','family_sharing','en','Sharing with a family member',
 'You are allowing a family member to see or do only the things you tick below, for example view reports or book appointments. They will not see anything else. You can change what they can see, or remove them, at any time, and the change works straight away. We keep a record of who looked at your information, which you can see in Access history. This is a test environment with synthetic data only.'),
('2026-12-m1','telemedicine_consult','en','Consulting a doctor online',
 'You are agreeing to consult a doctor online. The doctor will see only the information you choose to share, and only for the time shown. You can stop sharing at any time. The doctor decides on your care; the AI assistant does not. This is a test environment with synthetic data only, and no real consultation takes place.');

-- ---------------------------------------------------------------------
-- Consents are immutable; the only change allowed is withdrawing once.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION consent_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.withdrawn_at IS NOT NULL THEN RAISE EXCEPTION 'consent already withdrawn'; END IF;
  IF NEW.withdrawn_at IS NULL
     OR (NEW.id, NEW.tenant_id, NEW.patient_id, NEW.given_by_user_id, NEW.purpose, NEW.scopes, NEW.notice_version, NEW.language, NEW.method, NEW.given_at, NEW.expires_at)
        IS DISTINCT FROM
        (OLD.id, OLD.tenant_id, OLD.patient_id, OLD.given_by_user_id, OLD.purpose, OLD.scopes, OLD.notice_version, OLD.language, OLD.method, OLD.given_at, OLD.expires_at) THEN
    RAISE EXCEPTION 'consent rows are immutable; record a new consent instead';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER consent_guard_trg BEFORE UPDATE ON consents FOR EACH ROW EXECUTE FUNCTION consent_guard();

-- Withdrawing a consent ends what depends on it at once.
CREATE OR REPLACE FUNCTION consent_withdraw_cascade() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  UPDATE family_links SET status = 'revoked', revoked_at = now() WHERE consent_id = NEW.id AND status IN ('invited','active');
  UPDATE access_grants SET status = 'revoked', revoked_at = now() WHERE consent_id = NEW.id AND status IN ('pending','active');
  RETURN NEW;
END $$;
CREATE TRIGGER consent_withdraw_trg AFTER UPDATE OF withdrawn_at ON consents FOR EACH ROW
  WHEN (OLD.withdrawn_at IS NULL AND NEW.withdrawn_at IS NOT NULL) EXECUTE FUNCTION consent_withdraw_cascade();

-- ---------------------------------------------------------------------
-- Family links: an active link needs a live family_sharing consent from the patient that
-- covers every scope; the member can only accept or leave, never change scopes.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION family_consent_covers(c UUID, p UUID, s TEXT[]) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT EXISTS (SELECT 1 FROM consents x JOIN patients pt ON pt.id = x.patient_id
                 WHERE x.id = c AND x.patient_id = p AND x.purpose = 'family_sharing'
                   AND x.given_by_user_id IN (pt.owner_user_id, pt.guardian_user_id)
                   AND x.withdrawn_at IS NULL AND (x.expires_at IS NULL OR x.expires_at > now())
                   AND s <@ x.scopes) $$;

CREATE OR REPLACE FUNCTION family_link_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND current_user NOT IN ('mb_job') AND ctx_user() IS NOT NULL
     AND ctx_user() = OLD.member_user_id AND NOT is_owner(OLD.patient_id) THEN
    IF (NEW.patient_id, NEW.member_user_id, NEW.scopes, NEW.consent_id, NEW.relationship, NEW.is_nri, NEW.expires_at)
       IS DISTINCT FROM (OLD.patient_id, OLD.member_user_id, OLD.scopes, OLD.consent_id, OLD.relationship, OLD.is_nri, OLD.expires_at) THEN
      RAISE EXCEPTION 'family member cannot change scopes or consent';
    END IF;
    IF NOT ((OLD.status = 'invited' AND NEW.status IN ('active','revoked')) OR (OLD.status = 'active' AND NEW.status = 'revoked')
            OR OLD.status = NEW.status) THEN
      RAISE EXCEPTION 'illegal family link transition';
    END IF;
  END IF;
  IF TG_OP = 'INSERT' AND NEW.status = 'active' AND ctx_user() IS NOT NULL THEN
    RAISE EXCEPTION 'a family link starts as invited and becomes active when the member accepts';
  END IF;
  IF NEW.status = 'active' AND NOT family_consent_covers(NEW.consent_id, NEW.patient_id, NEW.scopes) THEN
    RAISE EXCEPTION 'consent_required: active family link needs a live family_sharing consent covering its scopes';
  END IF;
  IF NEW.status = 'invited' AND NEW.consent_id IS NOT NULL AND NOT family_consent_covers(NEW.consent_id, NEW.patient_id, NEW.scopes) THEN
    RAISE EXCEPTION 'consent_required: invite scopes must be covered by the patient consent';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER family_link_guard_trg BEFORE INSERT OR UPDATE ON family_links FOR EACH ROW EXECUTE FUNCTION family_link_guard();


-- ---------------------------------------------------------------------
-- Change vs design: v_appointments_admin was security_invoker, so a tenant admin (who has no
-- policy on appointments, by design) saw 0 rows. It now runs as the view owner, exposes only
-- metadata columns, and filters to the caller's tenant and staff roles itself (D4).
-- ---------------------------------------------------------------------
DROP VIEW v_appointments_admin;
CREATE VIEW v_appointments_admin WITH (security_barrier) AS
  SELECT a.id, a.tenant_id, a.doctor_id, d.display_name AS doctor_name, a.mode, a.status, a.kind, s.starts_at, a.created_at
  FROM appointments a JOIN slots s ON s.id = a.slot_id JOIN doctors d ON d.id = a.doctor_id
  WHERE (a.tenant_id = ctx_tenant() AND (has_role('tenant_admin') OR has_role('front_desk') OR has_role('doctor_assistant')
                                          OR has_role('billing_admin')))
     OR is_platform_admin();
GRANT SELECT ON v_appointments_admin TO mb_app;

-- Change vs design: an organisation admin with subtree scope can see the child clinic row (C3).
CREATE POLICY tenants_subtree_admin ON tenants FOR SELECT USING (id = ctx_tenant() AND has_role('tenant_admin'));

-- Change vs design (security fix found in M1 review): grants_ins let any doctor or front desk in a
-- tenant insert an access grant for any patient by quoting a consent id (the FK check ignores
-- RLS). Grants may now be created only by the patient (or a family member with
-- book_appointments) and only against a live consent of that same patient and tenant.
-- Staff-created grants come from the booking function in M2 (SECURITY DEFINER, audited).
CREATE OR REPLACE FUNCTION consent_for(c UUID, p UUID, t UUID) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT EXISTS (SELECT 1 FROM consents x WHERE x.id = c AND x.patient_id = p AND x.tenant_id = t
                 AND x.withdrawn_at IS NULL AND (x.expires_at IS NULL OR x.expires_at > now())) $$;
DROP POLICY grants_ins ON access_grants;
CREATE POLICY grants_ins ON access_grants FOR INSERT WITH CHECK (
  (is_owner(patient_id) OR family_scope(patient_id, 'book_appointments')) AND consent_for(consent_id, patient_id, tenant_id));
