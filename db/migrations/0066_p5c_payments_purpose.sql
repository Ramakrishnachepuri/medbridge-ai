-- MedBridge SaaS | 0066 (P5.C payments for credits and plans, Track B; number provisional until merge).
-- Owner approval 2026-12-28 19:37 CST section 10; frozen baseline v1.0 rows 7.5, 7.6 and 7.16; EXECUTION-PLAN
-- section 9. No new table.
--
-- payments (0001) was tied to an appointment. It gains a purpose (appointment, credit_topup, subscription): an
-- appointment payment keeps its appointment, a top-up or plan payment has none and carries the credits it buys.
-- Provider values for Stripe test and live are allowed in the schema (the adapters stay disabled: live modes are
-- never selectable, F0); webhook_events.source gains 'stripe'. Nothing here takes money: every price is 0 in the
-- pilot and SAAS_FLAG_REAL_PAYMENTS stays off (start-up refuses it on), so no top-up or plan payment row is written.
--
-- cr_webhook_payment: the one path a verified gateway event takes into the database (the API checks the signature
-- first and never stores an event whose signature failed). Exactly once per (source, event id); a captured top-up
-- whose amount and currency match its order credits the payer once (idempotency key purchase:<payment id>).
SET search_path = mb, public;

ALTER TABLE payments ALTER COLUMN appointment_id DROP NOT NULL;
ALTER TABLE payments ADD COLUMN purpose TEXT NOT NULL DEFAULT 'appointment' CHECK (purpose IN ('appointment', 'credit_topup', 'subscription'));
ALTER TABLE payments ADD COLUMN credits INTEGER CHECK (credits BETWEEN 1 AND 100000);
ALTER TABLE payments ADD CONSTRAINT payments_purpose_shape CHECK (
  (purpose = 'appointment' AND appointment_id IS NOT NULL AND credits IS NULL)
  OR (purpose = 'credit_topup' AND appointment_id IS NULL AND credits IS NOT NULL)
  OR (purpose = 'subscription' AND appointment_id IS NULL));
ALTER TABLE payments DROP CONSTRAINT payments_provider_check;
ALTER TABLE payments ADD CONSTRAINT payments_provider_check CHECK (provider IN ('mock', 'razorpay_test', 'razorpay_live', 'doctor_direct_link', 'stripe_test', 'stripe_live'));
ALTER TABLE webhook_events DROP CONSTRAINT webhook_events_source_check;
ALTER TABLE webhook_events ADD CONSTRAINT webhook_events_source_check CHECK (source IN ('razorpay', 'whatsapp', 'email', 'esign', 'stripe'));

-- p: {"type", "order_id", "payment_id", "amount_paise", "currency"} from a webhook whose signature the API verified.
CREATE OR REPLACE FUNCTION cr_webhook_payment(p_source TEXT, p_event TEXT, p_sha BYTEA, p JSONB) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE ev UUID; pay payments; j UUID; acct UUID;
BEGIN
  IF p_source NOT IN ('razorpay', 'stripe') THEN RAISE EXCEPTION 'refused: unknown source'; END IF;
  IF p_event IS NULL OR length(p_event) NOT BETWEEN 4 AND 100 THEN RAISE EXCEPTION 'refused: an event id is needed'; END IF;
  INSERT INTO webhook_events (source, provider_event_id, signature_ok, event_type, payload_sha256, payload_min)
    VALUES (p_source, p_event, true, left(coalesce(p->>'type', 'unknown'), 60), p_sha,
            jsonb_build_object('order_id', left(p->>'order_id', 60), 'payment_id', left(p->>'payment_id', 60), 'amount_paise', p->'amount_paise', 'currency', left(p->>'currency', 3)))
    ON CONFLICT (source, provider_event_id) DO NOTHING RETURNING id INTO ev;
  IF ev IS NULL THEN
    RETURN jsonb_build_object('duplicate', true, 'outcome', 'already_received');
  END IF;
  IF coalesce(p->>'type', '') NOT IN ('payment.captured', 'payment_intent.succeeded') THEN
    UPDATE webhook_events SET processed_at = now(), attempts = attempts + 1 WHERE id = ev;
    RETURN jsonb_build_object('duplicate', false, 'outcome', 'ignored');
  END IF;
  SELECT * INTO pay FROM payments WHERE provider_order_id = p->>'order_id' AND purpose IN ('credit_topup', 'subscription') FOR UPDATE;
  IF pay.id IS NULL THEN
    UPDATE webhook_events SET processed_at = now(), attempts = attempts + 1 WHERE id = ev;
    PERFORM adm_audit(platform_tenant(), 'payments.webhook', 'webhook_event', ev::text, jsonb_build_object('source', p_source, 'outcome', 'no_matching_order'));
    RETURN jsonb_build_object('duplicate', false, 'outcome', 'no_matching_order');
  END IF;
  IF pay.amount_paise <> (p->>'amount_paise')::bigint OR pay.currency <> upper(coalesce(p->>'currency', '')) THEN
    UPDATE webhook_events SET processed_at = now(), attempts = attempts + 1, tenant_id = pay.tenant_id WHERE id = ev;
    PERFORM adm_audit(platform_tenant(), 'payments.webhook', 'payment', pay.id::text, jsonb_build_object('source', p_source, 'outcome', 'amount_mismatch'), NULL, 'denied');
    RETURN jsonb_build_object('duplicate', false, 'outcome', 'amount_mismatch');
  END IF;
  UPDATE payments SET status = 'captured', provider_payment_id = coalesce(provider_payment_id, left(p->>'payment_id', 100)), updated_at = now() WHERE id = pay.id;
  IF pay.purpose = 'credit_topup' THEN
    acct := cr_account_for(pay.payer_user_id);
    j := cr_grant(acct, pay.credits, 'purchase', 'purchase', 'purchase:' || pay.id, now() + make_interval(days => ((cr_live()).config->>'registration_expiry_days')::int), 'topup');
  END IF;
  UPDATE webhook_events SET processed_at = now(), attempts = attempts + 1, tenant_id = pay.tenant_id WHERE id = ev;
  PERFORM adm_audit(platform_tenant(), 'payments.webhook', 'payment', pay.id::text, jsonb_build_object('source', p_source, 'outcome', 'captured', 'credits', pay.credits, 'journal', j));
  RETURN jsonb_build_object('duplicate', false, 'outcome', 'captured', 'payment_id', pay.id, 'journal_id', j);
