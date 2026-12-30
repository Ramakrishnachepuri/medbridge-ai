-- MedBridge SaaS | 0065 (P5.C plans, pricing versions and promo codes, Track B; number provisional until merge).
-- Owner approval 2026-12-28 19:37 CST section 10; frozen baseline v1.0 rows 7.1 to 7.16; EXECUTION-PLAN section 9.
--
-- Four new tables:
-- * pricing_versions: the price list as data (actions and their credits, registration credits, allowances, expiry,
--   low-credit threshold, plans, top-up packs, referral rewards). draft, then live once a SECOND Platform Admin
--   approves it (step-up, audit); at most one live version (partial unique index); the old one is retired.
-- * user_subscriptions: the plan of a person (individual) or of a family (the payer's pool); one active per payer.
-- * promo_codes and promo_redemptions: promotional credits (one redemption per person and code); referral codes
--   are the same rows with kind 'referral' and stay inactive (the referral framework is disabled in the pilot).
-- Reused, not duplicated: plans and plan_features (0001; audience b2c) are the plan catalogue and the entitlements;
-- family_links gains monthly_credit_limit (the payer's limit for one family member, per calendar month).
--
-- Pilot rules held in the database (cr_config_check): every price is 0 (plans and top-up packs), the referral
-- framework is disabled, and the never-blocked list keeps emergency guidance, safety information, records access
-- and booking, none of which may cost credits. A price above 0 needs a later migration after the owner approves
-- pricing and paid activation (SAAS_FLAG_REAL_PAYMENTS stays off; start-up refuses it on).
SET search_path = mb, public;

-- ---------------------------------------------------------------------
-- 1. Tables and columns
-- ---------------------------------------------------------------------
CREATE TABLE pricing_versions (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      UUID NOT NULL DEFAULT platform_tenant() REFERENCES tenants(id),
  version      INTEGER NOT NULL UNIQUE CHECK (version > 0),
  status       TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'live', 'retired')),
  config       JSONB NOT NULL,
  note         TEXT CHECK (length(note) <= 200),
  created_by   UUID REFERENCES users(id),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  approved_by  UUID REFERENCES users(id),
  approved_at  TIMESTAMPTZ,
  retired_at   TIMESTAMPTZ,
  CHECK (approved_by IS NULL OR created_by IS NULL OR approved_by <> created_by),
  CHECK (status = 'draft' OR approved_at IS NOT NULL)
);
CREATE UNIQUE INDEX pricing_versions_one_live ON pricing_versions ((true)) WHERE status = 'live';

CREATE TABLE user_subscriptions (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      UUID NOT NULL DEFAULT platform_tenant() REFERENCES tenants(id),
  payer_user_id       UUID NOT NULL REFERENCES users(id),
  kind                TEXT NOT NULL CHECK (kind IN ('individual', 'family')),
  plan_code           TEXT NOT NULL REFERENCES plans(code),
  status              TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'ended')),
  pricing_version_id  UUID NOT NULL REFERENCES pricing_versions(id),
  price_paise         BIGINT NOT NULL DEFAULT 0 CHECK (price_paise = 0),  -- pilot: free plans only
  provider            TEXT CHECK (provider IN ('razorpay_test', 'stripe_test')),
  provider_ref        TEXT CHECK (length(provider_ref) <= 100),
  started_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at            TIMESTAMPTZ,
  CHECK ((status = 'ended') = (ended_at IS NOT NULL)),
  CHECK ((provider IS NULL) = (provider_ref IS NULL))
);
CREATE UNIQUE INDEX user_subscriptions_one_active ON user_subscriptions (payer_user_id) WHERE status = 'active';

CREATE TABLE promo_codes (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      UUID NOT NULL DEFAULT platform_tenant() REFERENCES tenants(id),
  code             TEXT NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9][A-Z0-9-]{3,31}$'),
  kind             TEXT NOT NULL DEFAULT 'promo' CHECK (kind IN ('promo', 'referral')),
  credits          INTEGER NOT NULL CHECK (credits BETWEEN 1 AND 10000),
  expiry_days      INTEGER NOT NULL DEFAULT 90 CHECK (expiry_days BETWEEN 1 AND 730),
  max_redemptions  INTEGER NOT NULL DEFAULT 100 CHECK (max_redemptions BETWEEN 1 AND 100000),
  redeemed         INTEGER NOT NULL DEFAULT 0 CHECK (redeemed >= 0),
  valid_until      TIMESTAMPTZ,
  active           BOOLEAN NOT NULL DEFAULT true,
  created_by       UUID REFERENCES users(id),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (redeemed <= max_redemptions),
  CHECK (kind <> 'referral' OR NOT active)  -- referral rewards are disabled in the pilot
);

