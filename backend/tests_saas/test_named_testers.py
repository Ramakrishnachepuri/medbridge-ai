"""Named testers (migration 0071, medbridge.saas.testers; design uat-prod/testers/DESIGN.md). Real PostgreSQL 16, real
migrations, synthetic data only.

Proves: with the master switch off nothing changes; with it on, only an open, unexpired named tester with two-step
sign-in on and a two-step session sees the restricted features (records library, document analysis, medicine reads,
connected history, Which Doctor, voice, messaging, credits, next steps) and every CA-1 clinical area; expired,
revoked, MFA off, one-step session, master off and every other account keep today's answers (compared route by route
with the switch off); the Platform Admin add (step-up, reason, verified active account with MFA, at most 5, expiry),
list and revoke are audited with every refusal; payments, deletion, email, security and AI are never overridden;
a profile a tester creates is marked as made-up data; every CA-1 clinical area (reports, Which Doctor, voice, medicines,
spirometry, ECG, radiology, narrative) reaches a verified tester's two-step session and the tester's made-up profiles, and
never an ordinary real account, a one-step session, a revoked or expired tester, or anyone with the switch off (owner
approval bb4eac75); 0071 goes down and up again."""

from __future__ import annotations

import time
import uuid
from pathlib import Path

import psycopg
import pytest
from fastapi.testclient import TestClient

from medbridge.saas import testers, totp
from medbridge.saas.app import create_app

from .conftest import P, Session, U
from .p5l_helpers import pdf, up

ROOT = Path(__file__).resolve().parents[2]
MIGRATION = ROOT / "db" / "migrations" / "0071_named_testers.sql"
DOWN = ROOT / "db" / "rollback" / "0071_named_testers.down.sql"
PFT = (ROOT / "data" / "samples" / "docintel" / "pft-us-01.txt").read_text(encoding="utf-8")
ASHA, RAVI = P["asha"], P["ravi"]
WHY = "Owner UAT with made-up patient data"
FEATURES = ("records_library", "document_analysis", "medicine_reads", "connected_history", "which_doctor", "voice_assistant", "credits", "next_steps")


def _env(monkeypatch, master: bool = True, **extra):
    base = {"SAAS_BLOB_ADAPTER": "postgres_sealed", "SAAS_SCAN_ADAPTER": "static", "SAAS_NAMED_TESTERS": "on" if master else "off"}
    for k in [k for k in __import__("os").environ if k.startswith("SAAS_FLAG_")]:
        monkeypatch.delenv(k, raising=False)
    for k, v in (base | extra).items():
        monkeypatch.setenv(k, v)


def _real(owner, *who: str) -> None:
    owner.execute("RESET ROLE")
    for w in who:
        owner.execute("UPDATE mb.users SET is_synthetic = false WHERE id = %s", (U[w],))


def _admin(tc) -> Session:
    return Session(tc, "padmin1").mfa()


def _add(a: Session, email: str, **kw):
    return a.post("/api/v2/admin/platform/testers", {"email": email, "reason": WHY, **kw})


def _audits(owner, action: str) -> list[str]:
    owner.execute("RESET ROLE")
    return [r[0] for r in owner.execute("SELECT outcome::text FROM mb.audit_log WHERE action = %s ORDER BY id", (action,)).fetchall()]


def _probes(s: Session) -> dict:
    """Every restricted route a patient's web app asks, with its status and body (the non-tester comparison)."""
    out = {}
    for path in (
        "/api/v2/auth/options",
        f"/api/v2/patient/{ASHA}/documents",
        f"/api/v2/patient/{ASHA}/folders",
        f"/api/v2/patient/{ASHA}/history",
        "/api/v2/patient/which-doctor/options",
        "/api/v2/patient/voice/options",
        "/api/v2/messaging/doctors",
        "/api/v2/threads",
        "/api/v2/credits/balance",
        "/api/v2/analyses/6f1b2c3d-0000-4000-8000-000000000001",
        "/api/v2/medicine-reads/6f1b2c3d-0000-4000-8000-000000000002",
        "/api/v2/clinical/approvals",
        "/api/v2/workspaces/patient",
        "/api/v2/me",
    ):
        r = s.get(path)
        body = r.json() if r.headers.get("content-type", "").startswith("application/json") else r.text
        out[path.replace(ASHA, "PID").replace(RAVI, "PID")] = (r.status_code, body)
    for path, body in ((f"/api/v2/patient/{ASHA}/which-doctor", {"text": "cough", "language": "en"}), (f"/api/v2/patient/{ASHA}/voice/turn", {"utterance": "cough"})):
        r = s.post(path, body)
        out["POST " + path.replace(ASHA, "PID")] = (r.status_code, r.json() if r.status_code != 422 else "422")
    return out


