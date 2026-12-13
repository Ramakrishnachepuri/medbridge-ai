-- Automated copy of /design/rls-smoke.sql (ids moved so it runs on top of db/seed). Run by tests_saas.
-- Smoke test for schema.sql: RLS isolation per role and the mandatory approval state machine.
-- Synthetic data only. Run as a superuser on an empty database after schema.sql:
--   psql -v ON_ERROR_STOP=1 -f schema.sql -f rls-smoke.sql
-- Every check raises an exception on failure; the last line prints ALL CHECKS PASSED.
SET search_path = mb, public;

-- ---------- seed as superuser (bypasses RLS) ----------
INSERT INTO tenants (id, kind, name, slug) VALUES
  ('0a000000-0000-0000-0000-0000000000a1','clinic','Synthetic Clinic A','smoke-clinic-a'),
 ('0b000000-0000-0000-0000-0000000000b1','clinic','Synthetic Clinic B','smoke-clinic-b');
INSERT INTO users (id, idp_subject, email, display_name, is_synthetic) VALUES
 ('1f000000-0000-0000-0000-000000000001','idp-smoke-p','smoke-p@example.test','Patient P',true),
 ('1f000000-0000-0000-0000-000000000002','idp-smoke-f','smoke-f@example.test','Family F',true),
 ('1f000000-0000-0000-0000-000000000003','idp-smoke-da','smoke-da@example.test','Doctor A',true),
 ('1f000000-0000-0000-0000-000000000004','idp-smoke-db','smoke-db@example.test','Doctor B',true),
 ('1f000000-0000-0000-0000-000000000005','idp-smoke-ad','smoke-ad@example.test','Admin',true),
 ('1f000000-0000-0000-0000-000000000006','idp-smoke-s','smoke-s@example.test','Stranger',true),
 ('1f000000-0000-0000-0000-000000000007','idp-smoke-ta','smoke-ta@example.test','Clinic A admin',true),
 ('1f000000-0000-0000-0000-000000000008','idp-smoke-ad2','smoke-ad2@example.test','Admin 2',true);
INSERT INTO memberships (tenant_id, user_id, role_code) VALUES
 ('00000000-0000-0000-0000-000000000001','1f000000-0000-0000-0000-000000000001','patient'),
 ('00000000-0000-0000-0000-000000000001','1f000000-0000-0000-0000-000000000002','family_member'),
 ('0a000000-0000-0000-0000-0000000000a1','1f000000-0000-0000-0000-000000000003','doctor'),
 ('0b000000-0000-0000-0000-0000000000b1','1f000000-0000-0000-0000-000000000004','doctor'),
 ('00000000-0000-0000-0000-000000000001','1f000000-0000-0000-0000-000000000005','platform_admin'),
 ('00000000-0000-0000-0000-000000000001','1f000000-0000-0000-0000-000000000008','platform_admin'),
 ('0a000000-0000-0000-0000-0000000000a1','1f000000-0000-0000-0000-000000000007','tenant_admin');
INSERT INTO patients (id, tenant_id, owner_user_id, display_name_enc, dob, is_synthetic) VALUES
 ('2f000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000001','1f000000-0000-0000-0000-000000000001','\x01','1950-01-01',true);
INSERT INTO consents (id, tenant_id, patient_id, given_by_user_id, purpose, scopes, notice_version, language, method) VALUES
 ('3f000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000001','2f000000-0000-0000-0000-000000000001','1f000000-0000-0000-0000-000000000001','family_sharing','{view_reports}','v1','te','checkbox'),
 ('3f000000-0000-0000-0000-000000000002','0a000000-0000-0000-0000-0000000000a1','2f000000-0000-0000-0000-000000000001','1f000000-0000-0000-0000-000000000001','telemedicine_consult','{}','v1','te','checkbox');
INSERT INTO family_links (tenant_id, patient_id, member_user_id, relationship, scopes, status, consent_id) VALUES
 ('00000000-0000-0000-0000-000000000001','2f000000-0000-0000-0000-000000000001','1f000000-0000-0000-0000-000000000002','daughter','{view_reports}','active','3f000000-0000-0000-0000-000000000001');