CREATE TABLE promo_redemptions (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      UUID NOT NULL DEFAULT platform_tenant() REFERENCES tenants(id),
  promo_id    UUID NOT NULL REFERENCES promo_codes(id),
  user_id     UUID NOT NULL REFERENCES users(id),
  journal_id  UUID NOT NULL REFERENCES credit_journal(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (promo_id, user_id)
);

-- tenant_id: platform tenant rows (price lists, plans and promo codes are platform-wide), as in 0064 and 0060.
ALTER TABLE pricing_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE pricing_versions FORCE ROW LEVEL SECURITY;
ALTER TABLE user_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_subscriptions FORCE ROW LEVEL SECURITY;
ALTER TABLE promo_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE promo_codes FORCE ROW LEVEL SECURITY;
ALTER TABLE promo_redemptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE promo_redemptions FORCE ROW LEVEL SECURITY;
REVOKE ALL ON pricing_versions, user_subscriptions, promo_codes, promo_redemptions FROM PUBLIC;

ALTER TABLE family_links ADD COLUMN monthly_credit_limit INTEGER CHECK (monthly_credit_limit BETWEEN 0 AND 100000);

-- Plan catalogue (reused): the family plan beside b2c_free; entitlements as plan_features (no price: billing off).
INSERT INTO plans (code, name, audience, is_public, price_paise) VALUES ('b2c_family_free', 'Family (free)', 'b2c', true, NULL);
INSERT INTO plan_features (plan_code, feature_key, enabled, limit_value) VALUES
  ('b2c_free', 'ai_credits', true, NULL), ('b2c_free', 'family_pool', false, NULL), ('b2c_free', 'messaging_paid', false, NULL),
  ('b2c_family_free', 'ai_credits', true, NULL), ('b2c_family_free', 'family_pool', true, 6), ('b2c_family_free', 'messaging_paid', false, NULL)
ON CONFLICT DO NOTHING;

INSERT INTO permissions (code, description) VALUES ('pricing.manage', 'Manage pricing, plans, promo codes and credit adjustments') ON CONFLICT DO NOTHING;
INSERT INTO role_permissions (role_code, permission_code, qualifier) VALUES ('platform_admin', 'pricing.manage', 'step_up') ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------------
-- 2. The price list
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION cr_int_ok(v JSONB, lo BIGINT, hi BIGINT) RETURNS BOOLEAN LANGUAGE sql IMMUTABLE AS $$
  SELECT v IS NOT NULL AND jsonb_typeof(v) = 'number' AND (v::text)::numeric = trunc((v::text)::numeric) AND (v::text)::numeric BETWEEN lo AND hi $$;

-- NULL when the price list is acceptable, else the reason (plain words).
CREATE OR REPLACE FUNCTION cr_config_check(c JSONB) RETURNS TEXT LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE k TEXT; v JSONB; essential TEXT[] := ARRAY['emergency_guidance', 'safety_info', 'records_access', 'booking'];
BEGIN
  IF c IS NULL OR jsonb_typeof(c) <> 'object' THEN RETURN 'the price list must be an object'; END IF;
  FOREACH k IN ARRAY ARRAY['registration_credits', 'monthly_allowance', 'daily_allowance', 'low_credit_threshold'] LOOP
    IF NOT cr_int_ok(c->k, 0, 100000) THEN RETURN k || ' must be a whole number from 0 to 100000'; END IF;
  END LOOP;
  FOREACH k IN ARRAY ARRAY['registration_expiry_days', 'promo_expiry_days'] LOOP
    IF NOT cr_int_ok(c->k, 1, 730) THEN RETURN k || ' must be from 1 to 730 days'; END IF;
  END LOOP;
  IF coalesce(c->>'currency', '') <> 'INR' THEN RETURN 'the currency is INR'; END IF;
  IF jsonb_typeof(c->'actions') IS DISTINCT FROM 'object' THEN RETURN 'actions must list each action and its credits'; END IF;
  FOR k, v IN SELECT * FROM jsonb_each(c->'actions') LOOP
    IF k !~ '^[a-z][a-z_]{1,39}$' OR NOT cr_int_ok(v, 0, 1000) THEN RETURN 'each action costs a whole number of credits from 0 to 1000'; END IF;
  END LOOP;
  IF jsonb_typeof(c->'never_blocked') IS DISTINCT FROM 'array' OR NOT (c->'never_blocked') ?& essential THEN
    RETURN 'emergency guidance, safety information, records access and booking must stay on the never-blocked list';
  END IF;
  FOR k IN SELECT jsonb_array_elements_text(c->'never_blocked') LOOP
    IF coalesce((c->'actions'->>k)::int, 0) <> 0 THEN RETURN 'an action on the never-blocked list cannot cost credits'; END IF;
  END LOOP;
  IF jsonb_typeof(c->'plans') IS DISTINCT FROM 'object' OR NOT (c->'plans') ? 'b2c_free' THEN RETURN 'the plans must include b2c_free'; END IF;
  FOR k, v IN SELECT * FROM jsonb_each(c->'plans') LOOP
    IF NOT EXISTS (SELECT 1 FROM plans WHERE code = k AND audience = 'b2c') THEN RETURN 'each plan must be a patient plan in the catalogue'; END IF;
    IF NOT cr_int_ok(v->'price_paise', 0, 0) THEN RETURN 'every price is 0 during the pilot'; END IF;
    IF coalesce(v->>'kind', '') NOT IN ('individual', 'family') THEN RETURN 'a plan is individual or family'; END IF;
    IF NOT cr_int_ok(v->'monthly_allowance', 0, 100000) THEN RETURN 'a plan allowance is a whole number from 0 to 100000'; END IF;
    IF v->>'kind' = 'family' AND NOT cr_int_ok(v->'members', 2, 12) THEN RETURN 'a family plan has 2 to 12 members'; END IF;
  END LOOP;
  IF jsonb_typeof(coalesce(c->'topup_packs', '[]'::jsonb)) <> 'array' THEN RETURN 'top-up packs must be a list'; END IF;
  FOR v IN SELECT * FROM jsonb_array_elements(coalesce(c->'topup_packs', '[]'::jsonb)) LOOP
    IF coalesce(v->>'code', '') !~ '^[a-z][a-z0-9_]{2,30}$' OR NOT cr_int_ok(v->'credits', 1, 100000) THEN RETURN 'each top-up pack has a code and its credits'; END IF;
    IF NOT cr_int_ok(v->'price_paise', 0, 0) THEN RETURN 'every price is 0 during the pilot'; END IF;
  END LOOP;
  IF coalesce((c->'referral'->>'enabled')::boolean, true) THEN RETURN 'referral rewards stay disabled during the pilot'; END IF;
  RETURN NULL;
END $$;

-- The pilot price list (version 1, live). Written by cr_platform_base() (it carries tenant_id = platform_tenant(),
-- which a fresh database does not have while migrations run; see 0064 section 3); checked here at migration time.
CREATE OR REPLACE FUNCTION cr_pilot_config() RETURNS JSONB LANGUAGE sql IMMUTABLE AS $f$ SELECT $json${
  "currency": "INR",
  "registration_credits": 50,
  "registration_expiry_days": 365,
  "monthly_allowance": 30,
  "daily_allowance": 0,
  "promo_expiry_days": 90,
  "low_credit_threshold": 5,
  "actions": {"report_analysis": 2, "prescription_read": 1, "medicine_photo": 1, "advanced_voice": 1, "ask_library": 1, "message_doctor": 0,
              "emergency_guidance": 0, "safety_info": 0, "records_access": 0, "booking": 0},
  "never_blocked": ["emergency_guidance", "safety_info", "records_access", "booking"],
  "plans": {"b2c_free": {"kind": "individual", "price_paise": 0, "monthly_allowance": 30},
            "b2c_family_free": {"kind": "family", "price_paise": 0, "monthly_allowance": 60, "members": 6}},
  "topup_packs": [{"code": "pack_50", "credits": 50, "price_paise": 0}],
  "referral": {"enabled": false, "referrer_credits": 0, "referred_credits": 0}
}$json$::jsonb $f$;

DO $$ BEGIN
  IF cr_config_check(cr_pilot_config()) IS NOT NULL THEN RAISE EXCEPTION 'the pilot price list is invalid'; END IF;
END $$;

-- 0064's base rows plus the pilot price list (once: version 1 is never written again after a later version exists).
-- cr_platform_base() belongs to mb_definer since 0064 (0010 exemptions), so only mb_definer may replace it.
SET LOCAL ROLE mb_definer;
CREATE OR REPLACE FUNCTION cr_platform_base() RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  IF platform_tenant() IS NULL THEN RETURN; END IF;
  INSERT INTO credit_accounts (kind, system_key)
    SELECT 'system', k FROM unnest(ARRAY['registration', 'allowance', 'promo', 'referral', 'purchase', 'adjustment', 'usage', 'expiry']) AS k
  ON CONFLICT DO NOTHING;
  IF NOT EXISTS (SELECT 1 FROM pricing_versions) THEN
    INSERT INTO pricing_versions (version, status, config, note, approved_at) VALUES (1, 'live', cr_pilot_config(), 'Pilot price list (all prices 0)', now());
  END IF;
END $$;
REVOKE ALL ON FUNCTION cr_platform_base() FROM PUBLIC;
RESET ROLE;

CREATE OR REPLACE FUNCTION cr_live() RETURNS pricing_versions LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT * FROM pricing_versions WHERE status = 'live' $$;

-- Month and day boundaries in India time (the pilot's service zone).
CREATE OR REPLACE FUNCTION cr_month_start() RETURNS TIMESTAMPTZ LANGUAGE sql STABLE AS $$
  SELECT date_trunc('month', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata' $$;
-- The next month's start in India time (the month is added to the local date, not to a UTC instant).
CREATE OR REPLACE FUNCTION cr_month_end() RETURNS TIMESTAMPTZ LANGUAGE sql STABLE AS $$
  SELECT (date_trunc('month', now() AT TIME ZONE 'Asia/Kolkata') + interval '1 month') AT TIME ZONE 'Asia/Kolkata' $$;

-- ---------------------------------------------------------------------
-- 3. Accounts of a person
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION cr_sub_of(p_user UUID) RETURNS user_subscriptions LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT * FROM user_subscriptions WHERE payer_user_id = p_user AND status = 'active' $$;

-- The account a person's usage is charged to: the family pool while their family plan is active, else their own
-- account. The personal account is created on first use with the registration credits (once per person).
CREATE OR REPLACE FUNCTION cr_account_for(p_user UUID) RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE a UUID; f UUID; s user_subscriptions; cfg JSONB := (cr_live()).config;
BEGIN
  IF p_user IS NULL THEN RAISE EXCEPTION 'not_found: no account'; END IF;
  SELECT id INTO a FROM credit_accounts WHERE kind = 'user' AND owner_user_id = p_user;
  IF a IS NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('cr_account:' || p_user::text, 0));  -- two first requests at once
    INSERT INTO credit_accounts (kind, owner_user_id) VALUES ('user', p_user) ON CONFLICT DO NOTHING;
    SELECT id INTO a FROM credit_accounts WHERE kind = 'user' AND owner_user_id = p_user;
    PERFORM cr_grant(a, (cfg->>'registration_credits')::bigint, 'registration', 'registration', 'registration:' || p_user,
                     now() + make_interval(days => (cfg->>'registration_expiry_days')::int));
  END IF;
  s := cr_sub_of(p_user);
  IF s.kind IS DISTINCT FROM 'family' THEN RETURN a; END IF;
  SELECT id INTO f FROM credit_accounts WHERE kind = 'family' AND owner_user_id = p_user;
  IF f IS NULL THEN
    INSERT INTO credit_accounts (kind, owner_user_id) VALUES ('family', p_user) ON CONFLICT DO NOTHING;
    SELECT id INTO f FROM credit_accounts WHERE kind = 'family' AND owner_user_id = p_user;
  END IF;
  RETURN f;
END $$;

-- Lock the account, expire what is due and post this period's allowance (once per account and month or day).
CREATE OR REPLACE FUNCTION cr_prepare(p_account UUID) RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE acc credit_accounts; cfg JSONB := (cr_live()).config; s user_subscriptions; monthly BIGINT; daily BIGINT; d0 TIMESTAMPTZ;
BEGIN
  SELECT * INTO acc FROM credit_accounts WHERE id = p_account FOR UPDATE;
  IF acc.kind = 'system' OR acc.closed_at IS NOT NULL THEN RAISE EXCEPTION 'refused: this account cannot be used'; END IF;
  PERFORM cr_expire(p_account);
  s := cr_sub_of(acc.owner_user_id);
  monthly := coalesce((cfg->'plans'->coalesce(s.plan_code, 'b2c_free')->>'monthly_allowance')::bigint, (cfg->>'monthly_allowance')::bigint);
  IF acc.kind = 'family' AND coalesce(s.kind, '') <> 'family' THEN monthly := 0; END IF;  -- an ended family plan gets no new allowance
  PERFORM cr_grant(p_account, monthly, 'allowance', 'allowance', 'allowance:m:' || p_account || ':' || to_char(now() AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM'),
                   cr_month_end(), 'monthly');
  daily := (cfg->>'daily_allowance')::bigint;
  IF daily > 0 THEN
    d0 := date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata';
    PERFORM cr_grant(p_account, daily, 'allowance', 'allowance', 'allowance:d:' || p_account || ':' || to_char(now() AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD'),
                     d0 + interval '1 day', 'daily');
  END IF;
END $$;

-- Credits a family member used from a pool this month for one person (charges not refunded).
CREATE OR REPLACE FUNCTION cr_member_used(p_member UUID, p_account UUID) RETURNS BIGINT LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT coalesce(-sum(e.amount), 0)::bigint FROM credit_journal j JOIN credit_entries e ON e.journal_id = j.id AND e.account_id = p_account
   WHERE j.kind = 'usage' AND j.created_by = p_member AND j.created_at >= cr_month_start()
     AND NOT EXISTS (SELECT 1 FROM credit_journal r WHERE r.reverses = j.id) $$;

-- ---------------------------------------------------------------------
-- 4. Deductions and refunds (the API calls these around a paid action)
-- ---------------------------------------------------------------------
-- Charge p_action for the caller (p_patient NULL) or for a person (the person's payer: owner or guardian; a family
-- member acting for them is held to their monthly limit). p_key: the caller's Idempotency-Key for this action.
CREATE OR REPLACE FUNCTION cr_charge(p_action TEXT, p_patient UUID, p_key TEXT) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE cfg JSONB := (cr_live()).config; cost BIGINT; payer UUID; member UUID; rel TEXT; acct UUID; j credit_journal; jid UUID; bal BIGINT;
        lim INT; k TEXT; lang TEXT; words JSONB := '{"en": ["Credits running low", "Your MedBridge credits are running low. Safety information, emergency guidance, your records and booking never need credits."], "te": ["క్రెడిట్లు తక్కువగా ఉన్నాయి", "మీ MedBridge క్రెడిట్లు తక్కువగా ఉన్నాయి. భద్రతా సమాచారం, అత్యవసర మార్గదర్శనం, మీ రికార్డులు మరియు బుకింగ్ కు క్రెడిట్లు అవసరం లేదు."], "hi": ["क्रेडिट कम हैं", "आपके MedBridge क्रेडिट कम हैं। सुरक्षा जानकारी, आपातकालीन मार्गदर्शन, आपके रिकॉर्ड और बुकिंग के लिए क्रेडिट कभी नहीं लगते।"]}'::jsonb;
BEGIN
  IF ctx_user() IS NULL THEN RAISE EXCEPTION 'forbidden: please sign in'; END IF;
  IF p_action IS NULL OR NOT ((cfg->'actions') ? p_action OR (cfg->'never_blocked') ? p_action) THEN RAISE EXCEPTION 'refused: unknown action'; END IF;
  cost := CASE WHEN (cfg->'never_blocked') ? p_action THEN 0 ELSE coalesce((cfg->'actions'->>p_action)::bigint, 0) END;
  IF cost = 0 THEN
    RETURN jsonb_build_object('charged', 0, 'journal_id', NULL, 'never_blocked', (cfg->'never_blocked') ? p_action);
  END IF;
  IF p_key IS NULL OR length(p_key) < 8 OR length(p_key) > 120 THEN RAISE EXCEPTION 'refused: an Idempotency-Key is needed'; END IF;
  k := 'usage:' || ctx_user() || ':' || p_key;
  SELECT * INTO j FROM credit_journal WHERE idempotency_key = k;
  IF j.id IS NOT NULL THEN
    RETURN jsonb_build_object('charged', (SELECT coalesce(sum(amount), 0) FROM credit_entries WHERE journal_id = j.id AND account_id = cr_system('usage')),
                              'journal_id', j.id, 'replayed', true, 'refunded', EXISTS (SELECT 1 FROM credit_journal r WHERE r.reverses = j.id));
  END IF;
  IF p_patient IS NULL THEN
    payer := ctx_user();
  ELSE
    rel := pt_rel(p_patient);
    IF rel IS NULL THEN RAISE EXCEPTION 'not_found: no such person for you'; END IF;
    SELECT coalesce(x.owner_user_id, x.guardian_user_id) INTO payer FROM patients x WHERE x.id = p_patient;
    IF rel = 'family' THEN member := ctx_user(); END IF;
  END IF;
  acct := cr_account_for(payer);
  PERFORM cr_prepare(acct);
  -- the same key sent twice at once: the second waited for the account lock and now sees the first charge
  SELECT * INTO j FROM credit_journal WHERE idempotency_key = k;
  IF j.id IS NOT NULL THEN
    RETURN jsonb_build_object('charged', (SELECT coalesce(sum(amount), 0) FROM credit_entries WHERE journal_id = j.id AND account_id = cr_system('usage')),
                              'journal_id', j.id, 'replayed', true, 'refunded', EXISTS (SELECT 1 FROM credit_journal r WHERE r.reverses = j.id));
  END IF;
  IF member IS NOT NULL THEN
    SELECT f.monthly_credit_limit INTO lim FROM family_links f WHERE f.member_user_id = member AND f.patient_id = p_patient AND f.status = 'active';
    IF lim IS NOT NULL AND cr_member_used(member, acct) + cost > lim THEN
      RAISE EXCEPTION 'credits_limit: you have reached the credit limit this family plan gives you this month';
    END IF;
  END IF;
  bal := cr_balance(acct);
  IF bal < cost THEN RAISE EXCEPTION 'credits_needed: you do not have enough credits for this'; END IF;
  INSERT INTO credit_journal (idempotency_key, kind, action, patient_id, created_by) VALUES (k, 'usage', p_action, p_patient, ctx_user()) RETURNING id INTO jid;
  PERFORM cr_spend(jid, acct, cost, 'usage');
  bal := bal - cost;
  IF bal < (cfg->>'low_credit_threshold')::bigint AND NOT EXISTS (
       SELECT 1 FROM notification_outbox n WHERE n.recipient_user_id = payer AND n.template = 'credits_low' AND n.created_at > now() - interval '1 day') THEN
    SELECT CASE WHEN u.language::text IN ('te', 'hi') THEN u.language::text ELSE 'en' END INTO lang FROM users u WHERE u.id = payer;
    INSERT INTO notification_outbox (tenant_id, channel, recipient_user_id, template, subject, body, provider, created_by)
      VALUES (platform_tenant(), 'in_app', payer, 'credits_low', words->coalesce(lang, 'en')->>0, words->coalesce(lang, 'en')->>1, 'outbox', ctx_user());
  END IF;
  PERFORM adm_audit(platform_tenant(), 'credits.charge', 'credit_journal', jid::text,
    jsonb_build_object('action', p_action, 'credits', cost, 'by', CASE WHEN member IS NULL THEN 'payer' ELSE 'family' END), p_patient);
  RETURN jsonb_build_object('charged', cost, 'journal_id', jid, 'balance', bal, 'replayed', false);
END $$;

-- Automatic refund of the caller's own charge (the action failed or did not finish). Once per charge.
CREATE OR REPLACE FUNCTION cr_refund(p_journal UUID, p_reason TEXT) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE j credit_journal; r UUID;
BEGIN
  IF ctx_user() IS NULL THEN RAISE EXCEPTION 'forbidden: please sign in'; END IF;
  SELECT * INTO j FROM credit_journal WHERE id = p_journal;
  IF j.id IS NULL OR j.kind <> 'usage' OR j.created_by IS DISTINCT FROM ctx_user() THEN RAISE EXCEPTION 'not_found: no such charge'; END IF;
  IF p_reason NOT IN ('failed', 'incomplete', 'not_covered', 'cancelled') THEN RAISE EXCEPTION 'refused: unknown refund reason'; END IF;
  r := cr_reverse(j.id, p_reason);
  PERFORM adm_audit(platform_tenant(), 'credits.refund', 'credit_journal', r::text, jsonb_build_object('charge', j.id, 'action', j.action, 'reason', p_reason, 'auto', true), j.patient_id);
  RETURN jsonb_build_object('refund_id', r, 'charge_id', j.id);
END $$;

-- ---------------------------------------------------------------------
-- 5. What the person sees
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION cr_balance_json() RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE cfg JSONB := (cr_live()).config; acct UUID; s user_subscriptions; plan TEXT; bal BIGINT; members JSONB;
BEGIN
  IF ctx_user() IS NULL THEN RAISE EXCEPTION 'forbidden: please sign in'; END IF;
  acct := cr_account_for(ctx_user());  -- creates the personal account (and the registration credits) on first visit
  PERFORM cr_prepare(acct);
  s := cr_sub_of(ctx_user());
  plan := coalesce(s.plan_code, 'b2c_free');
  bal := cr_balance(acct);
  SELECT coalesce(jsonb_agg(jsonb_build_object('link_id', f.id, 'patient_id', f.patient_id, 'relationship', f.relationship, 'limit', f.monthly_credit_limit,
      'used', CASE WHEN s.kind = 'family' THEN cr_member_used(f.member_user_id, acct) ELSE 0 END) ORDER BY f.created_at), '[]'::jsonb) INTO members
    FROM family_links f WHERE f.status = 'active' AND is_owner(f.patient_id) AND f.member_user_id IS NOT NULL;
  RETURN jsonb_build_object(
    'balance', bal, 'account', (SELECT kind FROM credit_accounts WHERE id = acct), 'plan', plan,
    'plan_kind', coalesce(cfg->'plans'->plan->>'kind', 'individual'),
    'monthly_allowance', coalesce((cfg->'plans'->plan->>'monthly_allowance')::int, (cfg->>'monthly_allowance')::int),
    'low', bal < (cfg->>'low_credit_threshold')::bigint, 'low_threshold', (cfg->>'low_credit_threshold')::int,
    'expiring', coalesce((SELECT jsonb_agg(jsonb_build_object('credits', l.remaining, 'expires_at', l.expires_at, 'source', l.source) ORDER BY l.expires_at)
                            FROM credit_lots l WHERE l.account_id = acct AND l.remaining > 0 AND l.expires_at IS NOT NULL AND l.expires_at < now() + interval '31 days'), '[]'::jsonb),
    'prices', cfg->'actions', 'never_blocked', cfg->'never_blocked', 'free', true, 'pricing_version', (cr_live()).version,
    'entitlements', coalesce((SELECT jsonb_object_agg(pf.feature_key, jsonb_build_object('enabled', pf.enabled, 'limit', pf.limit_value)) FROM plan_features pf WHERE pf.plan_code = plan), '{}'::jsonb),
    'members', members);
END $$;

-- The caller's credit history (their own account and their family pool), newest first.
CREATE OR REPLACE FUNCTION cr_history(p_limit INT) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE out JSONB;
BEGIN
  IF ctx_user() IS NULL THEN RAISE EXCEPTION 'forbidden: please sign in'; END IF;
  SELECT coalesce(jsonb_agg(x ORDER BY x->>'created_at' DESC, x->>'id' DESC), '[]'::jsonb) INTO out FROM (
    SELECT jsonb_build_object('id', j.id, 'kind', j.kind, 'action', j.action, 'reference', CASE WHEN j.kind IN ('registration', 'allowance', 'promo', 'expiry') THEN j.reference END,
             'credits', sum(e.amount), 'account', a.kind, 'patient_id', j.patient_id, 'created_at', j.created_at, 'refund_of', j.reverses,
             'refunded', EXISTS (SELECT 1 FROM credit_journal r WHERE r.reverses = j.id),
             'expires_at', (SELECT l.expires_at FROM credit_lots l WHERE l.journal_id = j.id LIMIT 1)) AS x
      FROM credit_journal j JOIN credit_entries e ON e.journal_id = j.id JOIN credit_accounts a ON a.id = e.account_id
     WHERE a.kind IN ('user', 'family') AND a.owner_user_id = ctx_user()
     GROUP BY j.id, a.kind ORDER BY j.created_at DESC LIMIT least(greatest(coalesce(p_limit, 50), 1), 200)) q;
  PERFORM adm_audit(platform_tenant(), 'credits.history', 'credit_account', ctx_user()::text, jsonb_build_object('count', jsonb_array_length(out)));
  RETURN out;
END $$;

-- ---------------------------------------------------------------------
-- 6. Promo codes, subscriptions
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION cr_promo_redeem(p_code TEXT) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE pc promo_codes; acct UUID; j UUID; c TEXT := upper(trim(coalesce(p_code, '')));
BEGIN
  IF ctx_user() IS NULL THEN RAISE EXCEPTION 'forbidden: please sign in'; END IF;
  SELECT * INTO pc FROM promo_codes WHERE code = c FOR UPDATE;
  IF pc.id IS NULL OR NOT pc.active OR (pc.valid_until IS NOT NULL AND pc.valid_until <= now()) THEN RAISE EXCEPTION 'not_found: this code is not valid'; END IF;
  IF pc.kind = 'referral' THEN RAISE EXCEPTION 'not_found: this code is not valid'; END IF;
  IF EXISTS (SELECT 1 FROM promo_redemptions WHERE promo_id = pc.id AND user_id = ctx_user()) THEN RAISE EXCEPTION 'refused: you have already used this code'; END IF;
  IF pc.redeemed >= pc.max_redemptions THEN RAISE EXCEPTION 'refused: this code has been used up'; END IF;
  acct := cr_account_for(ctx_user());
  PERFORM cr_prepare(acct);
  j := cr_grant(acct, pc.credits, 'promo', 'promo', 'promo:' || pc.id || ':' || ctx_user(), now() + make_interval(days => pc.expiry_days), pc.code);
  INSERT INTO promo_redemptions (promo_id, user_id, journal_id) VALUES (pc.id, ctx_user(), j);
  UPDATE promo_codes SET redeemed = redeemed + 1 WHERE id = pc.id;
  PERFORM adm_audit(platform_tenant(), 'credits.promo.redeem', 'promo_code', pc.id::text, jsonb_build_object('credits', pc.credits, 'journal', j));
  RETURN jsonb_build_object('credits', pc.credits, 'expires_at', now() + make_interval(days => pc.expiry_days), 'balance', cr_balance(acct));
END $$;

CREATE OR REPLACE FUNCTION cr_subscription_get() RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE cfg JSONB := (cr_live()).config; s user_subscriptions;
BEGIN
  IF ctx_user() IS NULL THEN RAISE EXCEPTION 'forbidden: please sign in'; END IF;
  s := cr_sub_of(ctx_user());
  RETURN jsonb_build_object(
    'current', CASE WHEN s.id IS NULL THEN jsonb_build_object('plan_code', 'b2c_free', 'kind', 'individual', 'status', 'default', 'price_paise', 0)
                    ELSE jsonb_build_object('id', s.id, 'plan_code', s.plan_code, 'kind', s.kind, 'status', s.status, 'started_at', s.started_at, 'price_paise', s.price_paise) END,
    'plans', coalesce((SELECT jsonb_agg(jsonb_build_object('code', p.code, 'name', p.name, 'kind', cfg->'plans'->p.code->>'kind', 'price_paise', 0,
                         'monthly_allowance', (cfg->'plans'->p.code->>'monthly_allowance')::int, 'members', (cfg->'plans'->p.code->>'members')::int,
                         'features', coalesce((SELECT jsonb_object_agg(pf.feature_key, jsonb_build_object('enabled', pf.enabled, 'limit', pf.limit_value)) FROM plan_features pf WHERE pf.plan_code = p.code), '{}'::jsonb))
                       ORDER BY p.code) FROM plans p WHERE p.audience = 'b2c' AND p.is_public AND (cfg->'plans') ? p.code), '[]'::jsonb),
    'free', true, 'paid_plans', false);
END $$;

-- Choose a free plan (individual or family) and, for a family plan, the monthly limit of each family member.
-- p_limits: {"<family link id>": <credits a month> | null}; only links to the caller's own people.
CREATE OR REPLACE FUNCTION cr_subscription_set(p_plan TEXT, p_limits JSONB) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE cfg JSONB := (cr_live()).config; pv UUID := (cr_live()).id; s user_subscriptions; k TEXT; v JSONB; n INT := 0; kind TEXT;
BEGIN
  IF ctx_user() IS NULL THEN RAISE EXCEPTION 'forbidden: please sign in'; END IF;
  IF p_plan IS NULL OR NOT (cfg->'plans') ? p_plan OR NOT EXISTS (SELECT 1 FROM plans WHERE code = p_plan AND audience = 'b2c' AND is_public) THEN
    RAISE EXCEPTION 'not_found: no such plan';
  END IF;
  IF (cfg->'plans'->p_plan->>'price_paise')::bigint <> 0 THEN RAISE EXCEPTION 'payments_off: paid plans are not available during the pilot'; END IF;
  kind := cfg->'plans'->p_plan->>'kind';
  s := cr_sub_of(ctx_user());
  IF s.id IS NULL OR s.plan_code <> p_plan THEN
    UPDATE user_subscriptions SET status = 'ended', ended_at = now() WHERE id = s.id;
    INSERT INTO user_subscriptions (payer_user_id, kind, plan_code, pricing_version_id) VALUES (ctx_user(), kind, p_plan, pv) RETURNING * INTO s;
    PERFORM adm_audit(platform_tenant(), 'credits.subscription.set', 'user_subscription', s.id::text, jsonb_build_object('plan', p_plan, 'kind', kind, 'price_paise', 0));
  END IF;
  IF p_limits IS NOT NULL AND jsonb_typeof(p_limits) = 'object' THEN
    IF kind <> 'family' THEN RAISE EXCEPTION 'refused: member limits are part of a family plan'; END IF;
    FOR k, v IN SELECT * FROM jsonb_each(p_limits) LOOP
      IF jsonb_typeof(v) <> 'null' AND NOT cr_int_ok(v, 0, 100000) THEN RAISE EXCEPTION 'refused: a member limit is a whole number of credits from 0 to 100000'; END IF;
      UPDATE family_links f SET monthly_credit_limit = CASE WHEN jsonb_typeof(v) = 'null' THEN NULL ELSE (v::text)::int END
       WHERE f.id = adm_uuid(k) AND is_owner(f.patient_id);
      IF NOT FOUND THEN RAISE EXCEPTION 'not_found: no such family member'; END IF;
      n := n + 1;
    END LOOP;
    PERFORM adm_audit(platform_tenant(), 'credits.member_limits.set', 'user_subscription', s.id::text, jsonb_build_object('members', n));
  END IF;
  PERFORM cr_prepare(cr_account_for(ctx_user()));
  RETURN cr_subscription_get();
END $$;

-- ---------------------------------------------------------------------
-- 7. Platform Admin: pricing versions, plans, promo codes, adjustments, refunds (step-up on every change)
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION cr_adm_need(p_write BOOLEAN) RETURNS VOID LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  PERFORM adm_need('pricing.manage');
  PERFORM adm_platform();
  IF p_write THEN PERFORM adm_step_up(); END IF;
END $$;

CREATE OR REPLACE FUNCTION cr_adm_versions() RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  PERFORM cr_adm_need(false);
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', v.id, 'version', v.version, 'status', v.status, 'config', v.config, 'note', v.note,
      'created_by', v.created_by, 'created_at', v.created_at, 'approved_by', v.approved_by, 'approved_at', v.approved_at, 'retired_at', v.retired_at,
      'mine', v.created_by = ctx_user()) ORDER BY v.version DESC) FROM pricing_versions v), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION cr_adm_version_create(p_config JSONB, p_note TEXT) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE why TEXT; v pricing_versions;
BEGIN
  PERFORM cr_adm_need(true);
  why := cr_config_check(p_config);
  IF why IS NOT NULL THEN RAISE EXCEPTION 'refused: %', why; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('pricing_versions', 0));
  INSERT INTO pricing_versions (version, config, note, created_by)
    VALUES ((SELECT coalesce(max(version), 0) + 1 FROM pricing_versions), p_config, left(p_note, 200), ctx_user()) RETURNING * INTO v;
  PERFORM adm_audit(platform_tenant(), 'pricing.version.create', 'pricing_version', v.id::text, jsonb_build_object('version', v.version));
  RETURN jsonb_build_object('id', v.id, 'version', v.version, 'status', v.status);