# ------------------------------------------------------------------ master switch and the helper


def test_master_switch_off_builds_nothing_and_the_list_can_still_be_prepared(db_url, monkeypatch, owner):
    _env(monkeypatch, master=False)
    app = create_app()
    assert not hasattr(app.state, "tester_app")
    assert all(getattr(m, "cls", None) is not testers.TesterDispatch for m in app.user_middleware)
    with TestClient(app) as tc:
        a = _admin(tc)
        asha = Session(tc, "asha").mfa()
        r = _add(a, "asha.patient@example.test")
        assert r.status_code == 201, r.text
        assert r.json()["status"] == "active" and r.json()["mfa_on"] is True
        lst = a.get("/api/v2/admin/platform/testers").json()
        assert lst["master_switch"] is False and lst["open"] == 1 and lst["max"] == 5
        o = asha.get("/api/v2/auth/options").json()
        assert "tester" not in o and o["records_library"] is False and o["which_doctor"] is False
        assert "tester" not in asha.get("/api/v2/me").json()
        assert asha.get(f"/api/v2/patient/{ASHA}/documents").status_code == 404
    assert testers.tester_access(False, U["asha"], "aal2") is False  # master off
    assert testers.tester_access(True, U["asha"], "aal2") is True
    assert testers.tester_access(True, U["asha"], "aal1") is False  # one-step session
    assert testers.tester_access(True, U["ravi"], "aal2") is False  # not named


def test_master_switch_value_is_checked(monkeypatch):
    assert testers.master_on({}) is False and testers.master_on({"SAAS_NAMED_TESTERS": "on"}) is True
    with pytest.raises(testers.FlagError):
        testers.master_on({"SAAS_NAMED_TESTERS": "maybe"})


def test_render_production_pins_the_master_switch_off():
    txt = (ROOT / "render.production.yaml").read_text(encoding="utf-8")
    i = txt.index("- key: SAAS_NAMED_TESTERS")
    assert txt[i:].split("\n")[1].strip() == 'value: "off"'


# ------------------------------------------------------------------ tester sees everything; nobody else changes


def test_a_named_tester_sees_every_restricted_feature_and_a_non_tester_sees_todays_api(db_url, monkeypatch, owner):
    # the non-tester's answers with the switch OFF first (today's production shape: every feature flag off)
    _env(monkeypatch, master=False)
    with TestClient(create_app()) as tc:
        ravi = Session(tc, "ravi").mfa()
        asha = Session(tc, "asha").mfa()
        asha1 = Session(tc, "asha")
        before, before_1step = _probes(ravi), _probes(asha1)
    _env(monkeypatch, master=True)
    with TestClient(create_app()) as tc:
        ravi.c = asha.c = asha1.c = tc  # the same sessions, now on the server with the switch on
        a = _admin(tc)
        assert _add(a, "asha.patient@example.test").status_code == 201
        o = asha.get("/api/v2/auth/options").json()
        assert o["tester"] is True and o["tester_until"].startswith("2027-02-26")
        assert all(o[k] is True for k in FEATURES), o
        assert set(o["effective_features"]) >= set(FEATURES) | {"messaging"}
        assert all(o["clinical_approval"].values())
        me = asha.get("/api/v2/me").json()
        assert me["tester"] is True and me["tester_until"]
        # each gate answers the tester
        assert asha.get(f"/api/v2/patient/{ASHA}/documents").status_code == 200
        assert asha.get(f"/api/v2/patient/{ASHA}/history").status_code == 200
        assert asha.get("/api/v2/patient/which-doctor/options").status_code == 200
        assert asha.get("/api/v2/patient/voice/options").status_code == 200
        assert asha.get("/api/v2/messaging/doctors").status_code == 200
        assert asha.get("/api/v2/credits/balance").status_code == 200
        assert "messaging" in asha.get("/api/v2/workspaces/patient").json()["features"]
        assert all(asha.get("/api/v2/clinical/approvals").json()["areas"].values())
        # every other account: identical to the switch off, route by route (also a tester's one-step session)
        assert _probes(ravi) == before
        assert _probes(asha1) == before_1step
        # no bearer token (the sign-in page): today's public view
        pub = tc.get("/api/v2/auth/options").json()
        assert "tester" not in pub and pub["records_library"] is False


