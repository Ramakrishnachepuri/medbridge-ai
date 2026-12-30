"""saas-int integration, P5.4 Home hooks (synthetic data only).

Proves: GET /auth/options says medicine_reads false by default (SAAS_FLAG_MEDICINE_READS off, and pinned off in
render.production.yaml, tests_render), so the web app shows neither Upload Prescription nor Scan Medicine; with the
flag on it says true, and the web app shows both tiles only when records_library is also on (moduleRoutes.test.ts).
The value is a plain boolean (no secret).
"""

from __future__ import annotations

import pytest


@pytest.fixture
def mr(db_url, monkeypatch):
    monkeypatch.setenv("SAAS_FLAG_MEDICINE_READS", "on")
    from fastapi.testclient import TestClient

    from medbridge.saas.app import create_app

    with TestClient(create_app()) as tc:
        yield tc


def test_options_say_off_by_default(client):
    o = client.get("/api/v2/auth/options").json()
    assert o["medicine_reads"] is False
    assert o["records_library"] is False


def test_options_say_on_with_the_flag(mr):
    o = mr.get("/api/v2/auth/options").json()
    assert o["medicine_reads"] is True
    assert o["records_library"] is False  # the web app still shows no tile until the library is served too