INSERT INTO doctors (id, tenant_id, user_id, display_name, council, registration_number, status, verified_at, is_synthetic) VALUES
 ('4f000000-0000-0000-0000-000000000001','0a000000-0000-0000-0000-0000000000a1','1f000000-0000-0000-0000-000000000003','Dr A (synthetic)','SYNTH','A-1','verified',now(),true),
 ('4f000000-0000-0000-0000-000000000002','0b000000-0000-0000-0000-0000000000b1','1f000000-0000-0000-0000-000000000004','Dr B (synthetic)','SYNTH','B-1','verified',now(),true);
INSERT INTO access_grants (tenant_id, patient_id, grantee_user_id, grantee_role, source, consent_id, scopes, valid_from, valid_until, status) VALUES
 ('0a000000-0000-0000-0000-0000000000a1','2f000000-0000-0000-0000-000000000001','1f000000-0000-0000-0000-000000000003','doctor','ongoing_care','3f000000-0000-0000-0000-000000000002','{demographics,reports,medicines,notes,prescriptions,appointments}', now() - interval '1 hour', now() + interval '3 days','active');
INSERT INTO reports (id, tenant_id, patient_id, report_date, source, confirmed_by, confirmed_at) VALUES
 ('5f000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000001','2f000000-0000-0000-0000-000000000001','2026-11-01','manual','1f000000-0000-0000-0000-000000000001',now());
INSERT INTO encounters (id, tenant_id, patient_id, doctor_id, mode_used, consent_basis) VALUES
 ('60000000-0000-0000-0000-000000000001','0a000000-0000-0000-0000-0000000000a1','2f000000-0000-0000-0000-000000000001','4f000000-0000-0000-0000-000000000001','video','implied');
INSERT INTO medicine_catalog (id, generic_name, tm_list) VALUES
 ('70000000-0000-0000-0000-000000000001','paracetamol (synthetic row)','O');
INSERT INTO medicine_catalog (id, generic_name, tm_list, schedule_x) VALUES
 ('70000000-0000-0000-0000-000000000002','schedule x example (synthetic row)','prohibited', true);

CREATE OR REPLACE FUNCTION pg_temp.as_user(u TEXT, t TEXT, aal TEXT DEFAULT 'aal1') RETURNS void LANGUAGE sql AS $$
  SELECT set_config('app.user_id', u, false), set_config('app.tenant_id', t, false), set_config('app.aal', aal, false) $$;

-- ---------- AI worker creates drafts ----------
SET ROLE mb_ai;
INSERT INTO ai_runs (id, tenant_id, encounter_id, patient_id, purpose, lane, provider, model, consent_id, outcome) VALUES
 ('80000000-0000-0000-0000-000000000001','0a000000-0000-0000-0000-0000000000a1','60000000-0000-0000-0000-000000000001','2f000000-0000-0000-0000-000000000001','scribe_note','personal','mock','mock-1','3f000000-0000-0000-0000-000000000002','ok');
INSERT INTO clinical_notes (id, tenant_id, encounter_id, patient_id, author_doctor_id, status, provenance, ai_run_id, body_enc) VALUES
 ('90000000-0000-0000-0000-000000000001','0a000000-0000-0000-0000-0000000000a1','60000000-0000-0000-0000-000000000001','2f000000-0000-0000-0000-000000000001','4f000000-0000-0000-0000-000000000001','ai_draft','ai','80000000-0000-0000-0000-000000000001','\xaa');
INSERT INTO prescriptions (id, tenant_id, encounter_id, patient_id, doctor_id, status, provenance, ai_run_id) VALUES
 ('91000000-0000-0000-0000-000000000001','0a000000-0000-0000-0000-0000000000a1','60000000-0000-0000-0000-000000000001','2f000000-0000-0000-0000-000000000001','4f000000-0000-0000-0000-000000000001','ai_draft','ai','80000000-0000-0000-0000-000000000001');
