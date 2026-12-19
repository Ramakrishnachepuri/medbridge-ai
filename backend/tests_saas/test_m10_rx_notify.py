"""M10 batch, track RX: a signed prescription reaches the patient's records (and a family member's only with
view_prescriptions), the PDF's opaque verification code and the public check (no medicines, no patient),
withdrawn and replaced prescriptions, the neutral EN/TE/HI email with its single-purpose link (sign-in,
fresh identity check, right account, expiry, hashed token), consent and one-tap opt-out, rate limits and
caps, the Resend provider layer behind SAAS_FLAG_EMAIL_NOTIFICATIONS (fake Resend / capture / fake
provider), the Svix-signed delivery webhook (good, bad, old, replayed, out of order, bounce suppression)
and audit lines without health details. Synthetic data only."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import re
import time
import uuid

import httpx
import psycopg
import pytest

from medbridge.saas import flags as flags_mod
from medbridge.saas import mailer as mailer_mod
from medbridge.saas import rxnotify

from .conftest import EMAIL, P, Session, T, U, as_user
from .m10_support import make_client

APPT_ASHA = "13000000-0000-0000-0000-000000000001"  # Farah, clinic, first consult, video
FAMILY_LINK = "31000000-0000-0000-0000-000000000001"  # Meena -> Asha (no view_prescriptions in the seed)
ORIGIN = "https://app.example.test"
SECRET = "whsec_" + base64.b64encode(b"test-only-webhook-key-0123456789").decode()
RX_VARS = (
    "SAAS_FLAG_RX_PATIENT_NOTIFY", "SAAS_FLAG_EMAIL_NOTIFICATIONS", "SAAS_FLAG_RX_PUBLIC_VERIFY", "SAAS_FLAG_RESEND_WEBHOOKS",
    "RESEND_WEBHOOK_SECRET", "SAAS_RX_EMAIL_DAILY_CAP", "SAAS_RESEND_API_URL", "SAAS_RX_VERIFY_KEY",
)  # fmt: skip
EMAIL_ON = {
    "SAAS_EMAIL_SENDER": "capture",
    "SAAS_APP_BASE_URL": ORIGIN,
    "SAAS_FLAG_EMAIL_NOTIFICATIONS": "on",
    "SAAS_FLAG_RX_PATIENT_NOTIFY": "on",
    "SAAS_FLAG_RX_PUBLIC_VERIFY": "on",
    "SAAS_FLAG_RESEND_WEBHOOKS": "on",
    "RESEND_WEBHOOK_SECRET": SECRET,
}
# health words that must never be in an email, a verify answer, a URL or an audit line
HEALTH = ("paracetamol", "fever", "hypertension", "tablet", "diagnos", "farah", "clinic")


@pytest.fixture
def rxapp(db_url, monkeypatch):
    made = []

    def _make(**env):
        for k in RX_VARS:
            monkeypatch.delenv(k, raising=False)
        tc = make_client(monkeypatch, **env)
        made.append(tc)
        return tc

    yield _make
    for tc in made:
        tc.__exit__(None, None, None)


def med(s, name: str) -> str:
    return next(m["id"] for m in s.get("/api/v2/medicine-catalog").json()["items"] if m["generic_name"] == name)


def sign_rx(farah: Session, diagnosis: str = "Fever", approve: bool = True) -> str:
    r = farah.post("/api/v2/encounters", json={"patient_id": P["asha"], "mode": "video", "appointment_id": APPT_ASHA})
    assert r.status_code == 201, r.text
    rid = farah.post("/api/v2/prescriptions", json={"encounter_id": r.json()["id"], "diagnosis": diagnosis}).json()["id"]
    assert (
        farah.post(f"/api/v2/prescriptions/{rid}/items", json={"medicine_id": med(farah, "paracetamol"), "dose": "1 tablet", "frequency": "Once a day", "days": 5}).status_code
        == 201
    )
    if approve:
        r = farah.post(f"/api/v2/prescriptions/{rid}/approve", json={"acknowledge_checks": True})
        assert r.status_code == 200, r.text
        assert r.json()["status"] == "signed"
    return rid


def people(client):
    return Session(client, "farah", T["clinic"]).mfa(), Session(client, "asha"), Session(client, "meena")


def put(s: Session, path: str, body: dict):
    return s.c.put(path, json=body, headers=s.h())


def email_row(owner, rid: str) -> dict | None:
    r = owner.execute("SELECT status, provider_message_id FROM mb_auth.rx_notifications WHERE prescription_id = %s AND channel = 'email'", (rid,)).fetchone()
    return {"status": r[0], "mid": r[1]} if r else None


def svix(body: bytes, msg_id: str | None = None, ts: int | None = None, secret: str = SECRET) -> dict:
    msg_id = msg_id or "msg_" + uuid.uuid4().hex[:20]
    ts = int(time.time()) if ts is None else ts
    key = base64.b64decode(secret[len("whsec_") :])
    sig = base64.b64encode(hmac.new(key, f"{msg_id}.{ts}.".encode() + body, hashlib.sha256).digest()).decode()
    return {"svix-id": msg_id, "svix-timestamp": str(ts), "svix-signature": f"v1,{sig}", "content-type": "application/json"}


def event(etype: str, mid: str) -> bytes:
    return json.dumps({"type": etype, "created_at": "2026-12-18T00:00:00Z", "data": {"email_id": mid, "to": ["x@example.test"], "subject": "Your MedBridge update"}}).encode()


def audit(owner, prefix: str = "rx.") -> list[tuple]:
    return owner.execute("SELECT action, outcome, details::text FROM mb.audit_log WHERE action LIKE %s ORDER BY id", (prefix + "%",)).fetchall()


# ---------------------------------------------------------------- flags
def test_rx_flags_default_off_and_fail_closed(monkeypatch):
    for k in RX_VARS + ("SAAS_EMAIL_SENDER", "SAAS_APP_BASE_URL"):
        monkeypatch.delenv(k, raising=False)
    for env in ("dev", "test", "review", "prod"):
        f = flags_mod.load(env)
        assert (f.rx_patient_notify, f.email_notifications, f.rx_public_verify, f.resend_webhooks) == (False, False, False, False)
        assert f.resend_url == "https://api.resend.com/emails" and f.rx_email_daily_cap == 30
    monkeypatch.setenv("SAAS_FLAG_EMAIL_NOTIFICATIONS", "on")
    with pytest.raises(flags_mod.FlagError, match="email sender"):
        flags_mod.load("test")
    monkeypatch.delenv("SAAS_FLAG_EMAIL_NOTIFICATIONS")
    monkeypatch.setenv("SAAS_FLAG_RESEND_WEBHOOKS", "on")
    with pytest.raises(flags_mod.FlagError, match="RESEND_WEBHOOK_SECRET"):
        flags_mod.load("test")
    monkeypatch.setenv("RESEND_WEBHOOK_SECRET", "not-a-secret")
    with pytest.raises(flags_mod.FlagError):
        flags_mod.load("test")
    monkeypatch.delenv("SAAS_FLAG_RESEND_WEBHOOKS")
    for bad, env in (("https://evil.example.test", "test"), ("http://10.0.0.1:80", "review"), ("http://127.0.0.1:8711", "prod")):
        monkeypatch.setenv("SAAS_RESEND_API_URL", bad)
        with pytest.raises(flags_mod.FlagError, match="local fake Resend"):
            flags_mod.load(env)
    monkeypatch.setenv("SAAS_RESEND_API_URL", "http://127.0.0.1:8711")
    assert flags_mod.load("review").resend_url == "http://127.0.0.1:8711/emails"
    monkeypatch.setenv("SAAS_FLAG_RX_PUBLIC_VERIFY", "maybe")
    with pytest.raises(flags_mod.FlagError):
        flags_mod.load("test")


def test_review_blueprint_turns_no_rx_flag_on():
    from pathlib import Path

    text = (Path(__file__).resolve().parents[2] / "render.review.yaml").read_text() + (Path(__file__).resolve().parents[2] / "render.yaml").read_text()
    for k in ("SAAS_FLAG_RX_PATIENT_NOTIFY", "SAAS_FLAG_EMAIL_NOTIFICATIONS", "SAAS_FLAG_RX_PUBLIC_VERIFY", "SAAS_FLAG_RESEND_WEBHOOKS", "SAAS_RESEND_API_URL"):
        assert k not in text


def test_new_routes_answer_404_while_their_flag_is_off(rxapp):
    c = rxapp()
    assert c.get("/api/v2/verify/rx/AAAAAAAAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAA").status_code == 404
    assert c.post("/api/v2/webhooks/resend", content=b"{}", headers=svix(b"{}")).status_code == 404


# ---------------------------------------------------------------- records (1)
def test_signed_rx_reaches_patient_records_and_family_only_with_the_scope(rxapp, owner):
    c = rxapp()
    farah, asha, meena = people(c)
    rid = sign_rx(farah)
    clin = asha.get(f"/api/v2/patients/{P['asha']}/clinical").json()
    assert [r["id"] for r in clin["prescriptions"]] == [rid] and clin["prescriptions"][0]["items"][0]["name_as_written"] == "paracetamol"
    rec = asha.get(f"/api/v2/patient/{P['asha']}/records").json()
    assert rid in json.dumps(rec)
    # Meena (family) without view_prescriptions sees nothing of it, and gets no verification code
    assert meena.get(f"/api/v2/patients/{P['asha']}/clinical").json()["prescriptions"] == []
    assert meena.get(f"/api/v2/prescriptions/{rid}/verification").status_code == 404
    # Asha shares prescriptions (consent change: fresh identity check, the sign-in code is fresh here)
    r = asha.post(f"/api/v2/patient/family/{FAMILY_LINK}/scopes", {"scopes": ["view_summary", "view_reports", "view_appointments", "book_appointments", "view_prescriptions"]})
    assert r.status_code == 200, r.text
    fam = meena.get(f"/api/v2/patients/{P['asha']}/clinical").json()
    assert [r["id"] for r in fam["prescriptions"]] == [rid]
    assert meena.get(f"/api/v2/prescriptions/{rid}/verification").status_code == 200
    # a stranger and another doctor without a grant: not found
    assert Session(c, "stranger").get(f"/api/v2/prescriptions/{rid}/verification").status_code in (403, 404)
    assert Session(c, "kiran", T["solo"]).mfa().get(f"/api/v2/prescriptions/{rid}/verification").status_code == 404


def test_unsigned_draft_has_no_verification_and_no_notification(rxapp, owner):
    c = rxapp(**EMAIL_ON)
    farah, asha, _ = people(c)
    rid = sign_rx(farah, approve=False)
    assert farah.get(f"/api/v2/prescriptions/{rid}/verification").status_code == 404
    assert owner.execute("SELECT count(*) FROM mb_auth.rx_notifications WHERE prescription_id = %s", (rid,)).fetchone()[0] == 0


# ---------------------------------------------------------------- PDF code and public verification (2)
def test_verification_code_is_opaque_server_signed_and_the_public_check_shows_no_health_details(rxapp, owner, dba):
    c = rxapp(SAAS_FLAG_RX_PUBLIC_VERIFY="on")
    farah, asha, _ = people(c)
    rid = sign_rx(farah)
    v = asha.get(f"/api/v2/prescriptions/{rid}/verification").json()
    code = v["verify_code"]
    assert re.fullmatch(r"[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{16}", code) and rid.replace("-", "") not in code and rid not in code
    sig_ref = owner.execute("SELECT signature_ref FROM mb.prescriptions WHERE id = %s", (rid,)).fetchone()[0]
    assert sig_ref not in code and v["hash_prefix"] == sig_ref[:16] and v["public_verify"] is True
    assert farah.get(f"/api/v2/prescriptions/{rid}/verification").json()["verify_code"] == code  # stable: doctor and patient PDFs match
    anon = c.get(f"/api/v2/verify/rx/{code}")
    assert anon.status_code == 200
    body = anon.json()
    assert body["result"] == "valid" and body["doctor"]["name"] and body["clinic"] and re.fullmatch(r"\d{4}-\d{2}-\d{2}", body["signed_on"])
    assert set(body) == {"result", "signed_on", "doctor", "clinic", "hash_prefix", "demo"}
    text = anon.text.lower()
    for word in ("paracetamol", "fever", "asha", "1958", "tablet", "advice", "diagnosis", P["asha"], rid):
        assert word not in text, word
    # forged or altered codes say only "invalid"
    vid, sig = code.split(".")
    for bad in (f"{vid}.{'A' * 16}", f"{'B' * 22}.{sig}", "nonsense", f"{vid}.{sig[:-1]}x" if sig[-1] != "x" else f"{vid}.{sig[:-1]}y"):
        r = c.get(f"/api/v2/verify/rx/{bad}")
        assert r.status_code in (200, 404) and (r.status_code == 404 or r.json() == {"result": "invalid", "demo": True})
    # a changed record (content no longer matches the signature) is invalid
    # DDL as the table owner (dba), the row change as the DBA view (owner: mb_definer on a non-superuser owner)
    dba.execute("ALTER TABLE mb.prescription_items DISABLE TRIGGER USER")
    owner.execute("UPDATE mb.prescription_items SET dose_text = '2 tablets' WHERE prescription_id = %s", (rid,))
    dba.execute("ALTER TABLE mb.prescription_items ENABLE TRIGGER USER")
    assert c.get(f"/api/v2/verify/rx/{code}").json()["result"] == "invalid"
    acts = audit(owner, "rx.verify.public")
    assert acts and all(not any(w in a[2].lower() for w in HEALTH) for a in acts)


def test_withdrawn_and_replaced_prescriptions_say_so(rxapp, owner):
    c = rxapp(SAAS_FLAG_RX_PUBLIC_VERIFY="on")
    farah, asha, _ = people(c)
    rid = sign_rx(farah)
    code = asha.get(f"/api/v2/prescriptions/{rid}/verification").json()["verify_code"]
    owner.execute("UPDATE mb.prescriptions SET status = 'revoked', revoked_at = now() WHERE id = %s", (rid,))
    assert c.get(f"/api/v2/verify/rx/{code}").json()["result"] == "withdrawn"
    assert asha.get(f"/api/v2/prescriptions/{rid}/verification").json()["status"] == "revoked"
    rid2 = sign_rx(farah, "Fever again")
    code2 = asha.get(f"/api/v2/prescriptions/{rid2}/verification").json()["verify_code"]
    assert farah.post(f"/api/v2/prescriptions/{rid2}/issue", json={"pdf_sha256": "ab" * 32, "pdf_bytes": 2048}).json()["status"] == "issued"
    assert c.get(f"/api/v2/verify/rx/{code2}").json()["result"] == "valid"
    owner.execute("UPDATE mb.prescriptions SET status = 'superseded' WHERE id = %s", (rid2,))
    assert c.get(f"/api/v2/verify/rx/{code2}").json()["result"] == "replaced"


def test_verification_key_signs_codes_and_rotating_it_invalidates_them(monkeypatch):
    s = type("S", (), {"field_key_b64": "", "env": "test"})()
    k1 = rxnotify.verify_key(s)
    monkeypatch.setenv("SAAS_RX_VERIFY_KEY", base64.b64encode(b"k" * 32).decode())
    k2 = rxnotify.verify_key(s)
    assert k1 != k2 and rxnotify.sign_code(k1, "A" * 22, "ab") != rxnotify.sign_code(k2, "A" * 22, "ab")
    monkeypatch.setenv("SAAS_RX_VERIFY_KEY", base64.b64encode(b"short").decode())
    with pytest.raises(RuntimeError):
        rxnotify.verify_key(s)
    monkeypatch.delenv("SAAS_RX_VERIFY_KEY")
    with pytest.raises(RuntimeError):
        rxnotify.verify_key(type("S", (), {"field_key_b64": "", "env": "review"})())


def test_public_verify_is_rate_limited(rxapp):
    c = rxapp(SAAS_FLAG_RX_PUBLIC_VERIFY="on")
    codes = [c.get("/api/v2/verify/rx/AAAAAAAAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAA").status_code for _ in range(31)]
    assert codes[:30] == [200] * 30 and codes[30] == 429


# ---------------------------------------------------------------- email (3) and status (4)
def test_email_off_by_default_the_doctor_sees_email_off_and_signing_never_waits(rxapp, owner):
    c = rxapp()
    farah, asha, _ = people(c)
    rid = sign_rx(farah)
    assert email_row(owner, rid) == {"status": "email_off", "mid": None}
    st = farah.get(f"/api/v2/prescriptions/{rid}/notify-status").json()
    assert st["email"] == "email_off" and st["in_app"] is None and st["delivery_status"] is False
    assert asha.get(f"/api/v2/prescriptions/{rid}/notify-status").status_code == 403  # patients never see provider details
    assert Session(c, "kiran", T["solo"]).mfa().get(f"/api/v2/prescriptions/{rid}/notify-status").status_code == 404
    assert asha.get(f"/api/v2/patient/{P['asha']}/rx-email").json() == {"on": False, "opted_out_at": None, "suppressed": False, "available": False}


def test_no_consent_means_no_email_and_in_app_notice_is_neutral(rxapp, owner):
    c = rxapp(**EMAIL_ON)
    farah, asha, _ = people(c)
    rid = sign_rx(farah)
    assert email_row(owner, rid)["status"] == "opted_out"
    assert c.app_ref.state.mailer.captured == []
    st = farah.get(f"/api/v2/prescriptions/{rid}/notify-status").json()
    assert st["in_app"] == "sent" and st["email"] == "opted_out"
    subj, body = owner.execute("SELECT subject, body FROM mb.notification_outbox WHERE template = 'rx_ready' ORDER BY created_at DESC LIMIT 1").fetchone()
    assert "paracetamol" not in (subj + body).lower() and "fever" not in (subj + body).lower()


def test_consent_then_signing_sends_one_neutral_email_with_a_secure_link(rxapp, owner):
    c = rxapp(**EMAIL_ON)
    farah, asha, meena = people(c)
    r = put(asha, f"/api/v2/patient/{P['asha']}/rx-email", {"on": True, "language": "en"})
    assert r.status_code == 200, r.text
    assert r.json()["on"] is True and r.json()["available"] is True
    assert owner.execute("SELECT count(*) FROM mb.consents WHERE patient_id = %s AND purpose = 'email_updates' AND withdrawn_at IS NULL", (P["asha"],)).fetchone()[0] == 1
    assert put(meena, f"/api/v2/patient/{P['asha']}/rx-email", {"on": True}).status_code == 404  # only the person
    rid = sign_rx(farah)
    mails = [m for m in c.app_ref.state.mailer.captured if m["to"] == EMAIL["asha"]]
    assert len(mails) == 1
    m = mails[0]
    assert m["subject"] == "Your MedBridge update" and "prescription" not in m["subject"].lower()
    full = (m["subject"] + m["text"]).lower()
    for w in HEALTH + ("prescription", "doctor"):
        assert w not in full, w
    link = m["params"]["link"]
    assert link.startswith(f"{ORIGIN}/patient.html#rx=") and rid not in link and P["asha"] not in link
    tok = link.split("#rx=")[1]
    assert re.fullmatch(r"[A-Za-z0-9_-]{43}", tok)
    assert owner.execute("SELECT count(*) FROM mb_auth.rx_links WHERE token_hash = %s", (hashlib.sha256(tok.encode()).digest(),)).fetchone()[0] == 1
    assert owner.execute("SELECT count(*) FROM mb_auth.rx_links WHERE encode(token_hash, 'escape') LIKE %s", (f"%{tok}%",)).fetchone()[0] == 0
    assert m["headers"]["List-Unsubscribe"].startswith(f"<{ORIGIN}/api/v2/rx-email/optout?t=") and m["headers"]["List-Unsubscribe-Post"] == "List-Unsubscribe=One-Click"
    row = email_row(owner, rid)
    assert row["status"] == "sent" and row["mid"] == m["id"]
    assert farah.get(f"/api/v2/prescriptions/{rid}/notify-status").json()["email"] == "sent"
    # redeem: the patient's own fresh session opens exactly that prescription
    r = asha.post("/api/v2/rx-links/redeem", {"token": tok})
    assert r.status_code == 200, r.text
    assert r.json() == {"prescription_id": rid, "patient_id": P["asha"]}
    assert asha.post("/api/v2/rx-links/redeem", {"token": tok}).status_code == 200  # until it expires
    # another account (signed in, fresh) gets the neutral expired answer
    r = Session(c, "ravi").post("/api/v2/rx-links/redeem", {"token": tok})
    assert r.status_code == 404 and r.json()["message"] == rxnotify.NEUTRAL_EXPIRED
    # signed out: no access at all
    assert c.post("/api/v2/rx-links/redeem", json={"token": tok}).status_code == 401
    # expired
    owner.execute(
        "UPDATE mb_auth.rx_links SET created_at = now() - interval '4 days', expires_at = now() - interval '1 second' WHERE token_hash = %s",
        (hashlib.sha256(tok.encode()).digest(),),
    )
    assert asha.post("/api/v2/rx-links/redeem", {"token": tok}).status_code == 404
    # audit lines: ids, channel, status only
    for a in audit(owner):
        assert EMAIL["asha"] not in a[2] and tok not in a[2] and not any(w in a[2].lower() for w in ("paracetamol", "fever", "tablet")), a


def test_email_language_follows_the_account(rxapp, owner):
    c = rxapp(**EMAIL_ON)
    farah, asha, _ = people(c)
    for lang, word in (("te", "సైన్ ఇన్"), ("hi", "साइन इन")):
        owner.execute("UPDATE mb.users SET language = %s WHERE id = %s", (lang, U["asha"]))
        assert put(asha, f"/api/v2/patient/{P['asha']}/rx-email", {"on": True, "language": lang}).status_code == 200
        sign_rx(farah)
        m = c.app_ref.state.mailer.captured[-1]
        assert m["template"] == f"rx_ready_{lang}" and word in m["text"] and "MedBridge" in m["subject"]
        assert not any(w in m["text"].lower() for w in HEALTH)


def test_redeem_needs_a_fresh_identity_check_and_is_rate_limited(rxapp, owner):
    c = rxapp(**EMAIL_ON)
    farah, asha, _ = people(c)
    put(asha, f"/api/v2/patient/{P['asha']}/rx-email", {"on": True})
    sign_rx(farah)
    tok = c.app_ref.state.mailer.captured[-1]["params"]["link"].split("#rx=")[1]
    # the session's last identity check is older than 5 minutes
    owner.execute("UPDATE mb_auth.sessions SET auth_at = now() - interval '10 minutes', mfa_at = NULL, reauth_at = NULL WHERE user_id = %s", (U["asha"],))
    r = asha.post("/api/v2/rx-links/redeem", {"token": tok})
    assert r.status_code == 403 and r.json()["error"] == "step_up_required"
    asha.reauth()
    assert asha.post("/api/v2/rx-links/redeem", {"token": tok}).status_code == 200
    codes = [asha.post("/api/v2/rx-links/redeem", {"token": "A" * 43}).status_code for _ in range(10)]
    assert codes[-1] == 429 and set(codes[:8]) == {404}


def test_one_tap_opt_out_and_settings_off_stop_the_next_email(rxapp, owner):
    c = rxapp(**EMAIL_ON)
    farah, asha, _ = people(c)
    put(asha, f"/api/v2/patient/{P['asha']}/rx-email", {"on": True})
    sign_rx(farah)
    optout = c.app_ref.state.mailer.captured[-1]["params"]["optout"]
    path = optout[len(ORIGIN) :]
    page = c.get(path)
    assert page.status_code == 200 and "<form method='post'" in page.text and "MedBridge" in page.text
    assert (
        owner.execute("SELECT count(*) FROM mb.consents WHERE patient_id = %s AND purpose = 'email_updates' AND withdrawn_at IS NULL", (P["asha"],)).fetchone()[0] == 1
    )  # GET changes nothing
    r = c.post(path, data={"List-Unsubscribe": "One-Click"})
    assert r.status_code == 200 and "Done" in r.text
    assert owner.execute("SELECT count(*) FROM mb.consents WHERE patient_id = %s AND purpose = 'email_updates' AND withdrawn_at IS NULL", (P["asha"],)).fetchone()[0] == 0
    n = len(c.app_ref.state.mailer.captured)
    rid = sign_rx(farah)
    assert email_row(owner, rid)["status"] == "opted_out" and len(c.app_ref.state.mailer.captured) == n
    assert asha.get(f"/api/v2/patient/{P['asha']}/rx-email").json()["on"] is False
    assert c.post("/api/v2/rx-email/optout?t=" + "A" * 43).status_code == 404
    # on again in settings, then off in settings
    assert put(asha, f"/api/v2/patient/{P['asha']}/rx-email", {"on": True}).json()["on"] is True
    assert put(asha, f"/api/v2/patient/{P['asha']}/rx-email", {"on": False}).json()["on"] is False
    rid = sign_rx(farah)
    assert email_row(owner, rid)["status"] == "opted_out"
    acts = [a[0] for a in audit(owner, "rx.email")]
    assert acts.count("rx.email.consent") >= 4


def test_settings_change_needs_a_fresh_identity_check(rxapp, owner):
    c = rxapp(**EMAIL_ON)
    _, asha, _ = people(c)
    owner.execute("UPDATE mb_auth.sessions SET auth_at = now() - interval '10 minutes', mfa_at = NULL, reauth_at = NULL WHERE user_id = %s", (U["asha"],))
    r = put(asha, f"/api/v2/patient/{P['asha']}/rx-email", {"on": True})
    assert r.status_code == 403 and r.json()["error"] == "step_up_required"


def test_caps_per_patient_and_per_day_answer_email_busy(rxapp, owner):
    c = rxapp(**EMAIL_ON, SAAS_RX_EMAIL_DAILY_CAP="1")
    farah, asha, _ = people(c)
    put(asha, f"/api/v2/patient/{P['asha']}/rx-email", {"on": True})
    first, second = sign_rx(farah), sign_rx(farah)
    assert email_row(owner, first)["status"] == "sent" and email_row(owner, second)["status"] == "email_busy"
    assert farah.get(f"/api/v2/prescriptions/{second}/notify-status").json()["email"] == "email_busy"


def test_provider_failures_become_failed_or_busy_and_never_undo_the_signature(rxapp, owner):
    c = rxapp(**EMAIL_ON)
    farah, asha, _ = people(c)
    put(asha, f"/api/v2/patient/{P['asha']}/rx-email", {"on": True})
    rxn = c.app_ref.state.rxnotify
    rxn.email = rxnotify.FakeProvider(fail="email_failed")
    rid = sign_rx(farah)
    assert email_row(owner, rid)["status"] == "failed"
    rxn.email = rxnotify.FakeProvider(fail="email_busy")
    rid2 = sign_rx(farah)
    assert email_row(owner, rid2)["status"] == "email_busy"
    fake = rxnotify.FakeProvider()
    rxn.email = fake
    rid3 = sign_rx(farah)
    assert email_row(owner, rid3)["status"] == "sent" and fake.sent[0]["template"] == "rx_ready"
    for r in (rid, rid2, rid3):
        assert owner.execute("SELECT status::text FROM mb.prescriptions WHERE id = %s", (r,)).fetchone()[0] == "signed"


def test_resend_provider_uses_the_api_key_from_env_and_a_local_fake_resend(rxapp, owner, monkeypatch):
    seen = []

    def handle(req: httpx.Request) -> httpx.Response:
        seen.append(req)
        return httpx.Response(200, json={"id": "4ef9a417-02e9-4d39-ad75-9611e0fcc33c"})

    env = {
        **EMAIL_ON,
        "SAAS_EMAIL_SENDER": "resend",
        "RESEND_API_KEY": "re_test_ONLY_local_key",
        "SAAS_EMAIL_FROM": "MedBridge <no-reply@mail.example.test>",
        "SAAS_RESEND_API_URL": "http://127.0.0.1:8711",
    }
    c = rxapp(**env)
    c.app_ref.state.mailer.transport = httpx.MockTransport(handle)
    farah, asha, _ = people(c)
    put(asha, f"/api/v2/patient/{P['asha']}/rx-email", {"on": True})
    rid = sign_rx(farah)
    req = seen[-1]
    assert str(req.url) == "http://127.0.0.1:8711/emails" and req.headers["authorization"] == "Bearer re_test_ONLY_local_key"
    body = json.loads(req.content)
    assert body["subject"] == "Your MedBridge update" and body["headers"]["List-Unsubscribe-Post"] == "List-Unsubscribe=One-Click"
    assert email_row(owner, rid) == {"status": "sent", "mid": "4ef9a417-02e9-4d39-ad75-9611e0fcc33c"}
    # without the key the provider refuses (never sends)
    monkeypatch.delenv("RESEND_API_KEY")
    n = len(seen)
    rid2 = sign_rx(farah)
    assert len(seen) == n and email_row(owner, rid2)["status"] == "failed"


def test_mailer_rx_templates_are_fixed_and_headers_are_limited(db_url, monkeypatch):
    for k in RX_VARS:
        monkeypatch.delenv(k, raising=False)
    monkeypatch.setenv("SAAS_EMAIL_SENDER", "capture")
    monkeypatch.setenv("SAAS_APP_BASE_URL", ORIGIN)
    m = mailer_mod.Mailer(flags_mod.load("test"), "test")
    with pytest.raises(mailer_mod.EmailUnavailable):
        m.send(EMAIL["asha"], "rx_ready", {"link": ORIGIN + "/x", "optout": ORIGIN + "/y", "medicine": "paracetamol"}, "notice")
    with pytest.raises(mailer_mod.EmailUnavailable):
        m.send(EMAIL["asha"], "rx_ready", {"link": "javascript:alert(1)", "optout": ORIGIN + "/y"}, "notice")
    with pytest.raises(mailer_mod.EmailUnavailable) as e:
        m.send(EMAIL["asha"], "rx_ready", {"link": ORIGIN + "/x", "optout": ORIGIN + "/y"}, "notice", {"Bcc": "x@example.test"})
    assert e.value.code == "bad_headers"
    assert "rx_ready" not in mailer_mod.AUTH_TEMPLATES and "rx_ready_te" not in mailer_mod.AUTH_TEMPLATES
    for t in mailer_mod.RX_TEMPLATES.values():
        subj, body = mailer_mod.TEMPLATES[t]
        assert "MedBridge" in subj and not any(w in (subj + body).lower() for w in HEALTH + ("prescription", "doctor", "प्रिस्क्रिप्शन", "ప్రిస్క్రిప్షన్", "डॉक्टर", "డాక్టర్"))
    with pytest.raises(mailer_mod.EmailUnavailable) as e:
        m.send("someone@gmail.com", "rx_ready", {"link": ORIGIN + "/x", "optout": ORIGIN + "/y"}, "notice")
    assert e.value.code == "synthetic_only"


# ---------------------------------------------------------------- webhook (4)
def _sent(c, owner) -> tuple[str, str, Session]:
    farah, asha, _ = people(c)
    put(asha, f"/api/v2/patient/{P['asha']}/rx-email", {"on": True})
    rid = sign_rx(farah)
    return rid, email_row(owner, rid)["mid"], farah


def test_webhook_signature_good_bad_old_and_replayed(rxapp, owner):
    c = rxapp(**EMAIL_ON)
    rid, mid, farah = _sent(c, owner)
    body = event("email.delivered", mid)
    # bad signature, wrong secret, old timestamp, missing headers
    h = svix(body)
    h["svix-signature"] = "v1," + base64.b64encode(b"x" * 32).decode()
    assert c.post("/api/v2/webhooks/resend", content=body, headers=h).status_code == 401
    assert c.post("/api/v2/webhooks/resend", content=body, headers=svix(body, secret="whsec_" + base64.b64encode(b"other-key-0123456789abcdef").decode())).status_code == 401
    assert c.post("/api/v2/webhooks/resend", content=body, headers=svix(body, ts=int(time.time()) - 600)).status_code == 401
    assert c.post("/api/v2/webhooks/resend", content=body, headers={"content-type": "application/json"}).status_code == 401
    tampered = svix(body)
    assert c.post("/api/v2/webhooks/resend", content=body.replace(b"delivered", b"bounced"), headers=tampered).status_code == 401
    assert email_row(owner, rid)["status"] == "sent"
    # good: delivered; the same svix-id again is a no-op (idempotent)
    h = svix(body)
    r = c.post("/api/v2/webhooks/resend", content=body, headers=h)
    assert r.status_code == 200 and r.json() == {"ok": True}
    assert email_row(owner, rid)["status"] == "delivered"
    assert c.post("/api/v2/webhooks/resend", content=body, headers=h).json() == {"ok": True, "duplicate": True}
    assert owner.execute("SELECT count(*) FROM mb_auth.rx_webhook_events WHERE svix_id = %s", (h["svix-id"],)).fetchone()[0] == 1
    # a late "sent" never moves delivered back
    late = event("email.sent", mid)
    assert c.post("/api/v2/webhooks/resend", content=late, headers=svix(late)).status_code == 200
    assert email_row(owner, rid)["status"] == "delivered"
    assert farah.get(f"/api/v2/prescriptions/{rid}/notify-status").json()["email"] == "delivered"
    # an unknown message id is accepted and ignored
    unk = event("email.delivered", "not-ours-123")
    assert c.post("/api/v2/webhooks/resend", content=unk, headers=svix(unk)).json() == {"ok": True}
    acts = audit(owner, "rx.webhook")
    assert [a[1] for a in acts].count("denied") == 5
    for a in acts:
        assert "x@example.test" not in a[2] and "Your MedBridge update" not in a[2]
    assert (
        owner.execute("SELECT count(*) FROM information_schema.columns WHERE table_schema = 'mb_auth' AND table_name = 'rx_webhook_events'").fetchone()[0] == 3
    )  # id, type, time only


def test_bounce_marks_bounced_and_suppresses_the_next_email(rxapp, owner):
    c = rxapp(**EMAIL_ON)
    rid, mid, farah = _sent(c, owner)
    body = event("email.bounced", mid)
    assert c.post("/api/v2/webhooks/resend", content=body, headers=svix(body)).status_code == 200
    assert email_row(owner, rid)["status"] == "bounced"
    assert farah.get(f"/api/v2/prescriptions/{rid}/notify-status").json()["email"] == "bounced"
    rid2 = sign_rx(farah)
    assert email_row(owner, rid2)["status"] == "suppressed"
    asha = Session(c, "asha")
    assert asha.get(f"/api/v2/patient/{P['asha']}/rx-email").json()["suppressed"] is True
    assert put(asha, f"/api/v2/patient/{P['asha']}/rx-email", {"on": True}).json() == {"on": True, "opted_out_at": None, "suppressed": False, "available": True}


def test_svix_verify_unit():
    body = b'{"type":"email.sent"}'
    h = svix(body, msg_id="msg_1", ts=1_700_000_000)
    assert rxnotify.svix_verify(SECRET, "msg_1", "1700000000", body, h["svix-signature"], now=1_700_000_100)
    assert rxnotify.svix_verify(SECRET, "msg_1", "1700000000", body, "v1,bad " + h["svix-signature"], now=1_700_000_100)  # one of several matches
    assert not rxnotify.svix_verify(SECRET, "msg_1", "1700000000", body, h["svix-signature"], now=1_700_000_400)
    assert not rxnotify.svix_verify(SECRET, "msg_2", "1700000000", body, h["svix-signature"], now=1_700_000_100)
    assert not rxnotify.svix_verify("", "msg_1", "1700000000", body, h["svix-signature"], now=1_700_000_100)
    assert not rxnotify.svix_verify(SECRET, "msg_1", "17e8", body, h["svix-signature"], now=1_700_000_100)
    assert not rxnotify.svix_verify(SECRET, "msg_1", "1700000000", body, "v2," + h["svix-signature"][3:], now=1_700_000_100)


# ---------------------------------------------------------------- database walls
def test_the_api_role_cannot_read_the_rx_tables_or_call_the_auth_functions(owner):
    as_user(owner, U["asha"], T["platform"])
    for t in ("rx_verifications", "rx_notifications", "rx_links", "rx_email_settings", "rx_webhook_events"):
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            owner.execute(f"SELECT 1 FROM mb_auth.{t} LIMIT 1")
    owner.execute("RESET ROLE")
    for fn in ("mb.rx_notify_facts(uuid)", "mb.rx_public_facts(uuid)", "mb.rx_email_optout(uuid)"):
        assert owner.execute(f"SELECT has_function_privilege('mb_app', '{fn}', 'EXECUTE'), has_function_privilege('mb_auth', '{fn}', 'EXECUTE')").fetchone() == (False, True), fn
    for fn in ("mb.rx_email_consent_set(uuid,boolean,text)", "mb.rx_email_consent_get(uuid)"):
        assert owner.execute(f"SELECT has_function_privilege('mb_app', '{fn}', 'EXECUTE'), has_function_privilege('public', '{fn}', 'EXECUTE')").fetchone() == (True, False), fn


def test_rx_rows_go_with_the_prescription_and_hold_no_address(rxapp, owner):
    c = rxapp(**EMAIL_ON)
    rid, _, _ = _sent(c, owner)
    cols = {r[0] for r in owner.execute("SELECT column_name FROM information_schema.columns WHERE table_schema = 'mb_auth' AND table_name LIKE 'rx_%%'").fetchall()}
    assert not cols & {"email", "address", "to", "subject", "body", "text"}
    dumped = json.dumps(owner.execute("SELECT row_to_json(n)::text FROM mb_auth.rx_notifications n").fetchall())
    assert EMAIL["asha"] not in dumped
    fks = owner.execute(
        "SELECT conrelid::regclass::text, confrelid::regclass::text, confdeltype FROM pg_constraint WHERE contype = 'f' AND connamespace = 'mb_auth'::regnamespace AND conrelid::regclass::text LIKE 'mb_auth.rx_%%'"
    ).fetchall()
    to_people = [f for f in fks if f[1].split(".")[-1] in ("prescriptions", "patients", "rx_notifications")]
    assert len(to_people) >= 7 and all(f[2] == "c" for f in to_people), fks  # every row goes with its prescription or patient
