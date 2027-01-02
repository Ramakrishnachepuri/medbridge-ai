"""M10 Phase 3 feature flags: every flag OFF by default and on review, bad values fail closed, the new routes
answer 404 while their flag is off, and the review Blueprint turns none of them on."""

from __future__ import annotations

from pathlib import Path

import pytest

from medbridge.saas import flags

from .m10_support import FLAGS_ON, m10  # noqa: F401

ROOT = Path(__file__).resolve().parents[2]

NEW_ROUTES = [
    ("POST", "/api/v2/auth/password/login", {"email": "a@example.test", "password": "x" * 12}),
    ("POST", "/api/v2/auth/register/start", {"email": "a@example.test", "password": "x" * 12}),
    ("POST", "/api/v2/auth/register/verify", {"flow_id": "x"}),
    ("POST", "/api/v2/auth/password/forgot", {"email": "a@example.test"}),
    ("POST", "/api/v2/auth/password/reset", {"flow_id": "x", "new_password": "x" * 12}),
    ("POST", "/api/v2/auth/recovery/cancel", {"token": "x"}),
    ("POST", "/api/v2/auth/recovery/finish/start", {"recovery_id": "x"}),
    ("POST", "/api/v2/auth/staff-reset/complete", {"token": "x", "new_password": "x" * 12}),
    ("POST", "/api/v2/auth/login/email-code", {"flow_id": "x"}),
    ("POST", "/api/v2/auth/login/verify", {"flow_id": "x", "method": "totp", "code": "123456"}),
    ("POST", "/api/v2/auth/google/nonce", None),
    ("POST", "/api/v2/auth/google/signin", {"credential": "x.y.z"}),
    ("POST", "/api/v2/auth/passkeys/login/options", {}),
    ("POST", "/api/v2/auth/passkeys/login/verify", {"challenge_id": "x", "credential": {}}),
    ("POST", "/api/v2/applications/doctor", {}),
    ("POST", "/api/v2/applications/clinic", {}),
    ("GET", "/api/v2/admin/applications", None),
]


def test_defaults_are_all_off(monkeypatch):
    for k in FLAGS_ON:
        monkeypatch.delenv(k, raising=False)
    for env in ("dev", "test", "review", "prod"):
        f = flags.load(env)
        assert (f.google_signin, f.registration, f.email_sender, f.passkeys, f.google_calendar) == (False, "off", "none", False, False)
        assert not f.accounts and not f.email


def test_with_every_flag_off_the_new_routes_are_404_and_options_say_off(m10):  # noqa: F811
    c = m10(SAAS_EMAIL_SENDER="none")
    opts = c.get("/api/v2/auth/options").json()
    assert opts == {
        "google": {"enabled": False, "client_id": None, "mode": None},
        "registration": "off",
        "password_sign_in": False,
        "password_reset": False,
        "patient_onboarding": True,  # dev and test keep their synthetic patients (production: SAAS_FLAG_REAL_PATIENT_ONBOARDING)
        "passkeys": {"enabled": False, "rp_id": None},
        "google_calendar": False,
        "google_meet": False,
        "video_fallback": "none",
        "applications": {"doctor": False, "clinic": False},  # M12 Work with Us / Partner with Us forms
        "professional_onboarding": False,  # M13 Google-first doctor and clinic onboarding
        "which_doctor": False,  # P5.2 Which Doctor to Consult? (SAAS_FLAG_WHICH_DOCTOR, off by default)
        "voice_assistant": False,  # P5.V Voice Health Assistant (SAAS_FLAG_VOICE_ASSISTANT, off by default)
        "next_steps": False,  # wire-ux 8.6 next-step line per workspace tab (SAAS_FLAG_NEXT_STEPS, off by default)
        "professional_onboarding_until": None,  # M14: the end of an open onboarding window (none while it is off)
        "patient_signup_window": False,  # M14: the allow-listed patient sign-up test window (production only)
        "invite_pilot": False,  # M15: the invite-only pilot (production only)
        "open_pilot": False,  # open pilot (production only, 2026-12-27)
        "open_pilot_until": None,
        "turnstile": False,  # optional Cloudflare Turnstile on open sign-up
        "email_code_signin": False,  # pilot: a code emailed at every sign-in (production only, 2026-12-27)
        "connected_history": False,  # P5.5 connected medical history (SAAS_FLAG_CONNECTED_HISTORY, off)
        "records_library": False,  # P5.L My Health Records library (SAAS_FLAG_RECORDS_LIBRARY)
        "medicine_reads": False,  # P5.4 Upload Prescription and Scan Medicine (SAAS_FLAG_MEDICINE_READS, off, pinned off)
        "document_analysis": False,  # wire-docs document analysis (SAAS_FLAG_DOCUMENT_ANALYSIS, off, pinned off)
        "credits": False,  # P5.C credits, plans and payments (SAAS_FLAG_CREDITS)
        # CA-1 (WS6): auth/options carries every clinical area's approval; none is approved by default
        "clinical_approval": {
            "reports": False,
            "which_doctor": False,
            "voice": False,
            "medicines": False,
            "spirometry": False,
            "ecg": False,
            "radiology": False,
            "narrative": False,
        },
    }
    for method, path, body in NEW_ROUTES:
        r = c.request(method, path, json=body)
        assert r.status_code == 404, (path, r.status_code, r.text)
    assert c.get("/api/v2/dev/email-capture", params={"email": "a@example.test"}).status_code == 404
    # the M9 sign-in path still works exactly as before (dev mailbox + one-time code)
    r = c.post("/api/v2/auth/otp/start", json={"email": "asha.patient@example.test"})
    assert r.status_code == 200 and set(r.json()) == {"challenge_id", "expires_in"}