END $$;

-- A second Platform Admin approves a draft: it becomes live and the live one is retired.
CREATE OR REPLACE FUNCTION cr_adm_version_approve(p_id UUID) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE v pricing_versions; old pricing_versions; why TEXT;
BEGIN
  PERFORM cr_adm_need(true);
  SELECT * INTO v FROM pricing_versions WHERE id = p_id FOR UPDATE;
  IF v.id IS NULL THEN RAISE EXCEPTION 'not_found: no such price list'; END IF;
  IF v.status <> 'draft' THEN RAISE EXCEPTION 'refused: only a draft can be approved'; END IF;
  IF v.created_by = ctx_user() THEN RAISE EXCEPTION 'forbidden: a second platform admin must approve a price list'; END IF;
  why := cr_config_check(v.config);
  IF why IS NOT NULL THEN RAISE EXCEPTION 'refused: %', why; END IF;
  SELECT * INTO old FROM pricing_versions WHERE status = 'live' FOR UPDATE;
  UPDATE pricing_versions SET status = 'retired', retired_at = now() WHERE id = old.id;
  UPDATE pricing_versions SET status = 'live', approved_by = ctx_user(), approved_at = now() WHERE id = v.id RETURNING * INTO v;
  PERFORM adm_audit(platform_tenant(), 'pricing.version.approve', 'pricing_version', v.id::text, jsonb_build_object('version', v.version, 'retired', old.version));
  RETURN jsonb_build_object('id', v.id, 'version', v.version, 'status', v.status, 'retired', old.version);
