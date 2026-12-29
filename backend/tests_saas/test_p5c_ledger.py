"""P5.C credits ledger (0064, 0065): registration credits and the monthly allowance once, deductions in expiry order,
idempotency (a repeated key never charges twice, also in parallel), automatic refunds once, expiry, the double-entry
zero-sum rule at commit, append-only rows, the low-credit notice and the history. Synthetic data only."""

from __future__ import annotations

import threading
import uuid

import psycopg
import pytest

from .conftest import T, U, as_user
from .p5c_helpers import ask, audit_rows, balance, credits_on, fake_ask, key, ledger_sums, set_price  # noqa: F401 - fixtures


def test_first_visit_gives_the_registration_credits_and_the_monthly_allowance_once(credits_on, login, owner):  # noqa: F811
    asha = login("asha")
    b = balance(asha)
    assert b["balance"] == 80 and b["plan"] == "b2c_free" and b["free"] is True and b["account"] == "user"  # 50 registration + 30 this month
    assert set(b["never_blocked"]) == {"emergency_guidance", "safety_info", "records_access", "booking"}
    assert b["prices"]["ask_library"] == 1 and b["prices"]["booking"] == 0 and b["payments"]["real_payments"] is False
    assert b["entitlements"]["ai_credits"]["enabled"] is True and b["note"]["te"] and b["note"]["hi"]
    assert balance(asha)["balance"] == 80  # a second visit adds nothing
    kinds = [i["kind"] for i in asha.get("/api/v2/credits/transactions").json()["items"]]
    assert sorted(kinds) == ["allowance", "registration"]
    assert ledger_sums(owner) == (0, 0)


def test_the_ask_library_charges_one_credit_and_a_repeated_key_charges_once(credits_on, fake_ask, login, owner):  # noqa: F811
    asha = login("asha")
    h = key()
    r = ask(asha, headers=h)
    assert r.status_code == 200 and r.json()["kind"] == "library" and r.json()["credits"] == {"charged": 1, "refunded": False}
    assert ask(asha, headers=h).json()["credits"]["charged"] == 1  # the same key: the same charge, not a second one
    assert balance(asha)["balance"] == 79
    usage = owner.execute("SELECT count(*) FROM mb.credit_journal WHERE kind = 'usage'").fetchone()[0]
    assert usage == 1
    rows = audit_rows(owner, "credits.charge")
    assert len(rows) == 1 and '"action": "ask_library"' in rows[0]["details"] and "anaemia" not in rows[0]["details"]
    assert ledger_sums(owner) == (0, 0)


def test_a_failed_or_uncovered_answer_is_refunded_automatically_once(credits_on, fake_ask, login, owner):  # noqa: F811
    asha = login("asha")
    r = ask(asha, "uncovered question about something", key())
    assert r.status_code == 200 and r.json()["kind"] == "not_covered" and r.json()["credits"] == {"charged": 0, "refunded": True}
    with pytest.raises(RuntimeError):
        ask(asha, "boom", key())
    assert balance(asha)["balance"] == 80
    j = owner.execute("SELECT count(*) FILTER (WHERE kind = 'usage'), count(*) FILTER (WHERE kind = 'refund') FROM mb.credit_journal").fetchone()
    assert tuple(j) == (2, 2)
    reasons = sorted(r["details"].split('"reason": "')[1].split('"')[0] for r in audit_rows(owner, "credits.refund"))
    assert reasons == ["failed", "not_covered"]
    # a refund is once per charge, even when asked again
    jid = owner.execute("SELECT id::text FROM mb.credit_journal WHERE kind = 'usage' LIMIT 1").fetchone()[0]
    as_user(owner, U["asha"], T["platform"])
    first = owner.execute("SELECT mb.cr_refund(%s, 'failed')", (jid,)).fetchone()[0]
    again = owner.execute("SELECT mb.cr_refund(%s, 'failed')", (jid,)).fetchone()[0]
    assert first["refund_id"] == again["refund_id"]
    owner.execute("RESET ROLE")
    assert ledger_sums(owner) == (0, 0)


