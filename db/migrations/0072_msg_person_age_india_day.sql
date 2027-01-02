-- MedBridge SaaS | 0072 (rc2 integration, TZ follow-up to saas-fix-agetz 4d7d68a / CI #528 UAT-01). No new table.
-- Synthetic data only in every test. Down script: db/rollback/0072_msg_person_age_india_day.down.sql.
--
-- Message a Doctor (0062) gave the thread's doctor the person's age from msg_person_json, counted on current_date:
-- the calendar day in the database session's time zone (UTC on the server). Every other age in MedBridge (mb.pt_age
-- of 0020, the profile form, the doctor's list and record since saas-fix-agetz) counts whole years on the calendar
-- day in India (Asia/Kolkata, the clinic time zone). From 00:00 India time to midnight UTC (18:30 to 24:00 UTC) a
-- person whose birthday it was in India was one year younger in the message thread than everywhere else.
-- This replaces only the age expression: (now() AT TIME ZONE 'Asia/Kolkata')::date, the same day as mb.pt_age. The
-- signature, SECURITY DEFINER, search_path, owner and privileges (0062 section 8) stay as they are; a person with no
-- date of birth still has no age here (unchanged).
SET search_path = mb, public;

-- msg_person_json (0062) belongs to mb_definer (0010): replaced as mb_definer, like 0051, 0053 and 0067. On a
-- non-superuser migration owner (Render) only the function's owner may replace it.
SET LOCAL ROLE mb_definer;
CREATE OR REPLACE FUNCTION msg_person_json(p UUID) RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT jsonb_build_object('patient_id', x.id, 'name_enc', encode(x.display_name_enc, 'base64'),
    'age', CASE WHEN x.dob IS NOT NULL THEN extract(year FROM age((now() AT TIME ZONE 'Asia/Kolkata')::date, x.dob))::int END, 'sex', x.sex, 'language', x.language)
  FROM patients x WHERE x.id = p $$;
RESET ROLE;

SELECT mb_meta.apply_definer_exemptions();
