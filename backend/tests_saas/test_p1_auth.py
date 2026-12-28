"""P1 auth defects (owner-approved assessment 2026-12-28, D1 to D8 server side), regression tests built on the
assessment's reproduction tests. Production-shaped app (SAAS_ENV=prod, open pilot on, email code sign-in on,
Turnstile secret set) with a fake siteverify that behaves like Cloudflare: each token is accepted ONCE (a second
siteverify of the same token answers success false, timeout-or-duplicate). Synthetic @example.test addresses only.

The tests marked "D1", "D4" and "D6" fail on 4a35085 (they reproduce the defect) and pass after the fix. The
"guard" tests pass on both: they prove Turnstile is still required on every step that can create an account."""

from __future__ import annotations

import re
import uuid
from datetime import UTC, datetime, timedelta

import httpx

from .m10_support import GOOD_PW
from .test_m12_google_prod import cookie_from
from .test_pilot_email_code import _client, _code, _db
from .test_prod_local_auth import prod_db, prod_template  # noqa: F401

TS_SECRET = "1x0000000000000000000000000000000AA"  # Cloudflare's published always-pass TEST secret


class SingleUseSiteverify:
    def __init__(self):
        self.used: set[str] = set()
        self.calls: list[tuple[str, bool]] = []

    def __call__(self, req: httpx.Request) -> httpx.Response:
        form = dict(x.split("=", 1) for x in req.content.decode().split("&"))
        tok = form.get("response", "")
        ok = tok.startswith("fresh-") and tok not in self.used
        self.used.add(tok)
        self.calls.append((tok, ok))
        return httpx.Response(200, json={"success": ok, **({} if ok else {"error-codes": ["timeout-or-duplicate"]})})


def _setup(monkeypatch, **extra):
    until = (datetime.now(UTC) + timedelta(days=20)).isoformat()
    env = {"SAAS_FLAG_OPEN_PILOT": "on", "SAAS_PILOT_UNTIL": until, "SAAS_TURNSTILE_SECRET": TS_SECRET, **extra}
    c, box, g = _client(monkeypatch, **env)
    sv = SingleUseSiteverify()
    c.app.state.turnstile.transport = httpx.MockTransport(sv)
    return c, box, g, sv


def _reg(c, email, token=None, intent=""):
    body = {"email": email, "password": GOOD_PW, "display_name": "P1 Person", "accept_terms": True}
    if token is not None:
        body["turnstile"] = token
    if intent:
        body["intent"] = intent
    return c.post("/api/v2/auth/register/start", json=body)


def _resend(c, flow_id, email):
    return c.post("/api/v2/auth/register/resend", json={"flow_id": flow_id, "email": email})


def _age(url: str, flow_id: str, seconds: int) -> None:
    """Move this flow's last code (and its pacing row) back in time: a test cannot wait 60 seconds."""
    with _db(url, autocommit=True) as conn:
        conn.execute("UPDATE mb_auth.attempts SET created_at = created_at - make_interval(secs => %s) WHERE bucket = %s", (seconds, "reg_flow:" + flow_id))
        conn.execute(
            "UPDATE mb_auth.email_tokens SET created_at = created_at - make_interval(secs => %s), expires_at = expires_at - make_interval(secs => %s) WHERE flow_id = %s",
            (seconds, seconds, flow_id),
        )


def _mails(box, email):
    return [m for m in box.sent if m["to"] == [email]]


def _codes(box, email):
    return [re.search(r"\b(\d{6})\b", m["text"]).group(1) for m in _mails(box, email) if re.search(r"\b(\d{6})\b", m["text"])]


def _failing(req: httpx.Request) -> httpx.Response:
    return httpx.Response(500, json={"message": "fake Resend failure"})


