-- MedBridge SaaS | 0028: one directory card per doctor (M10 Phase 1, FUNC-03 / UAT DEF-02).
--
-- pt_directory (0014) returns one item per doctors row, and a doctor who works for two organisations has
-- one row (and one registration entry) in each, so the patient's directory showed "Dr Farah (synthetic)"
-- twice with nothing but a small line to tell the cards apart. The screen now groups the rows of one
-- person into one card with a choice of place; it needs to know which rows are the same person.
--
-- Change: each item gets 'person_key', md5 of the doctor's user id: the same for every place one person
-- works, different for different people, and not the user id itself (the directory is public). Nothing
-- else changes: the body below is 0014's pt_directory word for word plus that one key. Same signature,
-- owner and grants (CREATE OR REPLACE keeps the privileges). Forward-only and idempotent. Created as
-- mb_definer (the owner, 0010), so this also runs on a non-superuser owner and in PGlite. Synthetic data only.
--
-- Also (M10 Phase 1, BRAND-01, owner decision 2026-12-16: no "RSPRS AI" on any MedBridge screen): the
-- platform organisation's display name, shown in consents, memberships and the admin screens, becomes
-- "MedBridge platform". Data only: the seeded synthetic platform row (fixed id, still carrying the old
-- name) is renamed here, and seed 0006 renames it on a fresh database (seeds run after the migrations;
-- seed 0001 is unchanged because the review database already applied it). No real tenant is touched.
SET search_path = mb, public;

SET LOCAL ROLE mb_definer;

CREATE OR REPLACE FUNCTION pt_directory(p_env TEXT, p_specialty TEXT DEFAULT NULL, p_language TEXT DEFAULT NULL) RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  IF p_env NOT IN ('dev','test','demo','review','prod') THEN RAISE EXCEPTION 'refused: unknown environment'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'display_name', d.display_name, 'specialties', to_jsonb(d.specialties), 'languages', to_jsonb(d.languages),
      'council', d.council, 'registration_number', d.registration_number, 'verified_at', d.verified_at, 'organisation', t.name,
      'cities', coalesce((SELECT jsonb_agg(DISTINCT c.city) FROM clinic_doctors cd JOIN clinics c ON c.id = cd.clinic_id WHERE cd.doctor_id = d.id), '[]'::jsonb),
      'synthetic', d.is_synthetic,
      'label', CASE WHEN d.is_synthetic THEN 'synthetic_verified' ELSE 'verified' END,
      'next_slot', (SELECT min(s.starts_at) FROM slots s WHERE s.doctor_id = d.id AND s.status = 'open' AND s.starts_at > now() + interval '15 minutes'),
      'modes', coalesce((SELECT jsonb_agg(DISTINCT s.mode) FROM slots s WHERE s.doctor_id = d.id AND s.status = 'open' AND s.starts_at > now() + interval '15 minutes'), '[]'::jsonb),
      'person_key', md5(d.user_id::text))
      ORDER BY d.display_name, t.name)
    FROM doctors d JOIN tenants t ON t.id = d.tenant_id
    WHERE pt_listed(d.id, p_env)
      AND (nullif(p_specialty, '') IS NULL OR p_specialty = ANY (d.specialties))
      AND (nullif(p_language, '') IS NULL OR p_language = ANY (d.languages::text[]))), '[]'::jsonb);
END $$;

UPDATE tenants SET name = 'MedBridge platform'
 WHERE id = '00000000-0000-0000-0000-000000000001' AND kind = 'platform' AND is_synthetic AND name = 'RSPRS AI platform';

RESET ROLE;

SELECT mb_meta.apply_definer_exemptions();
