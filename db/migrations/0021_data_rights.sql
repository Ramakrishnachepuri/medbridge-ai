-- MedBridge SaaS | M9 restore (WP-D), migration 0021: the v1.1.1 data controls in the patient workspace,
-- with the owner's rules of 14 Dec 2026 (23:06). Synthetic data only. Every new table has forced RLS.
--
-- What a person can delete (each audited, each a deletion_requests row and a tombstone):
--   * parts of one person's records: uploaded reports (rows, read-on-phone text, the stored file made
--     unreadable), the medicine list (with its reminders), readings the person entered, and Ask
--     history (the question records kept for the asker; the question text itself was never stored);
--   * one person (pt_erase_person), everything of every person they own or look after
--     (pt_erase_all, the sign-in account stays), or their whole account (pt_close_account: the data,
--     then the sign-in itself: the user row is closed and stripped, sessions, refresh tokens, the
--     authenticator secret, devices and pending codes are removed, invitations they sent are revoked,
--     and every family share given to them ends).
--   * Every one of these is irreversible, so the database refuses it unless the API passed a fresh
--     identity check (app.step_up = 'on': a sign-in code or authenticator code entered within the last
--     5 minutes, checked by the API from mb_auth.sessions) AND the typed confirmation word.
--
-- Doctor-signed records (DESIGN CHOICE pending legal advice; MedBridge makes no legal claim):
--   * By default nothing a doctor wrote is kept: it is erased with the person.
--   * A clinic may mark a signed visit note or prescription as required to keep (record_keep_marks) and
--     set its own keeping period in days (clinic_record_retention; no default). Only a marked record of
--     a clinic with a period set survives a delete, until the delete date plus that period; only the
--     sealed name stays on the profile to tie it to the person (date of birth, age, sex, notes, ID
--     numbers are erased). rights_retention_sweep() erases it, and then the name, when the period ends.
--
-- Backups: a deletion tombstone (deletion_tombstones, no health details) is written for every delete.
-- The list is copied out with the backups; rights_replay_tombstones(list) runs after any restore so an
-- older backup never brings deleted rows back.
SET search_path = mb, public;

ALTER TABLE mb_auth.sessions ADD COLUMN IF NOT EXISTS reauth_at TIMESTAMPTZ;  -- sign-in code re-entered for an irreversible action

