-- MedBridge SaaS | down path for 0072 (message thread age on the India day). NOT a migration: migrate.py never runs
-- this folder. Run it by hand, as the migration owner, in ONE transaction (-1), only after the owner approves a
-- rollback:
--
--   psql "$SAAS_DATABASE_URL" -v ON_ERROR_STOP=1 -1 -f db/rollback/0072_msg_person_age_india_day.down.sql
--
-- What it puts back: msg_person_json exactly as 0062 wrote it (age on current_date, the session's day), and the
-- ledger row removed so migrate.py can apply 0072 again. No data is touched.
SET search_path = mb, public;

-- msg_person_json belongs to mb_definer (0010): only its owner may replace it on a non-superuser migration owner.
SET LOCAL ROLE mb_definer;
CREATE OR REPLACE FUNCTION msg_person_json(p UUID) RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT jsonb_build_object('patient_id', x.id, 'name_enc', encode(x.display_name_enc, 'base64'),
    'age', CASE WHEN x.dob IS NOT NULL THEN extract(year FROM age(current_date, x.dob))::int END, 'sex', x.sex, 'language', x.language)
  FROM patients x WHERE x.id = p $$;
RESET ROLE;

SELECT mb_meta.apply_definer_exemptions();
DELETE FROM mb_meta.schema_migrations WHERE version = 'migrations/0072_msg_person_age_india_day.sql';
