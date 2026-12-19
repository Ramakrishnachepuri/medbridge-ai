"""M10 final, INTEG track: Continue with Google by redirect (OpenID Connect code flow with PKCE S256, state
and nonce, oidc.py, migration 0040) against a local fake Google; Google Calendar sync of every doctor
appointment with the Meet switch (SAAS_FLAG_GOOGLE_MEET) and the $0 video fallback, the doctor's own room
link (SAAS_VIDEO_FALLBACK=doctor_link, migration 0041); token revoke on disconnect. Synthetic data only."""

from __future__ import annotations

import base64
import hashlib
import json
import uuid
from urllib.parse import parse_qs, urlsplit

import httpx
import pytest

from medbridge.saas import flags as flags_mod
from medbridge.saas.scheduling import video_link_host

from .conftest import EMAIL, Session, T, U
from .m10_support import CLIENT_ID, FLAGS_ON, JWKS_URL, FakeIssuer, cookie_from, m10, password_login, staff_with_totp, stale  # noqa: F401
from .test_m10_email_scheduling import KIRAN_D1, SLOT_A, SLOT_K, _book, _connect_calendar, _kiran_tenant, key  # noqa: F401

TOKEN_URL = "https://fake-issuer.example.test/token"
AUTH_URL = "https://fake-issuer.example.test/auth"
REDIRECT = "https://app.example.test/google/callback/"
SECRET = "pytest-client-secret-value"
OIDC = {**FLAGS_ON, "SAAS_GOOGLE_SIGNIN_REDIRECT_URI": REDIRECT, "SAAS_GOOGLE_CLIENT_SECRET": SECRET, "SAAS_GOOGLE_AUTH_URL": AUTH_URL, "SAAS_GOOGLE_TOKEN_URL": TOKEN_URL}


class FakeGoogle(FakeIssuer):
    """Google's authorization page (the test reads the URL and picks an account), its token endpoint (checks
    the PKCE verifier, the client secret and the redirect URI) and its JWKS."""

    def __init__(self):
        super().__init__()
        self.codes: dict[str, dict] = {}
        self.token_calls: list[dict] = []
        self.scope = "openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile"

    def authorize(self, auth_url: str, **claims) -> tuple[str, str]:
        q = {k: v[0] for k, v in parse_qs(urlsplit(auth_url).query).items()}
        code = "code-" + uuid.uuid4().hex
        self.codes[code] = {"q": q, "claims": claims}
        return code, q["state"]

    def transport(self) -> httpx.MockTransport:
        def handle(req: httpx.Request) -> httpx.Response:
            if str(req.url) == JWKS_URL:
                return httpx.Response(200, json=self.jwks(), headers={"cache-control": "public, max-age=3600"})
            if str(req.url) == TOKEN_URL and req.method == "POST":
                form = {k: v[0] for k, v in parse_qs(req.content.decode()).items()}
                self.token_calls.append(form)
                got = self.codes.pop(form.get("code", ""), None)  # one use, like Google
                if not got:
                    return httpx.Response(400, json={"error": "invalid_grant"})
                q = got["q"]
                challenge = base64.urlsafe_b64encode(hashlib.sha256(form.get("code_verifier", "").encode()).digest()).rstrip(b"=").decode()
                if challenge != q["code_challenge"] or form.get("client_secret") != SECRET or form.get("redirect_uri") != q["redirect_uri"]:
                    return httpx.Response(400, json={"error": "invalid_grant"})
                claims = dict(got["claims"])
                nonce = claims.pop("nonce", q["nonce"])
                return httpx.Response(
                    200, json={"access_token": "ya29.discard", "id_token": self.mint(nonce, **claims), "scope": self.scope, "token_type": "Bearer", "expires_in": 3599}
                )
            return httpx.Response(404)

        return httpx.MockTransport(handle)


def oidc_app(m10, **extra):  # noqa: F811
    c = m10(**{**OIDC, **extra})
    g = FakeGoogle()
    c.app_ref.state.google_verifier.transport = g.transport()
    c.app_ref.state.google_oidc.transport = g.transport()
    return c, g


def start(c, **body):
    r = c.post("/api/v2/auth/google/start", json={"accept_terms": True, **body})
    assert r.status_code == 200, r.text
    return r.json()["auth_url"], cookie_from(r, "mb_goidc")