@pytest.mark.parametrize(
    ("env", "values", "needle"),
    [
        ("test", {"SAAS_FLAG_PUBLIC_REGISTRATION": "public", "SAAS_EMAIL_SENDER": "capture", "SAAS_APP_BASE_URL": "https://a.example.test"}, "approval"),
        (
            "review",
            {
                "SAAS_FLAG_PUBLIC_REGISTRATION": "public",
                "SAAS_EMAIL_SENDER": "resend",
                "RESEND_API_KEY": "re_x",
                "SAAS_EMAIL_FROM": "MedBridge <a@b.example.com>",
                "SAAS_APP_BASE_URL": "https://a.example.test",
            },
            "approval",
        ),
        ("test", {"SAAS_FLAG_PUBLIC_REGISTRATION": "invite"}, "email sender"),
        ("review", {"SAAS_EMAIL_SENDER": "capture"}, "dev and test only"),
        ("prod", {"SAAS_EMAIL_SENDER": "capture"}, "dev and test only"),
        ("test", {"SAAS_EMAIL_SENDER": "resend", "SAAS_APP_BASE_URL": "https://a.example.test"}, "RESEND_API_KEY"),
        (
            "test",
            {"SAAS_EMAIL_SENDER": "resend", "RESEND_API_KEY": "re_x", "SAAS_EMAIL_FROM": "no-name@b.example.com", "SAAS_APP_BASE_URL": "https://a.example.test"},
            "SAAS_EMAIL_FROM",
        ),
        ("test", {"SAAS_EMAIL_SENDER": "capture", "SAAS_APP_BASE_URL": "http://evil.example.test"}, "https"),
        ("test", {"SAAS_FLAG_GOOGLE_SIGNIN": "on"}, "CLIENT_ID"),
        ("review", {"SAAS_FLAG_GOOGLE_SIGNIN": "on", "SAAS_GOOGLE_CLIENT_ID": "abc12345.apps", "SAAS_GOOGLE_JWKS_URL": "https://evil.example/certs"}, "dev and test"),
        ("test", {"SAAS_FLAG_PASSKEYS": "on"}, "RP_ID"),
        ("test", {"SAAS_FLAG_PASSKEYS": "on", "SAAS_WEBAUTHN_RP_ID": "app.example.test", "SAAS_WEBAUTHN_ORIGINS": "https://evil.example.test"}, "ORIGINS"),
        (
            "review",
            {"SAAS_FLAG_GOOGLE_CALENDAR": "on", "SAAS_GOOGLE_CLIENT_ID": "abc12345.apps", "SAAS_GCAL_ADAPTER": "fake", "SAAS_APP_BASE_URL": "https://a.example.test"},
            "fake only",
        ),
        ("test", {"SAAS_FLAG_GOOGLE_SIGNIN": "maybe"}, "on or off"),
        ("test", {"SAAS_FLAG_PUBLIC_REGISTRATION": "everyone"}, "one of"),
        ("prod", {"SAAS_EMAIL_SENDER": "capture", "SAAS_RECOVERY_DELAY_S": "0"}, "dev and test only"),
    ],
)
def test_bad_flag_settings_fail_closed(monkeypatch, env, values, needle):
    for k in list(FLAGS_ON) + ["RESEND_API_KEY", "SAAS_EMAIL_FROM", "SAAS_RECOVERY_DELAY_S"]:
        monkeypatch.delenv(k, raising=False)
    for k, v in values.items():
        monkeypatch.setenv(k, v)
    with pytest.raises(flags.FlagError) as e:
        flags.load(env)
    assert needle.lower() in str(e.value).lower()


def test_recovery_delay_cannot_be_short_outside_dev_and_test(monkeypatch):
    for k in FLAGS_ON:
        monkeypatch.delenv(k, raising=False)
    monkeypatch.setenv("SAAS_RECOVERY_DELAY_S", "60")
    with pytest.raises(flags.FlagError):
        flags.load("review")
    assert flags.load("test").recovery_delay_s == 60


def test_review_blueprint_turns_no_m10_flag_on():
    text = (ROOT / "render.review.yaml").read_text()
    for name in (
        "SAAS_FLAG_GOOGLE_SIGNIN",
        "SAAS_FLAG_PUBLIC_REGISTRATION",
        "SAAS_EMAIL_SENDER",
        "SAAS_FLAG_PASSKEYS",
        "SAAS_FLAG_GOOGLE_CALENDAR",
        "RESEND_API_KEY",
        "SAAS_PUBLIC_REGISTRATION_APPROVAL",
    ):
        assert name not in text, name
    for blueprint in ("render.yaml",):
        assert "SAAS_FLAG_PUBLIC_REGISTRATION" not in (ROOT / blueprint).read_text()


def test_public_view_never_carries_a_secret(monkeypatch):
    for k, v in FLAGS_ON.items():
        monkeypatch.setenv(k, v)
    monkeypatch.setenv("SAAS_GOOGLE_CLIENT_SECRET", "super-secret-value")
    view = flags.load("test").public_view()
    flat = repr(view)
    assert "super-secret-value" not in flat and "approval" not in flat.lower() and "capture" not in flat
    assert view["google"]["client_id"] == FLAGS_ON["SAAS_GOOGLE_CLIENT_ID"] and view["registration"] == "public"