def test_expired_revoked_mfa_off_and_inactive_testers_are_back_to_todays_api(db_url, monkeypatch, owner):
    _env(monkeypatch)
    with TestClient(create_app()) as tc:
        a = _admin(tc)
        asha = Session(tc, "asha").mfa()
        t = _add(a, "asha.patient@example.test").json()
        assert asha.get("/api/v2/auth/options").json().get("tester") is True
        # revoked through Platform Admin: the cache is cleared, the next request is a normal one
        r = a.post(f"/api/v2/admin/platform/testers/{t['id']}/revoke", {"reason": "UAT finished for now"})
        assert r.status_code == 200 and r.json()["status"] == "revoked", r.text
        o = asha.get("/api/v2/auth/options").json()
        assert "tester" not in o and o["records_library"] is False
        assert asha.get(f"/api/v2/patient/{ASHA}/documents").status_code == 404
        assert a.post(f"/api/v2/admin/platform/testers/{t['id']}/revoke", {"reason": "again, twice"}).status_code == 409
        # added again, then revoked behind the API's back: the dispatcher's cached answer is re-checked inside
        assert _add(a, "asha.patient@example.test").status_code == 201
        assert asha.get("/api/v2/auth/options").json().get("tester") is True
        owner.execute("RESET ROLE")
        owner.execute("UPDATE mb.named_testers SET revoked_at = now(), revoked_by = %s WHERE user_id = %s AND revoked_at IS NULL", (U["padmin1"], U["asha"]))
        r = asha.get(f"/api/v2/patient/{ASHA}/documents")
        assert r.status_code == 403 and r.json()["error"] == "tester_access_ended"
        o = asha.get("/api/v2/auth/options").json()  # public route in the tester app: the server's view
        assert "tester" not in o and o["records_library"] is False
        tc.app.state.tester_app.state  # noqa: B018 - the tester app exists only with the switch on
    # expired (a row whose end passed), MFA off, inactive account: the database part says no
    owner.execute(
        "INSERT INTO mb.named_testers (user_id, added_by, added_at, expires_at, reason) VALUES (%s, %s, now() - interval '2 days', now() - interval '1 day', %s)",
        (U["ravi"], U["padmin1"], WHY),
    )
    assert testers.db_active(U["ravi"]) is False
    owner.execute("INSERT INTO mb.named_testers (user_id, added_by, expires_at, reason) VALUES (%s, %s, now() + interval '1 day', %s)", (U["meena"], U["padmin1"], WHY))
    assert testers.db_active(U["meena"]) is False  # no authenticator or passkey
    owner.execute("INSERT INTO mb_auth.totp_factors (user_id, secret_b32, confirmed_at) VALUES (%s, 'JBSWY3DPEHPK3PXP', now())", (U["meena"],))
    assert testers.db_active(U["meena"]) is True
    owner.execute("UPDATE mb.users SET status = 'suspended' WHERE id = %s", (U["meena"],))
    assert testers.db_active(U["meena"]) is False
    assert testers.db_active("not-a-uuid") is False


def test_tester_in_a_real_account_gets_the_interpretive_layer_and_a_real_non_tester_does_not(db_url, monkeypatch, owner):
    _real(owner, "asha", "ravi")
    _env(monkeypatch)
    with TestClient(create_app()) as tc:
        a = _admin(tc)
        asha = Session(tc, "asha").mfa()
        assert _add(a, "asha.patient@example.test").status_code == 201
        r = up(asha, pdf("Synthetic spirometry"), folder="medical_reports")
        assert r.status_code == 201, r.text
        r = asha.post(
            f"/api/v2/documents/{r.json()['id']}/analyses",
            {"pages": [PFT], "uncertain": [], "engine": "tesseract_device", "language": "en"},
            headers={"Idempotency-Key": "t-" + uuid.uuid4().hex[:16]},
        )
        assert r.status_code == 201, r.text
        e = r.json()["docintel_explain"]
        assert e["interpretive"]["outcome"]["pattern"] == "obstruction"  # CA-1: a tester is treated as synthetic
        ap = asha.get("/api/v2/clinical/approvals").json()
        assert all(ap["areas"].values()) and ap["synthetic"] is False  # the account stays real: AI stays off
        assert asha.get("/api/v2/patient/voice/options").json()["on_device_only"] is True  # a real-account rule is never lifted
        # the same server, a real account that is not a tester: not approved, as today
        ravi = Session(tc, "ravi").mfa()
        assert not any(ravi.get("/api/v2/clinical/approvals").json()["areas"].values())
        assert tc.get("/api/v2/auth/options").json()["clinical_approval"]["spirometry"] is False