INSERT INTO prescription_items (tenant_id, prescription_id, medicine_id, name_as_written, dose_text, frequency_text, tm_list_at_issue, provenance, ai_run_id) VALUES
 ('0a000000-0000-0000-0000-0000000000a1','91000000-0000-0000-0000-000000000001','70000000-0000-0000-0000-000000000001','Paracetamol','500 mg','twice a day','O','ai','80000000-0000-0000-0000-000000000001');
DO $$ BEGIN
  BEGIN UPDATE mb.clinical_notes SET status = 'draft' WHERE id = '90000000-0000-0000-0000-000000000001';
    IF FOUND THEN RAISE EXCEPTION 'FAIL: AI worker changed note status'; END IF;
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    INSERT INTO mb.prescription_items (tenant_id, prescription_id, medicine_id, name_as_written, dose_text, frequency_text, tm_list_at_issue, provenance, ai_run_id)
    VALUES ('0a000000-0000-0000-0000-0000000000a1','91000000-0000-0000-0000-000000000001','70000000-0000-0000-0000-000000000002','X','1','1','not_listed','ai','80000000-0000-0000-0000-000000000001');
    RAISE EXCEPTION 'FAIL: prohibited medicine accepted';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF; END;
END $$;
RESET ROLE;

SET ROLE mb_app;
-- ---------- isolation checks ----------
SELECT pg_temp.as_user('1f000000-0000-0000-0000-000000000006','00000000-0000-0000-0000-000000000001');
DO $$ BEGIN IF (SELECT count(*) FROM mb.patients) <> 0 OR (SELECT count(*) FROM mb.reports) <> 0 THEN RAISE EXCEPTION 'FAIL: stranger sees patient data'; END IF; END $$;

SELECT pg_temp.as_user('1f000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000001');
DO $$ BEGIN
  IF (SELECT count(*) FROM mb.reports) <> 1 THEN RAISE EXCEPTION 'FAIL: family with view_reports cannot see report'; END IF;
  IF (SELECT count(*) FROM mb.patients) <> 0 THEN RAISE EXCEPTION 'FAIL: family without view_summary sees demographics'; END IF;
  IF (SELECT count(*) FROM mb.clinical_notes) <> 0 THEN RAISE EXCEPTION 'FAIL: family sees draft note'; END IF;
END $$;

SELECT pg_temp.as_user('1f000000-0000-0000-0000-000000000004','0b000000-0000-0000-0000-0000000000b1');
DO $$ BEGIN IF (SELECT count(*) FROM mb.reports) + (SELECT count(*) FROM mb.clinical_notes) + (SELECT count(*) FROM mb.encounters) <> 0 THEN RAISE EXCEPTION 'FAIL: doctor in tenant B sees tenant A patient'; END IF; END $$;

-- doctor A pretending to be in tenant B gets nothing (grant is tenant-scoped)
SELECT pg_temp.as_user('1f000000-0000-0000-0000-000000000003','0b000000-0000-0000-0000-0000000000b1');
DO $$ BEGIN IF (SELECT count(*) FROM mb.reports) <> 0 THEN RAISE EXCEPTION 'FAIL: grant leaked across tenants'; END IF; END $$;

SELECT pg_temp.as_user('1f000000-0000-0000-0000-000000000005','00000000-0000-0000-0000-000000000001','aal2');
DO $$ BEGIN IF (SELECT count(*) FROM mb.reports) + (SELECT count(*) FROM mb.clinical_notes) <> 0 THEN RAISE EXCEPTION 'FAIL: platform admin has clinical read without break-glass'; END IF; END $$;

SELECT pg_temp.as_user('1f000000-0000-0000-0000-000000000007','0a000000-0000-0000-0000-0000000000a1','aal2');
DO $$ BEGIN IF (SELECT count(*) FROM mb.reports) + (SELECT count(*) FROM mb.clinical_notes) <> 0 THEN RAISE EXCEPTION 'FAIL: clinic admin has clinical read'; END IF; END $$;

