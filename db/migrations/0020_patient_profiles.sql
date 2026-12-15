-- MedBridge SaaS | M9 restore (WP-P), migration 0020: create and edit a person's profile, and family
-- profiles made by a guardian for people without their own account (an elderly parent without a phone,
-- a child). Synthetic data only. Numbering per the owner's correction: 0019 medicines, 0020 profiles,
-- 0021 data rights.
--
--   * patients gets relationship, age_years (used only when no date of birth is known; the date of birth
--     wins) and notes_enc (conditions and notes, AES-GCM sealed by the API like the name; the demo keeps
--     UTF-8). No new table; patients keeps its forced RLS.
--   * pt_profile_create: a signed-in person with the patient role makes their own profile (once) or a
--     family profile they look after (guardian_user_id = them, owner_user_id empty until handed over).
--     At most 10 family profiles each. New profiles start empty: no reports, medicines or visits.
--   * pt_profile_update / pt_profile_get: only the person or their guardian (never a family member with
--     a sharing link, never clinic staff).
--   * pt_profiles: also says relationship, age and whether the caller is the guardian.
-- Rules (the same as the v1.1.1 form): a name is required (checked by the API before sealing, at most 60
-- letters); a date of birth or an age; no date of birth in the future; age from 0 to 120.
SET search_path = mb, public;

ALTER TABLE patients ADD COLUMN relationship TEXT CHECK (relationship IS NULL OR relationship IN ('self','mother','father','spouse','son','daughter','grandmother','grandfather','sibling','other'));
ALTER TABLE patients ADD COLUMN age_years SMALLINT CHECK (age_years IS NULL OR age_years BETWEEN 0 AND 120);
ALTER TABLE patients ADD COLUMN notes_enc BYTEA;

CREATE OR REPLACE FUNCTION pt_age(p_dob DATE, p_age SMALLINT) RETURNS INT LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN p_dob IS NOT NULL THEN date_part('year', age((now() AT TIME ZONE 'Asia/Kolkata')::date, p_dob))::int ELSE p_age END $$;

-- Checks a profile body and returns the values to store. Raises with a plain message.
CREATE OR REPLACE FUNCTION pt_profile_check(p JSONB, p_kind TEXT) RETURNS JSONB LANGUAGE plpgsql STABLE SET search_path = mb, public AS $$
DECLARE d DATE; a INT; rel TEXT; lang TEXT; sx TEXT;
BEGIN
  IF nullif(p->>'dob', '') IS NOT NULL THEN
    BEGIN d := (p->>'dob')::date; EXCEPTION WHEN others THEN RAISE EXCEPTION 'refused: this date of birth is not a real date'; END;
    IF to_char(d, 'YYYY-MM-DD') <> p->>'dob' THEN RAISE EXCEPTION 'refused: this date of birth is not a real date'; END IF;
    IF d > (now() AT TIME ZONE 'Asia/Kolkata')::date THEN RAISE EXCEPTION 'refused: date of birth cannot be in the future'; END IF;
    IF pt_age(d, NULL) > 120 THEN RAISE EXCEPTION 'refused: this date of birth makes the age over 120'; END IF;
  ELSIF p->'age' IS NOT NULL AND jsonb_typeof(p->'age') <> 'null' THEN
    IF jsonb_typeof(p->'age') <> 'number' OR (p->>'age')::numeric <> trunc((p->>'age')::numeric) OR (p->>'age')::numeric NOT BETWEEN 0 AND 120 THEN
      RAISE EXCEPTION 'refused: age must be a whole number from 0 to 120';
    END IF;
    a := (p->>'age')::int;
  ELSE
    RAISE EXCEPTION 'refused: please give the age or the date of birth';
  END IF;
  rel := coalesce(nullif(p->>'relationship', ''), CASE WHEN p_kind = 'self' THEN 'self' END);
  IF rel IS NULL OR rel NOT IN ('self','mother','father','spouse','son','daughter','grandmother','grandfather','sibling','other') THEN RAISE EXCEPTION 'refused: please choose a relationship'; END IF;
  IF p_kind = 'self' AND rel <> 'self' THEN RAISE EXCEPTION 'refused: your own profile is for yourself'; END IF;
  IF p_kind = 'dependent' AND rel = 'self' THEN RAISE EXCEPTION 'refused: please choose how this person is related to you'; END IF;
  lang := coalesce(nullif(p->>'language', ''), 'en');
  IF lang NOT IN ('en','te','hi') THEN RAISE EXCEPTION 'refused: please choose a language'; END IF;
  sx := nullif(p->>'sex', '');
  IF sx IS NOT NULL AND sx NOT IN ('female','male','other') THEN RAISE EXCEPTION 'refused: please choose female, male or other, or leave it empty'; END IF;
  RETURN jsonb_build_object('dob', d, 'age', a, 'relationship', rel, 'language', lang, 'sex', sx, 'in_india', coalesce((p->>'in_india')::boolean, true));