END $$;

-- A refused event (bad signature, unreadable body): one audit row, nothing else stored (a forged event id must
-- never block the real event).
CREATE OR REPLACE FUNCTION cr_webhook_refused(p_source TEXT, p_reason TEXT) RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  IF p_source NOT IN ('razorpay', 'stripe') OR p_reason NOT IN ('bad_signature', 'bad_body', 'not_activated') THEN RAISE EXCEPTION 'refused: unknown source or reason'; END IF;
  PERFORM adm_audit(platform_tenant(), 'payments.webhook', 'webhook_event', NULL, jsonb_build_object('source', p_source, 'reason', p_reason), NULL, 'denied');
END $$;

REVOKE ALL ON FUNCTION cr_webhook_payment(TEXT, TEXT, BYTEA, JSONB), cr_webhook_refused(TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cr_webhook_payment(TEXT, TEXT, BYTEA, JSONB), cr_webhook_refused(TEXT, TEXT) TO mb_app;

-- ---------------------------------------------------------------------
-- Account close (row 7.16, data rights): the ledger keeps every movement, but no longer points at the person
-- ---------------------------------------------------------------------
-- The existing close path (pt_close_account -> rights_close_core, 0021) marks the users row 'deleted'; in the same
-- transaction this trigger removes the ledger's personal links: the person's credit accounts lose their owner and are
-- closed, the journal rows lose created_by (only where the person made them) and patient_id (only the person's own
-- profiles and the profiles they looked after), and their plan ends. Amounts, legs, lots and journal ids never change,
-- so every journal still sums to zero; who adjusted or refunded (a Platform Admin) stays, and the audit log keeps one
-- row with the counts. Credits left on a closed account can never be spent (nobody owns it).
CREATE OR REPLACE FUNCTION cr_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- the one change allowed: cr_on_user_closed() removing a journal row's personal links, nothing else
  -- nested IF: PL/pgSQL AND does not short-circuit, and credit_entries has no created_by column
  IF TG_OP = 'UPDATE' AND TG_TABLE_NAME = 'credit_journal' THEN
    IF current_setting('mb.cr_pseudonymise', true) = 'on'
       AND (NEW.created_by IS NULL OR NEW.created_by = OLD.created_by) AND (NEW.patient_id IS NULL OR NEW.patient_id = OLD.patient_id)
       AND (to_jsonb(NEW) - 'created_by' - 'patient_id') = (to_jsonb(OLD) - 'created_by' - 'patient_id') THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'refused: the credit ledger is append-only';
END $$;
REVOKE ALL ON FUNCTION cr_append_only() FROM PUBLIC;

CREATE OR REPLACE FUNCTION cr_on_user_closed() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE accts UUID[]; pats UUID[]; na INT; nj INT; ns INT;
BEGIN
  SELECT coalesce(array_agg(id), '{}') INTO accts FROM credit_accounts WHERE owner_user_id = NEW.id;
  SELECT coalesce(array_agg(id), '{}') INTO pats FROM patients WHERE NEW.id IN (owner_user_id, guardian_user_id);
  PERFORM set_config('mb.cr_pseudonymise', 'on', true);
  UPDATE credit_journal SET created_by = CASE WHEN created_by = NEW.id THEN NULL ELSE created_by END,
                            patient_id = CASE WHEN patient_id = ANY (pats) THEN NULL ELSE patient_id END
   WHERE created_by = NEW.id OR patient_id = ANY (pats);
  GET DIAGNOSTICS nj = ROW_COUNT;
  PERFORM set_config('mb.cr_pseudonymise', 'off', true);
  UPDATE credit_accounts SET owner_user_id = NULL, closed_at = coalesce(closed_at, now()) WHERE id = ANY (accts);
  GET DIAGNOSTICS na = ROW_COUNT;
  UPDATE user_subscriptions SET status = 'ended', ended_at = coalesce(ended_at, now()) WHERE payer_user_id = NEW.id AND status = 'active';
  GET DIAGNOSTICS ns = ROW_COUNT;
  IF na + nj + ns > 0 THEN
    PERFORM adm_audit(platform_tenant(), 'credits.pseudonymise', 'user', NEW.id::text, jsonb_build_object('accounts', na, 'journals', nj, 'plans_ended', ns), NULL);
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION cr_on_user_closed() FROM PUBLIC;
CREATE TRIGGER users_p5c_close AFTER UPDATE OF status ON users FOR EACH ROW
  WHEN (NEW.status = 'deleted' AND OLD.status IS DISTINCT FROM 'deleted') EXECUTE FUNCTION cr_on_user_closed();
SELECT mb_meta.apply_definer_exemptions();
