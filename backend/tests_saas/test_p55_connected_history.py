"""P5.5 connected medical history, GET /api/v2/patient/{pid}/history (synthetic data only).

Proves: the route does not exist while SAAS_FLAG_CONNECTED_HISTORY is off (and auth/options says false); with
it on, the owner sees one timeline of reports, medicines (with their source), prescriptions and visits, and
trends of clear readings only (no unreadable value, no sample data, one unit); every read goes through
pt_records (records.read or family.records.read) and pt_appointments, plus one history.read audit row; a
family member sees only the areas their scopes share, and a missing appointments scope gives visits as not
shared, never an error or a denied row; withdrawing the family consent ends access at once; a stranger and
another patient get 404, clinic staff 403; the route is read only. No migration, table or grant.
"""

from __future__ import annotations

import pytest

from .conftest import P, Session, T, U

LINK_MEENA_ASHA = "31000000-0000-0000-0000-000000000001"
APPT_ASHA = "13000000-0000-0000-0000-000000000001"
H = "/api/v2/patient/{}/history"


@pytest.fixture
def hclient(db_url, monkeypatch):
    from fastapi.testclient import TestClient

    from medbridge.saas.app import create_app

    monkeypatch.setenv("SAAS_FLAG_CONNECTED_HISTORY", "on")
    with TestClient(create_app()) as tc:
        yield tc


def _report(owner, day: str, source: str, values: list[tuple]) -> str:
    rid = owner.execute(
        "INSERT INTO mb.reports (tenant_id, patient_id, report_date, lab_name, source, confirmed_by, confirmed_at)"
        " VALUES (mb.platform_tenant(), %s, %s, 'Synthetic Lab', %s, %s, now()) RETURNING id",
        (P["asha"], day, source, U["asha"]),
    ).fetchone()[0]
    for test_id, name, value, text, unit, unreadable, flag in values:
        owner.execute(
            "INSERT INTO mb.report_values (tenant_id, report_id, patient_id, test_id, name, value, value_text, unit, unreadable, flag)"
            " VALUES (mb.platform_tenant(), %s, %s, %s, %s, %s, %s, %s, %s, %s)",
            (rid, P["asha"], test_id, name, value, text, unit, unreadable, flag),
        )
    return str(rid)


def _seed(owner) -> dict:
    r1 = _report(owner, "2026-01-02", "image", [("hemoglobin", "Hemoglobin", 12.1, "12.1", "g/dL", False, "low"), ("tsh", "TSH", None, "", "uIU/mL", True, "unknown")])
    r2 = _report(owner, "2026-06-01", "manual", [("hemoglobin", "Hemoglobin", 10.9, "10.9", "g/dL", False, "low"), ("tsh", "TSH", 2.1, "2.1", "uIU/mL", False, "normal")])
    owner.execute(
        "INSERT INTO mb.patient_medications (tenant_id, patient_id, name_as_written, schedule_text, source, start_on)"
        " VALUES (mb.platform_tenant(), %s, 'Amlodipine 5 mg (synthetic)', 'once a day', 'imported', '2026-03-04')",
        (P["asha"],),
    )
    return {"r1": r1, "r2": r2}


def _audits(owner, action: str) -> int:
    return owner.execute("SELECT count(*) FROM mb.audit_log WHERE action = %s AND patient_id = %s", (action, P["asha"])).fetchone()[0]


def test_flag_off_the_route_does_not_exist_and_options_say_so(client, login):
    assert client.get("/api/v2/auth/options").json()["connected_history"] is False
    r = login("asha").get(H.format(P["asha"]))
    assert r.status_code == 404


def test_owner_sees_one_timeline_trends_of_clear_readings_and_sources(hclient, owner):
    ids = _seed(owner)
    assert hclient.get("/api/v2/auth/options").json()["connected_history"] is True
    before = {a: _audits(owner, a) for a in ("records.read", "history.read")}
    r = Session(hclient, "asha").get(H.format(P["asha"]))
    assert r.status_code == 200, r.text
    h = r.json()
    assert h["relation"] == "owner" and h["shared"] == {"reports": True, "prescriptions": True, "medicines": True, "visits": True}
    # trends: hemoglobin 12.1 then 10.9 (lower); TSH has one clear reading only, the seeded sample report is not used
    (t,) = h["trends"]
    assert t["test_id"] == "hemoglobin" and t["unit"] == "g/dL" and t["direction"] == "lower"
    assert [(p["date"], p["value"]) for p in t["points"]] == [("2026-01-02", 12.1), ("2026-06-01", 10.9)]
    # medicines keep their source; the seeded one has no start day
    src = {m["name"]: m["source"] for m in h["medicines"]}
    assert src == {"Metformin 500 mg (synthetic)": "self", "Amlodipine 5 mg (synthetic)": "imported"} and h["undated_medicines"] == 1
    kinds = [(e["kind"], e["date"]) for e in h["events"]]
    assert ("report", "2026-06-01") in kinds and ("report", "2026-01-02") in kinds and ("medicine", "2026-03-04") in kinds
    assert [e["date"] for e in h["events"]] == sorted((e["date"] for e in h["events"]), reverse=True)
    rep = {e["id"]: e for e in h["events"] if e["kind"] == "report"}
    assert rep[ids["r1"]]["source"] == "device_confirmed" and rep[ids["r1"]]["unclear"] == 1 and rep[ids["r2"]]["source"] == "self"
    assert any(e["kind"] == "visit" and e["id"] == APPT_ASHA and e["status"] == "confirmed" for e in h["events"])
    assert "Synthetic reason" not in r.text and "reason" not in r.text  # the sealed visit reason is never read here
    assert _audits(owner, "records.read") == before["records.read"] + 1 and _audits(owner, "history.read") == before["history.read"] + 1
    d = owner.execute("SELECT details FROM mb.audit_log WHERE action = 'history.read' AND patient_id = %s ORDER BY id DESC LIMIT 1", (P["asha"],)).fetchone()[0]
    assert d == {"by": "owner", "shared": h["shared"]}