def callback(c, code, state, bind, device=""):
    cookie = f"mb_goidc={bind}" + (f"; mb_device={device}" if device else "")
    return c.post("/api/v2/auth/google/callback", json={"code": code, "state": state}, headers={"Cookie": cookie})


# ---------------------------------------------------------------- Google sign-in by redirect
def test_redirect_start_asks_google_for_a_pkce_code_with_state_nonce_and_minimal_scopes(m10):  # noqa: F811
    c, _ = oidc_app(m10)
    assert c.get("/api/v2/auth/options").json()["google"] == {"enabled": True, "client_id": CLIENT_ID, "mode": "redirect"}
    url, bind = start(c)
    u = urlsplit(url)
    q = {k: v[0] for k, v in parse_qs(u.query).items()}
    assert f"{u.scheme}://{u.netloc}{u.path}" == AUTH_URL and bind
    assert q["response_type"] == "code" and q["client_id"] == CLIENT_ID and q["redirect_uri"] == REDIRECT
    assert q["scope"] == "openid email profile" and q["code_challenge_method"] == "S256" and len(q["code_challenge"]) == 43
    assert len(q["state"]) >= 40 and len(q["nonce"]) >= 30 and "access_type" not in q  # no offline access
    # the cookie that binds the attempt to this browser is httpOnly, Secure, scoped to the Google routes
    r = c.post("/api/v2/auth/google/start", json={})
    h = next(x for x in r.headers.get_list("set-cookie") if x.startswith("mb_goidc="))
    assert "HttpOnly" in h and "Secure" in h and "Path=/api/v2/auth/google" in h


def test_redirect_callback_creates_a_patient_and_returns_to_the_same_account(m10, owner):  # noqa: F811
    c, g = oidc_app(m10)
    url, bind = start(c)
    code, state = g.authorize(url, sub="777000111", email="redirect.new@example.test", roles=["platform_admin"])
    r = callback(c, code, state, bind)
    assert r.status_code == 201, r.text
    assert "access_token" in r.json() and r.json()["aal"] == "aal1"
    assert any(x.startswith("mb_goidc=") and "Max-Age=0" in x for x in r.headers.get_list("set-cookie"))
    uid = owner.execute("SELECT user_id::text FROM mb_auth.google_identities WHERE sub = '777000111'").fetchone()[0]
    assert owner.execute("SELECT array_agg(role_code) FROM mb.memberships WHERE user_id = %s", (uid,)).fetchone()[0] == ["patient"]
    # the token endpoint got the PKCE verifier and the secret; nothing of either is kept in clear
    call = g.token_calls[-1]
    assert call["grant_type"] == "authorization_code" and len(call["code_verifier"]) >= 43
    row = owner.execute("SELECT verifier_enc, used_at FROM mb_auth.google_oidc_states ORDER BY created_at DESC LIMIT 1").fetchone()
    assert call["code_verifier"].encode() not in bytes(row[0]) and row[1] is not None
    # signing in again with the same Google account reaches the same MedBridge account
    device = cookie_from(r, "mb_device")
    url2, bind2 = start(c)
    code2, state2 = g.authorize(url2, sub="777000111", email="redirect.new@example.test")
    again = callback(c, code2, state2, bind2, device)
    assert again.status_code == 200 and "access_token" in again.json()


def test_redirect_state_is_single_use_bound_to_the_browser_and_expires(m10, owner):  # noqa: F811
    c, g = oidc_app(m10)
    url, bind = start(c)
    code, state = g.authorize(url, email="state.check@example.test")
    assert callback(c, code, state, "another-browser").status_code == 401  # login CSRF: another browser
    assert callback(c, code, state, "").status_code == 401
    assert callback(c, code, "x" * 43, bind).status_code == 401  # a made-up state
    ok = callback(c, code, state, bind)
    assert ok.status_code == 201, ok.text
    url2, bind2 = start(c)
    code2, state2 = g.authorize(url2, email="state.check2@example.test")
    owner.execute("UPDATE mb_auth.google_oidc_states SET expires_at = now() - interval '1 second' WHERE used_at IS NULL")
    assert callback(c, code2, state2, bind2).status_code == 401  # expired
    assert callback(c, code, state, bind).status_code == 401  # used once already
    reasons = [r[0] for r in owner.execute("SELECT details->>'reason' FROM mb.audit_log WHERE action = 'login.google' AND outcome = 'denied'").fetchall()]
    assert reasons.count("state") >= 4


