"""M10 final, GAPS track: audit of the five workspaces on older-shaped synthetic data.

The rows of scripts/review-e2e-db.py legacy-shapes-all (the docfix doctor-record shapes plus older patient,
visit and emergency rows) are written into a fresh test database, then every GET route of the API is
called as the patient, the family member, the doctor, the clinic admin and the platform admin, with
the ids those rows use. No answer may be a server error: an HTTP 5xx, or a body that is not JSON, is what a
screen turns into "Something went wrong. Please try again." (DOCFIX-REPORT.md section 1). A refusal
(4xx) is fine when it carries a plain message. Synthetic data only."""

from __future__ import annotations

import importlib.util
import re
import uuid
from pathlib import Path

import pytest

from .conftest import P, T

ROOT = Path(__file__).resolve().parents[2]
_spec = importlib.util.spec_from_file_location("review_e2e_db", ROOT / "scripts" / "review-e2e-db.py")
review_e2e_db = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(review_e2e_db)

IDS = {
    "pid": P["ravi"],
    "did": "40000000-0000-0000-0000-0000000000d1",
    "aid": "13000000-0000-0000-0000-00000000dc01",
    "eid": "6e000000-0000-0000-0000-00000000dc01",
    "nid": "6f000000-0000-0000-0000-00000000dc03",
    "rid": "7a000000-0000-0000-0000-00000000dc01",
    "bid": "1b000000-0000-0000-0000-00000000dc01",
}
# /rx-email/optout (M10 RX) is the HTML page an email's stop link opens, not a screen read; it is tested in
# test_m10_rx_notify.py (integration stage: the sweep met it after the merge)
SKIP = re.compile(r"^/api/v2/(dev|review)/|^/api/v2/(docs|openapi|redoc)|/auth/|/oauth|/callback|/export|/gcal/|/stream|^/api/v2/rx-email/optout$")
PERSONAS = [
    ("asha", None, False, P["asha"]),
    ("ravi", None, False, P["ravi"]),
    ("meena", None, False, P["asha"]),
    ("kiran", T["solo"], True, P["ravi"]),
    ("clinicadmin", T["clinic"], True, P["ravi"]),
    ("padmin1", T["platform"], True, P["ravi"]),
]


def _get_routes(app) -> list[str]:
    out = []
    for r in app.routes:
        path = getattr(r, "path", "")
        if "GET" in getattr(r, "methods", set()) and path.startswith("/api/v2/") and not SKIP.search(path):
            out.append(path)
    return sorted(set(out))


def _fill(path: str, pid: str) -> str:
    def one(m: re.Match) -> str:
        k = m.group(1)
        return pid if k == "pid" else IDS.get(k, str(uuid.uuid4()))

    return re.sub(r"\{(\w+)\}", one, path)


@pytest.fixture
def legacy(owner, dba):
    # as the migration owner (table owner: DISABLE TRIGGER), exactly as the review script does
    review_e2e_db._apply(dba.info.dsn, review_e2e_db.LEGACY_SHAPES + review_e2e_db.LEGACY_SHAPES_ALL, review_e2e_db.LEGACY_IDS)
    return owner


def test_legacy_rows_are_in_place(legacy):
    assert legacy.execute("SELECT count(*) FROM mb.clinical_notes WHERE id::text LIKE '6f000000-0000-0000-0000-00000000dc%'").fetchone()[0] == 4
    assert legacy.execute("SELECT count(*) FROM mb.appointments WHERE id::text LIKE '13000000-0000-0000-0000-00000000dc%'").fetchone()[0] == 2
    assert legacy.execute("SELECT refused_at IS NULL FROM mb.break_glass_sessions WHERE id = %s", (IDS["bid"],)).fetchone()[0] is True
    assert bytes(legacy.execute("SELECT display_name_enc FROM mb.patients WHERE id = %s", (P["ravi"],)).fetchone()[0])[:2] != b"f1"


@pytest.mark.parametrize("who,tenant,mfa,pid", PERSONAS, ids=[p[0] for p in PERSONAS])
def test_no_screen_read_fails_on_older_rows(legacy, login, client, who, tenant, mfa, pid):
    s = login(who, tenant, mfa=mfa)
    bad = []
    for path in _get_routes(client.app_ref):
        url = _fill(path, pid)
        r = s.get(url)
        is_json = r.headers.get("content-type", "").startswith(("application/json", "text/csv", "application/pdf", "application/fhir+json"))
        if r.status_code == 422 and "detail" in r.json():
            continue  # the sweep sent no query value; a screen always sends it
        if r.status_code >= 500 or not is_json or (r.status_code >= 400 and "message" not in r.json()):
            bad.append((path, r.status_code, r.text[:120]))
    assert bad == [], "\n".join(map(str, bad))


def test_older_rows_read_blank_and_marked_where_they_show(legacy, login):
    ravi = login("ravi")
    prof = ravi.get(f"/api/v2/patient/{P['ravi']}/profile")
    assert prof.status_code == 200 and prof.json()["unreadable"] is True and prof.json()["conditions"] == ""
    asha = login("asha")
    a = asha.get(f"/api/v2/patient/{P['asha']}/profile").json()
    assert a["unreadable"] is True and a["name"]  # the name still opens; only the notes are older-shaped
    home = ravi.get(f"/api/v2/patient/{P['ravi']}/home")
    assert home.status_code == 200 and home.json()["name"] == ""
    visits = ravi.get(f"/api/v2/patient/{P['ravi']}/appointments").json()["items"]
    assert {v["status"] for v in visits} >= {"completed", "refunded"}
    em = ravi.get(f"/api/v2/patient/{P['ravi']}/access-history").json()["emergency"]
    old = next(e for e in em if e["id"] == IDS["bid"])
    assert old["state"] == "ended" and old["can_refuse"] is False and old["refused_at"] is None
    kiran = login("kiran", T["solo"], mfa=True)
    pts = kiran.get("/api/v2/doctor/patients").json()["items"]
    assert any(p["patient_id"] == P["ravi"] and p["name_unreadable"] for p in pts)
    plat = login("padmin1", mfa=True).get("/api/v2/admin/break-glass").json()["items"]
    assert next(b for b in plat if b["id"] == IDS["bid"])["state"] == "ended"