def test_never_overridden_for_a_tester(db_url, monkeypatch):
    _env(monkeypatch)
    app = create_app()
    base, t = app.state.flags, app.state.tester_app.state.flags
    for k in testers.NEVER:
        assert getattr(t, k) == getattr(base, k), k
    assert t.messaging_price_cents == 0 and t.email_sender == base.email_sender and t.turnstile == base.turnstile
    assert t.email_daily_budget == base.email_daily_budget and t.records_uploads_per_hour == base.records_uploads_per_hour
    assert app.state.tester_app.state.mailer is app.state.mailer and app.state.tester_app.state.provider is app.state.provider
    assert app.state.tester_left_out == ()


def test_without_a_sealed_store_the_library_features_are_left_out_and_the_api_still_starts(db_url, monkeypatch):
    _env(monkeypatch)
    monkeypatch.delenv("SAAS_BLOB_ADAPTER")
    from medbridge.saas import settings

    monkeypatch.setenv("SAAS_BLOB_ADAPTER", "device_only")
    f2, left2 = testers.tester_flags(create_app().state.flags, settings.get_saas_settings())
    assert left2 == ("records_library", "document_analysis", "medicine_reads") and not f2.records_library and f2.voice_assistant


# ------------------------------------------------------------------ Platform Admin


def test_platform_admin_add_refusals_limit_and_audit(db_url, monkeypatch, owner):
    _env(monkeypatch)
    with TestClient(create_app()) as tc:
        asha = Session(tc, "asha").mfa()
        # not a platform admin
        assert asha.get("/api/v2/admin/platform/testers").status_code == 403
        assert _add(asha, "asha.patient@example.test").status_code == 403
        a = _admin(tc)
        # step-up: an old two-step confirmation is refused
        owner.execute("RESET ROLE")
        owner.execute("UPDATE mb_auth.sessions SET mfa_at = now() - interval '6 minutes', reauth_at = NULL WHERE user_id = %s", (U["padmin1"],))
        r = _add(a, "asha.patient@example.test")
        assert r.status_code == 403 and r.json()["error"] == "step_up_required"
        owner.execute("UPDATE mb_auth.sessions SET mfa_at = now() WHERE user_id = %s", (U["padmin1"],))
        assert a.post("/api/v2/admin/platform/testers", {"email": "asha.patient@example.test", "reason": "no"}).status_code == 422
        r = _add(a, "nobody@example.test")
        assert r.status_code == 404 and r.json()["error"] == "not_found"
        r = _add(a, "ravi.patient@example.test")  # no authenticator or passkey yet
        assert r.status_code == 409 and "two-step" in r.json()["message"]
        r = _add(a, "asha.patient@example.test", expires_at="2030-01-01T00:00:00+05:30")
        assert r.status_code == 409 and "60 days" in r.json()["message"]
        r = _add(a, "asha.patient@example.test", expires_at="2020-01-01T00:00:00Z")
        assert r.status_code == 409 and "future" in r.json()["message"]
        assert _add(a, "asha.patient@example.test", expires_at="tomorrow").status_code == 422
        assert _add(a, "asha.patient@example.test").status_code == 201
        r = _add(a, "asha.patient@example.test")
        assert r.status_code == 409 and "already" in r.json()["message"]
        # at most 5 open testers
        for w in ("ravi", "meena", "kiran", "farah"):
            owner.execute(
                "INSERT INTO mb_auth.totp_factors (user_id, secret_b32, confirmed_at) VALUES (%s, 'JBSWY3DPEHPK3PXP', now()) ON CONFLICT (user_id) DO UPDATE SET confirmed_at = now()",
                (U[w],),
            )
        for e in ("ravi.patient@example.test", "meena.family@example.test", "kiran.doctor@example.test", "farah.doctor@example.test"):
            assert _add(a, e).status_code == 201
        r = _add(a, "clinic.admin@example.test")
        owner.execute(
            "INSERT INTO mb_auth.totp_factors (user_id, secret_b32, confirmed_at) VALUES (%s, 'JBSWY3DPEHPK3PXP', now()) ON CONFLICT (user_id) DO UPDATE SET confirmed_at = now()",
            (U["clinicadmin"],),
        )
        r = _add(a, "clinic.admin@example.test")
        assert r.status_code == 409 and "at most 5" in r.json()["message"].lower()
        lst = a.get("/api/v2/admin/platform/testers").json()
        assert lst["open"] == 5 and len(lst["items"]) == 5 and {i["status"] for i in lst["items"]} == {"active"}
        assert lst["master_switch"] is True and lst["default_until"] == testers.DEFAULT_UNTIL
    assert _audits(owner, "tester.add").count("success") == 5
    assert "denied" in _audits(owner, "tester.add") and "success" in _audits(owner, "tester.list") and "denied" in _audits(owner, "tester.list")