def test_d1_email_signup_send_a_new_code_needs_no_second_check(prod_db, monkeypatch):  # noqa: F811
    """D1: Send a new code on the email sign-up code screen re-sends for the flow register/start started (after
    its one Turnstile check): no token, no siteverify call, a new code; only the newest code works; then the account
    is made. Inside 60 seconds a press sends nothing and says already_sent."""
    c, box, g, sv = _setup(monkeypatch)
    try:
        email = "p1.d1@example.test"
        r1 = _reg(c, email, "fresh-1")
        assert r1.status_code == 202, r1.text
        flow = r1.json()["flow_id"]
        assert len(sv.calls) == 1
        quick = _resend(c, flow, email)
        assert quick.status_code == 200, quick.text
        assert quick.json()["already_sent"] is True and 1 <= quick.json()["resend_after"] <= 60
        assert len(_mails(box, email)) == 1
        _age(prod_db, flow, 61)
        r2 = _resend(c, flow, email)
        assert r2.status_code == 200, r2.text
        assert r2.json().get("already_sent") is not True and r2.json()["resend_after"] == 60 and r2.json()["expires_in"] == 600
        codes = _codes(box, email)
        assert len(codes) == 2
        assert len(sv.calls) == 1  # the resend asked Cloudflare nothing
        if codes[0] != codes[1]:  # only the newest code works (the older one was withdrawn)
            old = c.post("/api/v2/auth/register/verify", json={"flow_id": flow, "code": codes[0]})
            assert old.status_code == 400 and old.json()["error"] == "code_invalid"
        ok = c.post("/api/v2/auth/register/verify", json={"flow_id": flow, "code": codes[1]})
        assert ok.status_code == 201, ok.text
    finally:
        c.__exit__(None, None, None)


def test_d1_resend_keeps_the_limits(prod_db, monkeypatch):  # noqa: F811
    """D1: the resend route keeps every code rule: 60 s pace (above), per-address register limit (3 a hour with the
    start), and it ends with the flow (15 minutes). It never starts a flow: an unknown flow id is refused."""
    c, box, g, sv = _setup(monkeypatch)
    try:
        email = "p1.limits@example.test"
        r1 = _reg(c, email, "fresh-1")
        flow = r1.json()["flow_id"]
        for _ in range(2):
            _age(prod_db, flow, 61)
            assert _resend(c, flow, email).status_code == 200
        _age(prod_db, flow, 61)
        third = _resend(c, flow, email)
        assert third.status_code == 429 and third.json()["error"] == "rate_limited", third.text
        assert len(_codes(box, email)) == 3
        unknown = _resend(c, str(uuid.uuid4()), email)
        assert unknown.status_code == 400 and unknown.json()["error"] == "flow_invalid"
        bad = _resend(c, "not-a-flow", email)
        assert bad.status_code == 400 and bad.json()["error"] == "flow_invalid"
        r2 = _reg(c, "p1.old@example.test", "fresh-2")
        _age(prod_db, r2.json()["flow_id"], 16 * 60)
        old = _resend(c, r2.json()["flow_id"], "p1.old@example.test")
        assert old.status_code == 400 and old.json()["error"] == "flow_invalid"
        assert len(sv.calls) == 2  # one check per register/start, none for any resend
        with _db(prod_db) as conn:
            n = conn.execute("SELECT count(*) FROM mb.users WHERE email LIKE 'p1.%%@example.test'").fetchone()[0]
        assert n == 0  # nothing is created without a verified code
    finally:
        c.__exit__(None, None, None)


def test_d1_resend_never_sends_to_another_address(prod_db, monkeypatch):  # noqa: F811
    """A resend names the address typed on that screen; a flow only ever emails its own address. Another address
    gets the same neutral answer and no email (so the answer tells nothing either)."""
    c, box, g, sv = _setup(monkeypatch)
    try:
        r1 = _reg(c, "p1.own@example.test", "fresh-1")
        flow = r1.json()["flow_id"]
        _age(prod_db, flow, 61)
        other = _resend(c, flow, "p1.other@example.test")
        assert other.status_code == 200 and other.json()["resend_after"] == 60
        assert _mails(box, "p1.other@example.test") == [] and len(_mails(box, "p1.own@example.test")) == 1
    finally:
        c.__exit__(None, None, None)