def test_family_sees_only_what_their_scopes_share(hclient, owner):
    _seed(owner)
    meena = Session(hclient, "meena")
    before = _audits(owner, "family.records.read")
    h = meena.get(H.format(P["asha"])).json()
    assert h["relation"] == "family"
    assert h["shared"] == {"reports": True, "prescriptions": False, "medicines": False, "visits": True}
    assert h["medicines"] is None and h["undated_medicines"] is None and [t["test_id"] for t in h["trends"]] == ["hemoglobin"]
    assert {e["kind"] for e in h["events"]} == {"report", "visit"}
    assert _audits(owner, "family.records.read") == before + 1
    # without the appointments scope: visits are not shared (no error, no denied row)
    owner.execute("UPDATE mb.family_links SET scopes = '{view_summary,view_reports}' WHERE id = %s", (LINK_MEENA_ASHA,))
    denied = owner.execute("SELECT count(*) FROM mb.audit_log WHERE outcome = 'denied' AND actor_user_id = %s", (U["meena"],)).fetchone()[0]
    r = meena.get(H.format(P["asha"]))
    assert r.status_code == 200 and r.json()["shared"]["visits"] is False and {e["kind"] for e in r.json()["events"]} == {"report"}
    assert owner.execute("SELECT count(*) FROM mb.audit_log WHERE outcome = 'denied' AND actor_user_id = %s", (U["meena"],)).fetchone()[0] == denied
    # without the reports scope: no reports and no trends
    owner.execute("UPDATE mb.family_links SET scopes = '{view_summary}' WHERE id = %s", (LINK_MEENA_ASHA,))
    h = meena.get(H.format(P["asha"])).json()
    assert h["trends"] is None and h["events"] == [] and not any(h["shared"].values())


def test_withdrawn_family_consent_ends_access_at_once(hclient, owner):
    meena = Session(hclient, "meena")
    assert meena.get(H.format(P["asha"])).status_code == 200
    owner.execute("UPDATE mb.consents SET withdrawn_at = now() WHERE id = (SELECT consent_id FROM mb.family_links WHERE id = %s)", (LINK_MEENA_ASHA,))
    r = meena.get(H.format(P["asha"]))
    assert r.status_code == 404 and "Hemoglobin" not in r.text


def test_strangers_other_patients_and_staff_see_nothing(hclient, owner):
    _seed(owner)
    for who in ("stranger", "ravi"):
        r = Session(hclient, who).get(H.format(P["asha"]))
        assert r.status_code == 404, who
        assert "Hemoglobin" not in r.text and "Amlodipine" not in r.text
    farah = Session(hclient, "farah", T["clinic"]).mfa()  # a doctor with an active grant: not through the patient workspace
    assert farah.get(H.format(P["asha"])).status_code == 403
    r = Session(hclient, "padmin1").mfa().get(H.format(P["asha"]))  # platform admin: no clinical read here
    assert r.status_code == 403 and r.json()["error"] == "no_workspace_access"
    assert Session(hclient, "asha").get(H.format("not-a-uuid")).status_code in (404, 422)


def test_the_route_is_read_only(hclient, owner):
    _seed(owner)
    n = owner.execute("SELECT (SELECT count(*) FROM mb.reports) + (SELECT count(*) FROM mb.report_values) + (SELECT count(*) FROM mb.patient_medications)").fetchone()[0]
    asha = Session(hclient, "asha")
    assert asha.post(H.format(P["asha"]), {}).status_code == 405
    assert asha.get(H.format(P["asha"])).status_code == 200
    assert owner.execute("SELECT (SELECT count(*) FROM mb.reports) + (SELECT count(*) FROM mb.report_values) + (SELECT count(*) FROM mb.patient_medications)").fetchone()[0] == n