END $$;

CREATE OR REPLACE FUNCTION cr_adm_plans() RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  PERFORM cr_adm_need(false);
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('code', p.code, 'name', p.name, 'is_public', p.is_public, 'price_paise', p.price_paise,
      'in_live_price_list', ((cr_live()).config->'plans') ? p.code,
      'features', coalesce((SELECT jsonb_object_agg(pf.feature_key, jsonb_build_object('enabled', pf.enabled, 'limit', pf.limit_value)) FROM plan_features pf WHERE pf.plan_code = p.code), '{}'::jsonb))
      ORDER BY p.code) FROM plans p WHERE p.audience = 'b2c'), '[]'::jsonb);
END $$;

-- p: {"code": "b2c_...", "name": "...", "is_public": bool, "features": {"<key>": {"enabled": bool, "limit": int|null}}}
CREATE OR REPLACE FUNCTION cr_adm_plan_set(p JSONB) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE c TEXT := p->>'code'; k TEXT; v JSONB; existed BOOLEAN;
BEGIN
  PERFORM cr_adm_need(true);
  IF c IS NULL OR c !~ '^b2c_[a-z0-9_]{2,30}$' THEN RAISE EXCEPTION 'refused: a patient plan code starts with b2c_'; END IF;
  IF coalesce(length(trim(p->>'name')), 0) NOT BETWEEN 2 AND 60 THEN RAISE EXCEPTION 'refused: a plan needs a name'; END IF;
  IF p ? 'price_paise' AND NOT cr_int_ok(p->'price_paise', 0, 0) THEN RAISE EXCEPTION 'refused: every price is 0 during the pilot'; END IF;
  existed := EXISTS (SELECT 1 FROM plans WHERE code = c);
  IF existed AND NOT EXISTS (SELECT 1 FROM plans WHERE code = c AND audience = 'b2c') THEN RAISE EXCEPTION 'refused: only patient plans are managed here'; END IF;
  INSERT INTO plans (code, name, audience, is_public, price_paise) VALUES (c, trim(p->>'name'), 'b2c', coalesce((p->>'is_public')::boolean, false), NULL)
    ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, is_public = EXCLUDED.is_public;
  FOR k, v IN SELECT * FROM jsonb_each(coalesce(p->'features', '{}'::jsonb)) LOOP
    IF k !~ '^[a-z][a-z_]{1,39}$' OR (v ? 'limit' AND jsonb_typeof(v->'limit') <> 'null' AND NOT cr_int_ok(v->'limit', 0, 1000000)) THEN RAISE EXCEPTION 'refused: a feature has a name and an optional whole-number limit'; END IF;
    INSERT INTO plan_features (plan_code, feature_key, enabled, limit_value) VALUES (c, k, coalesce((v->>'enabled')::boolean, true), nullif(v->>'limit', '')::bigint)
      ON CONFLICT (plan_code, feature_key) DO UPDATE SET enabled = EXCLUDED.enabled, limit_value = EXCLUDED.limit_value;
  END LOOP;
  PERFORM adm_audit(platform_tenant(), 'pricing.plan.set', 'plan', c, jsonb_build_object('created', NOT existed, 'features', (SELECT count(*) FROM jsonb_object_keys(coalesce(p->'features', '{}'::jsonb)))));
  RETURN (SELECT x FROM jsonb_array_elements(cr_adm_plans()) x WHERE x->>'code' = c);