def test_d4_send_failure_is_not_called_sent(prod_db, monkeypatch):  # noqa: F811
    """D4: register/start answered 202 "we sent a code" when Resend refused the email. Now 503 code_send_failed,
    the code is withdrawn and the refusal audited; the same answer for a new address and for one that already has
    an account (both send an email), so it never tells which."""
    c, box, g, sv = _setup(monkeypatch)
    try:
        existing = "p1.exists@example.test"
        r = _reg(c, existing, "fresh-1")
        assert c.post("/api/v2/auth/register/verify", json={"flow_id": r.json()["flow_id"], "code": _code(box, existing)}).status_code == 201
        c.app.state.mailer.transport = httpx.MockTransport(_failing)
        new = _reg(c, "p1.d4@example.test", "fresh-2")
        assert new.status_code == 503 and new.json()["error"] == "code_send_failed", new.text
        again = _reg(c, existing, "fresh-3")
        assert again.status_code == 503 and again.json()["error"] == "code_send_failed", again.text
        with _db(prod_db) as conn:
            live = conn.execute("SELECT count(*) FROM mb_auth.email_tokens WHERE purpose = 'register' AND email = 'p1.d4@example.test' AND consumed_at IS NULL").fetchone()[0]
            denied = conn.execute(
                "SELECT count(*) FROM mb.audit_log WHERE action = 'register.start' AND outcome = 'denied' AND details->>'reason' = 'code_send_failed'"
            ).fetchone()[0]
        assert live == 0 and denied == 2
    finally:
        c.__exit__(None, None, None)


def test_d4_resend_failure_then_retry_at_once(prod_db, monkeypatch):  # noqa: F811
    """D4: a resend whose email did not go out answers code_send_failed (not "sent"), and may be retried at once."""
    c, box, g, sv = _setup(monkeypatch)
    try:
        email = "p1.retry@example.test"
        flow = _reg(c, email, "fresh-1").json()["flow_id"]
        _age(prod_db, flow, 61)
        keep = c.app.state.mailer.transport
        c.app.state.mailer.transport = httpx.MockTransport(_failing)
        bad = _resend(c, flow, email)
        assert bad.status_code == 503 and bad.json()["error"] == "code_send_failed", bad.text
        c.app.state.mailer.transport = keep
        ok = _resend(c, flow, email)
        assert ok.status_code == 200 and ok.json().get("already_sent") is not True, ok.text
        assert c.post("/api/v2/auth/register/verify", json={"flow_id": flow, "code": _code(box, email)}).status_code == 201
    finally:
        c.__exit__(None, None, None)


def test_d4_existing_address_resend_is_neutral(prod_db, monkeypatch):  # noqa: F811
    """D4 and enumeration: an address that already has an account gets the same answers as a new one on start and
    on resend, and its email is again "Your MedBridge account" (no code). The flow can never make an account."""
    c, box, g, sv = _setup(monkeypatch)
    try:
        existing = "p1.has@example.test"
        r = _reg(c, existing, "fresh-1")
        assert c.post("/api/v2/auth/register/verify", json={"flow_id": r.json()["flow_id"], "code": _code(box, existing)}).status_code == 201
        a = _reg(c, existing, "fresh-2")
        b = _reg(c, "p1.fresh@example.test", "fresh-3")
        assert a.status_code == b.status_code == 202 and set(a.json()) == set(b.json()) and a.json()["message"] == b.json()["message"]
        for flow, email in ((a.json()["flow_id"], existing), (b.json()["flow_id"], "p1.fresh@example.test")):
            q = _resend(c, flow, email)
            assert q.status_code == 200 and q.json()["already_sent"] is True
            _age(prod_db, flow, 61)
        ra = _resend(c, a.json()["flow_id"], existing)
        rb = _resend(c, b.json()["flow_id"], "p1.fresh@example.test")
        assert ra.status_code == rb.status_code == 200 and ra.json() == rb.json()
        last = _mails(box, existing)[-1]
        assert "account" in last["subject"].lower() and not re.search(r"\b\d{6}\b", last["text"])
        for guess in ("000000", "123456"):
            v = c.post("/api/v2/auth/register/verify", json={"flow_id": a.json()["flow_id"], "code": guess})
            assert v.status_code == 400
    finally:
        c.__exit__(None, None, None)