def test_redirect_refuses_a_wrong_nonce_a_bad_token_a_wrong_verifier_and_extra_scopes(m10):  # noqa: F811
    c, g = oidc_app(m10)
    url, bind = start(c)
    code, state = g.authorize(url, email="nonce@example.test", nonce="not-the-one-we-sent")
    assert callback(c, code, state, bind).json()["error"] == "google_invalid"
    url, bind = start(c)
    code, state = g.authorize(url, email="aud@example.test", aud="someone-else.apps.googleusercontent.com")
    assert callback(c, code, state, bind).status_code == 401
    url, bind = start(c)
    code, state = g.authorize(url, email="unverified@example.test", email_verified=False)
    assert callback(c, code, state, bind).status_code == 401
    # a code stolen from another attempt fails: its PKCE challenge belongs to that attempt
    url_a, _bind_a = start(c)
    code_a, _ = g.authorize(url_a, email="pkce@example.test")
    url_b, bind_b = start(c)
    _, state_b = g.authorize(url_b, email="pkce@example.test")
    assert callback(c, code_a, state_b, bind_b).status_code == 401
    g.scope = "openid email profile https://www.googleapis.com/auth/calendar"
    url, bind = start(c)
    code, state = g.authorize(url, email="scope@example.test")
    assert callback(c, code, state, bind).status_code == 401


def test_redirect_links_only_after_the_existing_accounts_own_sign_in_and_staff_keep_their_factor(m10, owner):  # noqa: F811
    c, g = oidc_app(m10)
    url, bind = start(c)
    code, state = g.authorize(url, email=EMAIL["asha"])
    r = callback(c, code, state, bind)
    assert r.status_code == 200 and r.json()["step"] == "link_required" and r.json()["link_ticket"]
    staff_with_totp(c, owner, "kiran")
    owner.execute("INSERT INTO mb_auth.google_identities (sub, user_id, email) VALUES ('kiran-sub-1', %s, %s)", (U["kiran"], EMAIL["kiran"]))
    url, bind = start(c)
    code, state = g.authorize(url, sub="kiran-sub-1", email=EMAIL["kiran"])
    r = callback(c, code, state, bind)
    assert r.status_code == 200 and r.json()["step"] == "verify" and "email_code" not in r.json()["methods"]


def test_redirect_needs_terms_and_open_registration_for_a_new_account(m10):  # noqa: F811
    c, g = oidc_app(m10)
    url, bind = start(c, accept_terms=False)
    code, state = g.authorize(url, email="no.terms@example.test")
    assert callback(c, code, state, bind).json()["error"] == "terms_required"
    c2, g2 = oidc_app(m10, SAAS_FLAG_PUBLIC_REGISTRATION="off", SAAS_PUBLIC_REGISTRATION_APPROVAL="")
    url, bind = start(c2)
    code, state = g2.authorize(url, email="closed@example.test")
    assert callback(c2, code, state, bind).json()["error"] == "registration_closed"


def test_redirect_routes_exist_only_with_the_redirect_setting_and_flags_fail_closed(m10, monkeypatch):  # noqa: F811
    c = m10()  # Google on, no redirect URI: the script flow only
    assert c.get("/api/v2/auth/options").json()["google"]["mode"] == "script"
    assert c.post("/api/v2/auth/google/start", json={}).status_code == 404
    assert c.post("/api/v2/auth/google/callback", json={"code": "c", "state": "s" * 20}).status_code == 404
    off = m10(SAAS_EMAIL_SENDER="none")
    assert off.post("/api/v2/auth/google/start", json={}).status_code == 404
    for k in OIDC:
        monkeypatch.delenv(k, raising=False)
    for k, v in OIDC.items():
        monkeypatch.setenv(k, v)
    assert flags_mod.load("test").google_signin_redirect_uri == REDIRECT
    monkeypatch.delenv("SAAS_GOOGLE_CLIENT_SECRET")
    with pytest.raises(flags_mod.FlagError):
        flags_mod.load("test")
    monkeypatch.setenv("SAAS_GOOGLE_CLIENT_SECRET", SECRET)
    monkeypatch.setenv("SAAS_GOOGLE_SIGNIN_REDIRECT_URI", "http://evil.example.test/cb")
    with pytest.raises(flags_mod.FlagError):
        flags_mod.load("test")
    monkeypatch.setenv("SAAS_GOOGLE_SIGNIN_REDIRECT_URI", REDIRECT)
    monkeypatch.setenv("SAAS_FLAG_GOOGLE_SIGNIN", "off")
    with pytest.raises(flags_mod.FlagError):
        flags_mod.load("test")
    monkeypatch.setenv("SAAS_FLAG_GOOGLE_SIGNIN", "on")
    with pytest.raises(flags_mod.FlagError):  # a fake Google endpoint outside dev and test
        flags_mod.load("prod")


