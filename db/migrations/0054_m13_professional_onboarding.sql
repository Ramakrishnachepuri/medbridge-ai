-- MedBridge SaaS | 0054 (M13): Google-first doctor and clinic onboarding (flag SAAS_FLAG_PROFESSIONAL_ONBOARDING,
-- off by default; backend/medbridge/saas/onboarding.py).
--
-- A person signs in (an applicant account made by Continue with Google has no membership and no role at all),
-- keeps one draft per kind in their onboarding workspace and submits it. Submitting stores an ordinary pending
-- row in onboarding_applications (0052), now linked to the account (user_id), with the account's own address,
-- so the platform admin's existing Applications list and application_approve() decide it unchanged. Approval of a
-- doctor still leaves the doctor under review for two different platform admins (0053) and every clinical role
-- still needs the authenticator.
--
-- Rules held here (for every role):
-- * drafts and the applicant's view are reached only through the definer functions below, keyed on ctx_user();
--   the API role has no grant on the drafts table, FORCE RLS, no policy for mb_app or mb_auth;
-- * a submitted application is the 0052 row: its words never change (0052 trigger), decisions stay final;
-- * one pending application per kind and address (0052 unique index); no draft while one is pending;
-- * these functions never insert a membership, a doctor row or a role.
-- Additive only: two nullable columns, one table, functions. Existing rows untouched.

SET search_path = mb, public;

-- Continue with Google from "Apply as a doctor / clinic": the intent is kept server-side with the one-time
-- OIDC state (never read back from the address bar on Google's return). It only decides that an unknown Google
-- account becomes a role-less applicant account; it never gives a role.
ALTER TABLE mb_auth.google_oidc_states ADD COLUMN intent TEXT CHECK (intent IS NULL OR intent IN ('doctor', 'clinic'));

ALTER TABLE onboarding_applications ADD COLUMN user_id UUID REFERENCES users(id);
CREATE INDEX onboarding_applications_by_user ON onboarding_applications (user_id) WHERE user_id IS NOT NULL;

CREATE TABLE onboarding_drafts (
  user_id     UUID NOT NULL REFERENCES users(id),
  kind        TEXT NOT NULL CHECK (kind IN ('doctor', 'clinic')),
  tenant_id   UUID NOT NULL DEFAULT platform_tenant() REFERENCES tenants(id),
  details     JSONB NOT NULL CHECK (jsonb_typeof(details) = 'object' AND length(details::text) <= 4000),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, kind)
);
ALTER TABLE onboarding_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE onboarding_drafts FORCE ROW LEVEL SECURITY;
REVOKE ALL ON onboarding_drafts FROM PUBLIC;

-- The applicant's own view: drafts, applications (linked or sent from this address), and what follows approval.
CREATE OR REPLACE FUNCTION onboarding_mine() RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE me users;
BEGIN
  SELECT * INTO me FROM users WHERE id = ctx_user() AND status = 'active';
  IF me.id IS NULL THEN RAISE EXCEPTION 'forbidden: please sign in'; END IF;
  RETURN jsonb_build_object(
    'email', me.email,
    'mfa_enrolled', coalesce(me.mfa_enrolled, false),
    'drafts', coalesce((SELECT jsonb_object_agg(d.kind, jsonb_build_object('details', d.details, 'updated_at', d.updated_at))
                        FROM onboarding_drafts d WHERE d.user_id = me.id), '{}'::jsonb),
    'applications', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id', o.id, 'kind', o.kind, 'status', o.status, 'submitted_at', o.created_at, 'decided_at', o.reviewed_at,
        'role', o.granted_role,
        -- after approval: the doctor's own verification stage (two platform admins) and whether a role is waiting
        'doctor_status', (SELECT dr.status::text FROM doctors dr WHERE dr.user_id = me.id AND dr.tenant_id = o.granted_tenant_id),
        'membership', EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = me.id AND m.tenant_id = o.granted_tenant_id AND m.status = 'active'),
        'invitation_waiting', EXISTS (SELECT 1 FROM member_invitations i WHERE i.email = me.email AND i.tenant_id = o.granted_tenant_id AND i.status = 'invited' AND i.expires_at > now())
      ) ORDER BY o.created_at DESC)
      FROM onboarding_applications o WHERE o.user_id = me.id OR (o.user_id IS NULL AND o.email = me.email)), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION onboarding_save_draft(p_kind TEXT, p_details JSONB) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE me users;
BEGIN
  SELECT * INTO me FROM users WHERE id = ctx_user() AND status = 'active';
  IF me.id IS NULL THEN RAISE EXCEPTION 'forbidden: please sign in'; END IF;
  IF p_kind NOT IN ('doctor', 'clinic') THEN RAISE EXCEPTION 'refused: unknown application kind'; END IF;
  IF EXISTS (SELECT 1 FROM onboarding_applications o WHERE o.kind = p_kind AND o.email = me.email AND o.status = 'pending') THEN
    RAISE EXCEPTION 'already_submitted: your application is with our team; it cannot be changed now';
  END IF;
  INSERT INTO onboarding_drafts (user_id, kind, details) VALUES (me.id, p_kind, p_details)
  ON CONFLICT (user_id, kind) DO UPDATE SET details = EXCLUDED.details, updated_at = now();
  PERFORM adm_audit(platform_tenant(), 'onboarding.draft', 'onboarding_draft', p_kind, jsonb_build_object('kind', p_kind));
  RETURN jsonb_build_object('ok', true, 'kind', p_kind);
END $$;

-- p_details is the draft as the API checked it for submission (every required field present).
CREATE OR REPLACE FUNCTION onboarding_submit(p_kind TEXT, p_details JSONB) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE me users; aid UUID := gen_random_uuid();
BEGIN
  SELECT * INTO me FROM users WHERE id = ctx_user() AND status = 'active';
  IF me.id IS NULL THEN RAISE EXCEPTION 'forbidden: please sign in'; END IF;
  IF p_kind NOT IN ('doctor', 'clinic') THEN RAISE EXCEPTION 'refused: unknown application kind'; END IF;
  IF NOT EXISTS (SELECT 1 FROM onboarding_drafts d WHERE d.user_id = me.id AND d.kind = p_kind) THEN
    RAISE EXCEPTION 'not_found: save your details first';
  END IF;
  IF EXISTS (SELECT 1 FROM onboarding_applications o WHERE o.kind = p_kind AND o.email = me.email AND o.status = 'pending') THEN
    RAISE EXCEPTION 'already_submitted: your application is already with our team';
  END IF;
  INSERT INTO onboarding_applications (id, kind, email, details, user_id) VALUES (aid, p_kind, me.email, p_details, me.id);
  DELETE FROM onboarding_drafts WHERE user_id = me.id AND kind = p_kind;
  PERFORM adm_audit(platform_tenant(), 'onboarding.submit', 'onboarding_application', aid::text, jsonb_build_object('kind', p_kind));
  RETURN jsonb_build_object('id', aid, 'kind', p_kind, 'status', 'pending');
END $$;

REVOKE ALL ON FUNCTION onboarding_mine(), onboarding_save_draft(TEXT, JSONB), onboarding_submit(TEXT, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION onboarding_mine(), onboarding_save_draft(TEXT, JSONB), onboarding_submit(TEXT, JSONB) TO mb_app;

SELECT mb_meta.apply_definer_exemptions();
