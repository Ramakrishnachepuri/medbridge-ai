"""M10 final, access track (item 5): Google refuses the stored Calendar refresh token (invalid_grant): the
connection is marked needs reconnect, MedBridge stops calling Google with it, the doctor is told to reconnect,
and connecting again clears it. A passing Google outage does not. Uses the in-process Google fake."""

from __future__ import annotations

import httpx

from .conftest import Session, U
from .m10_support import m10  # noqa: F401
from .test_m10_email_scheduling import SLOT_K, _book, _connect_calendar, _kiran_tenant


def test_calendar_token_refresh_refused_marks_needs_reconnect_and_reconnecting_clears_it(m10, owner):  # noqa: F811
    c = m10()
    fake = c.app_ref.state.gcal_fake
    tenant = _kiran_tenant(owner)
    kiran = Session(c, "kiran", tenant=tenant).mfa()
    _connect_calendar(c, kiran, tenant)
    st = c.get("/api/v2/integrations/google-calendar", headers=kiran.h(tenant)).json()
    assert st["connected"] and st["calendar_ready"] and st["needs_reconnect"] is False
    fake.refresh_revoked = True  # the doctor removed MedBridge's access at Google
    asha = Session(c, "asha")
    a = _book(asha, SLOT_K)  # booking still works: MedBridge is the system of record
    assert a["id"]
    st = c.get("/api/v2/integrations/google-calendar", headers=kiran.h(tenant)).json()
    assert st == {**st, "connected": True, "calendar_ready": False, "needs_reconnect": True}
    assert owner.execute("SELECT needs_reconnect_at IS NOT NULL FROM mb_auth.gcal_connections WHERE user_id = %s", (U["kiran"],)).fetchone()[0]
    assert owner.execute("SELECT count(*) FROM mb.audit_log WHERE action = 'gcal.needs_reconnect' AND actor_user_id = %s", (U["kiran"],)).fetchone()[0] == 1
    # no more calls to Google with the refused token
    refreshes = len([r for r in fake.requests if r["path"] == "/token" and "refresh_token" in r["body"]])
    c.get(f"/api/v2/directory/doctors/{owner.execute('SELECT id::text FROM mb.doctors WHERE user_id = %s AND tenant_id = %s', (U['kiran'], tenant)).fetchone()[0]}/slots")
    assert len([r for r in fake.requests if r["path"] == "/token" and "refresh_token" in r["body"]]) == refreshes
    # reconnecting clears it
    fake.refresh_revoked = False
    _connect_calendar(c, kiran, tenant)
    st = c.get("/api/v2/integrations/google-calendar", headers=kiran.h(tenant)).json()
    assert st["needs_reconnect"] is False and st["calendar_ready"] is True


def test_a_passing_google_outage_does_not_ask_for_reconnect(m10, owner):  # noqa: F811
    c = m10()
    fake = c.app_ref.state.gcal_fake
    tenant = _kiran_tenant(owner)
    kiran = Session(c, "kiran", tenant=tenant).mfa()
    _connect_calendar(c, kiran, tenant)
    real = fake.handle
    fake.handle = lambda req: httpx.Response(503, json={"error": "backend_error"}) if req.url.path == "/token" else real(req)
    _book(Session(c, "asha"), SLOT_K)
    fake.handle = real
    assert c.get("/api/v2/integrations/google-calendar", headers=kiran.h(tenant)).json()["needs_reconnect"] is False