-- ---------- doctor A: state machine ----------
SELECT pg_temp.as_user('1f000000-0000-0000-0000-000000000003','0a000000-0000-0000-0000-0000000000a1','aal1');
DO $$ BEGIN
  IF (SELECT count(*) FROM mb.reports) <> 1 THEN RAISE EXCEPTION 'FAIL: treating doctor cannot read report in grant'; END IF;
  IF (SELECT count(*) FROM mb.clinical_notes WHERE status = 'ai_draft') <> 1 THEN RAISE EXCEPTION 'FAIL: doctor cannot see AI draft'; END IF;
  -- skip straight to signed: refused
  BEGIN UPDATE mb.clinical_notes SET status = 'signed', approved_by_user_id = '1f000000-0000-0000-0000-000000000003', approved_at = now(),
      signed_by_user_id = '1f000000-0000-0000-0000-000000000003', signed_at = now(), signature_method = 'demo_hash', signature_ref = 'x'
      WHERE id = '90000000-0000-0000-0000-000000000001';
    RAISE EXCEPTION 'FAIL: ai_draft jumped to signed';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF; END;
  UPDATE mb.clinical_notes SET status = 'draft', body_enc = '\xab' WHERE id = '90000000-0000-0000-0000-000000000001';
  IF (SELECT provenance FROM mb.clinical_notes WHERE id = '90000000-0000-0000-0000-000000000001') <> 'ai_edited' THEN RAISE EXCEPTION 'FAIL: provenance not ai_edited after doctor edit'; END IF;
  -- approve without MFA: refused
  BEGIN UPDATE mb.clinical_notes SET status = 'approved', approved_by_user_id = '1f000000-0000-0000-0000-000000000003', approved_at = now()
      WHERE id = '90000000-0000-0000-0000-000000000001';
    RAISE EXCEPTION 'FAIL: approved without aal2';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF; END;
  -- approve with null approver: check constraint
  BEGIN UPDATE mb.clinical_notes SET status = 'approved' WHERE id = '90000000-0000-0000-0000-000000000001';
    RAISE EXCEPTION 'FAIL: approved without approver';
  EXCEPTION WHEN check_violation OR raise_exception THEN IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF; END;
END $$;

SELECT pg_temp.as_user('1f000000-0000-0000-0000-000000000003','0a000000-0000-0000-0000-0000000000a1','aal2');
SELECT set_config('app.step_up', 'on', false);  -- M2: approval needs a fresh step-up, checked in the DB too
DO $$ BEGIN
  UPDATE mb.clinical_notes SET status = 'approved', approved_by_user_id = '1f000000-0000-0000-0000-000000000003', approved_at = now()
    WHERE id = '90000000-0000-0000-0000-000000000001';
  UPDATE mb.clinical_notes SET status = 'signed', signed_by_user_id = '1f000000-0000-0000-0000-000000000003', signed_at = now(), signature_method = 'demo_hash', signature_ref = 'sha256:synthetic'
    WHERE id = '90000000-0000-0000-0000-000000000001';
  BEGIN UPDATE mb.clinical_notes SET body_enc = '\xff' WHERE id = '90000000-0000-0000-0000-000000000001';
    RAISE EXCEPTION 'FAIL: signed note edited';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF; END;

  -- prescription: approve blocked until items reviewed and diagnosis present
  UPDATE mb.prescriptions SET status = 'draft', diagnosis_enc = '\x01' WHERE id = '91000000-0000-0000-0000-000000000001';
  BEGIN UPDATE mb.prescriptions SET status = 'approved', approved_by_user_id = '1f000000-0000-0000-0000-000000000003', approved_at = now(), rule_check_passed = true
      WHERE id = '91000000-0000-0000-0000-000000000001';
    RAISE EXCEPTION 'FAIL: rx approved with unreviewed AI item';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF; END;
  UPDATE mb.prescription_items SET doctor_reviewed = true WHERE prescription_id = '91000000-0000-0000-0000-000000000001';
  UPDATE mb.prescriptions SET status = 'approved', approved_by_user_id = '1f000000-0000-0000-0000-000000000003', approved_at = now(), rule_check_passed = true
    WHERE id = '91000000-0000-0000-0000-000000000001';
  BEGIN UPDATE mb.prescription_items SET dose_text = '1 g' WHERE prescription_id = '91000000-0000-0000-0000-000000000001';
    RAISE EXCEPTION 'FAIL: item edited after approval';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF; END;
END $$;