END $$;

CREATE OR REPLACE FUNCTION cr_adm_promos() RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  PERFORM cr_adm_need(false);
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'code', x.code, 'kind', x.kind, 'credits', x.credits, 'expiry_days', x.expiry_days,
      'max_redemptions', x.max_redemptions, 'redeemed', x.redeemed, 'valid_until', x.valid_until, 'active', x.active, 'created_at', x.created_at) ORDER BY x.created_at DESC)
    FROM promo_codes x), '[]'::jsonb);
END $$;

-- p: {"code", "credits", "expiry_days", "max_redemptions", "valid_until", "active", "kind"}; an existing code changes
-- only active, max_redemptions and valid_until.
CREATE OR REPLACE FUNCTION cr_adm_promo_set(p JSONB) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE c TEXT := upper(trim(coalesce(p->>'code', ''))); x promo_codes; kind TEXT := coalesce(p->>'kind', 'promo');
BEGIN
  PERFORM cr_adm_need(true);
  IF kind = 'referral' AND coalesce((p->>'active')::boolean, true) THEN RAISE EXCEPTION 'refused: referral rewards stay disabled during the pilot'; END IF;
  SELECT * INTO x FROM promo_codes WHERE code = c FOR UPDATE;
  IF x.id IS NULL THEN
    INSERT INTO promo_codes (code, kind, credits, expiry_days, max_redemptions, valid_until, active, created_by)
      VALUES (c, kind, (p->>'credits')::int, coalesce((p->>'expiry_days')::int, ((cr_live()).config->>'promo_expiry_days')::int), coalesce((p->>'max_redemptions')::int, 100),
              (p->>'valid_until')::timestamptz, coalesce((p->>'active')::boolean, true), ctx_user()) RETURNING * INTO x;
    PERFORM adm_audit(platform_tenant(), 'pricing.promo.create', 'promo_code', x.id::text, jsonb_build_object('credits', x.credits, 'kind', x.kind, 'max', x.max_redemptions));
  ELSE
    UPDATE promo_codes SET active = coalesce((p->>'active')::boolean, active), max_redemptions = coalesce((p->>'max_redemptions')::int, max_redemptions),
           valid_until = CASE WHEN p ? 'valid_until' THEN (p->>'valid_until')::timestamptz ELSE valid_until END
     WHERE id = x.id RETURNING * INTO x;
    PERFORM adm_audit(platform_tenant(), 'pricing.promo.update', 'promo_code', x.id::text, jsonb_build_object('active', x.active, 'max', x.max_redemptions));
  END IF;
  RETURN jsonb_build_object('id', x.id, 'code', x.code, 'kind', x.kind, 'credits', x.credits, 'active', x.active, 'max_redemptions', x.max_redemptions, 'redeemed', x.redeemed);
