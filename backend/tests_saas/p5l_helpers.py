"""P5.L test helpers: synthetic files and library calls through the real API (no real person, no real document)."""

from __future__ import annotations

import base64
import json
import uuid

import pytest

from .conftest import P
from .f0_contracts import jpeg, pdf, png

__all__ = ["P", "jpeg", "pdf", "png", "meta", "up", "lib", "patch", "delete", "content", "flag_on", "ASHA"]

ASHA = P["asha"]


@pytest.fixture
def flag_on(monkeypatch):
    """The library is behind SAAS_FLAG_RECORDS_LIBRARY (off by default); these tests turn it on before the app starts."""
    monkeypatch.setenv("SAAS_FLAG_RECORDS_LIBRARY", "on")
    monkeypatch.setenv("SAAS_BLOB_ADAPTER", "postgres_sealed")
    monkeypatch.setenv("SAAS_SCAN_ADAPTER", "static")


def meta(**kw) -> str:
    return base64.urlsafe_b64encode(json.dumps(kw).encode()).decode().rstrip("=")


def up(s, data: bytes, ctype: str = "application/pdf", pid: str = ASHA, key: str | None = None, raw_meta: str | None = None, **kw):
    h = {"Content-Type": ctype, "Idempotency-Key": key or str(uuid.uuid4())}
    if raw_meta is not None:
        h["X-MB-Meta"] = raw_meta
    elif kw:
        h["X-MB-Meta"] = meta(**kw)
    return s.c.post(f"/api/v2/patient/{pid}/documents", content=data, headers=s.h(**h))


def lib(s, pid: str = ASHA, q: str = "", **params):
    h = s.h(**({"X-MB-Query": base64.urlsafe_b64encode(q.encode()).decode().rstrip("=")} if q else {}))
    return s.c.get(f"/api/v2/patient/{pid}/documents", params=params, headers=h)


def patch(s, did: str, body: dict):
    return s.c.patch(f"/api/v2/documents/{did}", json=body, headers=s.h())


def delete(s, did: str, permanent: bool = False):
    return s.c.delete(f"/api/v2/documents/{did}", params={"permanent": "1"} if permanent else None, headers=s.h())


def content(s, did: str, download: bool = False, tenant: str | None = None):
    return s.c.get(f"/api/v2/documents/{did}/content", params={"download": "1"} if download else None, headers=s.h(tenant))


def stale(owner, user_id: str) -> None:
    """The person's last identity check is older than the step-up window (5 minutes)."""
    owner.execute("RESET ROLE")
    owner.execute("UPDATE mb_auth.sessions SET auth_at = now() - interval '10 minutes', mfa_at = NULL, reauth_at = NULL WHERE user_id = %s", (user_id,))
