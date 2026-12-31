"""wire-ux 8.6 SAAS_FLAG_NEXT_STEPS: the next-step line under each workspace tab is words only, drawn by the web app
when GET /api/v2/auth/options says next_steps. Proves: off by default (options say false), on with the flag (options
say true), the value is a plain boolean in the public options, and it adds no route. Synthetic only.
"""

from __future__ import annotations

import pytest


@pytest.fixture
def ns(db_url, monkeypatch):
    monkeypatch.setenv("SAAS_FLAG_NEXT_STEPS", "on")
    from fastapi.testclient import TestClient

    from medbridge.saas.app import create_app

    with TestClient(create_app()) as tc:
        yield tc


def test_off_by_default(client):
    o = client.get("/api/v2/auth/options").json()
    assert o["next_steps"] is False


def test_on_with_the_flag(ns):
    o = ns.get("/api/v2/auth/options").json()
    assert o["next_steps"] is True


def test_no_route_of_its_own(ns):
    paths = {getattr(r, "path", "") for r in ns.app.routes}
    assert not any("next-step" in p or "next_step" in p for p in paths)


def test_flag_parsing(monkeypatch):
    from medbridge.saas import flags

    monkeypatch.delenv("SAAS_FLAG_NEXT_STEPS", raising=False)
    assert flags.load("test").next_steps is False
    monkeypatch.setenv("SAAS_FLAG_NEXT_STEPS", "on")
    assert flags.load("test").next_steps is True
