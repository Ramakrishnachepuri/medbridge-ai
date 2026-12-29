"""P5.C test helpers: credits on, synthetic people only, a fake Ask library answer (no search, no AI), and direct
ledger readings for the assertions (as the table owner)."""

from __future__ import annotations

import json
import uuid

import pytest

from medbridge.saas import clinical_ai

from .conftest import P, T, U

__all__ = ["P", "T", "U", "credits_on", "key", "fake_ask", "ask", "balance", "set_price", "ledger_sums", "audit_rows", "MEENA_LINK", "drain"]

MEENA_LINK = "31000000-0000-0000-0000-000000000001"  # seed: Meena helps Asha (daughter), active


@pytest.fixture
def credits_on(monkeypatch):
    monkeypatch.setenv("SAAS_FLAG_CREDITS", "on")


def key() -> dict:
    return {"Idempotency-Key": "c-" + uuid.uuid4().hex[:20]}


@pytest.fixture
def fake_ask(monkeypatch):
    """The Ask library answer without searching: covered unless the question says otherwise; 'boom' raises."""
    calls = []

    def _ask(q, patient_lang="en", country=None):
        calls.append(q)
        if "boom" in q:
            raise RuntimeError("library down (synthetic)")
        covered = "uncovered" not in q
        return {
            "answer": "Synthetic library answer.",
            "citations": [{"title": "MedlinePlus (synthetic)"}] if covered else [],
            "covered": covered,
            "retrieval": "bm25",
            "route": "topic",
        }

    monkeypatch.setattr(clinical_ai, "ask", _ask)
    return calls


def ask(s, q: str = "What is anaemia?", headers: dict | None = None):
    return s.post("/api/v2/patient/ask", {"question": q, "language": "en"}, headers=headers or {})


def balance(s) -> dict:
    r = s.get("/api/v2/credits/balance")
    assert r.status_code == 200, r.text
    return r.json()


def set_price(owner, **changes) -> None:
    """Test set-up: change the live pilot price list in place (as the table owner)."""
    owner.execute("RESET ROLE")
    owner.execute("UPDATE mb.pricing_versions SET config = config || %s::jsonb WHERE status = 'live'", (json.dumps(changes),))


def drain(owner, who: str) -> None:
    """Test set-up: no registration credits and no allowance for new accounts (the person starts at 0)."""
    set_price(
        owner,
        registration_credits=0,
        monthly_allowance=0,
        plans={
            "b2c_free": {"kind": "individual", "price_paise": 0, "monthly_allowance": 0},
            "b2c_family_free": {"kind": "family", "price_paise": 0, "monthly_allowance": 0, "members": 6},
        },
    )


def ledger_sums(owner) -> tuple[int, int]:
    """(sum of every leg, number of journals that do not balance): (0, 0) whatever happened."""
    owner.execute("RESET ROLE")
    total = owner.execute("SELECT coalesce(sum(amount), 0) FROM mb.credit_entries").fetchone()[0]
    bad = owner.execute("SELECT count(*) FROM (SELECT journal_id FROM mb.credit_entries GROUP BY journal_id HAVING sum(amount) <> 0) x").fetchone()[0]
    return int(total), int(bad)


def audit_rows(owner, action: str) -> list[dict]:
    owner.execute("RESET ROLE")
    rows = owner.execute("SELECT action, entity_id, outcome, details::text, actor_user_id::text FROM mb.audit_log WHERE action = %s ORDER BY id", (action,)).fetchall()
    return [dict(zip(("action", "entity_id", "outcome", "details", "actor"), r)) for r in rows]
