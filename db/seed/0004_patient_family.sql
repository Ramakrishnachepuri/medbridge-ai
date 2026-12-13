-- MedBridge SaaS | M5 synthetic seed: values on Asha's seeded report and open slots for the two verified
-- synthetic doctors (so the directory has times to book). Everything here is made up (example.test
-- people, council SYNTH, synthetic values). Emergency reviews and new family invitations are made by
-- the tests and the demo flows themselves, so earlier milestones' fixed row counts stay as they were.
SET search_path = mb, public;

-- Asha's report (seed 0001) gets the values she confirmed on her phone.
INSERT INTO report_values (tenant_id, report_id, patient_id, name, value, value_text, unit, ref_low, ref_high, unreadable, flag, provenance) VALUES
 ('00000000-0000-0000-0000-000000000001','50000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','HbA1c (synthetic)',7.2,'7.2','%',4.0,5.6,false,'high','device_ocr'),
 ('00000000-0000-0000-0000-000000000001','50000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','Fasting glucose (synthetic)',138,'138','mg/dL',70,100,false,'high','device_ocr'),
 ('00000000-0000-0000-0000-000000000001','50000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','Haemoglobin (synthetic)',NULL,'','g/dL',12,15.5,true,'unknown','device_ocr');

-- Open slots in the coming days, in India time (15:00 to 16:00 for Dr Farah at the City Clinic,
-- 18:00 and 18:30 for Dr Kiran online). Kept clear of the M4 test schedule (Tuesdays 10:00 to 11:00).
INSERT INTO slots (id, tenant_id, doctor_id, clinic_id, starts_at, ends_at, mode, status)
SELECT ('12000000-0000-0000-0000-0000000005' || lpad((d * 10 + m)::text, 2, '0'))::uuid, '00000000-0000-0000-0000-0000000000c1', '40000000-0000-0000-0000-0000000000c1', '11000000-0000-0000-0000-0000000000c1',
       (((now() AT TIME ZONE 'Asia/Kolkata')::date + d) + make_interval(hours => 15, mins => m * 20)) AT TIME ZONE 'Asia/Kolkata',
       (((now() AT TIME ZONE 'Asia/Kolkata')::date + d) + make_interval(hours => 15, mins => m * 20 + 20)) AT TIME ZONE 'Asia/Kolkata',
       CASE WHEN m = 2 THEN 'in_person'::consult_mode ELSE 'video'::consult_mode END, 'open'
FROM generate_series(1, 5) d CROSS JOIN generate_series(0, 2) m
ON CONFLICT DO NOTHING;
INSERT INTO slots (id, tenant_id, doctor_id, clinic_id, starts_at, ends_at, mode, status)
SELECT ('12000000-0000-0000-0000-0000000006' || lpad((d * 10 + m)::text, 2, '0'))::uuid, '00000000-0000-0000-0000-0000000000d1', '40000000-0000-0000-0000-0000000000d1', NULL,
       (((now() AT TIME ZONE 'Asia/Kolkata')::date + d) + make_interval(hours => 18, mins => m * 30)) AT TIME ZONE 'Asia/Kolkata',
       (((now() AT TIME ZONE 'Asia/Kolkata')::date + d) + make_interval(hours => 18, mins => m * 30 + 30)) AT TIME ZONE 'Asia/Kolkata',
       'video', 'open'
FROM generate_series(2, 4) d CROSS JOIN generate_series(0, 1) m
ON CONFLICT DO NOTHING;