END $$;

CREATE OR REPLACE FUNCTION pt_profile_create(p_id UUID, p JSONB, p_name BYTEA, p_notes BYTEA) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE kind TEXT; v JSONB; n INT;
BEGIN
  IF ctx_user() IS NULL THEN RAISE EXCEPTION 'forbidden: please sign in'; END IF;
  IF NOT EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = ctx_user() AND m.tenant_id = platform_tenant() AND m.role_code = 'patient' AND m.status = 'active') THEN
    RAISE EXCEPTION 'forbidden: profiles are made from the patient workspace';
  END IF;
  kind := coalesce(p->>'kind', 'self');
  IF kind NOT IN ('self','dependent') THEN RAISE EXCEPTION 'refused: unknown kind of profile'; END IF;
  IF p_name IS NULL OR length(p_name) = 0 THEN RAISE EXCEPTION 'refused: please type a name'; END IF;
  IF length(p_name) > 400 OR length(coalesce(p_notes, ''::bytea)) > 3000 THEN RAISE EXCEPTION 'refused: the name or notes are too long'; END IF;
  v := pt_profile_check(p, kind);
  IF kind = 'self' AND EXISTS (SELECT 1 FROM patients WHERE owner_user_id = ctx_user() AND status = 'active') THEN
    RAISE EXCEPTION 'refused: you already have your own profile. Edit it instead';
  END IF;
  IF kind = 'dependent' THEN
    SELECT count(*) INTO n FROM patients WHERE guardian_user_id = ctx_user() AND owner_user_id IS NULL AND status = 'active';
    IF n >= 10 THEN RAISE EXCEPTION 'refused: you can look after at most 10 family profiles'; END IF;
  END IF;
  INSERT INTO patients (id, tenant_id, owner_user_id, guardian_user_id, display_name_enc, dob, age_years, sex, language, in_india, relationship, notes_enc)
    VALUES (p_id, platform_tenant(), CASE WHEN kind = 'self' THEN ctx_user() END, CASE WHEN kind = 'dependent' THEN ctx_user() END, p_name,
            (v->>'dob')::date, (v->>'age')::smallint, v->>'sex', (v->>'language')::lang_code, (v->>'in_india')::boolean, v->>'relationship', p_notes);
  PERFORM adm_audit(platform_tenant(), 'patient.create', 'patient', p_id::text, jsonb_build_object('kind', kind, 'relationship', v->>'relationship'), p_id);
  RETURN jsonb_build_object('id', p_id, 'kind', kind);
END $$;