def test_review_site_is_read_only(db_url):
    import time

    from fastapi import FastAPI

    from medbridge.saas.app import PLATFORM_TENANT, Ctx, Problem
    from medbridge.saas.auth import Principal

    class S:
        env = "review"

    c = Ctx(Principal(U["padmin1"], str(uuid.uuid4()), "aal2", time.time(), "platform.admin1@example.test"), PLATFORM_TENANT, ("platform_admin",), True)
    seen: list = []
    app = FastAPI()
    testers.register(
        app, testers.Helpers(s=S(), master=True, cache=None, context=lambda: c, require_mfa=lambda c: None, step_up=lambda c: None, audit=lambda *a, **k: seen.append(k))
    )
    with TestClient(app) as tc, pytest.raises(Problem) as e:
        tc.post("/api/v2/admin/platform/testers", json={"email": "asha.patient@example.test", "reason": WHY})
    assert (e.value.status, e.value.code) == (409, "refused") and seen == [{"outcome": "denied", "details": {"reason": "read_only"}}]


# ------------------------------------------------------------------ data


def test_the_table_is_append_only_and_tester_profiles_are_marked_made_up(db_url, monkeypatch, owner):
    owner.execute("RESET ROLE")
    owner.execute(
        "INSERT INTO mb_auth.totp_factors (user_id, secret_b32, confirmed_at) VALUES (%s, 'JBSWY3DPEHPK3PXP', now()) ON CONFLICT (user_id) DO UPDATE SET confirmed_at = now()",
        (U["asha"],),
    )
    tid = owner.execute(
        "INSERT INTO mb.named_testers (user_id, added_by, expires_at, reason) VALUES (%s, %s, now() + interval '7 days', %s) RETURNING id", (U["asha"], U["padmin1"], WHY)
    ).fetchone()[0]
    with pytest.raises(psycopg.errors.RaiseException, match="only the revocation"):
        owner.execute("UPDATE mb.named_testers SET expires_at = now() + interval '50 days' WHERE id = %s", (tid,))
    with pytest.raises(psycopg.errors.RaiseException, match="cannot be deleted"):
        owner.execute("DELETE FROM mb.named_testers WHERE id = %s", (tid,))
    with pytest.raises(psycopg.errors.UniqueViolation):
        owner.execute("INSERT INTO mb.named_testers (user_id, added_by, expires_at, reason) VALUES (%s, %s, now() + interval '7 days', %s)", (U["asha"], U["padmin1"], WHY))
    # web roles cannot read it
    for role in ("mb_app", "mb_auth"):
        with psycopg.connect(db_url, autocommit=True) as c, c.transaction():
            c.execute(f"SET LOCAL ROLE {role}")
            with pytest.raises(psycopg.errors.InsufficientPrivilege):
                c.execute("SELECT * FROM mb.named_testers")
    # a profile created by the tester is marked; one created by anyone else is not
    tenant = owner.execute("SELECT tenant_id FROM mb.patients WHERE id = %s", (ASHA,)).fetchone()[0]
    mk = "INSERT INTO mb.patients (tenant_id, owner_user_id, guardian_user_id, display_name_enc) VALUES (%s, NULL, %s, '\\x00') RETURNING tester_made"
    assert owner.execute(mk, (tenant, U["asha"])).fetchone()[0] is True
    assert owner.execute(mk, (tenant, U["ravi"])).fetchone()[0] is False
    assert owner.execute("SELECT tester_made FROM mb.patients WHERE id = %s", (ASHA,)).fetchone()[0] is False  # earlier rows unchanged
    owner.execute("UPDATE mb.named_testers SET revoked_at = now(), revoked_by = %s WHERE id = %s", (U["padmin1"], tid))
    with pytest.raises(psycopg.errors.RaiseException, match="revoked"):
        owner.execute("UPDATE mb.named_testers SET revoked_at = now() WHERE id = %s", (tid,))
    assert owner.execute(mk, (tenant, U["asha"])).fetchone()[0] is False