# ---------------------------------------------------------------- calendar: every appointment, the Meet switch
def _farah(c):
    return Session(c, "farah", tenant=T["clinic"]).mfa()


def test_an_in_person_visit_gets_a_plain_calendar_event_without_meet(m10, owner):  # noqa: F811
    c = m10()
    fake = c.app_ref.state.gcal_fake
    farah = _farah(c)
    _connect_calendar(c, farah, T["clinic"])
    slot = owner.execute(
        "SELECT s.id::text FROM mb.slots s JOIN mb.doctors d ON d.id = s.doctor_id WHERE d.user_id = %s AND s.mode = 'in_person' AND s.status = 'open'"
        " AND s.starts_at > now() + interval '1 hour' ORDER BY s.starts_at LIMIT 1",
        (U["farah"],),
    ).fetchone()[0]
    asha = Session(c, "asha")
    a = _book(asha, slot)
    ev_req = [r for r in fake.requests if r["method"] in ("PUT", "POST") and "/events" in r["path"]][-1]
    body = json.loads(ev_req["body"])
    assert body["summary"] == "MedBridge appointment" and body["attendees"] == [] and "conferenceData" not in body
    assert body["description"].startswith("Details from MedBridge: ") and "conferenceDataVersion" not in ev_req["query"]
    assert ev_req["query"]["sendUpdates"] == ["none"]
    assert owner.execute("SELECT status FROM mb_auth.gcal_events WHERE appointment_id = %s", (a["id"],)).fetchone()[0] == "ready"
    assert owner.execute("SELECT video_provider FROM mb.appointments WHERE id = %s", (a["id"],)).fetchone()[0] is None
    assert asha.post(f"/api/v2/patient/appointments/{a['id']}/cancel").status_code == 200
    assert owner.execute("SELECT status FROM mb_auth.gcal_events WHERE appointment_id = %s", (a["id"],)).fetchone()[0] == "cancelled"


def test_with_meet_off_a_video_visit_gets_a_plain_event_and_no_google_link(m10, owner):  # noqa: F811
    env = {k: v for k, v in FLAGS_ON.items() if k != "SAAS_FLAG_GOOGLE_MEET"}
    c = m10(**env)
    assert c.get("/api/v2/auth/options").json()["google_meet"] is False
    fake = c.app_ref.state.gcal_fake
    tenant = _kiran_tenant(owner)
    kiran = Session(c, "kiran", tenant=tenant).mfa()
    _connect_calendar(c, kiran, tenant)
    a = _book(Session(c, "asha"), SLOT_K)
    body = json.loads([r for r in fake.requests if r["method"] in ("PUT", "POST") and "/events" in r["path"]][-1]["body"])
    assert "conferenceData" not in body
    assert owner.execute("SELECT video_provider, video_ref_enc FROM mb.appointments WHERE id = %s", (a["id"],)).fetchone() == ("native", None)


def test_meet_needs_the_calendar_switch_and_the_fallback_value_is_checked(monkeypatch):
    for k in OIDC:
        monkeypatch.delenv(k, raising=False)
    monkeypatch.setenv("SAAS_FLAG_GOOGLE_MEET", "on")
    with pytest.raises(flags_mod.FlagError):
        flags_mod.load("test")
    monkeypatch.delenv("SAAS_FLAG_GOOGLE_MEET")
    monkeypatch.setenv("SAAS_VIDEO_FALLBACK", "meet.jit.si")
    with pytest.raises(flags_mod.FlagError):
        flags_mod.load("test")
    monkeypatch.setenv("SAAS_VIDEO_FALLBACK", "doctor_link")
    f = flags_mod.load("test")
    assert f.video_fallback == "doctor_link" and not f.google_meet and f.public_view()["video_fallback"] == "doctor_link"


