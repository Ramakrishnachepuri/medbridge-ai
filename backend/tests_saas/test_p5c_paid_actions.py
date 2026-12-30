"""P5.C row 7.3: report analysis, prescription reading, medicine photo reading and voice answers are charged through
their service entry points (paid_actions.py, Credits.spend) at the live price list's prices, refunded automatically
when the work fails or reads nothing, never charged with credits off or for an emergency, and refused before any work
runs when the person has no credits. Synthetic data only."""

from __future__ import annotations

import pytest

from medbridge.saas.credits import CreditsProblem
from medbridge.saas.db import DbContext

from .conftest import P, T, U
from .p5c_helpers import balance, credits_on, drain, ledger_sums  # noqa: F401 - fixtures

ENTRY = {
    "report_analysis": "analyse_report",
    "prescription_read": "read_prescription",
    "medicine_photo": "read_medicine_photo",
    "advanced_voice": "voice_answer",
}
PRICE = {"report_analysis": 2, "prescription_read": 1, "medicine_photo": 1, "advanced_voice": 1}  # pilot price list (0065)


def _asha() -> DbContext:
    return DbContext(user_id=U["asha"], tenant_id=T["platform"], roles=("patient",))


def _usage(owner) -> tuple[int, int]:
    owner.execute("RESET ROLE")
    r = owner.execute("SELECT count(*) FILTER (WHERE kind = 'usage'), count(*) FILTER (WHERE kind = 'refund') FROM mb.credit_journal").fetchone()
    return int(r[0]), int(r[1])


def test_flag_off_runs_the_work_and_charges_nothing(client, owner):
    pa = client.app_ref.state.paid_actions
    for action, fn in ENTRY.items():
        out = getattr(pa, fn)(_asha(), P["asha"], f"off-{action}", lambda: {"read": True})
        assert out.result == {"read": True} and out.charged == 0 and out.journal_id is None, action
    assert _usage(owner) == (0, 0)


def test_each_paid_action_is_charged_its_live_price_once_per_key(credits_on, login, client, owner):  # noqa: F811
    asha = login("asha")
    start = balance(asha)["balance"]
    pa = client.app_ref.state.paid_actions
    spent = 0
    for action, fn in ENTRY.items():
        out = getattr(pa, fn)(_asha(), P["asha"], f"k-{action}", lambda: "done")
        assert out.result == "done" and out.charged == PRICE[action] and out.journal_id and not out.refunded, action
        spent += PRICE[action]
        again = getattr(pa, fn)(_asha(), P["asha"], f"k-{action}", lambda: "done")  # the same key: charged once
        assert again.journal_id == out.journal_id, action
    assert balance(asha)["balance"] == start - spent
    assert _usage(owner) == (4, 0)
    assert ledger_sums(owner) == (0, 0)


def test_a_failure_or_nothing_read_is_refunded_automatically(credits_on, login, client, owner):  # noqa: F811
    asha = login("asha")
    start = balance(asha)["balance"]
    pa = client.app_ref.state.paid_actions

    def boom():
        raise RuntimeError("reader down (synthetic)")

    with pytest.raises(RuntimeError, match="reader down"):
        pa.analyse_report(_asha(), P["asha"], "fail-report", boom)
    out = pa.read_medicine_photo(_asha(), P["asha"], "blank-photo", lambda: {"text": ""}, useful=lambda r: bool(r["text"]))
    assert out.refunded and out.charged == 0
    assert balance(asha)["balance"] == start
    assert _usage(owner) == (2, 2)
    assert ledger_sums(owner) == (0, 0)


def test_no_credits_refuses_before_any_work_but_an_emergency_runs_free(credits_on, login, client, owner):  # noqa: F811
    drain(owner, "asha")
    asha = login("asha")
    assert balance(asha)["balance"] == 0
    pa = client.app_ref.state.paid_actions
    ran = []
    with pytest.raises(CreditsProblem) as e:
        pa.read_prescription(_asha(), P["asha"], "none-left", lambda: ran.append("rx"))
    assert e.value.status == 402 and e.value.code == "credits_needed" and ran == []
    out = pa.voice_answer(_asha(), P["asha"], "sos", lambda: ran.append("voice") or "guidance", text="I have crushing chest pain and cannot breathe")
    assert out.result == "guidance" and out.charged == 0 and ran == ["voice"]
    assert _usage(owner) == (0, 0)


def test_essential_actions_never_go_through_the_paid_hook(credits_on, client):  # noqa: F811
    pa = client.app_ref.state.paid_actions
    for action in ("emergency_guidance", "safety_info", "records_access", "booking", "ask_library"):
        with pytest.raises(ValueError):
            pa.run(_asha(), action, P["asha"], "x", lambda: None)