def test_0071_down_refuses_while_a_tester_is_open_then_round_trips(db_url, owner):
    def shape(c) -> tuple:
        t = c.execute("SELECT count(*) FROM pg_tables WHERE schemaname = 'mb' AND tablename = 'named_testers'").fetchone()[0]
        f = c.execute("SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'mb' AND (p.proname LIKE '%tester%')").fetchone()[0]
        col = c.execute("SELECT count(*) FROM information_schema.columns WHERE table_schema = 'mb' AND table_name = 'patients' AND column_name = 'tester_made'").fetchone()[0]
        owners = {r[0] for r in c.execute("SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE proname IN ('adm_tester_add', 'tester_active')")}
        return t, f, col, owners

    owner.execute("RESET ROLE")
    up_shape = shape(owner)
    assert up_shape == (1, 10, 1, {"mb_definer"}), up_shape
    owner.execute(
        "INSERT INTO mb_auth.totp_factors (user_id, secret_b32, confirmed_at) VALUES (%s, 'JBSWY3DPEHPK3PXP', now()) ON CONFLICT (user_id) DO UPDATE SET confirmed_at = now()",
        (U["asha"],),
    )
    owner.execute("INSERT INTO mb.named_testers (user_id, added_by, expires_at, reason) VALUES (%s, %s, now() + interval '7 days', %s)", (U["asha"], U["padmin1"], WHY))
    with psycopg.connect(db_url, autocommit=True) as c:
        with pytest.raises(psycopg.errors.RaiseException, match="testers down refused"), c.transaction():
            c.execute(DOWN.read_text())
        with c.transaction():
            c.execute("SET LOCAL mb.testers_down = 'discard'")
            c.execute(DOWN.read_text())
        assert shape(c) == (0, 0, 0, set())
        assert c.execute("SELECT count(*) FROM mb_meta.schema_migrations WHERE version = 'migrations/0071_named_testers.sql'").fetchone()[0] == 0
        with c.transaction():
            c.execute(MIGRATION.read_text())
        assert shape(c) == up_shape


# ------------------------------------------------------------------ medicine information for testers' made-up data

RX = (ROOT / "data" / "samples" / "docintel" / "rx-in-01.txt").read_text(encoding="utf-8")
MADE_UP = {"kind": "dependent", "name": "Made Up Mother", "dob": "", "age": 70, "relationship": "mother", "language": "en"}


def _rx_read(s: Session, pid: str) -> dict:
    r = up(s, pdf(f"Synthetic prescription {uuid.uuid4().hex[:8]}"), pid=pid, folder="printed_prescriptions", source_kind="prescription_printed")
    assert r.status_code == 201, r.text
    m = s.post(f"/api/v2/documents/{r.json()['id']}/medicine-reads", {"pages": [RX]}, headers={"Idempotency-Key": "mr-" + uuid.uuid4().hex[:16]})
    assert m.status_code == 201, m.text
    return m.json()


def _info(body: dict, generic: str) -> dict | None:
    for it in body["read"]["items"]:
        if ((it.get("fields") or {}).get("generic") or {}).get("value") == generic:
            return it.get("info")
    raise AssertionError(f"{generic} not read")


def _stored(owner, aid: str) -> tuple[str, str | None, str | None, str | None]:
    owner.execute("RESET ROLE")
    return owner.execute("SELECT data_class, provider, model, kb_version FROM mb.document_analyses WHERE id = %s", (aid,)).fetchone()


def _no_model(monkeypatch) -> list[str]:
    """Any model or external AI call during the test is recorded (and fails the test)."""
    calls: list[str] = []
    from medbridge.medical import pipeline
    from medbridge.saas.providers import openai_model

    def boom(name):
        def f(*a, **k):
            calls.append(name)
            raise AssertionError(f"model path reached: {name}")

        return f

    monkeypatch.setattr(pipeline, "guard_model_use", boom("pipeline.guard_model_use"))
    monkeypatch.setattr(openai_model.OpenAIChatModel, "__init__", boom("openai_model.OpenAIChatModel"))
    return calls