class _NoNetwork:
    """Stands in for every real HTTPS call (httpx's network transport): records the host and refuses."""

    def __init__(self, monkeypatch):
        self.hosts: list[str] = []
        me = self

        def handle(self_t, request):  # noqa: ARG001
            me.hosts.append(request.url.host)
            raise httpx.ConnectError("network is closed in this test")

        monkeypatch.setattr(httpx.HTTPTransport, "handle_request", handle)


def test_with_the_calendar_and_meet_switches_off_nothing_reaches_google_even_for_a_doctor_who_connected_before(m10, owner, monkeypatch):  # noqa: F811
    tenant = _kiran_tenant(owner)
    on = m10()
    kiran = Session(on, "kiran", tenant=tenant).mfa()
    _connect_calendar(on, kiran, tenant)  # a saved, sealed Calendar grant
    assert owner.execute("SELECT count(*) FROM mb_auth.gcal_connections WHERE user_id = %s", (U["kiran"],)).fetchone()[0] == 1
    on_fake = on.app_ref.state.gcal_fake
    seen = len(on_fake.requests)
    off_env = {k: v for k, v in FLAGS_ON.items() if k not in ("SAAS_FLAG_GOOGLE_CALENDAR", "SAAS_GCAL_ADAPTER", "SAAS_GCAL_REDIRECT_URI", "SAAS_FLAG_GOOGLE_MEET")}
    net = _NoNetwork(monkeypatch)
    c = m10(**off_env)
    sched = c.app_ref.state.scheduling
    assert sched.cal is None and not hasattr(c.app_ref.state, "gcal_fake")
    opts = c.get("/api/v2/auth/options").json()
    assert opts["google_meet"] is False
    for path in ("", "/connect", "/callback", "/disconnect"):
        call = c.get if path == "" else c.post
        assert call("/api/v2/integrations/google-calendar" + path, headers=kiran.h(tenant)).status_code in (404, 405), path
    asha = Session(c, "asha")
    assert SLOT_K in {x["id"] for x in c.get(f"/api/v2/directory/doctors/{KIRAN_D1}/slots").json()["items"]}  # no busy check
    a = _book(asha, SLOT_K)  # a video visit of the connected doctor
    assert asha.post(f"/api/v2/patient/appointments/{a['id']}/cancel").status_code == 200
    sched.sync_video(a["id"])  # the hooks themselves, called directly, also stay away from Google
    sched.cancel_video(a["id"])
    assert net.hosts == [] and len(on_fake.requests) == seen
    assert owner.execute("SELECT count(*) FROM mb_auth.gcal_events WHERE appointment_id = %s", (a["id"],)).fetchone()[0] == 0
    assert owner.execute("SELECT video_provider, video_ref_enc FROM mb.appointments WHERE id = %s", (a["id"],)).fetchone() == (None, None)


def test_with_the_switches_on_a_doctor_without_calendar_gets_no_google_call_and_no_meet(m10, owner):  # noqa: F811
    c = m10()  # calendar and Meet on, the doctor never connected
    fake = c.app_ref.state.gcal_fake
    assert c.get("/api/v2/auth/options").json()["google_meet"] is True
    asha = Session(c, "asha")
    c.get(f"/api/v2/directory/doctors/{KIRAN_D1}/slots")
    a = _book(asha, SLOT_K)
    j = asha.get(f"/api/v2/appointments/{a['id']}/join").json()
    assert j["provider"] != "google_meet" and j["join_url"] is None
    assert asha.post(f"/api/v2/patient/appointments/{a['id']}/cancel").status_code == 200
    assert fake.requests == []
    assert owner.execute("SELECT count(*) FROM mb_auth.gcal_events WHERE appointment_id = %s", (a["id"],)).fetchone()[0] == 0
    assert owner.execute("SELECT video_provider FROM mb.appointments WHERE id = %s", (a["id"],)).fetchone()[0] is None


# ---------------------------------------------------------------- $0 fallback: the doctor's own room link
ROOM = "https://meet.google.com/kir-anro-oms"