END $$;

-- Add (a new lot) or remove (spent to the adjustment account) credits for one person, with a reason code.
CREATE OR REPLACE FUNCTION cr_adm_adjust(p_user UUID, p_credits BIGINT, p_reason TEXT, p_key TEXT, p_days INT) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE acct UUID; j UUID; k TEXT;
BEGIN
  PERFORM cr_adm_need(true);
  IF p_reason NOT IN ('goodwill', 'correction', 'support', 'test') THEN RAISE EXCEPTION 'refused: choose a reason'; END IF;
  IF p_credits IS NULL OR p_credits = 0 OR abs(p_credits) > 10000 THEN RAISE EXCEPTION 'refused: an adjustment is from 1 to 10000 credits, added or removed'; END IF;
  IF NOT EXISTS (SELECT 1 FROM users WHERE id = p_user AND status = 'active') THEN RAISE EXCEPTION 'not_found: no such person'; END IF;
  IF p_key IS NULL OR length(p_key) < 8 OR length(p_key) > 120 THEN RAISE EXCEPTION 'refused: an Idempotency-Key is needed'; END IF;
  k := 'adjust:' || ctx_user() || ':' || p_key;
  SELECT id INTO j FROM credit_journal WHERE idempotency_key = k;
  IF j IS NULL THEN
    acct := cr_account_for(p_user);
    PERFORM cr_prepare(acct);
    IF p_credits > 0 THEN
      j := cr_grant(acct, p_credits, 'adjustment', 'adjustment', k, now() + make_interval(days => least(greatest(coalesce(p_days, 365), 1), 730)), p_reason);
    ELSE
      IF cr_balance(acct) < -p_credits THEN RAISE EXCEPTION 'refused: the person does not have that many credits'; END IF;
      INSERT INTO credit_journal (idempotency_key, kind, reference, created_by) VALUES (k, 'adjustment', p_reason, ctx_user()) RETURNING id INTO j;
      PERFORM cr_spend(j, acct, -p_credits, 'adjustment');
    END IF;
    PERFORM adm_audit(platform_tenant(), 'credits.adjust', 'credit_journal', j::text, jsonb_build_object('user', p_user, 'credits', p_credits, 'reason', p_reason));
  ELSE
    acct := cr_account_for(p_user);
  END IF;
  RETURN jsonb_build_object('journal_id', j, 'balance', cr_balance(acct));