CREATE TABLE clinic_record_retention (
  tenant_id  UUID PRIMARY KEY REFERENCES tenants(id),
  keep_days  INT NOT NULL CHECK (keep_days BETWEEN 1 AND 36500),
  updated_by UUID NOT NULL REFERENCES users(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE record_keep_marks (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID NOT NULL REFERENCES tenants(id),
  patient_id  UUID NOT NULL REFERENCES patients(id),
  record_kind TEXT NOT NULL CHECK (record_kind IN ('note','prescription')),
  record_id   UUID NOT NULL,
  marked_by   UUID NOT NULL REFERENCES users(id),
  keep_until  DATE,                       -- set when the person is deleted: delete date + the clinic's period
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (record_kind, record_id)
);
CREATE TABLE deletion_tombstones (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    UUID NOT NULL REFERENCES tenants(id),
  scope        TEXT NOT NULL CHECK (scope IN ('items','person','account')),
  patient_id   UUID,                      -- no foreign key: it must outlive the rows it names
  user_id      UUID,
  kinds        TEXT[] NOT NULL DEFAULT '{}',
  requested_by UUID NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (patient_id IS NOT NULL OR user_id IS NOT NULL)
);
ALTER TABLE clinic_record_retention ENABLE ROW LEVEL SECURITY; ALTER TABLE clinic_record_retention FORCE ROW LEVEL SECURITY;
ALTER TABLE record_keep_marks ENABLE ROW LEVEL SECURITY; ALTER TABLE record_keep_marks FORCE ROW LEVEL SECURITY;
ALTER TABLE deletion_tombstones ENABLE ROW LEVEL SECURITY; ALTER TABLE deletion_tombstones FORCE ROW LEVEL SECURITY;
-- clinic staff read their own clinic's rows; writes only through the functions below. The API role may
-- query the tombstones table but no policy gives it any row: only mb_definer (the cores, the replay) sees them.
CREATE POLICY crr_read ON clinic_record_retention FOR SELECT USING (tenant_id = ctx_tenant() AND ctx_is_member());  -- 0018 rule: a membership, never the organisation context alone
CREATE POLICY rkm_read ON record_keep_marks FOR SELECT USING (tenant_id = ctx_tenant() AND ctx_is_member());
GRANT SELECT ON clinic_record_retention, record_keep_marks, deletion_tombstones TO mb_app;

-- 0014 pt_rel, one change: a deleted person is nobody's any more. Every patient route asks pt_need (which
-- asks pt_rel) first, so after a delete nobody, not even the person or their guardian, reads or adds
-- anything for that profile again. Doctors' kept records stay readable only under their own rules.
-- It belongs to mb_definer (0010), so it is replaced as its owner, which also works on a non-superuser owner.
SET LOCAL ROLE mb_definer;
CREATE OR REPLACE FUNCTION pt_rel(p UUID) RETURNS TEXT LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT CASE WHEN ctx_user() IS NULL THEN NULL
              WHEN NOT EXISTS (SELECT 1 FROM patients x WHERE x.id = p AND x.status <> 'deleted') THEN NULL
              WHEN is_owner(p) THEN 'owner'
              WHEN EXISTS (SELECT 1 FROM family_links f WHERE f.patient_id = p AND f.member_user_id = ctx_user() AND f.status = 'active'
                             AND (f.expires_at IS NULL OR f.expires_at > now()) AND consent_live(f.consent_id)) THEN 'family'
         END $$;
RESET ROLE;

-- 0004 rx_item_guard (the current version: tenant match, TPG check, list at issue, ai_edited), unchanged
-- except one case: the erasure function (running as mb_definer, inside rights_erase_core, which sets
-- app.erasing to the patient for this transaction only) may delete the items of that patient's
-- prescriptions when the owner turned the keep setting off. The API role mb_app can never take this
-- path, and no other function deletes prescription items.
CREATE OR REPLACE FUNCTION rx_item_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r prescriptions; lst tm_list; v TEXT;
BEGIN
  SELECT * INTO r FROM prescriptions WHERE id = coalesce(NEW.prescription_id, OLD.prescription_id);
  IF TG_OP = 'DELETE' AND current_user = 'mb_definer' AND current_setting('app.erasing', true) = r.patient_id::text THEN RETURN OLD; END IF;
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

-- The gate in front of every irreversible delete: a fresh identity check (the API sets app.step_up = 'on'
-- only after its own 5 minute window check on mb_auth.sessions) and the typed word, in the screen's language.
CREATE OR REPLACE FUNCTION rights_gate(p_confirm TEXT) RETURNS void LANGUAGE plpgsql STABLE AS $$
BEGIN
  IF NOT ctx_step_up() THEN RAISE EXCEPTION 'step_up_required: please confirm it is you again before deleting'; END IF;
  IF coalesce(btrim(p_confirm), '') NOT IN ('DELETE', 'తొలగించు', 'हटाएं') THEN
    RAISE EXCEPTION 'refused: please type the word shown to confirm the delete';
  END IF;
END $$;

-- Signed notes and prescriptions of a person that a clinic marked as required to keep, where that clinic
-- set a keeping period, with every older version they replace (a kept record keeps its history).
CREATE OR REPLACE FUNCTION rights_held(p UUID, p_kind TEXT) RETURNS SETOF UUID LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  IF p_kind = 'note' THEN
    RETURN QUERY WITH RECURSIVE chain(id, sup) AS (
      SELECT n.id, n.supersedes_id FROM clinical_notes n JOIN record_keep_marks m ON m.record_kind = 'note' AND m.record_id = n.id
        JOIN clinic_record_retention r ON r.tenant_id = m.tenant_id
       WHERE n.patient_id = p AND n.status IN ('signed','amended')
      UNION
      SELECT n.id, n.supersedes_id FROM chain c JOIN clinical_notes n ON n.id = c.sup)
    SELECT DISTINCT chain.id FROM chain;
  ELSE
    RETURN QUERY WITH RECURSIVE chain(id, sup) AS (
      SELECT x.id, x.supersedes_id FROM prescriptions x JOIN record_keep_marks m ON m.record_kind = 'prescription' AND m.record_id = x.id
        JOIN clinic_record_retention r ON r.tenant_id = m.tenant_id
       WHERE x.patient_id = p AND x.status IN ('signed','issued','revoked')
      UNION
      SELECT x.id, x.supersedes_id FROM chain c JOIN prescriptions x ON x.id = c.sup)
    SELECT DISTINCT chain.id FROM chain;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION rights_tombstone(p_scope TEXT, p UUID, p_user UUID, p_kinds TEXT[], p_by UUID) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = mb, public AS $$
  INSERT INTO deletion_tombstones (tenant_id, scope, patient_id, user_id, kinds, requested_by) VALUES (platform_tenant(), p_scope, p, p_user, coalesce(p_kinds, '{}'), p_by) $$;

-- Parts of one person's records. kinds: reports, medicines, readings, chats. No identity checks here:
-- only the pt_ functions below (and the tombstone replay) call it.
CREATE OR REPLACE FUNCTION rights_items_core(p UUID, p_by UUID, p_kinds TEXT[], p_log BOOLEAN DEFAULT true) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE c JSONB := '{}'::jsonb; n INT; kept TEXT[] := '{}'; self BOOLEAN; rid UUID;
BEGIN
  SELECT owner_user_id = p_by INTO self FROM patients WHERE id = p;
  IF 'reports' = ANY (p_kinds) THEN
    -- a report a doctor added to a visit belongs to that visit and stays (the same rule as removing one report)
    UPDATE documents SET wrapped_dek = '\x00'::bytea, deleted_at = coalesce(deleted_at, now())
     WHERE id IN (SELECT document_id FROM reports WHERE patient_id = p AND document_id IS NOT NULL
                    AND id NOT IN (SELECT report_id FROM encounter_attachments WHERE report_id IS NOT NULL))
       AND NOT legal_hold AND deleted_at IS NULL;
    GET DIAGNOSTICS n = ROW_COUNT; c := c || jsonb_build_object('files', n);
    DELETE FROM ocr_results WHERE patient_id = p AND (report_id IS NULL OR report_id NOT IN (SELECT report_id FROM encounter_attachments WHERE report_id IS NOT NULL));
    DELETE FROM reports WHERE patient_id = p AND id NOT IN (SELECT report_id FROM encounter_attachments WHERE report_id IS NOT NULL);
    GET DIAGNOSTICS n = ROW_COUNT; c := c || jsonb_build_object('reports', n);
    IF EXISTS (SELECT 1 FROM reports WHERE patient_id = p) THEN kept := kept || 'reports_attached_by_a_doctor'::text; END IF;
  END IF;
  IF 'medicines' = ANY (p_kinds) THEN
    DELETE FROM reminders WHERE patient_id = p; GET DIAGNOSTICS n = ROW_COUNT; c := c || jsonb_build_object('reminders', n);
    DELETE FROM patient_medications WHERE patient_id = p AND source <> 'prescription'; GET DIAGNOSTICS n = ROW_COUNT; c := c || jsonb_build_object('medicines', n);
    IF EXISTS (SELECT 1 FROM patient_medications WHERE patient_id = p) THEN kept := kept || 'medicines_from_a_doctor'::text; END IF;
  END IF;
  IF 'readings' = ANY (p_kinds) THEN
    DELETE FROM patient_vitals WHERE patient_id = p AND source <> 'doctor'; GET DIAGNOSTICS n = ROW_COUNT; c := c || jsonb_build_object('readings', n);
    IF EXISTS (SELECT 1 FROM patient_vitals WHERE patient_id = p) THEN kept := kept || 'readings_a_doctor_took'::text; END IF;
  END IF;
  IF 'chats' = ANY (p_kinds) THEN
    -- Ask keeps no question text on the server; what is stored is one record per question (who asked, when,
    -- a fingerprint). Those of the asker go when the person is their own profile.
    n := 0;
    IF coalesce(self, false) THEN DELETE FROM ai_runs WHERE user_id = p_by AND purpose = 'ask' AND encounter_id IS NULL; GET DIAGNOSTICS n = ROW_COUNT; END IF;
    c := c || jsonb_build_object('chats', n);
  END IF;
  IF p_log THEN
    INSERT INTO deletion_requests (tenant_id, patient_id, requested_by, status, retained_reason)
      VALUES (platform_tenant(), p, p_by, CASE WHEN cardinality(kept) > 0 THEN 'partially_retained' ELSE 'done' END, 'items:' || array_to_string(p_kinds, ',')) RETURNING id INTO rid;
    PERFORM rights_tombstone('items', p, NULL, p_kinds, p_by);
    PERFORM adm_audit(platform_tenant(), 'patient.erase_items', 'patient', p::text, jsonb_build_object('kinds', to_jsonb(p_kinds), 'deleted', c, 'kept', to_jsonb(kept), 'request', rid), p);
  END IF;
  RETURN jsonb_build_object('patient_id', p, 'request_id', rid, 'deleted', c, 'kept', to_jsonb(kept));
END $$;

-- One whole person. p_by: who asked (the caller, or the tombstone's requester on a replay).
CREATE OR REPLACE FUNCTION rights_erase_core(p UUID, p_by UUID, p_log BOOLEAN DEFAULT true) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE rid UUID; c JSONB := '{}'::jsonb; n INT; kept TEXT[] := ARRAY['audit']; held_n UUID[]; held_r UUID[]; keep_enc UUID[]; held INT; until DATE; part JSONB;
BEGIN
  INSERT INTO deletion_requests (tenant_id, patient_id, requested_by, status) VALUES (platform_tenant(), p, p_by, 'in_progress') RETURNING id INTO rid;
  PERFORM set_config('app.erasing', p::text, true);
  -- what a clinic marked as required to keep (and set a period for); everything else a doctor wrote goes
  SELECT coalesce(array_agg(x), '{}') INTO held_n FROM rights_held(p, 'note') x;
  SELECT coalesce(array_agg(x), '{}') INTO held_r FROM rights_held(p, 'prescription') x;
  SELECT coalesce(array_agg(DISTINCT e), '{}') INTO keep_enc FROM (
    SELECT encounter_id e FROM clinical_notes WHERE id = ANY (held_n) UNION SELECT encounter_id FROM prescriptions WHERE id = ANY (held_r)) z;
  UPDATE record_keep_marks m SET keep_until = current_date + r.keep_days FROM clinic_record_retention r
   WHERE r.tenant_id = m.tenant_id AND m.patient_id = p AND m.keep_until IS NULL AND m.record_id = ANY (held_n || held_r);
  DELETE FROM record_keep_marks WHERE patient_id = p AND keep_until IS NULL;  -- marks with no period set keep nothing
  DELETE FROM care_plan_items WHERE patient_id = p; GET DIAGNOSTICS n = ROW_COUNT; c := c || jsonb_build_object('care_plan_items', n);
  DELETE FROM encounter_attachments WHERE patient_id = p; GET DIAGNOSTICS n = ROW_COUNT; c := c || jsonb_build_object('attachments', n);
  DELETE FROM patient_vitals WHERE patient_id = p; GET DIAGNOSTICS n = ROW_COUNT; c := c || jsonb_build_object('readings', n);
  DELETE FROM patient_problems WHERE patient_id = p; GET DIAGNOSTICS n = ROW_COUNT; c := c || jsonb_build_object('problems', n);
  DELETE FROM patient_allergies WHERE patient_id = p;
  DELETE FROM scribe_transcripts WHERE patient_id = p;
  DELETE FROM reminders WHERE patient_id = p; GET DIAGNOSTICS n = ROW_COUNT; c := c || jsonb_build_object('reminders', n);
  DELETE FROM patient_medications WHERE patient_id = p AND source <> 'prescription'; GET DIAGNOSTICS n = ROW_COUNT; c := c || jsonb_build_object('medicines', n);
  DELETE FROM patient_medications WHERE patient_id = p;
  DELETE FROM prescription_items WHERE prescription_id IN (SELECT id FROM prescriptions WHERE patient_id = p AND NOT id = ANY (held_r));
  DELETE FROM prescriptions WHERE patient_id = p AND NOT id = ANY (held_r); GET DIAGNOSTICS n = ROW_COUNT; c := c || jsonb_build_object('prescriptions', n);
  DELETE FROM clinical_notes WHERE patient_id = p AND NOT id = ANY (held_n); GET DIAGNOSTICS n = ROW_COUNT; c := c || jsonb_build_object('notes', n);
  DELETE FROM recording_consents WHERE patient_id = p;
  DELETE FROM ai_runs WHERE encounter_id IN (SELECT id FROM encounters WHERE patient_id = p AND NOT id = ANY (keep_enc))
     AND id NOT IN (SELECT ai_run_id FROM clinical_notes WHERE ai_run_id IS NOT NULL UNION SELECT ai_run_id FROM prescriptions WHERE ai_run_id IS NOT NULL);
  DELETE FROM encounters WHERE patient_id = p AND NOT id = ANY (keep_enc); GET DIAGNOSTICS n = ROW_COUNT; c := c || jsonb_build_object('encounters', n);
  held := cardinality(held_n) + cardinality(held_r);
  IF held > 0 THEN
    kept := kept || 'doctor_records_a_clinic_must_keep'::text;
    SELECT max(keep_until) INTO until FROM record_keep_marks WHERE patient_id = p;
  END IF;
  -- reports, read-on-phone text and the files the person uploaded
  part := rights_items_core(p, p_by, ARRAY['reports'], false);
  c := c || jsonb_build_object('reports', part #> '{deleted,reports}');
  UPDATE documents SET wrapped_dek = '\x00'::bytea, deleted_at = coalesce(deleted_at, now())
   WHERE patient_id = p AND NOT legal_hold AND deleted_at IS NULL
     AND id NOT IN (SELECT pdf_document_id FROM prescriptions WHERE id = ANY (held_r) AND pdf_document_id IS NOT NULL);
  GET DIAGNOSTICS n = ROW_COUNT; c := c || jsonb_build_object('files', n + coalesce((part #>> '{deleted,files}')::int, 0));
  IF EXISTS (SELECT 1 FROM documents WHERE patient_id = p AND legal_hold) THEN kept := kept || 'files_under_legal_hold'::text; END IF;
  -- access ends now: family and caregiver links, pending family invitations, doctor access, consents
  DELETE FROM family_links WHERE patient_id = p; GET DIAGNOSTICS n = ROW_COUNT; c := c || jsonb_build_object('family_links', n);
  UPDATE access_grants SET status = 'revoked', revoked_at = now() WHERE patient_id = p AND status IN ('pending','active');
  GET DIAGNOSTICS n = ROW_COUNT; c := c || jsonb_build_object('doctor_access_ended', n);
  UPDATE appointments SET status = 'cancelled_by_patient', cancelled_at = now()
   WHERE patient_id = p AND status IN ('pending_payment','confirmed') AND slot_id IN (SELECT id FROM slots WHERE starts_at > now());
  GET DIAGNOSTICS n = ROW_COUNT; c := c || jsonb_build_object('future_visits_cancelled', n);
  UPDATE slots SET status = 'open' WHERE status = 'booked' AND starts_at > now() AND id IN (SELECT slot_id FROM appointments WHERE patient_id = p AND status = 'cancelled_by_patient');
  UPDATE appointments SET reason_enc = NULL WHERE patient_id = p AND reason_enc IS NOT NULL;
  IF EXISTS (SELECT 1 FROM appointments WHERE patient_id = p) THEN kept := kept || 'visit_times_and_payments'::text; END IF;
  UPDATE consents SET withdrawn_at = now() WHERE patient_id = p AND withdrawn_at IS NULL; GET DIAGNOSTICS n = ROW_COUNT; c := c || jsonb_build_object('consents_withdrawn', n);
  -- the profile: every detail goes; the sealed name stays only while a clinic must keep a record, to tie it to the person
  UPDATE patients SET notes_enc = NULL, abha_number_enc = NULL, sex = NULL, relationship = NULL, status = 'deleted', dob = NULL, age_years = NULL,
         display_name_enc = CASE WHEN held > 0 THEN display_name_enc ELSE '\x'::bytea END
   WHERE id = p;
  UPDATE deletion_requests SET status = CASE WHEN held > 0 THEN 'partially_retained' ELSE 'done' END,
         retained_reason = array_to_string(kept, ','), execute_after = until WHERE id = rid;
  PERFORM set_config('app.erasing', '', true);
  IF p_log THEN PERFORM rights_tombstone('person', p, NULL, '{}', p_by); END IF;
  PERFORM adm_audit(platform_tenant(), 'patient.erase', 'patient', p::text, jsonb_build_object('deleted', c, 'kept', to_jsonb(kept), 'kept_records', held, 'request', rid), p);
  RETURN jsonb_build_object('patient_id', p, 'request_id', rid, 'status', CASE WHEN held > 0 THEN 'partially_retained' ELSE 'done' END,
                            'deleted', c, 'kept', to_jsonb(kept), 'kept_until', until);
END $$;

-- The sign-in account itself. Everything of every person first, then the sign-in.
CREATE OR REPLACE FUNCTION rights_close_core(p_user UUID, p_log BOOLEAN DEFAULT true) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE x RECORD; people JSONB := '[]'::jsonb; c JSONB := '{}'::jsonb; n INT; mail TEXT;
BEGIN
  FOR x IN SELECT id FROM patients WHERE p_user IN (owner_user_id, guardian_user_id) AND status = 'active' ORDER BY created_at LOOP
    people := people || jsonb_build_array(rights_erase_core(x.id, p_user, false));
  END LOOP;
  DELETE FROM ai_runs WHERE user_id = p_user AND purpose = 'ask' AND encounter_id IS NULL; GET DIAGNOSTICS n = ROW_COUNT; c := c || jsonb_build_object('chats', n);
  -- shares other people gave to this account end, and invitations it sent stop working
  DELETE FROM family_links WHERE member_user_id = p_user; GET DIAGNOSTICS n = ROW_COUNT; c := c || jsonb_build_object('shares_to_me', n);
  UPDATE member_invitations SET status = 'revoked', revoked_at = now() WHERE invited_by = p_user AND status = 'invited'; GET DIAGNOSTICS n = ROW_COUNT; c := c || jsonb_build_object('invitations', n);
  UPDATE access_grants SET status = 'revoked', revoked_at = now() WHERE grantee_user_id = p_user AND status IN ('pending','active');
  UPDATE memberships SET status = 'deleted' WHERE user_id = p_user AND status <> 'deleted';
  -- the sign-in: every session ends, refresh tokens, the authenticator secret and pending codes are removed
  SELECT email INTO mail FROM users WHERE id = p_user;
  UPDATE mb_auth.sessions SET revoked_at = coalesce(revoked_at, now()) WHERE user_id = p_user; GET DIAGNOSTICS n = ROW_COUNT; c := c || jsonb_build_object('sessions', n);
  DELETE FROM mb_auth.refresh_tokens WHERE session_id IN (SELECT id FROM mb_auth.sessions WHERE user_id = p_user);
  DELETE FROM mb_auth.totp_factors WHERE user_id = p_user;
  IF mail IS NOT NULL THEN DELETE FROM mb_auth.otp_challenges WHERE email = mail; END IF;
  UPDATE user_devices SET revoked_at = coalesce(revoked_at, now()) WHERE user_id = p_user;
  UPDATE users SET status = 'deleted', email = p_user::text || '@closed.invalid', phone_e164 = NULL, display_name = 'Closed account', mfa_enrolled = false, updated_at = now()
   WHERE id = p_user;
  IF p_log THEN PERFORM rights_tombstone('account', NULL, p_user, '{}', p_user); END IF;
  PERFORM adm_audit(platform_tenant(), 'account.close', 'user', p_user::text, jsonb_build_object('people', jsonb_array_length(people), 'removed', c), NULL);
  RETURN jsonb_build_object('people', people, 'removed', c, 'closed', true);
END $$;

-- ---------------- what the API (mb_app) may call; each checks who the caller is first ----------------
CREATE OR REPLACE FUNCTION pt_erase_items(p_patient UUID, p_kinds TEXT[], p_confirm TEXT) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  IF pt_need(p_patient) <> 'owner' THEN RAISE EXCEPTION 'forbidden: only the person, or the one who looks after their profile, can delete their records'; END IF;
  IF cardinality(p_kinds) IS NULL OR cardinality(p_kinds) = 0 OR NOT p_kinds <@ ARRAY['reports','medicines','readings','chats'] THEN
    RAISE EXCEPTION 'refused: please tick what to delete';
  END IF;
  PERFORM rights_gate(p_confirm);
  RETURN rights_items_core(p_patient, ctx_user(), p_kinds);
END $$;

CREATE OR REPLACE FUNCTION pt_erase_person(p_patient UUID, p_confirm TEXT) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  IF pt_need(p_patient) <> 'owner' THEN RAISE EXCEPTION 'forbidden: only the person, or the one who looks after their profile, can delete it'; END IF;
  PERFORM rights_gate(p_confirm);
  RETURN rights_erase_core(p_patient, ctx_user());
END $$;

CREATE OR REPLACE FUNCTION pt_erase_all(p_confirm TEXT) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE x RECORD; out JSONB := '[]'::jsonb; n INT;
BEGIN
  IF ctx_user() IS NULL THEN RAISE EXCEPTION 'forbidden: please sign in'; END IF;
  IF NOT EXISTS (SELECT 1 FROM patients WHERE ctx_user() IN (owner_user_id, guardian_user_id) AND status = 'active') THEN
    RAISE EXCEPTION 'refused: there is nothing of yours to delete';
  END IF;
  PERFORM rights_gate(p_confirm);
  FOR x IN SELECT id FROM patients WHERE ctx_user() IN (owner_user_id, guardian_user_id) AND status = 'active' ORDER BY created_at LOOP
    out := out || jsonb_build_array(rights_erase_core(x.id, ctx_user()));
  END LOOP;
  DELETE FROM ai_runs WHERE user_id = ctx_user() AND purpose = 'ask' AND encounter_id IS NULL; GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM adm_audit(platform_tenant(), 'patient.erase_all', 'user', ctx_user()::text, jsonb_build_object('people', jsonb_array_length(out), 'chats', n), NULL);
  RETURN out;
END $$;

CREATE OR REPLACE FUNCTION pt_close_account(p_confirm TEXT) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  IF ctx_user() IS NULL THEN RAISE EXCEPTION 'forbidden: please sign in'; END IF;
  IF NOT EXISTS (SELECT 1 FROM memberships WHERE user_id = ctx_user() AND status = 'active' AND tenant_id = platform_tenant() AND role_code IN ('patient','family_member'))
     OR EXISTS (SELECT 1 FROM memberships WHERE user_id = ctx_user() AND status = 'active' AND role_code NOT IN ('patient','family_member')) THEN
    RAISE EXCEPTION 'forbidden: staff accounts are closed by their organisation, not here';
  END IF;
  PERFORM rights_gate(p_confirm);
  RETURN rights_close_core(ctx_user());
END $$;

-- What a delete keeps here, shown before the person decides: only records a clinic marked as required
-- to keep, with the clinic's period. Nothing is kept for a person with no such record.
CREATE OR REPLACE FUNCTION pt_retention_view() RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT jsonb_build_object('marked', (SELECT count(*) FROM record_keep_marks m JOIN clinic_record_retention r ON r.tenant_id = m.tenant_id JOIN patients p ON p.id = m.patient_id
                                         WHERE p.status = 'active' AND ctx_user() IN (p.owner_user_id, p.guardian_user_id)),
                            'max_days', (SELECT max(r.keep_days) FROM record_keep_marks m JOIN clinic_record_retention r ON r.tenant_id = m.tenant_id JOIN patients p ON p.id = m.patient_id
                                         WHERE p.status = 'active' AND ctx_user() IN (p.owner_user_id, p.guardian_user_id))) $$;

-- ---------------- the clinic side ----------------
-- A clinic's keeping period for marked records (days; NULL removes it, and then nothing of theirs is kept).
CREATE OR REPLACE FUNCTION cl_retention_set(p_days INT) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  IF NOT has_role('tenant_admin') OR ctx_tenant() = platform_tenant() THEN RAISE EXCEPTION 'forbidden: only a clinic admin sets this'; END IF;
  IF NOT ctx_step_up() THEN RAISE EXCEPTION 'step_up_required: please enter your authenticator code again'; END IF;
  IF p_days IS NULL THEN DELETE FROM clinic_record_retention WHERE tenant_id = ctx_tenant();
  ELSIF p_days NOT BETWEEN 1 AND 36500 THEN RAISE EXCEPTION 'refused: the keeping period is between 1 and 36500 days';
  ELSE INSERT INTO clinic_record_retention (tenant_id, keep_days, updated_by) VALUES (ctx_tenant(), p_days, ctx_user())
       ON CONFLICT (tenant_id) DO UPDATE SET keep_days = EXCLUDED.keep_days, updated_by = EXCLUDED.updated_by, updated_at = now();
  END IF;
  PERFORM adm_audit(ctx_tenant(), 'retention.set', 'tenant', ctx_tenant()::text, jsonb_build_object('keep_days', p_days), NULL);
  RETURN jsonb_build_object('keep_days', p_days);
END $$;

-- A doctor or clinic admin marks one of their clinic's signed notes or prescriptions as required to keep.
CREATE OR REPLACE FUNCTION cl_record_keep(p_kind TEXT, p_id UUID) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE pat UUID;
BEGIN
  IF ctx_tenant() = platform_tenant() OR NOT (has_role('doctor') OR has_role('tenant_admin')) THEN RAISE EXCEPTION 'forbidden: only the clinic can mark its records'; END IF;
  IF p_kind = 'note' THEN SELECT patient_id INTO pat FROM clinical_notes WHERE id = p_id AND tenant_id = ctx_tenant() AND status IN ('signed','amended');
  ELSIF p_kind = 'prescription' THEN SELECT patient_id INTO pat FROM prescriptions WHERE id = p_id AND tenant_id = ctx_tenant() AND status IN ('signed','issued','revoked');
  ELSE RAISE EXCEPTION 'refused: only a visit note or a prescription can be marked'; END IF;
  IF pat IS NULL THEN RAISE EXCEPTION 'not_found: no signed record of this clinic'; END IF;
  INSERT INTO record_keep_marks (tenant_id, patient_id, record_kind, record_id, marked_by) VALUES (ctx_tenant(), pat, p_kind, p_id, ctx_user())
    ON CONFLICT (record_kind, record_id) DO NOTHING;
  PERFORM adm_audit(ctx_tenant(), 'record.keep_mark', p_kind, p_id::text, '{}'::jsonb, pat);
  RETURN jsonb_build_object('kind', p_kind, 'id', p_id, 'marked', true);
END $$;

-- ---------------- jobs (mb_definer only) ----------------
-- When a keeping period ends: the kept record goes, and with the last one the name.
CREATE OR REPLACE FUNCTION rights_retention_sweep() RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE x RECORD; n INT := 0; enc UUID[];
BEGIN
  FOR x IN SELECT m.* FROM record_keep_marks m JOIN patients p ON p.id = m.patient_id WHERE p.status = 'deleted' AND m.keep_until IS NOT NULL AND m.keep_until < current_date LOOP
    PERFORM set_config('app.erasing', x.patient_id::text, true);
    IF x.record_kind = 'note' THEN
      SELECT array_agg(encounter_id) INTO enc FROM clinical_notes WHERE id = x.record_id;
      DELETE FROM clinical_notes WHERE id = x.record_id OR supersedes_id = x.record_id;
    ELSE
      SELECT array_agg(encounter_id) INTO enc FROM prescriptions WHERE id = x.record_id;
      DELETE FROM prescription_items WHERE prescription_id = x.record_id;
      UPDATE documents SET wrapped_dek = '\x00'::bytea, deleted_at = coalesce(deleted_at, now()) WHERE id IN (SELECT pdf_document_id FROM prescriptions WHERE id = x.record_id) AND NOT legal_hold;
      DELETE FROM prescriptions WHERE id = x.record_id;
    END IF;
    DELETE FROM record_keep_marks WHERE id = x.id;
    -- a visit with nothing left in it goes too
    DELETE FROM ai_runs WHERE encounter_id = ANY (coalesce(enc, '{}')) AND id NOT IN (SELECT ai_run_id FROM clinical_notes WHERE ai_run_id IS NOT NULL UNION SELECT ai_run_id FROM prescriptions WHERE ai_run_id IS NOT NULL)
       AND NOT EXISTS (SELECT 1 FROM clinical_notes WHERE encounter_id = ANY (enc)) AND NOT EXISTS (SELECT 1 FROM prescriptions WHERE encounter_id = ANY (enc));
    DELETE FROM encounters e WHERE e.id = ANY (coalesce(enc, '{}')) AND NOT EXISTS (SELECT 1 FROM clinical_notes WHERE encounter_id = e.id) AND NOT EXISTS (SELECT 1 FROM prescriptions WHERE encounter_id = e.id);
    IF NOT EXISTS (SELECT 1 FROM record_keep_marks WHERE patient_id = x.patient_id) THEN
      UPDATE patients SET display_name_enc = '\x'::bytea WHERE id = x.patient_id;
      UPDATE deletion_requests SET status = 'done', retained_reason = 'audit' WHERE patient_id = x.patient_id AND status = 'partially_retained';
    END IF;
    PERFORM set_config('app.erasing', '', true);
    PERFORM adm_audit(platform_tenant(), 'retention.erase', x.record_kind, x.record_id::text, jsonb_build_object('keep_until', x.keep_until), x.patient_id);
    n := n + 1;
  END LOOP;
  RETURN jsonb_build_object('erased', n);
END $$;

-- After a restore from a backup: every delete since that backup is done again, from the tombstone list
-- kept with the backups ([{scope, patient_id, user_id, kinds, requested_by}, ...]). Rows that are not in
-- the restored database, or already gone, are skipped. The tombstones themselves come back too.
CREATE OR REPLACE FUNCTION rights_replay_tombstones(p JSONB) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE t JSONB; done INT := 0; skipped INT := 0; pid UUID; uid UUID; who UUID;
BEGIN
  FOR t IN SELECT * FROM jsonb_array_elements(coalesce(p, '[]')) LOOP
    pid := nullif(t->>'patient_id', '')::uuid; uid := nullif(t->>'user_id', '')::uuid; who := (t->>'requested_by')::uuid;
    IF NOT EXISTS (SELECT 1 FROM users WHERE id = who)
       OR EXISTS (SELECT 1 FROM deletion_tombstones d WHERE d.scope = t->>'scope' AND d.patient_id IS NOT DISTINCT FROM pid AND d.user_id IS NOT DISTINCT FROM uid
                    AND d.created_at = (t->>'created_at')::timestamptz) THEN  -- already done in this database
      skipped := skipped + 1; CONTINUE;
    END IF;
    IF t->>'scope' = 'person' AND EXISTS (SELECT 1 FROM patients WHERE id = pid AND status <> 'deleted') THEN
      PERFORM rights_erase_core(pid, who, false); done := done + 1;
    ELSIF t->>'scope' = 'items' AND EXISTS (SELECT 1 FROM patients WHERE id = pid AND status <> 'deleted') THEN
      PERFORM rights_items_core(pid, who, ARRAY(SELECT jsonb_array_elements_text(t->'kinds')), false); done := done + 1;
    ELSIF t->>'scope' = 'account' AND EXISTS (SELECT 1 FROM users WHERE id = uid AND status <> 'deleted') THEN
      PERFORM rights_close_core(uid, false); done := done + 1;
    ELSE skipped := skipped + 1; CONTINUE;
    END IF;
    INSERT INTO deletion_tombstones (tenant_id, scope, patient_id, user_id, kinds, requested_by, created_at)
      VALUES (platform_tenant(), t->>'scope', pid, uid, ARRAY(SELECT jsonb_array_elements_text(coalesce(t->'kinds', '[]'))), who, coalesce((t->>'created_at')::timestamptz, now()));
  END LOOP;
  PERFORM adm_audit(platform_tenant(), 'tombstones.replay', 'deletion', NULL, jsonb_build_object('replayed', done, 'skipped', skipped), NULL);
  RETURN jsonb_build_object('replayed', done, 'skipped', skipped);
END $$;

-- Confirmed import into one person. p: {format: fhir | v1_backup, reports: [{legacy_id, report_date,
-- lab_name, values: [...]}], medicines: [{legacy_id, name, strength, instructions, times, start_on,
-- end_on, notes}]}. The person ticked what to add; every value is checked as if typed.
CREATE OR REPLACE FUNCTION pt_import(p_patient UUID, p JSONB) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE r TEXT; rep JSONB; m JSONB; v JSONB; rid UUID; d DATE; nr INT := 0; nv INT := 0; nm INT := 0; skip INT := 0; num NUMERIC; txt TEXT; lo NUMERIC; hi NUMERIC; unread BOOLEAN; lid TEXT; mid UUID;
BEGIN
  r := pt_need(p_patient);
  IF coalesce(p->>'format', '') NOT IN ('fhir','v1_backup') THEN RAISE EXCEPTION 'refused: this is not a MedBridge or FHIR backup file'; END IF;
  IF jsonb_array_length(coalesce(p->'reports', '[]')) > 200 OR jsonb_array_length(coalesce(p->'medicines', '[]')) > 200 THEN RAISE EXCEPTION 'refused: a backup can add at most 200 reports and 200 medicines at a time'; END IF;
  IF jsonb_array_length(coalesce(p->'reports', '[]')) > 0 THEN PERFORM pt_need(p_patient, 'add_report'); END IF;
  IF jsonb_array_length(coalesce(p->'medicines', '[]')) > 0 THEN PERFORM pt_need(p_patient, 'add_medicine'); END IF;
  FOR rep IN SELECT * FROM jsonb_array_elements(coalesce(p->'reports', '[]')) LOOP
    lid := nullif(left(rep->>'legacy_id', 80), '');
    IF lid IS NOT NULL AND EXISTS (SELECT 1 FROM reports WHERE patient_id = p_patient AND legacy_device_id = lid) THEN skip := skip + 1; CONTINUE; END IF;
    BEGIN d := (rep->>'report_date')::date; EXCEPTION WHEN others THEN RAISE EXCEPTION 'refused: a report in the file has no real date'; END;
    IF d IS NULL OR d > current_date OR d < DATE '1900-01-01' THEN RAISE EXCEPTION 'refused: a report date in the file is in the future or missing'; END IF;
    IF jsonb_typeof(rep->'values') IS DISTINCT FROM 'array' OR jsonb_array_length(rep->'values') NOT BETWEEN 1 AND 60 THEN RAISE EXCEPTION 'refused: each report needs between 1 and 60 values'; END IF;
    INSERT INTO reports (tenant_id, patient_id, report_date, lab_name, source, confirmed_by, confirmed_at, legacy_device_id)
      VALUES (platform_tenant(), p_patient, d, nullif(left(trim(coalesce(rep->>'lab_name', '')), 120), ''), 'imported', ctx_user(), now(), lid) RETURNING id INTO rid;
    nr := nr + 1;
    FOR v IN SELECT * FROM jsonb_array_elements(rep->'values') LOOP
      IF length(trim(coalesce(v->>'name', ''))) NOT BETWEEN 1 AND 80 THEN RAISE EXCEPTION 'refused: every value needs a test name'; END IF;
      unread := coalesce((v->>'unreadable')::boolean, false);
      txt := trim(coalesce(v->>'value_text', ''));
      IF length(txt) > 40 OR length(coalesce(v->>'unit', '')) > 20 THEN RAISE EXCEPTION 'refused: a value or unit in the file is too long'; END IF;
      num := NULL;
      IF NOT unread THEN
        IF txt ~ '^[<>]?\s*-?[0-9]+(\.[0-9]+)?$' THEN num := regexp_replace(txt, '[<>\s]', '', 'g')::numeric;
        ELSIF txt = '' THEN unread := true; END IF;  -- never guessed: an empty value is kept as unreadable
      ELSE txt := ''; END IF;
      BEGIN lo := nullif(v->>'ref_low', '')::numeric; hi := nullif(v->>'ref_high', '')::numeric;
      EXCEPTION WHEN others THEN RAISE EXCEPTION 'refused: a range in the file is not a number'; END;
      IF lo IS NOT NULL AND hi IS NOT NULL AND lo > hi THEN lo := NULL; hi := NULL; END IF;
      INSERT INTO report_values (tenant_id, report_id, patient_id, name, value, value_text, comparator, unit, ref_low, ref_high, unreadable, flag, provenance)
        VALUES (platform_tenant(), rid, p_patient, trim(v->>'name'), num, CASE WHEN unread THEN '' ELSE txt END, CASE WHEN txt ~ '^<' THEN '<' WHEN txt ~ '^>' THEN '>' END,
                coalesce(v->>'unit', ''), lo, hi, unread, CASE WHEN unread THEN 'unknown' ELSE pt_flag(num, lo, hi) END, 'imported');
      nv := nv + 1;
    END LOOP;
  END LOOP;
  FOR m IN SELECT * FROM jsonb_array_elements(coalesce(p->'medicines', '[]')) LOOP
    lid := nullif(left(m->>'legacy_id', 80), '');
    IF lid IS NOT NULL AND EXISTS (SELECT 1 FROM patient_medications WHERE patient_id = p_patient AND legacy_device_id = lid) THEN skip := skip + 1; CONTINUE; END IF;
    mid := (pt_medicine_save(p_patient, NULL, (m - 'legacy_id') || jsonb_build_object('origin', 'imported'))->>'id')::uuid;
    UPDATE patient_medications SET legacy_device_id = lid WHERE id = mid;
    nm := nm + 1;
  END LOOP;
  PERFORM adm_audit(platform_tenant(), 'record.import', 'patient', p_patient::text, jsonb_build_object('format', p->>'format', 'reports', nr, 'values', nv, 'medicines', nm, 'skipped', skip, 'by', r), p_patient);
  RETURN jsonb_build_object('reports', nr, 'values', nv, 'medicines', nm, 'skipped', skip);
END $$;

DO $$ DECLARE f RECORD; BEGIN
  FOR f IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'mb' AND p.proname IN ('rights_gate','pt_erase_items','pt_erase_person','pt_erase_all','pt_close_account','pt_retention_view','pt_import','cl_retention_set','cl_record_keep') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO mb_app, mb_definer', f.sig);
  END LOOP;
  -- The erasure cores, the retention sweep and the tombstone replay are never callable by the API role:
  -- only through the pt_ functions above (which check who the caller is first), a job, or a restore.
  FOR f IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'mb' AND p.proname IN ('rights_held','rights_tombstone','rights_items_core','rights_erase_core','rights_close_core','rights_retention_sweep','rights_replay_tombstones') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO mb_definer', f.sig);
  END LOOP;
END $$;

SELECT mb_meta.apply_definer_exemptions();
