-- MedBridge SaaS | down path for 0066, 0065 and 0064 (P5.C credits, plans and payments). NOT a migration: migrate.py
-- never runs this folder. Run it by hand, as the migration owner, in ONE transaction (-1), only after the owner
-- approves a rollback (ROLLBACK-P5C.md):
--
--   psql "$SAAS_DATABASE_URL" -v ON_ERROR_STOP=1 -1 -f db/rollback/0064_0066_p5c_credits.down.sql
--
-- The ledger is a financial record, so it refuses while the ledger holds any movement, any subscription, promo code
-- or redemption exists, a pricing version other than the pilot version 1 exists, a family member limit is set, or a
-- top-up or plan payment exists. To discard them on purpose (after an export), run it in one transaction after:
--   SET LOCAL mb.p5c_down = 'discard';
-- What it puts back: payments and webhook_events exactly as before 0066 (appointment_id NOT NULL, no purpose or
-- credits, the provider and source checks), family_links without monthly_credit_limit, no cr_* function and no tenants_p5c_base or users_p5c_close trigger, none of
-- the eight tables (with their tenant_id columns and forced row level security), the b2c_family_free plan, its entitlements and the pricing.manage permission removed, and the
-- three ledger rows removed so migrate.py can apply 0064 to 0066 again. Kept on purpose: every audit row and the
-- in-app notices already sent (fixed words only).
SET search_path = mb, public;

DROP TRIGGER IF EXISTS tenants_p5c_base ON mb.tenants;
DROP TRIGGER IF EXISTS users_p5c_close ON mb.users;
DROP TRIGGER IF EXISTS credit_entries_zero_sum ON mb.credit_entries;
DROP TRIGGER IF EXISTS credit_entries_append_only ON mb.credit_entries;
DROP TRIGGER IF EXISTS credit_journal_append_only ON mb.credit_journal;
DROP TRIGGER IF EXISTS credit_lots_guard ON mb.credit_lots;

SET LOCAL ROLE mb_definer;
DO $$
DECLARE moves BIGINT; subs BIGINT; codes BIGINT; versions BIGINT; limits BIGINT; pays BIGINT;
BEGIN
  SELECT count(*) INTO moves FROM mb.credit_journal;
  SELECT count(*) INTO subs FROM mb.user_subscriptions;
  SELECT count(*) INTO codes FROM mb.promo_codes;
  SELECT count(*) INTO versions FROM mb.pricing_versions WHERE version <> 1;
  SELECT count(*) INTO limits FROM mb.family_links WHERE monthly_credit_limit IS NOT NULL;
  SELECT count(*) INTO pays FROM mb.payments WHERE purpose <> 'appointment';
  IF (moves + subs + codes + versions + limits + pays) > 0 AND coalesce(current_setting('mb.p5c_down', true), '') <> 'discard' THEN
    RAISE EXCEPTION 'p5c down refused: the ledger holds % movements, % subscriptions, % promo codes, % new price lists, % member limits and % credit payments; export them, then SET LOCAL mb.p5c_down = ''discard''',
      moves, subs, codes, versions, limits, pays;
  END IF;
  DELETE FROM mb.promo_redemptions;
  DELETE FROM mb.promo_codes;
  DELETE FROM mb.user_subscriptions;
  DELETE FROM mb.credit_entries;
  DELETE FROM mb.credit_lots;
  DELETE FROM mb.credit_journal;
  DELETE FROM mb.credit_accounts;
  DELETE FROM mb.pricing_versions;
  DELETE FROM mb.webhook_events WHERE source = 'stripe';
  DELETE FROM mb.payments WHERE purpose <> 'appointment';
END $$;
RESET ROLE;

-- 0066
DROP FUNCTION IF EXISTS mb.cr_webhook_payment(TEXT, TEXT, BYTEA, JSONB);
DROP FUNCTION IF EXISTS mb.cr_webhook_refused(TEXT, TEXT);
DROP FUNCTION IF EXISTS mb.cr_on_user_closed();
ALTER TABLE mb.webhook_events DROP CONSTRAINT webhook_events_source_check;
ALTER TABLE mb.webhook_events ADD CONSTRAINT webhook_events_source_check CHECK (source IN ('razorpay','whatsapp','email','esign'));
ALTER TABLE mb.payments DROP CONSTRAINT payments_provider_check;
ALTER TABLE mb.payments ADD CONSTRAINT payments_provider_check CHECK (provider IN ('mock','razorpay_test','razorpay_live','doctor_direct_link'));
ALTER TABLE mb.payments DROP CONSTRAINT payments_purpose_shape;
ALTER TABLE mb.payments DROP COLUMN credits;
ALTER TABLE mb.payments DROP COLUMN purpose;
ALTER TABLE mb.payments ALTER COLUMN appointment_id SET NOT NULL;

-- 0065
DROP FUNCTION IF EXISTS mb.cr_adm_refund(UUID, TEXT), mb.cr_adm_adjust(UUID, BIGINT, TEXT, TEXT, INT), mb.cr_adm_promo_set(JSONB), mb.cr_adm_promos(),
  mb.cr_adm_plan_set(JSONB), mb.cr_adm_plans(), mb.cr_adm_version_approve(UUID), mb.cr_adm_version_create(JSONB, TEXT), mb.cr_adm_versions(), mb.cr_adm_need(BOOLEAN),
  mb.cr_subscription_set(TEXT, JSONB), mb.cr_subscription_get(), mb.cr_promo_redeem(TEXT), mb.cr_history(INT), mb.cr_balance_json(), mb.cr_refund(UUID, TEXT),
  mb.cr_charge(TEXT, UUID, TEXT), mb.cr_member_used(UUID, UUID), mb.cr_prepare(UUID), mb.cr_account_for(UUID), mb.cr_sub_of(UUID), mb.cr_month_start(), mb.cr_month_end(), mb.cr_live(),
  mb.cr_config_check(JSONB), mb.cr_int_ok(JSONB, BIGINT, BIGINT), mb.cr_pilot_config();
DROP TABLE mb.promo_redemptions, mb.promo_codes, mb.user_subscriptions, mb.pricing_versions;
ALTER TABLE mb.family_links DROP COLUMN monthly_credit_limit;
DELETE FROM mb.role_permissions WHERE permission_code = 'pricing.manage';
DELETE FROM mb.permissions WHERE code = 'pricing.manage';
DELETE FROM mb.plan_features WHERE (plan_code = 'b2c_family_free') OR (plan_code = 'b2c_free' AND feature_key IN ('ai_credits', 'family_pool', 'messaging_paid'));
DELETE FROM mb.plans WHERE code = 'b2c_family_free';

-- 0064
DROP FUNCTION IF EXISTS mb.cr_reverse(UUID, TEXT), mb.cr_expire(UUID), mb.cr_spend(UUID, UUID, BIGINT, TEXT), mb.cr_grant(UUID, BIGINT, TEXT, TEXT, TEXT, TIMESTAMPTZ, TEXT),
  mb.cr_balance(UUID), mb.cr_system(TEXT);
DROP TABLE mb.credit_entries, mb.credit_lots, mb.credit_journal, mb.credit_accounts;
DROP FUNCTION IF EXISTS mb.cr_lot_guard(), mb.cr_append_only(), mb.cr_zero_sum(), mb.cr_on_platform_tenant(), mb.cr_platform_base();

DELETE FROM mb_meta.schema_migrations WHERE version IN ('migrations/0064_p5c_credits_ledger.sql', 'migrations/0065_p5c_plans_pricing_promos.sql', 'migrations/0066_p5c_payments_purpose.sql');
