-- MedBridge SaaS | M4 synthetic seed: plans on every seeded organisation, clinic settings, weekly
-- schedules, a doctor part-way through verification, test-mode payment references and one open staff
-- invitation. Everything here is made up (example.test addresses, council SYNTH, mock payment ids).
SET search_path = mb, public;

INSERT INTO tenant_subscriptions (tenant_id, plan_code, status) VALUES
 ('00000000-0000-0000-0000-0000000000d1','doctor_solo','active'),
 ('00000000-0000-0000-0000-0000000000c1','clinic_std','active'),
 ('00000000-0000-0000-0000-0000000000e1','org_ent','active'),
 ('00000000-0000-0000-0000-0000000000e2','pilot_free','trial');

INSERT INTO users (id, idp_subject, email, display_name, is_synthetic, mfa_enrolled) VALUES
 ('10000000-0000-0000-0000-00000000000e','local:billing','billing.admin@example.test','Billing admin (synthetic)',true,false);
INSERT INTO memberships (tenant_id, user_id, role_code, scope) VALUES
 ('00000000-0000-0000-0000-0000000000c1','10000000-0000-0000-0000-00000000000e','billing_admin','tenant');

INSERT INTO clinic_settings (clinic_id, tenant_id, opening_hours, default_fee_paise, modes, front_desk_phone, token_prefix) VALUES
 ('11000000-0000-0000-0000-0000000000c1','00000000-0000-0000-0000-0000000000c1','{"1":["09:00","17:00"],"2":["09:00","17:00"],"3":["09:00","17:00"],"4":["09:00","17:00"],"5":["09:00","17:00"],"6":["09:00","13:00"]}',50000,'{video,in_person}','+910000000001','C'),
 ('11000000-0000-0000-0000-0000000000e2','00000000-0000-0000-0000-0000000000e2','{"1":["10:00","18:00"],"3":["10:00","18:00"],"5":["10:00","18:00"]}',40000,'{video}',NULL,'G');

INSERT INTO clinic_doctors (tenant_id, clinic_id, doctor_id) VALUES
 ('00000000-0000-0000-0000-0000000000c1','11000000-0000-0000-0000-0000000000c1','40000000-0000-0000-0000-0000000000c1'),
 ('00000000-0000-0000-0000-0000000000e2','11000000-0000-0000-0000-0000000000e2','40000000-0000-0000-0000-0000000000e2'),
 ('00000000-0000-0000-0000-0000000000e2','11000000-0000-0000-0000-0000000000e2','40000000-0000-0000-0000-0000000000e3');

INSERT INTO schedules (id, tenant_id, doctor_id, clinic_id, weekday, start_local, end_local, slot_minutes, modes, fee_paise) VALUES
 ('14000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-0000000000c1','40000000-0000-0000-0000-0000000000c1','11000000-0000-0000-0000-0000000000c1',1,'09:00','13:00',20,'{video,in_person}',50000),
 ('14000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-0000000000c1','40000000-0000-0000-0000-0000000000c1','11000000-0000-0000-0000-0000000000c1',3,'09:00','13:00',20,'{video,in_person}',50000),
 ('14000000-0000-0000-0000-000000000003','00000000-0000-0000-0000-0000000000c1','40000000-0000-0000-0000-0000000000c1','11000000-0000-0000-0000-0000000000c1',5,'14:00','17:00',20,'{video}',50000),
 ('14000000-0000-0000-0000-000000000004','00000000-0000-0000-0000-0000000000d1','40000000-0000-0000-0000-0000000000d1',NULL,2,'17:00','19:00',30,'{video}',40000),
 ('14000000-0000-0000-0000-000000000005','00000000-0000-0000-0000-0000000000e2','40000000-0000-0000-0000-0000000000e3','11000000-0000-0000-0000-0000000000e2',1,'10:00','12:00',30,'{video}',40000);

-- Dr Gopal (synthetic) was sent for review; platform admin 1 recorded four of the six required checks.
UPDATE doctors SET status = 'under_review' WHERE id = '40000000-0000-0000-0000-0000000000e3';
INSERT INTO doctor_verifications (tenant_id, doctor_id, check_kind, result, source_url, checked_by, checked_at, note) VALUES
 ('00000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-0000000000e3','nmr_search','pass','https://example.test/synthetic/nmr/SYN-E3','10000000-0000-0000-0000-000000000009', now() - interval '2 days','Synthetic record, matches SYN-E3'),
 ('00000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-0000000000e3','smc_certificate','pass',NULL,'10000000-0000-0000-0000-000000000009', now() - interval '2 days','Synthetic certificate'),
 ('00000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-0000000000e3','govt_id','pass',NULL,'10000000-0000-0000-0000-000000000009', now() - interval '2 days',NULL),
 ('00000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-0000000000e3','degree','pass',NULL,'10000000-0000-0000-0000-000000000009', now() - interval '2 days',NULL);

-- Test-mode payment references for the two seeded appointments (no card or UPI details exist anywhere).
INSERT INTO payments (id, tenant_id, appointment_id, payer_user_id, provider, provider_order_id, provider_payment_id, amount_paise, status, idempotency_key) VALUES
 ('15000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-0000000000c1','13000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000003','mock','order_mock_seed1','pay_mock_seed1',50000,'captured','seed-pay-1'),
 ('15000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-0000000000d1','13000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000002','mock','order_mock_seed2','pay_mock_seed2',40000,'captured','seed-pay-2');

-- One open invitation for a new front desk colleague at the City Clinic.
INSERT INTO member_invitations (id, tenant_id, email, role_code, invited_by) VALUES
 ('16000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-0000000000c1','new.frontdesk@example.test','front_desk','10000000-0000-0000-0000-000000000006');