def test_out_of_credits_the_answer_says_so_and_names_what_never_needs_credits(credits_on, fake_ask, login, owner):  # noqa: F811
    set_price(
        owner,
        registration_credits=0,
        monthly_allowance=0,
        plans={
            "b2c_free": {"kind": "individual", "price_paise": 0, "monthly_allowance": 0},
            "b2c_family_free": {"kind": "family", "price_paise": 0, "monthly_allowance": 0, "members": 6},
        },
    )
    asha = login("asha")
    assert balance(asha)["balance"] == 0
    r = ask(asha, headers=key())
    assert r.status_code == 200 and r.json()["kind"] == "credits_needed" and r.json()["ai_used"] is False
    assert "never need credits" in r.json()["answer"]
    assert fake_ask == []  # nothing was searched
    assert owner.execute("SELECT count(*) FROM mb.credit_journal WHERE kind = 'usage'").fetchone()[0] == 0


def test_spending_takes_the_lot_that_expires_first_and_expired_lots_move_to_expiry(credits_on, fake_ask, login, owner, dba):  # noqa: F811
    asha = login("asha")
    balance(asha)
    owner.execute("RESET ROLE")
    # the allowance lot (end of this month) expires before the registration lot (a year): it is spent first
    assert ask(asha, headers=key()).status_code == 200
    left = dict(
        owner.execute("SELECT source, remaining FROM mb.credit_lots l JOIN mb.credit_accounts a ON a.id = l.account_id WHERE a.owner_user_id = %s", (U["asha"],)).fetchall()
    )
    assert left == {"allowance": 29, "registration": 50}
    # the allowance lot's time passes (set-up: the table owner turns the guard off for this one change)
    dba.execute("ALTER TABLE mb.credit_lots DISABLE TRIGGER credit_lots_guard")
    try:
        owner.execute("UPDATE mb.credit_lots SET expires_at = now() - interval '1 minute' WHERE source = 'allowance'")
    finally:
        dba.execute("ALTER TABLE mb.credit_lots ENABLE TRIGGER credit_lots_guard")
    b = balance(asha)
    assert b["balance"] == 50  # 29 expired; this month's allowance is not posted twice
    exp = owner.execute("SELECT count(*) FROM mb.credit_journal WHERE kind = 'expiry'").fetchone()[0]
    assert exp == 1 and len(audit_rows(owner, "credits.expire")) == 1
    hist = asha.get("/api/v2/credits/transactions").json()["items"]
    assert hist[0]["kind"] == "expiry" and hist[0]["credits"] == -29
    assert ledger_sums(owner) == (0, 0)


