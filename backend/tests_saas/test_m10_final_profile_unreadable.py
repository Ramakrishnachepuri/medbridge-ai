"""M10 final, GAPS track: a profile whose stored name or notes could not be opened (older-shaped rows of
scripts/review-e2e-db.py legacy-shapes-all) is never written over silently. The profile read marks which
part could not be opened; a save without the person's explicit choice is refused with 409 and a plain
message, and the refusal is audited (parts only, never values). With replace_unreadable the fresh text the
person typed is stored and reads back. Synthetic data only."""

from __future__ import annotations

import json

import pytest

from .conftest import P
from .test_m10_final_legacy_audit import review_e2e_db

FIELDS = ("kind", "dob", "age", "relationship", "language", "sex", "in_india")


@pytest.fixture
def legacy(owner, dba):
    review_e2e_db._apply(dba.info.dsn, review_e2e_db.LEGACY_SHAPES + review_e2e_db.LEGACY_SHAPES_ALL, review_e2e_db.LEGACY_IDS)
    return owner


def _body(prof: dict, **over) -> dict:
    b = {k: prof[k] for k in FIELDS if k in prof and prof[k] is not None}
    b.setdefault("relationship", "self")
    b.update({"name": prof["name"], "conditions": prof["conditions"], "notes": prof["notes"]})
    b.update(over)
    return b


def _put(s, path: str, body: dict):
    return s.c.put(path, json=body, headers=s.h())


def _stored(owner, pid: str) -> tuple[bytes, bytes | None]:
    r = owner.execute("SELECT display_name_enc, notes_enc FROM mb.patients WHERE id = %s", (pid,)).fetchone()
    return bytes(r[0]), (bytes(r[1]) if r[1] is not None else None)


def test_read_says_which_part_could_not_be_opened(legacy, login):
    a = login("asha").get(f"/api/v2/patient/{P['asha']}/profile").json()
    assert a["unreadable"] is True and a["notes_unreadable"] is True and a["name_unreadable"] is False and a["name"]
    r = login("ravi").get(f"/api/v2/patient/{P['ravi']}/profile").json()
    assert r["unreadable"] is True and r["name_unreadable"] is True and r["name"] == ""


@pytest.mark.parametrize("who", ["asha", "ravi"])
def test_save_without_choice_is_refused_and_keeps_the_stored_value(legacy, login, who):
    pid = P[who]
    s = login(who)
    prof = s.get(f"/api/v2/patient/{pid}/profile").json()
    before = _stored(legacy, pid)
    r = _put(s, f"/api/v2/patient/{pid}/profile", _body(prof, name=prof["name"] or "Fresh Name", notes="typed now"))
    assert r.status_code == 409, r.text
    j = r.json()
    assert j["error"] == "unreadable" and "could not be opened" in j["message"] and "Traceback" not in r.text
    assert _stored(legacy, pid) == before  # nothing written over
    row = legacy.execute("SELECT outcome, details FROM mb.audit_log WHERE action = 'patient.update' AND entity_id = %s ORDER BY occurred_at DESC LIMIT 1", (pid,)).fetchone()
    assert row[0] == "denied"
    d = row[1] if isinstance(row[1], dict) else json.loads(row[1])
    assert d["reason"] == "unreadable" and set(d["fields"]) <= {"name", "notes"} and d["fields"]
    assert "typed now" not in json.dumps(d) and "Fresh Name" not in json.dumps(d)


def test_explicit_replace_stores_the_fresh_values(legacy, login):
    s = login("ravi")
    pid = P["ravi"]
    prof = s.get(f"/api/v2/patient/{pid}/profile").json()
    r = _put(s, f"/api/v2/patient/{pid}/profile", _body(prof, name="Ravi Fresh", conditions="", notes="Typed again by Ravi", replace_unreadable=True))
    assert r.status_code == 200, r.text
    after = s.get(f"/api/v2/patient/{pid}/profile").json()
    assert after["name"] == "Ravi Fresh" and after["notes"] == "Typed again by Ravi" and after["unreadable"] is False


def test_readable_profile_saves_as_before(login):
    s = login("asha")  # no legacy rows: Asha's own profile opens, the flag is not needed
    prof = s.get(f"/api/v2/patient/{P['asha']}/profile").json()
    assert prof["unreadable"] is False and prof["name_unreadable"] is False and prof["notes_unreadable"] is False
    r = _put(s, f"/api/v2/patient/{P['asha']}/profile", _body(prof, notes="Plain new note"))
    assert r.status_code == 200, r.text
    assert s.get(f"/api/v2/patient/{P['asha']}/profile").json()["notes"] == "Plain new note"