CREATE OR REPLACE FUNCTION pt_profile_update(p_patient UUID, p JSONB, p_name BYTEA, p_notes BYTEA) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE v JSONB; x patients;
BEGIN
  IF pt_need(p_patient) <> 'owner' THEN RAISE EXCEPTION 'forbidden: only the person or the one who looks after them can change this profile'; END IF;
  SELECT * INTO x FROM patients WHERE id = p_patient AND status = 'active' FOR UPDATE;
  IF x.id IS NULL THEN RAISE EXCEPTION 'not_found: no such person for you'; END IF;
  IF p_name IS NULL OR length(p_name) = 0 THEN RAISE EXCEPTION 'refused: please type a name'; END IF;
  IF length(p_name) > 400 OR length(coalesce(p_notes, ''::bytea)) > 3000 THEN RAISE EXCEPTION 'refused: the name or notes are too long'; END IF;
  v := pt_profile_check(p, CASE WHEN x.owner_user_id IS NOT NULL THEN 'self' ELSE 'dependent' END);
  UPDATE patients SET display_name_enc = p_name, dob = (v->>'dob')::date, age_years = (v->>'age')::smallint, sex = v->>'sex', language = (v->>'language')::lang_code,
         in_india = (v->>'in_india')::boolean, relationship = v->>'relationship', notes_enc = p_notes WHERE id = p_patient;
  PERFORM adm_audit(platform_tenant(), 'patient.update', 'patient', p_patient::text, jsonb_build_object('relationship', v->>'relationship'), p_patient);
  RETURN jsonb_build_object('ok', true);
END $$;

-- The profile fields the edit form needs (the name and notes are read and opened by the API).
CREATE OR REPLACE FUNCTION pt_profile_get(p_patient UUID) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE x patients;
BEGIN
  IF pt_need(p_patient) <> 'owner' THEN RAISE EXCEPTION 'forbidden: only the person or the one who looks after them can see this profile'; END IF;
  SELECT * INTO x FROM patients WHERE id = p_patient;
  PERFORM adm_audit(platform_tenant(), 'patient.profile.read', 'patient', p_patient::text, '{}'::jsonb, p_patient);
  RETURN jsonb_build_object('id', x.id, 'kind', CASE WHEN x.owner_user_id IS NOT NULL THEN 'self' ELSE 'dependent' END, 'dob', coalesce(x.dob::text, ''), 'age', x.age_years,
    'age_shown', pt_age(x.dob, x.age_years), 'relationship', coalesce(x.relationship, CASE WHEN x.owner_user_id IS NOT NULL THEN 'self' ELSE 'other' END),
    'language', x.language, 'sex', coalesce(x.sex, ''), 'in_india', x.in_india, 'guardian', x.guardian_user_id = ctx_user() AND x.owner_user_id IS DISTINCT FROM ctx_user());
END $$;

-- 0014 pt_profiles, now also with relationship, age and kind (the person switcher shows them). It already
-- exists and belongs to mb_definer, so it is replaced as its owner (as 0014 section 2 and 0017), which
-- also works on a non-superuser owner.
SET LOCAL ROLE mb_definer;
CREATE OR REPLACE FUNCTION pt_profiles() RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  IF ctx_user() IS NULL THEN RAISE EXCEPTION 'forbidden: please sign in'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'dob', x.dob, 'sex', x.sex, 'language', x.language, 'in_india', x.in_india,
      'guardian', x.guardian_user_id = ctx_user() AND x.owner_user_id IS DISTINCT FROM ctx_user(),
      'kind', CASE WHEN x.owner_user_id = ctx_user() THEN 'self' ELSE 'dependent' END,
      'relationship', coalesce(x.relationship, CASE WHEN x.owner_user_id = ctx_user() THEN 'self' ELSE 'other' END),
      'age', pt_age(x.dob, x.age_years)) ORDER BY (x.owner_user_id IS NOT DISTINCT FROM ctx_user()) DESC, x.created_at)
    FROM patients x WHERE ctx_user() IN (x.owner_user_id, x.guardian_user_id) AND x.status = 'active'), '[]'::jsonb);
END $$;
REVOKE ALL ON FUNCTION pt_profiles() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pt_profiles() TO mb_app, mb_definer;
RESET ROLE;

DO $$ DECLARE f RECORD; BEGIN
  FOR f IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'mb' AND p.proname IN ('pt_age','pt_profile_check','pt_profile_create','pt_profile_update','pt_profile_get') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO mb_app, mb_definer', f.sig);
  END LOOP;
END $$;

SELECT mb_meta.apply_definer_exemptions();