def test_room_link_rules():
    assert video_link_host(ROOM) == "meet.google.com"
    assert video_link_host("https://us02web.zoom.us/j/81234567890?pwd=abc") == "us02web.zoom.us"
    assert video_link_host("https://teams.microsoft.com/l/meetup-join/19%3ameeting") == "teams.microsoft.com"
    assert video_link_host("https://clinic.whereby.com/dr-kiran") == "clinic.whereby.com"
    for bad in (
        "http://meet.google.com/abc-defg-hij",  # not https
        "https://meet.jit.si/MedBridgeRoom",  # public Jitsi stays refused (M6)
        "https://user:pw@meet.google.com/abc",  # credentials in the link
        "https://meet.google.com.evil.example/abc",  # look-alike host
        "https://evilzoom.us/j/1",  # not a sub-domain
        "https://meet.google.com:8443/abc",  # a port
        "https://meet.google.com/",  # no room
        "https://meet.google.com/abc#x",
        "https://meet.google.com/a b",
        "javascript:alert(1)",
    ):
        assert video_link_host(bad) is None, bad


def test_doctor_room_link_is_the_zero_cost_fallback_sealed_and_shown_only_in_the_join_window(m10, owner):  # noqa: F811
    env = {k: v for k, v in FLAGS_ON.items() if k not in ("SAAS_FLAG_GOOGLE_MEET",)}
    c = m10(**env, SAAS_VIDEO_FALLBACK="doctor_link")
    tenant = _kiran_tenant(owner)
    kiran = Session(c, "kiran", tenant=tenant).mfa()
    assert kiran.get("/api/v2/doctor/video-link", tenant=tenant).json()["saved"] is False
    bad = c.post("/api/v2/doctor/video-link", json={"url": "https://meet.jit.si/x-room"}, headers=kiran.h(tenant))
    assert bad.status_code == 422 and bad.json()["error"] == "link_invalid"
    r = c.post("/api/v2/doctor/video-link", json={"url": ROOM}, headers=kiran.h(tenant))
    assert r.status_code == 200 and r.json() == {"saved": True, "host": "meet.google.com"}
    st = kiran.get("/api/v2/doctor/video-link", tenant=tenant).json()
    assert st["saved"] and st["host"] == "meet.google.com" and ROOM not in json.dumps(st)  # never sent back
    enc = owner.execute("SELECT link_enc FROM mb_auth.doctor_video_links WHERE user_id = %s", (U["kiran"],)).fetchone()[0]
    assert b"kir-anro-oms" not in bytes(enc)
    # no calendar connected: the video visit gets the doctor's room
    asha = Session(c, "asha")
    a = _book(asha, SLOT_K)
    j = asha.get(f"/api/v2/appointments/{a['id']}/join").json()
    assert j["provider"] == "doctor_link" and j["link_status"] == "ready" and j["join_url"] is None
    owner.execute("UPDATE mb.slots SET starts_at = now() + interval '5 minutes', ends_at = now() + interval '25 minutes' WHERE id = %s", (SLOT_K,))
    j = asha.get(f"/api/v2/appointments/{a['id']}/join").json()
    assert j["can_join_now"] is True and j["join_url"] == ROOM
    ref = owner.execute("SELECT video_ref_enc FROM mb.appointments WHERE id = %s", (a["id"],)).fetchone()[0]
    assert b"kir-anro-oms" not in bytes(ref)
    assert Session(c, "ravi").get(f"/api/v2/appointments/{a['id']}/join").status_code == 404
    # remove: later bookings no longer get it
    assert c.post("/api/v2/doctor/video-link/remove", headers=kiran.h(tenant)).json() == {"saved": False, "host": None}
    assert owner.execute("SELECT count(*) FROM mb_auth.doctor_video_links").fetchone()[0] == 0


def test_room_link_needs_a_doctor_a_second_factor_and_a_fresh_check(m10, owner):  # noqa: F811
    c = m10(**FLAGS_ON, SAAS_VIDEO_FALLBACK="doctor_link")
    tenant = _kiran_tenant(owner)
    assert Session(c, "asha").post("/api/v2/doctor/video-link", {"url": ROOM}).status_code == 403
    k1 = Session(c, "kiran", tenant=tenant)
    assert c.post("/api/v2/doctor/video-link", json={"url": ROOM}, headers=k1.h(tenant)).json()["error"] == "mfa_required"
    kiran = k1.mfa()
    stale(owner, EMAIL["kiran"])
    r = c.post("/api/v2/doctor/video-link", json={"url": ROOM}, headers=kiran.h(tenant))
    assert r.status_code == 403 and r.json()["error"] == "step_up_required"
    off = m10(**FLAGS_ON)
    assert off.get("/api/v2/doctor/video-link", headers=kiran.h(tenant)).status_code == 404


