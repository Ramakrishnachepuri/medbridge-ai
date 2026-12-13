-- MedBridge AI SaaS | M2 synthetic seed: clinical scopes on the two appointment grants, one
-- synthetic allergy, one current medicine, and an earlier signed consultation (so Ravi's visit
-- with Dr Kiran counts as a TPG follow-up). Everything here is made up.
SET search_path = mb, public;

UPDATE access_grants SET scopes = scopes || '{notes,prescriptions}'::text[]
 WHERE id IN ('32000000-0000-0000-0000-000000000001','32000000-0000-0000-0000-000000000002');

INSERT INTO patient_allergies (tenant_id, patient_id, substance, allergy_class, reaction) VALUES
 ('00000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','Penicillin (synthetic)','penicillin','Rash');

INSERT INTO patient_medications (tenant_id, patient_id, name_as_written, schedule_text, source) VALUES
 ('00000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000002','Losartan 50 mg (synthetic)','Once a day in the morning','self');

-- Earlier consultation: Ravi with Dr Kiran, 60 days ago, closed, note signed by Dr Kiran.
INSERT INTO encounters (id, tenant_id, patient_id, doctor_id, mode_used, consent_basis, identity_checked, age_checked, provisional_diagnosis_enc, status, started_at, ended_at) VALUES
 ('60000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-0000000000d1','20000000-0000-0000-0000-000000000002','40000000-0000-0000-0000-0000000000d1',
  'video','explicit',true,true,convert_to('Raised blood pressure (synthetic)','UTF8'),'closed', now() - interval '60 days', now() - interval '60 days' + interval '20 minutes');

SELECT set_config('app.user_id','10000000-0000-0000-0000-000000000004',true), set_config('app.tenant_id','00000000-0000-0000-0000-0000000000d1',true),
       set_config('app.aal','aal2',true), set_config('app.step_up','on',true);

INSERT INTO clinical_notes (id, tenant_id, encounter_id, patient_id, author_doctor_id, status, provenance, body_enc, created_at) VALUES
 ('61000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-0000000000d1','60000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000002','40000000-0000-0000-0000-0000000000d1','draft','human',
  convert_to('{"subjective":"Headaches on some mornings for two weeks. No chest pain. (synthetic)","objective":"Home BP readings shared by patient: 148/94, 150/96. (synthetic)","assessment":"Raised blood pressure, new. (synthetic)","plan":"Start losartan 50 mg once a day. Home BP log twice a week. Review in 8 weeks. (synthetic)","language":"en"}','UTF8'),
  now() - interval '60 days');
INSERT INTO care_plan_items (tenant_id, patient_id, encounter_id, note_id, kind, title, due_on, created_by_user_id) VALUES
 ('00000000-0000-0000-0000-0000000000d1','20000000-0000-0000-0000-000000000002','60000000-0000-0000-0000-000000000001','61000000-0000-0000-0000-000000000001','task','Check blood pressure at home twice a week and note it down', NULL,'10000000-0000-0000-0000-000000000004'),
 ('00000000-0000-0000-0000-0000000000d1','20000000-0000-0000-0000-000000000002','60000000-0000-0000-0000-000000000001','61000000-0000-0000-0000-000000000001','follow_up','Follow-up consultation with Dr Kiran', current_date + 1,'10000000-0000-0000-0000-000000000004');
SELECT note_approve_sign('61000000-0000-0000-0000-000000000001');
SELECT set_config('app.user_id','',true), set_config('app.tenant_id','',true), set_config('app.aal','',true), set_config('app.step_up','',true);
