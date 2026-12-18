"""M10-LEGACY: the import of records the first MedBridge app (v1.1.1) left on a device, as the patient page
sends it (frontend/src/saas/legacy/DeviceRecords.tsx): the person's consented choice in small parts, each part
one call of pt_import with format v1_backup and every item's device id ("v1:<id>"). The server never sees the
device database itself (it lives only in the browser); it sees only the ticked items.

Recovery rules tested here: a part either adds all of its new items or nothing (a refused part writes
nothing); a cut connection loses at most the part in flight; sending the parts again, or the whole set again
on a later visit, adds only what is missing, so every device item is in the account exactly once; and the
same items from the v1.1.1 backup file (same "v1:<id>") are not added a second time either. Synthetic data only."""

from __future__ import annotations

import uuid

from .conftest import P


def _report(lid: str, day: str = "2026-10-01") -> dict:
    return {
        "legacy_id": lid,
        "report_date": day,
        "lab_name": "Synthetic Device Lab",
        "values": [{"name": "Legacyglobin", "value_text": "6.9", "unit": "%", "ref_low": 4, "ref_high": 5.6, "unreadable": False}],
    }


def _med(lid: str) -> dict:
    return {
        "legacy_id": lid,
        "name": f"Devicemycin {lid[-4:]} (synthetic)",
        "strength": "100 mg",
        "instructions": "after food",
        "times": ["09:00"],
        "start_on": "2026-10-01",
        "end_on": "",
        "notes": "",
    }


def _n(owner, table: str, pid: str, lids: list[str]) -> int:
    return owner.execute(f"SELECT count(*) FROM mb.{table} WHERE patient_id = %s AND legacy_device_id = ANY(%s)", (pid, lids)).fetchone()[0]


def test_device_import_in_parts_resumes_without_duplicates(login, owner):
    asha = login("asha")
    pid = P["asha"]
    tag = uuid.uuid4().hex[:8]
    reps = [f"v1:r-{tag}-{i}" for i in range(6)]
    meds = [f"v1:m-{tag}-{i}" for i in range(2)]
    parts = [
        {"format": "v1_backup", "reports": [_report(x) for x in reps[:5]], "medicines": []},
        {"format": "v1_backup", "reports": [_report(reps[5])], "medicines": [_med(x) for x in meds]},
    ]
    # part 1 arrives; part 2 is lost with the connection (never reaches the server)
    r = asha.post(f"/api/v2/patient/{pid}/import", parts[0])
    assert r.status_code == 200, r.text
    assert r.json() == {"reports": 5, "values": 5, "medicines": 0, "skipped": 0}
    assert _n(owner, "reports", pid, reps) == 5
    # Try again: the page resends the part that failed
    r = asha.post(f"/api/v2/patient/{pid}/import", parts[1])
    assert r.json() == {"reports": 1, "values": 1, "medicines": 2, "skipped": 0}
    # a later visit sends everything again: nothing twice
    for p in parts:
        again = asha.post(f"/api/v2/patient/{pid}/import", p)
        assert again.status_code == 200 and again.json()["reports"] == 0 and again.json()["medicines"] == 0
    assert _n(owner, "reports", pid, reps) == 6
    assert _n(owner, "patient_medications", pid, meds) == 2
    # the v1.1.1 backup file of the same device carries the same ids: nothing twice either
    whole = asha.post(f"/api/v2/patient/{pid}/import", {"format": "v1_backup", "reports": [_report(x) for x in reps], "medicines": [_med(x) for x in meds]})
    assert whole.json() == {"reports": 0, "values": 0, "medicines": 0, "skipped": 8}
    rows = owner.execute("SELECT legacy_device_id, count(*) FROM mb.reports WHERE patient_id = %s AND legacy_device_id = ANY(%s) GROUP BY 1", (pid, reps)).fetchall()
    assert sorted(rows) == sorted((x, 1) for x in reps)
    src = owner.execute("SELECT DISTINCT source::text FROM mb.reports WHERE patient_id = %s AND legacy_device_id = ANY(%s)", (pid, reps)).fetchall()
    assert src == [("imported",)]


def test_a_refused_part_adds_nothing_and_the_rest_can_still_be_added(login, owner):
    asha = login("asha")
    pid = P["asha"]
    tag = uuid.uuid4().hex[:8]
    good, bad = f"v1:r-{tag}-ok", f"v1:r-{tag}-future"
    # one item of the part is refused (a date in the future): the whole part writes nothing
    r = asha.post(f"/api/v2/patient/{pid}/import", {"format": "v1_backup", "reports": [_report(good), _report(bad, "2999-01-01")], "medicines": []})
    assert r.status_code == 409 and "future" in r.json()["message"], r.text
    assert _n(owner, "reports", pid, [good, bad]) == 0
    # the person unticks it and adds again: only the good one, once
    r = asha.post(f"/api/v2/patient/{pid}/import", {"format": "v1_backup", "reports": [_report(good)], "medicines": []})
    assert r.json()["reports"] == 1
    r = asha.post(f"/api/v2/patient/{pid}/import", {"format": "v1_backup", "reports": [_report(good)], "medicines": []})
    assert r.json() == {"reports": 0, "values": 0, "medicines": 0, "skipped": 1}
    assert _n(owner, "reports", pid, [good]) == 1
