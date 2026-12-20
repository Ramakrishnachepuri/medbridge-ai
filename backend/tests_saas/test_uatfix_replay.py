"""UAT fix batch track B (owner item 2): a repeated create is written once (medbridge/saas/replay.py).
Double press, retry after a lost reply, and two requests at the same moment: one report, one medicine, one
profile; a different body still makes a new row; a failed request is not remembered. Synthetic data only."""

from __future__ import annotations

import pytest

from medbridge.saas import replay

from .conftest import P, U
from .test_m9_booking_no_duplicates import together

REPORT = {"report_date": "2026-12-01", "lab_name": "Synthetic Lab", "source": "manual", "values": [{"name": "HbA1c (synthetic)", "value_text": "5.9", "unit": "%"}]}


@pytest.fixture(autouse=True)
def _fresh():
    replay.reset()
    yield
    replay.reset()


def _count(owner, sql, *a):
    return owner.execute(sql, a).fetchone()[0]


def test_a_report_pressed_twice_or_sent_together_is_added_once(login, owner):
    asha = login("asha")
    n0 = _count(owner, "SELECT count(*) FROM mb.reports WHERE patient_id = %s", P["asha"])
    a = asha.post(f"/api/v2/patient/{P['asha']}/reports", REPORT)
    assert a.status_code == 201, a.text
    b = asha.post(f"/api/v2/patient/{P['asha']}/reports", REPORT)
    assert b.status_code == 201 and b.json().get("replayed") is True
    x, y = together(
        lambda: asha.post(f"/api/v2/patient/{P['asha']}/reports", {**REPORT, "lab_name": "Other Lab"}),
        lambda: asha.post(f"/api/v2/patient/{P['asha']}/reports", {**REPORT, "lab_name": "Other Lab"}),
    )
    assert x.status_code == 201 and y.status_code == 201
    assert _count(owner, "SELECT count(*) FROM mb.reports WHERE patient_id = %s", P["asha"]) == n0 + 2  # Synthetic Lab once, Other Lab once


def test_a_medicine_added_twice_is_one_row_and_a_new_one_is_still_added(login, owner):
    asha = login("asha")
    n0 = _count(owner, "SELECT count(*) FROM mb.patient_medications WHERE patient_id = %s", P["asha"])
    body = {"name": "Metformin (synthetic)", "schedule": "500 mg after dinner"}
    assert asha.post(f"/api/v2/patient/{P['asha']}/medicines", body).status_code == 201
    assert asha.post(f"/api/v2/patient/{P['asha']}/medicines", body).json().get("replayed") is True
    assert asha.post(f"/api/v2/patient/{P['asha']}/medicines", {**body, "schedule": "500 mg after lunch"}).status_code == 201
    assert _count(owner, "SELECT count(*) FROM mb.patient_medications WHERE patient_id = %s", P["asha"]) == n0 + 2


def test_a_failed_request_is_not_remembered(login):
    asha = login("asha")
    bad = {**REPORT, "values": [{"name": "X", "value_text": ""}]}
    first = asha.post(f"/api/v2/patient/{P['asha']}/reports", bad)
    again = asha.post(f"/api/v2/patient/{P['asha']}/reports", bad)
    assert first.status_code == again.status_code
    assert "replayed" not in again.text


def test_the_key_is_per_person_and_per_idempotency_key():
    a = replay.key_of("u1", "report.add:p", {"x": 1})
    assert a == replay.key_of("u1", "report.add:p", {"x": 1})
    assert a != replay.key_of("u2", "report.add:p", {"x": 1})
    assert a != replay.key_of("u1", "report.add:p", {"x": 1}, "k-123")
    calls = []
    assert replay.once("k", lambda: calls.append(1) or {"id": "a"}) == {"id": "a"}
    assert replay.once("k", lambda: calls.append(1) or {"id": "b"}) == {"id": "a", "replayed": True}
    assert calls == [1]


FAMILY = {"kind": "dependent", "name": "Amma Twin (synthetic)", "dob": "", "age": 78, "relationship": "mother", "language": "te"}
ME = {"kind": "self", "name": "Stranger Self (synthetic)", "dob": "1990-05-04", "relationship": "self", "language": "te"}


def test_a_second_own_profile_is_refused_by_the_server_not_replayed(login, owner):
    # root cause of the earlier full-run failure: a body-hash replay answered a deliberate second create
    s = login("stranger")
    assert s.post("/api/v2/patient/profiles", ME).status_code == 201
    again = s.post("/api/v2/patient/profiles", ME)
    assert again.status_code == 409 and "replayed" not in again.text
    assert _count(owner, "SELECT count(*) FROM mb.patients WHERE owner_user_id = %s", U["stranger"]) == 1


def test_two_identical_family_profiles_without_a_key_are_two_deliberate_creates(login):
    s = login("stranger")
    a = s.post("/api/v2/patient/profiles", FAMILY)
    b = s.post("/api/v2/patient/profiles", FAMILY)
    assert a.status_code == 201 and b.status_code == 201, b.text
    assert a.json()["id"] != b.json()["id"] and "replayed" not in b.text


def test_a_profile_create_retried_with_the_same_idempotency_key_is_made_once(login):
    s = login("stranger")
    h = {"Idempotency-Key": "uatfix-profile-0001"}
    a = s.post("/api/v2/patient/profiles", FAMILY, headers=h)
    b = s.post("/api/v2/patient/profiles", FAMILY, headers=h)
    assert a.status_code == 201 and b.status_code == 201
    assert b.json()["id"] == a.json()["id"] and b.json().get("replayed") is True
    names = [p["name"] for p in s.get("/api/v2/patient/profiles").json()["items"]]
    assert names.count(FAMILY["name"]) == 1


def test_a_medicine_deleted_and_added_again_is_a_new_row(login, owner):
    asha = login("asha")
    body = {"name": "Again Twice (synthetic)", "strength": "5 mg"}
    first = asha.post(f"/api/v2/patient/{P['asha']}/medicines/save", body)
    assert first.status_code in (200, 201), first.text
    mid = first.json()["id"]
    assert asha.c.delete(f"/api/v2/patient/medicines/{mid}", headers=asha.h()).status_code == 200
    second = asha.post(f"/api/v2/patient/{P['asha']}/medicines/save", body)
    assert "replayed" not in second.text and second.json()["id"] != mid