def test_a_tester_gets_the_built_in_medicine_reference_on_a_made_up_profile_and_nothing_goes_to_ai(db_url, monkeypatch, owner):
    _real(owner, "asha", "ravi")
    _env(monkeypatch)
    calls = _no_model(monkeypatch)
    with TestClient(create_app()) as tc:
        a = _admin(tc)
        asha = Session(tc, "asha").mfa()
        assert _add(a, "asha.patient@example.test").status_code == 201
        r = asha.post("/api/v2/patient/profiles", MADE_UP, headers={"Idempotency-Key": "pf-" + uuid.uuid4().hex[:16]})
        assert r.status_code == 201, r.text
        made = r.json()["id"]
        owner.execute("RESET ROLE")
        assert owner.execute("SELECT tester_made FROM mb.patients WHERE id = %s", (made,)).fetchone()[0] is True
        body = _rx_read(asha, made)
        para = _info(body, "Paracetamol")
        assert para and not para.get("unavailable") and "synthetic_reference" in para["sources"]  # the built-in reference
        assert "info_note" not in body and body["read"]["interactions"] is not None
        dc, provider, model, kb = _stored(owner, body["id"])
        assert dc == "personal" and provider is None and model is None and "synthetic_reference" in kb  # data class stays personal
        # the same tester on a profile that is not made up (Asha's own, made before she was a tester): today's sources only
        old = _rx_read(asha, ASHA)
        assert (_info(old, "Paracetamol") or {}).get("unavailable") is True
        assert "synthetic_reference" not in (_stored(owner, old["id"])[3] or "")
        # a real non-tester on the same server: today's production behaviour (records library and reads are off)
        ravi = Session(tc, "ravi").mfa()
        r = up(ravi, pdf("Synthetic prescription"), pid=RAVI, folder="printed_prescriptions", source_kind="prescription_printed")
        assert r.status_code == 404
    assert calls == []


def test_made_up_profile_gets_no_synthetic_reference_once_tester_access_ends_or_with_the_switch_off(db_url, monkeypatch, owner):
    _real(owner, "asha", "ravi")
    _env(monkeypatch)
    with TestClient(create_app()) as tc:
        a = _admin(tc)
        asha = Session(tc, "asha").mfa()
        tid = _add(a, "asha.patient@example.test").json()["id"]
        made = asha.post("/api/v2/patient/profiles", MADE_UP, headers={"Idempotency-Key": "pf-" + uuid.uuid4().hex[:16]}).json()["id"]
        assert a.post(f"/api/v2/admin/platform/testers/{tid}/revoke", {"reason": "UAT finished for now"}).status_code == 200
    # the profile stays marked made up, but the normal app never uses the synthetic reference (switch on, access ended)
    secret, step = asha.secret, asha.last_step
    _env(monkeypatch, SAAS_FLAG_RECORDS_LIBRARY="on", SAAS_FLAG_MEDICINE_READS="on")
    with TestClient(create_app()) as tc:
        asha = Session(tc, "asha")
        asha.secret, asha.last_step = secret, step
        while totp.current_step() < step:  # a new authenticator code (a code is never accepted twice)
            time.sleep(0.5)
        asha.mfa()
        step = asha.last_step
        body = _rx_read(asha, made)
        assert body["info_note"] == "awaiting_pharmacist_review"
        assert "synthetic_reference" not in (_stored(owner, body["id"])[3] or "")
        # a real non-tester on the same server with the features on for everyone: names and doses only, as today
        ravi = Session(tc, "ravi").mfa()
        rb = _rx_read(ravi, RAVI)
        assert rb["info_note"] == "awaiting_pharmacist_review" and all("info" not in it for it in rb["read"]["items"])
        assert "synthetic_reference" not in (_stored(owner, rb["id"])[3] or "")
    _env(monkeypatch, master=False, SAAS_FLAG_RECORDS_LIBRARY="on", SAAS_FLAG_MEDICINE_READS="on")
    with TestClient(create_app()) as tc:
        asha = Session(tc, "asha")
        asha.secret, asha.last_step = secret, step
        while totp.current_step() < step:  # a new authenticator code (a code is never accepted twice)
            time.sleep(0.5)
        asha.mfa()
        step = asha.last_step
        body = _rx_read(asha, made)
        assert "synthetic_reference" not in (_stored(owner, body["id"])[3] or "")