def test_d6_google_code_step_names_the_inbox(prod_db, monkeypatch):  # noqa: F811
    """D6: a new Google account gets the emailed-code step; the step now says (masked) which inbox the code goes to.
    Its code send and resend never ask Turnstile (unchanged)."""
    c, box, g, sv = _setup(monkeypatch)
    try:
        r = c.post("/api/v2/auth/google/start", json={"accept_terms": True, "turnstile": "fresh-2"})
        assert r.status_code == 200
        bind = cookie_from(r, "mb_goidc")
        code, state = g.authorize(r.json()["auth_url"], sub="p1-g", email="riya.google@example.test", name="Riya G")
        cb = c.post("/api/v2/auth/google/callback", json={"code": code, "state": state}, headers={"Cookie": f"mb_goidc={bind}"})
        body = cb.json()
        assert body["step"] == "verify" and body["methods"] == ["email_code"], body
        assert body["email_hint"] == "r\u2022\u2022\u2022@example.test"
        s1 = c.post("/api/v2/auth/login/email-code", json={"flow_id": body["flow_id"]})
        s2 = c.post("/api/v2/auth/login/email-code", json={"flow_id": body["flow_id"]})
        assert s1.status_code == 200 and s2.status_code == 200 and s2.json()["already_sent"] is True
        assert len(sv.calls) == 1
    finally:
        c.__exit__(None, None, None)


def test_guard_turnstile_still_required_on_every_create_step(prod_db, monkeypatch):  # noqa: F811
    """Guard (D2, D3, D7, D8 are web app defects; the server stays strict): no token or a spent token is refused on
    register/start and google/start with terms, for patients, doctors and clinics; a fresh token is accepted."""
    c, box, g, sv = _setup(monkeypatch)
    try:
        assert c.get("/api/v2/auth/options").json()["turnstile"] is True
        assert c.post("/api/v2/auth/google/start", json={"accept_terms": True, "turnstile": "fresh-g"}).status_code == 200
        spent = c.post("/api/v2/auth/google/start", json={"accept_terms": True, "turnstile": "fresh-g"})
        assert spent.status_code == 403 and spent.json()["error"] == "turnstile_failed"
        assert _reg(c, "p1.guard@example.test", "fresh-g").status_code == 403
        assert _reg(c, "p1.guard@example.test").status_code == 403
        for n, intent in enumerate(("doctor", "clinic")):
            none = c.post("/api/v2/auth/google/start", json={"accept_terms": True, "intent": intent})
            assert none.status_code == 403 and none.json()["error"] == "turnstile_failed"
            ok = c.post("/api/v2/auth/google/start", json={"accept_terms": True, "intent": intent, "turnstile": f"fresh-j{n}"})
            assert ok.status_code == 200 and ok.json()["auth_url"].startswith("http"), ok.text
            em = _reg(c, f"p1.{intent}@example.test", f"fresh-e{n}", intent=intent)
            assert em.status_code == 202, em.text
        # plain sign-in never asks for a check (existing accounts in every workspace are unchanged)
        assert c.post("/api/v2/auth/google/start", json={"accept_terms": False}).status_code == 200
    finally:
        c.__exit__(None, None, None)


def test_invite_pilot_unlisted_address_resend_is_the_same(prod_db, monkeypatch):  # noqa: F811
    """Invite pilot (open pilot off): an address not on the pilot list gets the neutral answer and no email from
    start; its resend is paced, ended and answered exactly like a listed one's, and still sends nothing."""
    c, box, g = _client(monkeypatch)
    try:
        listed, unlisted = "code.listed@example.test", "p1.unlisted@example.test"
        a = _reg(c, listed)
        b = _reg(c, unlisted)
        assert a.status_code == b.status_code == 202 and a.json()["message"] == b.json()["message"]
        assert len(_mails(box, listed)) == 1 and _mails(box, unlisted) == []
        qa, qb = _resend(c, a.json()["flow_id"], listed), _resend(c, b.json()["flow_id"], unlisted)
        assert qa.status_code == qb.status_code == 200 and qa.json()["already_sent"] is qb.json()["already_sent"] is True
        _age(prod_db, a.json()["flow_id"], 61)
        _age(prod_db, b.json()["flow_id"], 61)
        ra, rb = _resend(c, a.json()["flow_id"], listed), _resend(c, b.json()["flow_id"], unlisted)
        assert ra.status_code == rb.status_code == 200 and ra.json() == rb.json()
        assert len(_mails(box, listed)) == 2 and _mails(box, unlisted) == []
    finally:
        c.__exit__(None, None, None)
