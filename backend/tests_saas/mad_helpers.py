"""Message a Doctor test helpers: synthetic people, doctors and messages through the real API (no real person)."""

from __future__ import annotations

import uuid

import pytest

from .conftest import P, T, U

__all__ = ["P", "T", "U", "KIRAN", "FARAH_C1", "FARAH_E2", "ASHA", "flag_on", "key", "enable", "open_thread", "send", "audit_rows", "doctor"]

ASHA = P["asha"]
KIRAN = "40000000-0000-0000-0000-0000000000d1"  # tenant solo (d1)
FARAH_C1 = "40000000-0000-0000-0000-0000000000c1"  # tenant clinic (c1)
FARAH_E2 = "40000000-0000-0000-0000-0000000000e2"  # tenant orgclinic (e2), same person as FARAH_C1


@pytest.fixture
def flag_on(monkeypatch):
    """Messaging is behind SAAS_FLAG_MESSAGING (off by default); sharing files needs the P5.L library flag too."""
    monkeypatch.setenv("SAAS_FLAG_MESSAGING", "on")
    monkeypatch.setenv("SAAS_FLAG_RECORDS_LIBRARY", "on")
    monkeypatch.setenv("SAAS_BLOB_ADAPTER", "postgres_sealed")
    monkeypatch.setenv("SAAS_SCAN_ADAPTER", "static")


def key() -> dict:
    return {"Idempotency-Key": "m-" + uuid.uuid4().hex[:20]}


def doctor(login, who: str = "kiran"):
    """A doctor signed in with two-step sign-in in their clinic (Kiran: solo, Farah: clinic c1)."""
    return login(who, T["solo"] if who == "kiran" else T["clinic"], mfa=True)


def enable(s, on: bool = True, days: int | None = 2):
    body = {"accepts_messages": on} | ({"reply_days": days} if days else {})
    r = s.c.patch("/api/v2/doctor/messaging-settings", json=body, headers=s.h())
    assert r.status_code == 200, r.text
    return r.json()


def open_thread(s, doctor_id: str = KIRAN, pid: str = ASHA):
    return s.post("/api/v2/threads", {"patient_id": pid, "doctor_id": doctor_id})


def send(s, tid: str, text: str, headers: dict | None = None, **extra):
    return s.post(f"/api/v2/threads/{tid}/messages", {"text": text, **extra}, headers=headers or key())


def audit_rows(owner, action: str, entity: str | None = None) -> list[dict]:
    owner.execute("RESET ROLE")
    rows = owner.execute(
        "SELECT action, entity_id, patient_id::text, outcome, details::text, tenant_id::text FROM mb.audit_log WHERE action = %s AND (%s::text IS NULL OR entity_id = %s) ORDER BY id",
        (action, entity, entity),
    ).fetchall()
    return [dict(zip(("action", "entity_id", "patient_id", "outcome", "details", "tenant_id"), r)) for r in rows]