def test_meet_wins_over_the_room_link_when_both_are_on(m10, owner):  # noqa: F811
    c = m10(**FLAGS_ON, SAAS_VIDEO_FALLBACK="doctor_link")
    tenant = _kiran_tenant(owner)
    kiran = Session(c, "kiran", tenant=tenant).mfa()
    assert c.post("/api/v2/doctor/video-link", json={"url": ROOM}, headers=kiran.h(tenant)).status_code == 200
    _connect_calendar(c, kiran, tenant)
    a = _book(Session(c, "asha"), SLOT_K)
    assert owner.execute("SELECT video_provider FROM mb.appointments WHERE id = %s", (a["id"],)).fetchone()[0] == "google_meet"
    # Google down: the booking still stands and the room link is used
    c.app_ref.state.scheduling.cal.transport = httpx.MockTransport(lambda r: httpx.Response(500, json={}))
    owner.execute("UPDATE mb.appointments SET video_provider = NULL, video_ref_enc = NULL WHERE id = %s", (a["id"],))
    c.app_ref.state.scheduling.sync_video(a["id"])
    assert owner.execute("SELECT video_provider FROM mb.appointments WHERE id = %s", (a["id"],)).fetchone()[0] == "doctor_link"


def test_disconnect_revokes_at_google_even_when_google_says_the_token_is_already_gone(m10, owner):  # noqa: F811
    c = m10()
    tenant = _kiran_tenant(owner)
    kiran = Session(c, "kiran", tenant=tenant).mfa()
    _connect_calendar(c, kiran, tenant)
    fake = c.app_ref.state.gcal_fake
    real = fake.transport()

    def gone(req: httpx.Request) -> httpx.Response:
        if req.url.path == "/revoke":
            fake.revoked.append("asked")
            return httpx.Response(503)
        return real.handle_request(req)

    c.app_ref.state.scheduling.cal.transport = httpx.MockTransport(gone)
    assert c.post("/api/v2/integrations/google-calendar/disconnect", headers=kiran.h(tenant)).json() == {"connected": False}
    assert "asked" in fake.revoked  # asked Google; a failed revoke still purges the sealed token here
    assert owner.execute("SELECT count(*) FROM mb_auth.gcal_connections WHERE user_id = %s", (U["kiran"],)).fetchone()[0] == 0


# ---------------------------------------------------------------- database walls for 0040 and 0041
def test_new_tables_are_closed_to_the_api_role_and_closing_an_account_purges_the_room_link(owner):
    owner.execute("RESET ROLE")
    for t in ("google_oidc_states", "doctor_video_links"):
        assert owner.execute(f"SELECT has_table_privilege('mb_app', 'mb_auth.{t}', 'SELECT')").fetchone()[0] is False, t
        assert owner.execute(f"SELECT has_table_privilege('mb_auth', 'mb_auth.{t}', 'SELECT')").fetchone()[0] is True, t
    assert owner.execute("SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE proname = 'm10_purge_closed_account'").fetchone()[0] == "mb_definer"
    uid = str(uuid.uuid4())
    owner.execute("INSERT INTO mb.users (id, idp_subject, email, display_name) VALUES (%s, %s, 'room.close@example.test', 'Room Close (synthetic)')", (uid, "local:" + uid))
    owner.execute("INSERT INTO mb_auth.doctor_video_links (user_id, link_enc, host) VALUES (%s, '\\x00', 'meet.google.com')", (uid,))
    owner.execute("UPDATE mb.users SET status = 'deleted' WHERE id = %s", (uid,))
    assert owner.execute("SELECT count(*) FROM mb_auth.doctor_video_links WHERE user_id = %s", (uid,)).fetchone()[0] == 0
    import psycopg

    with pytest.raises(psycopg.errors.CheckViolation):
        owner.execute("UPDATE mb.appointments SET video_provider = 'zoom' WHERE id = (SELECT id FROM mb.appointments LIMIT 1)")


# ---------------------------------------------------------------- the Google grant ends with the account
RT = "rt-closing-grant-7f3a"


