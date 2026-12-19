"""M10 final: where Continue with Google (redirect flow) comes back. On production the site root (index.html) is
the frozen v1.1.1 app, which never reads Google's ?code&state, so SAAS_GOOGLE_SIGNIN_REDIRECT_URI must be a SaaS
workspace page there (WorkspaceSignIn finishes the sign-in and routes by role). Review keeps its site root (the
common sign-in page). Synthetic values only."""

from __future__ import annotations

import pytest

from medbridge.saas import flags as flags_mod

from .m10_support import ALL_FLAG_VARS

BASE = {
    "SAAS_FLAG_GOOGLE_SIGNIN": "on",
    "SAAS_GOOGLE_CLIENT_ID": "pytest-client.apps.example.test",
    "SAAS_GOOGLE_CLIENT_SECRET": "pytest-client-secret-value",
}


@pytest.fixture
def env(monkeypatch):
    for k in (*ALL_FLAG_VARS, "SAAS_FLAG_REAL_PATIENT_ONBOARDING", "PROD_VERIFICATION_ACCOUNTS"):
        monkeypatch.delenv(k, raising=False)
    for k, v in BASE.items():
        monkeypatch.setenv(k, v)

    def use(uri: str) -> None:
        monkeypatch.setenv("SAAS_GOOGLE_SIGNIN_REDIRECT_URI", uri)

    return use


@pytest.mark.parametrize("uri", ["https://medbridge.example.test", "https://medbridge.example.test/", "https://medbridge.example.test/index.html"])
def test_prod_refuses_the_site_root_with_a_clear_message(env, uri):
    env(uri)
    with pytest.raises(flags_mod.FlagError, match="must not be the site root on production.*patient.html"):
        flags_mod.load("prod")


@pytest.mark.parametrize("uri", ["https://medbridge.example.test/welcome.html", "https://medbridge.example.test/google/callback/", "https://medbridge.example.test/patient.html/"])
def test_prod_refuses_any_page_that_is_not_a_workspace_page(env, uri):
    env(uri)
    with pytest.raises(flags_mod.FlagError, match="must be a MedBridge workspace page"):
        flags_mod.load("prod")


@pytest.mark.parametrize("page", flags_mod.GOOGLE_RETURN_PAGES)
def test_prod_takes_a_workspace_page(env, page):
    env(f"https://medbridge.example.test{page}")
    f = flags_mod.load("prod")
    assert f.google_signin_redirect_uri == f"https://medbridge.example.test{page}"
    assert f.public_view()["google"]["mode"] == "redirect"


def test_review_keeps_the_site_root_and_takes_the_patient_page(env):
    env("https://medbridge-review-web.onrender.com/")
    assert flags_mod.load("review").google_signin_redirect_uri == "https://medbridge-review-web.onrender.com/"
    env("https://medbridge-review-web.onrender.com/patient.html")
    assert flags_mod.load("review").google_signin_redirect_uri.endswith("/patient.html")


def test_prod_still_needs_https_and_no_query(env):
    env("http://medbridge.example.test/patient.html")
    with pytest.raises(flags_mod.FlagError, match="https URL with no query"):
        flags_mod.load("prod")
    env("https://medbridge.example.test/patient.html?next=x")
    with pytest.raises(flags_mod.FlagError, match="https URL with no query"):
        flags_mod.load("prod")