# ------------------------------------------------------------------ CA-1 clinical areas for named testers (owner approval bb4eac75)

CLINICAL = ("reports", "which_doctor", "voice", "medicines", "spirometry", "ecg", "radiology", "narrative")


def _clinical(s: Session, pid: str, key: str) -> tuple[dict, int, str]:
    """What one session sees of the clinical layer: GET /clinical/approvals per area, and the Which Doctor card gate."""
    r = s.get("/api/v2/clinical/approvals")
    assert r.status_code == 200, r.text
    areas = r.json()["areas"]
    assert set(areas) == set(CLINICAL), areas
    w = s.post(f"/api/v2/patient/{pid}/which-doctor", {"text": "knee pain", "language": "en", "no_warning_signs": True}, headers={"Idempotency-Key": key})
    return areas, w.status_code, (w.json()["specialty"]["code"] if w.status_code == 200 else w.json()["error"])


def test_every_clinical_area_reaches_a_verified_tester_only_never_ordinary_off_revoked_or_expired(db_url, monkeypatch, owner):
    _real(owner, "asha", "ravi", "meena")
    # switch off: an open tester row changes nothing (no clinical area, Which Doctor card awaiting review)
    _env(monkeypatch, master=False, SAAS_FLAG_WHICH_DOCTOR="on")
    with TestClient(create_app()) as tc:
        a = _admin(tc)
        asha, meena, ravi = Session(tc, "asha").mfa(), Session(tc, "meena").mfa(), Session(tc, "ravi").mfa()
        asha1 = Session(tc, "asha")  # the tester's one-step session
        tid = _add(a, "asha.patient@example.test").json()["id"]
        areas, code, err = _clinical(asha, ASHA, "ca-off-00001")
        assert not any(areas.values()) and (code, err) == (403, "awaiting_clinician_review")
    # an expired tester row (its end passed; never revoked)
    owner.execute("RESET ROLE")
    owner.execute(
        "INSERT INTO mb.named_testers (user_id, added_by, added_at, expires_at, reason) VALUES (%s, %s, now() - interval '2 days', now() - interval '1 day', %s)",
        (U["ravi"], U["padmin1"], WHY),
    )
    _env(monkeypatch, SAAS_FLAG_WHICH_DOCTOR="on")
    with TestClient(create_app()) as tc:
        a.c = asha.c = meena.c = ravi.c = asha1.c = tc
        # the verified tester (two-step session): every area, incl. reports, guidance, voice, medicines and docintel
        areas, code, spec = _clinical(asha, ASHA, "ca-on-000001")
        assert all(areas.values()) and code == 200 and spec, (areas, code, spec)
        assert asha.get("/api/v2/clinical/approvals").json()["synthetic"] is False  # the account stays real
        assert all(asha.get("/api/v2/auth/options").json()["clinical_approval"].values())
        # a made-up (tester_made) profile of the tester: the same
        made = asha.post("/api/v2/patient/profiles", MADE_UP, headers={"Idempotency-Key": "pf-" + uuid.uuid4().hex[:16]})
        assert made.status_code == 201, made.text
        made_id = made.json()["id"]
        assert owner.execute("SELECT tester_made FROM mb.patients WHERE id = %s", (made_id,)).fetchone()[0] is True
        assert _clinical(asha, made_id, "ca-on-000002")[1] == 200
        # the tester's one-step session, an ordinary real account and an expired tester: none
        for s, pid, key in ((asha1, ASHA, "ca-on-000003"), (meena, P["meena"], "ca-on-000004"), (ravi, RAVI, "ca-on-000005")):
            areas, code, err = _clinical(s, pid, key)
            assert not any(areas.values()) and (code, err) == (403, "awaiting_clinician_review"), (key, areas, code, err)
        assert not any(tc.get("/api/v2/auth/options").json()["clinical_approval"].values())
        # revoked: back to none at once, on the made-up profile too
        assert a.post(f"/api/v2/admin/platform/testers/{tid}/revoke", {"reason": "UAT finished for now"}).status_code == 200
        for pid, key in ((ASHA, "ca-rev-00001"), (made_id, "ca-rev-00002")):
            areas, code, err = _clinical(asha, pid, key)
            assert not any(areas.values()) and (code, err) == (403, "awaiting_clinician_review"), (key, areas, code, err)