def _give_grant(c, owner, who: str = "asha", token: str = RT) -> None:
    """A Google Calendar grant held by an account that can use Delete my data (a doctor who is also a patient
    here, or a former doctor): the sealed refresh token, as the connect callback stores it."""
    from medbridge.saas import secretbox

    s = c.app_ref.state.scheduling.h.s
    owner.execute(
        "INSERT INTO mb_auth.gcal_connections (user_id, refresh_token_enc, calendar_id, scopes) VALUES (%s, %s, 'cal1@group.calendar.google.com', %s)",
        (U[who], secretbox.seal(s, token, "gcal:" + U[who]), ["https://www.googleapis.com/auth/calendar.freebusy"]),
    )


def _grants(owner, who: str = "asha") -> int:
    return owner.execute("SELECT count(*) FROM mb_auth.gcal_connections WHERE user_id = %s", (U[who],)).fetchone()[0]


def _revoke_audit(owner, who: str = "asha") -> list:
    return owner.execute("SELECT outcome, details FROM mb.audit_log WHERE action = 'gcal.revoke' AND actor_user_id = %s ORDER BY id", (U[who],)).fetchall()


def test_closing_an_account_revokes_its_google_grant_at_google_and_deletes_the_token(m10, owner, caplog):  # noqa: F811
    from .test_m9_restore_data_rights import WORD, reauth

    c = m10()
    fake = c.app_ref.state.gcal_fake
    _give_grant(c, owner)
    asha = Session(c, "asha")
    reauth(asha)
    # a refused close (the wrong word) keeps the grant and asks Google nothing
    assert asha.post("/api/v2/account/close", {"confirm_text": "yes"}).status_code == 409
    assert fake.revoked == [] and _grants(owner) == 1
    caplog.set_level("DEBUG")
    r = asha.post("/api/v2/account/close", WORD)
    assert r.status_code == 200 and r.json()["closed"] is True, r.text
    assert fake.revoked == [RT]  # asked Google to end the grant (RFC 7009)
    assert _grants(owner) == 0
    audit = _revoke_audit(owner)
    assert [(o, d) for o, d in audit] == [("success", {"on": "account_close", "result": "revoked"})]
    assert RT not in caplog.text and "google calendar grant ended on account_close: revoked" in caplog.text


def test_delete_all_my_data_ends_the_google_grant_even_when_google_fails_and_never_logs_the_token(m10, owner, caplog):  # noqa: F811
    from .test_m9_restore_data_rights import WORD, reauth

    c = m10()
    fake = c.app_ref.state.gcal_fake
    _give_grant(c, owner)

    def down(req: httpx.Request) -> httpx.Response:
        fake.revoked.append("asked")
        return httpx.Response(503)

    c.app_ref.state.scheduling.cal.transport = httpx.MockTransport(down)
    asha = reauth(Session(c, "asha"))
    caplog.set_level("DEBUG")
    r = asha.post("/api/v2/patient/erase-all", WORD)
    assert r.status_code == 200, r.text
    assert fake.revoked == ["asked"] and _grants(owner) == 0  # best effort: the token is gone here anyway
    assert owner.execute("SELECT status::text FROM mb.users WHERE id = %s", (U["asha"],)).fetchone()[0] == "active"  # the sign-in stays
    assert [(o, d) for o, d in _revoke_audit(owner)] == [("error", {"on": "erase_all", "result": "revoke_503"})]
    assert RT not in caplog.text and "erase_all: revoke_503" in caplog.text
    assert RT not in json.dumps([d for _, d in _revoke_audit(owner)])


def test_with_the_calendar_switch_off_closing_still_deletes_the_grant_and_calls_nothing(m10, owner, monkeypatch):  # noqa: F811
    from .test_m9_restore_data_rights import WORD, reauth

    on = m10()
    _give_grant(on, owner)
    off_env = {k: v for k, v in FLAGS_ON.items() if k not in ("SAAS_FLAG_GOOGLE_CALENDAR", "SAAS_GCAL_ADAPTER", "SAAS_GCAL_REDIRECT_URI", "SAAS_FLAG_GOOGLE_MEET")}
    net = _NoNetwork(monkeypatch)
    c = m10(**off_env)
    asha = reauth(Session(c, "asha"))
    assert asha.post("/api/v2/account/close", WORD).status_code == 200
    assert net.hosts == [] and _grants(owner) == 0
    assert [(o, d) for o, d in _revoke_audit(owner)] == [("error", {"on": "account_close", "result": "revoke_skipped_calendar_off"})]