def test_parallel_requests_with_one_key_charge_once(credits_on, login, owner, db_url):  # noqa: F811
    asha = login("asha")
    balance(asha)
    k = "same-key-" + uuid.uuid4().hex[:8]
    results, errors = [], []

    def one():
        try:
            with psycopg.connect(db_url, autocommit=False) as c:
                as_user(c, U["asha"], "00000000-0000-0000-0000-000000000001")
                results.append(c.execute("SELECT mb.cr_charge('report_analysis', NULL, %s)", (k,)).fetchone()[0])
                c.commit()
        except psycopg.Error as e:
            errors.append(type(e).__name__)

    threads = [threading.Thread(target=one) for _ in range(24)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(60)
    owner.execute("RESET ROLE")
    assert owner.execute("SELECT count(*) FROM mb.credit_journal WHERE kind = 'usage'").fetchone()[0] == 1
    assert balance(asha)["balance"] == 78  # report_analysis costs 2, charged once
    assert errors == [] and len(results) == 24 and len({r["journal_id"] for r in results}) == 1
    assert sum(1 for r in results if not r["replayed"]) == 1
    assert ledger_sums(owner) == (0, 0)


def test_many_charges_keep_every_journal_balanced_and_the_balance_equal_to_the_lots(credits_on, login, owner):  # noqa: F811
    asha = login("asha")
    balance(asha)
    as_user(owner, U["asha"], "00000000-0000-0000-0000-000000000001")
    for i in range(30):
        owner.execute("SELECT mb.cr_charge(%s, NULL, %s)", (("report_analysis", "medicine_photo", "advanced_voice")[i % 3], f"many-{i:04d}-{uuid.uuid4().hex[:6]}"))
    owner.execute("RESET ROLE")
    acct = owner.execute("SELECT id FROM mb.credit_accounts WHERE kind = 'user' AND owner_user_id = %s", (U["asha"],)).fetchone()[0]
    legs = owner.execute("SELECT coalesce(sum(amount), 0) FROM mb.credit_entries WHERE account_id = %s", (acct,)).fetchone()[0]
    lots = owner.execute("SELECT coalesce(sum(remaining), 0) FROM mb.credit_lots WHERE account_id = %s", (acct,)).fetchone()[0]
    assert legs == lots == 80 - 10 * (2 + 1 + 1)
    assert ledger_sums(owner) == (0, 0)


def test_an_unbalanced_journal_is_refused_at_commit_and_the_ledger_is_append_only(credits_on, login, owner, dba):  # noqa: F811
    asha = login("asha")
    balance(asha)
    owner.execute("RESET ROLE")
    acct = owner.execute("SELECT id FROM mb.credit_accounts WHERE kind = 'user' AND owner_user_id = %s", (U["asha"],)).fetchone()[0]
    with pytest.raises(psycopg.errors.RaiseException, match="does not balance"):
        with owner.transaction():
            j = owner.execute("INSERT INTO mb.credit_journal (idempotency_key, kind) VALUES ('forged-grant-1', 'adjustment') RETURNING id").fetchone()[0]
            owner.execute("INSERT INTO mb.credit_entries (journal_id, account_id, amount) VALUES (%s, %s, 1000)", (j, acct))
    assert owner.execute("SELECT count(*) FROM mb.credit_journal WHERE idempotency_key = 'forged-grant-1'").fetchone()[0] == 0
    with pytest.raises(psycopg.errors.RaiseException, match="append-only"):
        owner.execute("UPDATE mb.credit_entries SET amount = amount * 2")
    with pytest.raises(psycopg.errors.RaiseException, match="append-only"):
        owner.execute("DELETE FROM mb.credit_journal")
    with pytest.raises(psycopg.errors.RaiseException, match="only the remainder"):
        owner.execute("UPDATE mb.credit_lots SET amount = amount + 1")
    with pytest.raises(psycopg.errors.CheckViolation):
        owner.execute("UPDATE mb.credit_lots SET remaining = remaining + 1000")
    assert balance(asha)["balance"] == 80


def test_a_low_balance_leaves_one_in_app_notice_a_day_with_fixed_words(credits_on, login, owner):  # noqa: F811
    set_price(
        owner,
        registration_credits=6,
        monthly_allowance=0,
        plans={
            "b2c_free": {"kind": "individual", "price_paise": 0, "monthly_allowance": 0},
            "b2c_family_free": {"kind": "family", "price_paise": 0, "monthly_allowance": 0, "members": 6},
        },
    )
    asha = login("asha")
    assert balance(asha)["balance"] == 6
    as_user(owner, U["asha"], "00000000-0000-0000-0000-000000000001")
    owner.execute("SELECT mb.cr_charge('report_analysis', NULL, 'low-one-0001')")
    owner.execute("SELECT mb.cr_charge('report_analysis', NULL, 'low-two-0002')")
    owner.execute("RESET ROLE")
    rows = owner.execute("SELECT subject, body FROM mb.notification_outbox WHERE template = 'credits_low' AND recipient_user_id = %s", (U["asha"],)).fetchall()
    assert len(rows) == 1 and "never need credits" in rows[0][1]
    b = balance(asha)
    assert b["balance"] == 2 and b["low"] is True
