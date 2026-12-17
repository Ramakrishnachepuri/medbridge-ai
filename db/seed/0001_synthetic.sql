-- MedBridge AI SaaS | M1 synthetic seed. EVERY row here is synthetic (is_synthetic = true,
-- example.test addresses, names marked "(synthetic)"). No real person, doctor or patient.
-- The six real-named draft doctors of the v2 prototype are NOT clinical seed data.
-- Run as the migration owner after db/migrations/*.sql.
-- *_enc values are written as mb_seal calls (table.column, patient id, text): medbridge.saas.migrate
-- replaces each call with AES-256-GCM ciphertext (SAAS_FIELD_KEY) before the file runs, so the
-- database never receives the plain text (hardening S6). The in-browser PGlite demo has no key and
-- stores those synthetic values as UTF-8 (frontend/src/demo-env/pglite.ts).
SET search_path = mb, public;

INSERT INTO tenants (id, kind, parent_tenant_id, name, slug) VALUES
 ('00000000-0000-0000-0000-000000000001','platform',NULL,'MedBridge platform','platform'),
 ('00000000-0000-0000-0000-0000000000d1','independent_doctor',NULL,'Synthetic Solo Practice','solo-synth'),
 ('00000000-0000-0000-0000-0000000000c1','clinic',NULL,'Synthetic City Clinic','clinic-synth'),
 ('00000000-0000-0000-0000-0000000000e1','organisation',NULL,'Synthetic Health Group','org-synth'),
 ('00000000-0000-0000-0000-0000000000e2','clinic','00000000-0000-0000-0000-0000000000e1','Synthetic Group Clinic','org-clinic-synth');

INSERT INTO users (id, idp_subject, email, display_name, is_synthetic, mfa_enrolled) VALUES
 ('10000000-0000-0000-0000-000000000001','local:asha','asha.patient@example.test','Asha (synthetic patient)',true,false),
 ('10000000-0000-0000-0000-000000000002','local:ravi','ravi.patient@example.test','Ravi (synthetic patient)',true,false),
 ('10000000-0000-0000-0000-000000000003','local:meena','meena.family@example.test','Meena (synthetic family member)',true,false),
 ('10000000-0000-0000-0000-000000000004','local:drkiran','kiran.doctor@example.test','Dr Kiran (synthetic)',true,false),
 ('10000000-0000-0000-0000-000000000005','local:drfarah','farah.doctor@example.test','Dr Farah (synthetic)',true,false),
 ('10000000-0000-0000-0000-000000000006','local:clinicadmin','clinic.admin@example.test','Clinic admin (synthetic)',true,false),
 ('10000000-0000-0000-0000-000000000007','local:orgadmin','org.admin@example.test','Group admin (synthetic)',true,false),
 ('10000000-0000-0000-0000-000000000008','local:frontdesk','front.desk@example.test','Front desk (synthetic)',true,false),
 ('10000000-0000-0000-0000-000000000009','local:padmin1','platform.admin1@example.test','Platform admin 1 (synthetic)',true,false),
 ('10000000-0000-0000-0000-00000000000a','local:padmin2','platform.admin2@example.test','Platform admin 2 (synthetic)',true,false),
 ('10000000-0000-0000-0000-00000000000b','local:auditor','auditor@example.test','Auditor (synthetic)',true,false),
 ('10000000-0000-0000-0000-00000000000c','local:stranger','stranger@example.test','Stranger (synthetic)',true,false),
 ('10000000-0000-0000-0000-00000000000d','local:drgopal','gopal.doctor@example.test','Dr Gopal (synthetic)',true,false);

INSERT INTO memberships (tenant_id, user_id, role_code, scope) VALUES
 ('00000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','patient','tenant'),
 ('00000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002','patient','tenant'),
 ('00000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000003','family_member','tenant'),
 ('00000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000003','patient','tenant'),
 ('00000000-0000-0000-0000-0000000000d1','10000000-0000-0000-0000-000000000004','doctor','tenant'),
 ('00000000-0000-0000-0000-0000000000d1','10000000-0000-0000-0000-000000000004','tenant_admin','tenant'),
 ('00000000-0000-0000-0000-0000000000c1','10000000-0000-0000-0000-000000000005','doctor','tenant'),
 ('00000000-0000-0000-0000-0000000000e2','10000000-0000-0000-0000-000000000005','doctor','tenant'),
 ('00000000-0000-0000-0000-0000000000c1','10000000-0000-0000-0000-000000000006','tenant_admin','tenant'),
 ('00000000-0000-0000-0000-0000000000e1','10000000-0000-0000-0000-000000000007','tenant_admin','subtree'),
 ('00000000-0000-0000-0000-0000000000c1','10000000-0000-0000-0000-000000000008','front_desk','tenant'),
 ('00000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000009','platform_admin','tenant'),
 ('00000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-00000000000a','platform_admin','tenant'),
 ('00000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-00000000000b','auditor','tenant'),
 ('00000000-0000-0000-0000-0000000000e2','10000000-0000-0000-0000-00000000000d','doctor','tenant'),
 ('00000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-00000000000c','patient','tenant');

INSERT INTO clinics (id, tenant_id, name, city, state_code) VALUES
 ('11000000-0000-0000-0000-0000000000c1','00000000-0000-0000-0000-0000000000c1','Synthetic City Clinic','Hyderabad','TG'),
 ('11000000-0000-0000-0000-0000000000e2','00000000-0000-0000-0000-0000000000e2','Synthetic Group Clinic','Vijayawada','AP');

INSERT INTO doctors (id, tenant_id, user_id, display_name, council, registration_number, specialties, languages, status, verified_at, is_synthetic) VALUES
 ('40000000-0000-0000-0000-0000000000d1','00000000-0000-0000-0000-0000000000d1','10000000-0000-0000-0000-000000000004','Dr Kiran (synthetic)','SYNTH','SYN-D1','{Internal Medicine}','{en,te}','verified',now(),true),
 ('40000000-0000-0000-0000-0000000000c1','00000000-0000-0000-0000-0000000000c1','10000000-0000-0000-0000-000000000005','Dr Farah (synthetic)','SYNTH','SYN-C1','{Pediatrics}','{en,hi}','verified',now(),true),
 ('40000000-0000-0000-0000-0000000000e2','00000000-0000-0000-0000-0000000000e2','10000000-0000-0000-0000-000000000005','Dr Farah (synthetic)','SYNTH','SYN-E2','{Pediatrics}','{en,hi}','verified',now(),true),
 ('40000000-0000-0000-0000-0000000000e3','00000000-0000-0000-0000-0000000000e2','10000000-0000-0000-0000-00000000000d','Dr Gopal (synthetic)','SYNTH','SYN-E3','{Emergency Medicine}','{en,te,hi}','applied',NULL,true);

INSERT INTO patients (id, tenant_id, owner_user_id, display_name_enc, dob, sex, language, is_synthetic) VALUES
 ('20000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001',mb_seal('patients.display_name_enc','20000000-0000-0000-0000-000000000001','Asha (synthetic)'),'1958-03-14','female','te',true),
 ('20000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002',mb_seal('patients.display_name_enc','20000000-0000-0000-0000-000000000002','Ravi (synthetic)'),'1990-07-02','male','hi',true),
 ('20000000-0000-0000-0000-000000000003','00000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000003',mb_seal('patients.display_name_enc','20000000-0000-0000-0000-000000000003','Meena (synthetic)'),'1986-11-20','female','en',true);

INSERT INTO consents (id, tenant_id, patient_id, given_by_user_id, purpose, scopes, notice_version, language, method) VALUES
 ('30000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','health_record_storage','{}','2026-12-m1','en','checkbox'),
 ('30000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','family_sharing','{view_summary,view_reports,view_appointments,book_appointments}','2026-12-m1','en','checkbox'),
 ('30000000-0000-0000-0000-000000000003','00000000-0000-0000-0000-0000000000c1','20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','telemedicine_consult','{}','2026-12-m1','en','checkbox'),
 ('30000000-0000-0000-0000-000000000004','00000000-0000-0000-0000-0000000000d1','20000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000002','telemedicine_consult','{}','2026-12-m1','en','checkbox');

-- invited first, then accepted (the guard allows this order only)
INSERT INTO family_links (id, tenant_id, patient_id, member_user_id, relationship, scopes, is_nri, status, consent_id) VALUES
 ('31000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000003','daughter','{view_summary,view_reports,view_appointments,book_appointments}',true,'invited','30000000-0000-0000-0000-000000000002');
UPDATE family_links SET status = 'active' WHERE id = '31000000-0000-0000-0000-000000000001';

INSERT INTO slots (id, tenant_id, doctor_id, clinic_id, starts_at, ends_at, mode, status) VALUES
 ('12000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-0000000000c1','40000000-0000-0000-0000-0000000000c1','11000000-0000-0000-0000-0000000000c1', date_trunc('hour', now()) + interval '2 hours', date_trunc('hour', now()) + interval '2 hours 20 minutes','video','booked'),
 ('12000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-0000000000d1','40000000-0000-0000-0000-0000000000d1',NULL, date_trunc('hour', now()) + interval '1 day', date_trunc('hour', now()) + interval '1 day 20 minutes','video','booked'),
 ('12000000-0000-0000-0000-000000000003','00000000-0000-0000-0000-0000000000c1','40000000-0000-0000-0000-0000000000c1','11000000-0000-0000-0000-0000000000c1', date_trunc('hour', now()) + interval '2 days', date_trunc('hour', now()) + interval '2 days 20 minutes','video','open');

INSERT INTO appointments (id, tenant_id, patient_id, doctor_id, slot_id, booked_by_user_id, kind, mode, status, reason_enc, consent_id, idempotency_key) VALUES
 ('13000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-0000000000c1','20000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-0000000000c1','12000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000003','first','video','confirmed',mb_seal('appointments.reason_enc','20000000-0000-0000-0000-000000000001','Synthetic reason: sugar review'),'30000000-0000-0000-0000-000000000003','seed-1'),
 ('13000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-0000000000d1','20000000-0000-0000-0000-000000000002','40000000-0000-0000-0000-0000000000d1','12000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000002','first','video','confirmed',mb_seal('appointments.reason_enc','20000000-0000-0000-0000-000000000002','Synthetic reason: headache'),'30000000-0000-0000-0000-000000000004','seed-2');

INSERT INTO access_grants (id, tenant_id, patient_id, grantee_user_id, grantee_role, source, appointment_id, consent_id, scopes, valid_from, valid_until, status) VALUES
 ('32000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-0000000000c1','20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000005','doctor','appointment','13000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000003','{demographics,reports,medicines,appointments}', now() - interval '1 hour', now() + interval '3 days','active'),
 ('32000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-0000000000d1','20000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000004','doctor','appointment','13000000-0000-0000-0000-000000000002','30000000-0000-0000-0000-000000000004','{demographics,reports,appointments}', now() - interval '1 hour', now() + interval '4 days','active');

INSERT INTO reports (id, tenant_id, patient_id, report_date, lab_name, source, confirmed_by, confirmed_at) VALUES
 ('50000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','2026-11-02','Synthetic Lab','demo','10000000-0000-0000-0000-000000000001',now()),
 ('50000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000002','2026-10-18','Synthetic Lab','demo','10000000-0000-0000-0000-000000000002',now());

INSERT INTO patient_medications (tenant_id, patient_id, name_as_written, schedule_text, source) VALUES
 ('00000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','Metformin 500 mg (synthetic)','After breakfast and dinner','self');
