-- MedBridge SaaS | 0064 (P5.C credits ledger, Track B; number provisional until merge, after Message a Doctor 0062).
-- Owner approval 2026-12-28 19:37 CST section 10 (credits, subscriptions, payments), frozen baseline v1.0 rows 7.1 to
-- 7.16, 11.7 and 14.15; ASSESSMENT 23.4; EXECUTION-PLAN section 9. Synthetic data only outside production.
--
-- Four new tables (the double-entry credit ledger; credits are units of AI usage, never money):
-- * credit_accounts: one per person ('user'), one family pool per payer ('family'), and the system accounts that
--   are the other side of every movement ('system': registration, allowance, promo, referral, purchase, adjustment,
--   usage, expiry). A personal account never goes below 0 (it is the sum of its lots).
-- * credit_journal: one row per movement, with a UNIQUE idempotency key (a repeated request never charges twice).
-- * credit_entries: the legs of a journal; amount BIGINT <> 0; a DEFERRED constraint trigger refuses a journal
--   whose legs do not sum to 0 at commit (zero-sum, double entry).
-- * credit_lots: every grant to a person or a pool is a lot with its own expiry; spending takes the lot that
--   expires first; an expired lot's remainder moves to the system 'expiry' account by a journal.
--
-- Rules held here (SECURITY DEFINER functions; the API role has no grant on any of the four tables):
-- * ledger rows are never changed or deleted (append-only triggers); lots change only their remainder;
-- * the price list (actions and their credits, allowances, expiry, plans) is read from the live pricing version
--   (0065); actions on the never-blocked list (emergency guidance, safety information, records access, booking)
--   always cost 0 and are never refused for credits;
-- * a deduction locks the account, expires due lots, posts the period allowance once, checks the family member's
--   monthly limit (0065) and the balance, then spends lots in expiry order; a failed action is refunded
--   automatically by the API (cr_refund, once per journal);
-- * every movement writes an audit row with ids, action codes and counts only.
-- Functions that read the pricing version or subscriptions live in 0065 (they need its tables).
SET search_path = mb, public;

-- ---------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------
CREATE TABLE credit_accounts (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      UUID NOT NULL DEFAULT platform_tenant() REFERENCES tenants(id),
  kind           TEXT NOT NULL CHECK (kind IN ('user', 'family', 'system')),
  owner_user_id  UUID REFERENCES users(id),
  system_key     TEXT CHECK (system_key IN ('registration', 'allowance', 'promo', 'referral', 'purchase', 'adjustment', 'usage', 'expiry')),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at      TIMESTAMPTZ,
  CHECK ((kind = 'system') = (system_key IS NOT NULL)),
  CHECK (kind = 'system' OR owner_user_id IS NOT NULL OR closed_at IS NOT NULL)
);
CREATE UNIQUE INDEX credit_accounts_one_per_owner ON credit_accounts (kind, owner_user_id) WHERE kind IN ('user', 'family') AND owner_user_id IS NOT NULL;
CREATE UNIQUE INDEX credit_accounts_one_system ON credit_accounts (system_key) WHERE kind = 'system';

CREATE TABLE credit_journal (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      UUID NOT NULL DEFAULT platform_tenant() REFERENCES tenants(id),
  idempotency_key  TEXT NOT NULL UNIQUE CHECK (length(idempotency_key) BETWEEN 8 AND 200),
  kind             TEXT NOT NULL CHECK (kind IN ('registration', 'allowance', 'usage', 'refund', 'expiry', 'promo', 'referral', 'purchase', 'adjustment', 'subscription')),
  action           TEXT CHECK (action ~ '^[a-z][a-z_]{1,39}$'),
  reference        TEXT CHECK (length(reference) <= 100),
  reverses         UUID REFERENCES credit_journal(id),
  patient_id       UUID REFERENCES patients(id),
  created_by       UUID REFERENCES users(id),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((kind = 'refund') = (reverses IS NOT NULL))
);
CREATE UNIQUE INDEX credit_journal_one_refund ON credit_journal (reverses) WHERE reverses IS NOT NULL;
CREATE INDEX credit_journal_by_creator ON credit_journal (created_by, created_at DESC);