END $$;

CREATE OR REPLACE FUNCTION cr_adm_refund(p_journal UUID, p_reason TEXT) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE j credit_journal; r UUID;
BEGIN
  PERFORM cr_adm_need(true);
  IF p_reason NOT IN ('failed', 'incomplete', 'complaint', 'support') THEN RAISE EXCEPTION 'refused: choose a reason'; END IF;
  SELECT * INTO j FROM credit_journal WHERE id = p_journal;
  IF j.id IS NULL OR j.kind <> 'usage' THEN RAISE EXCEPTION 'not_found: no such charge'; END IF;
  r := cr_reverse(j.id, p_reason);
  PERFORM adm_audit(platform_tenant(), 'credits.refund', 'credit_journal', r::text, jsonb_build_object('charge', j.id, 'action', j.action, 'reason', p_reason, 'auto', false), j.patient_id);
  RETURN jsonb_build_object('refund_id', r, 'charge_id', j.id);
END $$;

-- ---------------------------------------------------------------------
-- 8. Privileges
-- ---------------------------------------------------------------------
-- cr_int_ok, cr_month_start and cr_month_end are pure helpers (no data): left executable, as every definer function calls them.
REVOKE ALL ON FUNCTION cr_config_check(JSONB), cr_live(), cr_sub_of(UUID), cr_account_for(UUID), cr_prepare(UUID),
  cr_member_used(UUID, UUID), cr_charge(TEXT, UUID, TEXT), cr_refund(UUID, TEXT), cr_balance_json(), cr_history(INT), cr_promo_redeem(TEXT), cr_subscription_get(),
  cr_subscription_set(TEXT, JSONB), cr_adm_need(BOOLEAN), cr_adm_versions(), cr_adm_version_create(JSONB, TEXT), cr_adm_version_approve(UUID), cr_adm_plans(),
  cr_adm_plan_set(JSONB), cr_adm_promos(), cr_adm_promo_set(JSONB), cr_adm_adjust(UUID, BIGINT, TEXT, TEXT, INT), cr_adm_refund(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cr_charge(TEXT, UUID, TEXT), cr_refund(UUID, TEXT), cr_balance_json(), cr_history(INT), cr_promo_redeem(TEXT), cr_subscription_get(),
  cr_subscription_set(TEXT, JSONB), cr_adm_versions(), cr_adm_version_create(JSONB, TEXT), cr_adm_version_approve(UUID), cr_adm_plans(), cr_adm_plan_set(JSONB),
  cr_adm_promos(), cr_adm_promo_set(JSONB), cr_adm_adjust(UUID, BIGINT, TEXT, TEXT, INT), cr_adm_refund(UUID, TEXT) TO mb_app;
-- cr_pilot_config() stays callable: fixed pilot values, no data. cr_platform_base() is revoked from PUBLIC above.
SELECT mb_meta.apply_definer_exemptions();
SET LOCAL ROLE mb_definer;  -- as in 0064: the owner of cr_platform_base(), seeing the new tables through zz_definer_all
SELECT cr_platform_base();
RESET ROLE;
