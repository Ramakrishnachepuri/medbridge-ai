"""P5.C row 7.16 (data rights): closing an account through the existing close path (POST /api/v2/account/close ->
pt_close_account -> rights_close_core) removes the ledger's personal links in the same transaction: the person's credit
accounts lose their owner and are closed, their journal rows lose created_by and patient_id, their plan ends. Every
movement and amount stays, every journal still sums to zero, the ledger stays append-only for everything else, someone
else's ledger is untouched, and the audit log keeps one row with the counts. Synthetic data only."""

from __future__ import annotations

import psycopg
import pytest

from medbridge.saas.db import DbContext

from .conftest import P, T, U
from .p5c_helpers import ask, audit_rows, balance, credits_on, fake_ask, key, ledger_sums  # noqa: F401 - fixtures
from .test_m9_restore_data_rights import WORD, reauth


def _one(owner, sql: str, *args):
    owner.execute("RESET ROLE")
    return owner.execute(sql, args).fetchone()[0]


def test_closing_an_account_pseudonymises_the_ledger_and_keeps_it_whole(credits_on, fake_ask, login, client, owner):  # noqa: F811
    asha, ravi = login("asha"), login("ravi")
    balance(asha), balance(ravi)
    assert ask(asha, headers=key()).json()["credits"] == {"charged": 1, "refunded": False}
    assert ask(ravi, headers=key()).json()["credits"] == {"charged": 1, "refunded": False}
    # a priced action on Asha's own profile (patient_id set), through the row 7.3 hook
    client.app_ref.state.paid_actions.analyse_report(DbContext(user_id=U["asha"], tenant_id=T["platform"], roles=("patient",)), P["asha"], "close-report-1", lambda: "ok")

    accts = _one(owner, "SELECT array_agg(id::text ORDER BY id) FROM mb.credit_accounts WHERE owner_user_id = %s", U["asha"])
    assert accts
    mine = _one(owner, "SELECT count(*) FROM mb.credit_journal WHERE created_by = %s OR patient_id = %s", U["asha"], P["asha"])
    assert mine >= 3  # registration (and allowance), the library answer, the report analysis
    journals = _one(owner, "SELECT count(*) FROM mb.credit_journal")
    legs = _one(owner, "SELECT count(*) FROM mb.credit_entries")
    total = _one(owner, "SELECT coalesce(sum(amount), 0) FROM mb.credit_entries WHERE account_id = ANY (%s::uuid[])", accts)

    reauth(asha)
    r = asha.post("/api/v2/account/close", WORD)
    assert r.status_code == 200 and r.json()["closed"] is True, r.text

    # no personal link is left
    assert _one(owner, "SELECT count(*) FROM mb.credit_accounts WHERE owner_user_id = %s", U["asha"]) == 0
    assert _one(owner, "SELECT count(*) FROM mb.credit_journal WHERE created_by = %s OR patient_id = %s", U["asha"], P["asha"]) == 0
    assert _one(owner, "SELECT bool_and(closed_at IS NOT NULL AND owner_user_id IS NULL) FROM mb.credit_accounts WHERE id = ANY (%s::uuid[])", accts) is True
    assert _one(owner, "SELECT count(*) FROM mb.user_subscriptions WHERE payer_user_id = %s AND status = 'active'", U["asha"]) == 0
    # every movement and amount is kept, and the ledger still balances
    assert _one(owner, "SELECT count(*) FROM mb.credit_journal") == journals
    assert _one(owner, "SELECT count(*) FROM mb.credit_entries") == legs
    assert _one(owner, "SELECT coalesce(sum(amount), 0) FROM mb.credit_entries WHERE account_id = ANY (%s::uuid[])", accts) == total
    assert ledger_sums(owner) == (0, 0)
    # someone else's ledger is untouched
    assert _one(owner, "SELECT count(*) FROM mb.credit_journal WHERE created_by = %s", U["ravi"]) >= 2
    assert _one(owner, "SELECT count(*) FROM mb.credit_accounts WHERE owner_user_id = %s AND closed_at IS NULL", U["ravi"]) == 1
    # one audit row with the counts, and the account.close row of the existing path
    rows = audit_rows(owner, "credits.pseudonymise")
    assert len(rows) == 1 and rows[0]["entity_id"] == U["asha"] and '"journals": ' + str(mine) in rows[0]["details"]
    assert len(audit_rows(owner, "account.close")) == 1
    # the ledger is still append-only for anything else
    owner.execute("RESET ROLE")
    with pytest.raises(psycopg.errors.RaiseException, match="append-only"):
        owner.execute("UPDATE mb.credit_journal SET reference = 'changed' WHERE created_by = %s", (U["ravi"],))
    with pytest.raises(psycopg.errors.RaiseException, match="append-only"), owner.transaction():
        owner.execute("SET LOCAL mb.cr_pseudonymise = 'on'")
        owner.execute("UPDATE mb.credit_journal SET created_by = NULL, reference = 'changed' WHERE created_by = %s", (U["ravi"],))