CREATE TABLE credit_lots (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      UUID NOT NULL DEFAULT platform_tenant() REFERENCES tenants(id),
  account_id  UUID NOT NULL REFERENCES credit_accounts(id),
  journal_id  UUID NOT NULL REFERENCES credit_journal(id),
  source      TEXT NOT NULL CHECK (source IN ('registration', 'allowance', 'promo', 'referral', 'purchase', 'adjustment')),
  amount      BIGINT NOT NULL CHECK (amount > 0 AND amount <= 1000000),
  remaining   BIGINT NOT NULL CHECK (remaining >= 0),
  expires_at  TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (remaining <= amount)
);
CREATE INDEX credit_lots_spend ON credit_lots (account_id, expires_at) WHERE remaining > 0;

CREATE TABLE credit_entries (
  id          BIGSERIAL PRIMARY KEY,
  tenant_id      UUID NOT NULL DEFAULT platform_tenant() REFERENCES tenants(id),
  journal_id  UUID NOT NULL REFERENCES credit_journal(id),
  account_id  UUID NOT NULL REFERENCES credit_accounts(id),
  amount      BIGINT NOT NULL CHECK (amount <> 0 AND abs(amount) <= 1000000),
  lot_id      UUID REFERENCES credit_lots(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX credit_entries_by_account ON credit_entries (account_id, created_at);
CREATE INDEX credit_entries_by_journal ON credit_entries (journal_id);

-- Zero-sum: checked at commit for every journal that got a leg (two legs at least, summing to 0).
CREATE OR REPLACE FUNCTION cr_zero_sum() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE s BIGINT; n INT;
BEGIN
  SELECT coalesce(sum(amount), 0), count(*) INTO s, n FROM credit_entries WHERE journal_id = NEW.journal_id;
  IF s <> 0 OR n < 2 THEN
    RAISE EXCEPTION 'refused: credit journal % does not balance (sum %, % legs)', NEW.journal_id, s, n;
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER credit_entries_zero_sum AFTER INSERT ON credit_entries DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION cr_zero_sum();

-- Append-only: journal and entries never change and are never deleted (a financial record).
CREATE OR REPLACE FUNCTION cr_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'refused: the credit ledger is append-only';
END $$;
CREATE TRIGGER credit_journal_append_only BEFORE UPDATE OR DELETE ON credit_journal FOR EACH ROW EXECUTE FUNCTION cr_append_only();
CREATE TRIGGER credit_entries_append_only BEFORE UPDATE OR DELETE ON credit_entries FOR EACH ROW EXECUTE FUNCTION cr_append_only();
-- A lot changes only its remainder; it is never deleted.
CREATE OR REPLACE FUNCTION cr_lot_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'refused: credit lots are kept'; END IF;
  IF NEW.id <> OLD.id OR NEW.account_id <> OLD.account_id OR NEW.journal_id <> OLD.journal_id OR NEW.source <> OLD.source
     OR NEW.amount <> OLD.amount OR NEW.expires_at IS DISTINCT FROM OLD.expires_at OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'refused: only the remainder of a credit lot changes';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER credit_lots_guard BEFORE UPDATE OR DELETE ON credit_lots FOR EACH ROW EXECUTE FUNCTION cr_lot_guard();

-- tenant_id: the ledger belongs to the platform tenant (a person's credits follow the person across clinics), like
-- document_blobs in 0060; every tenant table carries tenant_id and forced RLS (test_schema_rls). No policy for the
-- API roles: only the SECURITY DEFINER functions below read or write these tables.
ALTER TABLE credit_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE credit_accounts FORCE ROW LEVEL SECURITY;
ALTER TABLE credit_journal ENABLE ROW LEVEL SECURITY;
ALTER TABLE credit_journal FORCE ROW LEVEL SECURITY;
ALTER TABLE credit_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE credit_entries FORCE ROW LEVEL SECURITY;
ALTER TABLE credit_lots ENABLE ROW LEVEL SECURITY;
ALTER TABLE credit_lots FORCE ROW LEVEL SECURITY;
REVOKE ALL ON credit_accounts, credit_journal, credit_entries, credit_lots FROM PUBLIC;
REVOKE ALL ON SEQUENCE credit_entries_id_seq FROM PUBLIC;


-- ---------------------------------------------------------------------
-- 2. Ledger primitives (internal: no grant to the API role)
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION cr_system(k TEXT) RETURNS UUID LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT id FROM credit_accounts WHERE kind = 'system' AND system_key = k $$;

-- The balance of an account: the sum of its legs (for a person or a pool, equal to the remainders of its lots).
CREATE OR REPLACE FUNCTION cr_balance(p_account UUID) RETURNS BIGINT LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT coalesce(sum(amount), 0)::bigint FROM credit_entries WHERE account_id = p_account $$;

-- A grant: system account (source) to the account, as a new lot. Returns the journal id, or the existing one for
-- a key already used (idempotent; the amount of a replay is not changed).
CREATE OR REPLACE FUNCTION cr_grant(p_account UUID, p_credits BIGINT, p_source TEXT, p_kind TEXT, p_key TEXT, p_expires TIMESTAMPTZ, p_ref TEXT DEFAULT NULL)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE j UUID; lot UUID;
BEGIN
  SELECT id INTO j FROM credit_journal WHERE idempotency_key = p_key;
  IF j IS NOT NULL THEN RETURN j; END IF;
  IF p_credits IS NULL OR p_credits <= 0 THEN RETURN NULL; END IF;
  INSERT INTO credit_journal (idempotency_key, kind, reference, created_by) VALUES (p_key, p_kind, p_ref, ctx_user()) RETURNING id INTO j;
  INSERT INTO credit_lots (account_id, journal_id, source, amount, remaining, expires_at) VALUES (p_account, j, p_source, p_credits, p_credits, p_expires) RETURNING id INTO lot;
  INSERT INTO credit_entries (journal_id, account_id, amount, lot_id) VALUES (j, cr_system(p_source), -p_credits, NULL), (j, p_account, p_credits, lot);
  RETURN j;
END $$;

-- Spend p_credits from the account's live lots, the lot that expires first first, to the system account p_to.
-- The caller holds the account lock and has checked the balance. Returns the number of lots touched.
CREATE OR REPLACE FUNCTION cr_spend(p_journal UUID, p_account UUID, p_credits BIGINT, p_to TEXT) RETURNS INT LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE l credit_lots; left_ BIGINT := p_credits; take BIGINT; n INT := 0;
BEGIN
  FOR l IN SELECT * FROM credit_lots WHERE account_id = p_account AND remaining > 0 AND (expires_at IS NULL OR expires_at > now())
           ORDER BY expires_at NULLS LAST, created_at, id FOR UPDATE LOOP
    EXIT WHEN left_ = 0;
    take := least(l.remaining, left_);
    UPDATE credit_lots SET remaining = remaining - take WHERE id = l.id;
    INSERT INTO credit_entries (journal_id, account_id, amount, lot_id) VALUES (p_journal, p_account, -take, l.id);
    left_ := left_ - take;
    n := n + 1;
  END LOOP;
  IF left_ > 0 THEN RAISE EXCEPTION 'credits_needed: you do not have enough credits for this'; END IF;
  INSERT INTO credit_entries (journal_id, account_id, amount) VALUES (p_journal, cr_system(p_to), p_credits);
  RETURN n;
END $$;

-- Expire the account's lots whose time has passed (one journal per lot remainder, to the system 'expiry' account).
CREATE OR REPLACE FUNCTION cr_expire(p_account UUID) RETURNS BIGINT LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE l credit_lots; j UUID; total BIGINT := 0;
BEGIN
  FOR l IN SELECT * FROM credit_lots WHERE account_id = p_account AND remaining > 0 AND expires_at IS NOT NULL AND expires_at <= now() ORDER BY expires_at, id FOR UPDATE LOOP
    INSERT INTO credit_journal (idempotency_key, kind, reference, created_by)
      VALUES ('expiry:' || l.id || ':' || (SELECT count(*) FROM credit_entries e WHERE e.lot_id = l.id), 'expiry', l.source, ctx_user()) RETURNING id INTO j;
    UPDATE credit_lots SET remaining = 0 WHERE id = l.id;
    INSERT INTO credit_entries (journal_id, account_id, amount, lot_id) VALUES (j, p_account, -l.remaining, l.id), (j, cr_system('expiry'), l.remaining, NULL);
    total := total + l.remaining;
  END LOOP;
  IF total > 0 THEN
    PERFORM adm_audit(platform_tenant(), 'credits.expire', 'credit_account', p_account::text, jsonb_build_object('credits', total));
  END IF;
  RETURN total;
END $$;

-- Reverse a usage journal: every lot it took gets its credits back (an expired lot is expired again at the next
-- read). Once per journal (unique 'reverses'); a second call returns the first refund.
CREATE OR REPLACE FUNCTION cr_reverse(p_journal UUID, p_reason TEXT) RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE j credit_journal; r UUID; e RECORD; total BIGINT := 0;
BEGIN
  SELECT * INTO j FROM credit_journal WHERE id = p_journal;
  IF j.id IS NULL OR j.kind <> 'usage' THEN RAISE EXCEPTION 'not_found: no such charge'; END IF;
  SELECT id INTO r FROM credit_journal WHERE reverses = j.id;
  IF r IS NOT NULL THEN RETURN r; END IF;
  INSERT INTO credit_journal (idempotency_key, kind, action, reference, reverses, patient_id, created_by)
    VALUES ('refund:' || j.id, 'refund', j.action, left(p_reason, 100), j.id, j.patient_id, ctx_user()) RETURNING id INTO r;
  FOR e IN SELECT * FROM credit_entries WHERE journal_id = j.id AND lot_id IS NOT NULL ORDER BY id LOOP
    UPDATE credit_lots SET remaining = remaining - e.amount WHERE id = e.lot_id;
    INSERT INTO credit_entries (journal_id, account_id, amount, lot_id) VALUES (r, e.account_id, -e.amount, e.lot_id);
    total := total - e.amount;
  END LOOP;
  INSERT INTO credit_entries (journal_id, account_id, amount) VALUES (r, cr_system('usage'), -total);
  RETURN r;
END $$;

REVOKE ALL ON FUNCTION cr_zero_sum(), cr_append_only(), cr_lot_guard(), cr_system(TEXT), cr_balance(UUID),
  cr_grant(UUID, BIGINT, TEXT, TEXT, TEXT, TIMESTAMPTZ, TEXT), cr_spend(UUID, UUID, BIGINT, TEXT), cr_expire(UUID), cr_reverse(UUID, TEXT) FROM PUBLIC;

-- ---------------------------------------------------------------------
-- 3. Base rows on the platform tenant
-- ---------------------------------------------------------------------
-- The eight system accounts carry tenant_id = platform_tenant() (NOT NULL). A fresh database has no platform tenant
-- while migrations run (the synthetic seed creates it, and production creates it with scripts/prod/platform-tenant.sql
-- after the first migrations), so the base rows are written by cr_platform_base(): now, when the platform tenant
-- exists, and otherwise by the trigger below when the platform tenant row is inserted. Idempotent (ON CONFLICT).
-- 0065 replaces cr_platform_base() to add the pilot price list.
CREATE OR REPLACE FUNCTION cr_platform_base() RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  IF platform_tenant() IS NULL THEN RETURN; END IF;
  INSERT INTO credit_accounts (kind, system_key)
    SELECT 'system', k FROM unnest(ARRAY['registration', 'allowance', 'promo', 'referral', 'purchase', 'adjustment', 'usage', 'expiry']) AS k
  ON CONFLICT DO NOTHING;
END $$;
-- SECURITY DEFINER (owned by mb_definer after the exemptions below), so the trigger works whoever inserts the platform
-- tenant: the synthetic seed (mb_definer) or scripts/prod/platform-tenant.sql run by the non-superuser owner.
CREATE OR REPLACE FUNCTION cr_on_platform_tenant() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  PERFORM cr_platform_base();
  RETURN NULL;
END $$;
CREATE TRIGGER tenants_p5c_base AFTER INSERT ON tenants FOR EACH ROW WHEN (NEW.kind = 'platform') EXECUTE FUNCTION cr_on_platform_tenant();
REVOKE ALL ON FUNCTION cr_platform_base(), cr_on_platform_tenant() FROM PUBLIC;
SELECT mb_meta.apply_definer_exemptions();
-- The exemptions hand every SECURITY DEFINER function to mb_definer; a non-superuser owner (Render) has no EXECUTE on
-- it and FORCE RLS hides the new tables from it, so the base rows are written as mb_definer (0010, as the seed does).
SET LOCAL ROLE mb_definer;
SELECT cr_platform_base();
RESET ROLE;