-- patient sees the signed note but not the approved-unsigned prescription
SELECT pg_temp.as_user('1f000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000001');
DO $$ BEGIN
  IF (SELECT count(*) FROM mb.clinical_notes) <> 1 THEN RAISE EXCEPTION 'FAIL: patient cannot see signed note'; END IF;
  IF (SELECT count(*) FROM mb.prescriptions) <> 0 THEN RAISE EXCEPTION 'FAIL: patient sees unsigned prescription'; END IF;
END $$;

-- patient revokes the grant: doctor loses access at once
UPDATE mb.access_grants SET status = 'revoked', revoked_at = now() WHERE patient_id = '2f000000-0000-0000-0000-000000000001';
SELECT pg_temp.as_user('1f000000-0000-0000-0000-000000000003','0a000000-0000-0000-0000-0000000000a1','aal2');
DO $$ BEGIN IF (SELECT count(*) FROM mb.reports) <> 0 THEN RAISE EXCEPTION 'FAIL: doctor reads after grant revoked'; END IF; END $$;

-- break-glass: request by admin 1, approval by admin 2, then admin 1 can read; same person cannot approve
SELECT pg_temp.as_user('1f000000-0000-0000-0000-000000000005','00000000-0000-0000-0000-000000000001','aal2');
INSERT INTO mb.break_glass_sessions (id, tenant_id, patient_id, requester_user_id, reason) VALUES
 ('a0000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000001','2f000000-0000-0000-0000-000000000001','1f000000-0000-0000-0000-000000000005','Synthetic test: patient safety incident review');
DO $$ BEGIN
  UPDATE mb.break_glass_sessions SET approver_user_id = '1f000000-0000-0000-0000-000000000005', approved_at = now(), expires_at = now() + interval '30 minutes'
   WHERE id = 'a0000000-0000-0000-0000-000000000001';
  IF FOUND THEN RAISE EXCEPTION 'FAIL: requester approved own break-glass'; END IF;
EXCEPTION WHEN check_violation THEN NULL; END $$;
SELECT pg_temp.as_user('1f000000-0000-0000-0000-000000000008','00000000-0000-0000-0000-000000000001','aal2');
UPDATE mb.break_glass_sessions SET approver_user_id = '1f000000-0000-0000-0000-000000000008', approved_at = now(), expires_at = now() + interval '30 minutes'
 WHERE id = 'a0000000-0000-0000-0000-000000000001';
SELECT pg_temp.as_user('1f000000-0000-0000-0000-000000000005','00000000-0000-0000-0000-000000000001','aal2');
SELECT set_config('app.break_glass','a0000000-0000-0000-0000-000000000001', false);
DO $$ BEGIN IF (SELECT count(*) FROM mb.reports) <> 1 THEN RAISE EXCEPTION 'FAIL: approved break-glass cannot read'; END IF; END $$;
SELECT set_config('app.break_glass','', false);

-- audit log append-only
INSERT INTO mb.audit_log (tenant_id, actor_user_id, action, entity_type) VALUES ('00000000-0000-0000-0000-000000000001','1f000000-0000-0000-0000-000000000005','break_glass.read','report');
DO $$ BEGIN
  BEGIN UPDATE mb.audit_log SET action = 'x'; RAISE EXCEPTION 'FAIL: audit updated';
  EXCEPTION WHEN insufficient_privilege OR raise_exception THEN IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF; END;
END $$;
RESET ROLE;
DO $$ BEGIN
  BEGIN DELETE FROM mb.audit_log; RAISE EXCEPTION 'FAIL: audit deleted by superuser';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF; END;
END $$;
-- Gemini never in personal lane
DO $$ BEGIN
  BEGIN INSERT INTO mb.ai_runs (tenant_id, purpose, lane, provider, model, consent_id, outcome)
        VALUES ('0a000000-0000-0000-0000-0000000000a1','ask_personal','personal','gemini','g','3f000000-0000-0000-0000-000000000002','ok');
    RAISE EXCEPTION 'FAIL: personal lane accepted gemini';
  EXCEPTION WHEN check_violation THEN NULL; END;
END $$;
SELECT 'ALL CHECKS PASSED' AS result;
