"""P5.5 connected history, the pure timeline and trends module (synthetic data only; no database).

Proves: areas the reader may not see stay None (not shared); events are newest first with their day and
source; trends use clear readings only (no unreadable value, no comparator, no sample data, no missing number),
never mix units, need two days, and the direction is arithmetic only; medicine sources map to
doctor_confirmed, self, photo and imported; cancelled and unpaid bookings are not visits; times with a zone count
on the India calendar.
"""

from __future__ import annotations

from datetime import UTC, datetime

from medbridge.medical import timeline as tl


def _v(test_id, value, unit="g/dL", **kw):
    return {
        "test_id": test_id,
        "name": kw.pop("name", test_id.title()),
        "value": value,
        "value_text": kw.pop("value_text", None),
        "unit": unit,
        "flag": kw.pop("flag", "normal"),
        **kw,
    }


REPORTS = [
    {"id": "r3", "report_date": "2026-06-01", "lab_name": "Lab C", "label": "patient_entered", "values": [_v("hemoglobin", 10.9, flag="low"), _v("tsh", 2.0, "uIU/mL")]},
    {
        "id": "r2",
        "report_date": "2026-03-10",
        "lab_name": "Lab B",
        "label": "device_ocr_confirmed",
        "values": [_v("hemoglobin", 12.1), _v("hemoglobin", 121, "g/L"), _v("tsh", None, "uIU/mL", unreadable=True)],
    },
    {"id": "r1", "report_date": "2026-01-02", "lab_name": "Lab A", "label": "device_ocr_confirmed", "values": [_v("hemoglobin", 12.1), _v("crp", 0.5, "mg/L", comparator="<")]},
    {"id": "r0", "report_date": "2025-11-02", "lab_name": "Sample", "label": "sample_data", "values": [_v("hemoglobin", 15.0), _v("tsh", 3.0, "uIU/mL")]},
]
RECORDS = {
    "patient_id": "p1",
    "relation": "owner",
    "my_scopes": None,
    "reports": REPORTS,
    "medicines": [
        {"id": "m1", "name_as_written": "Metformin 500 mg", "schedule_text": "after food", "source": "prescription", "start_on": "2026-03-10"},
        {"id": "m2", "name_as_written": "Vitamin D", "schedule_text": "weekly", "source": "self", "start_on": None},
        {"id": "m3", "name_as_written": "Amlodipine 5 mg", "schedule_text": "daily", "source": "photo", "start_on": "2026-05-01"},
        {"id": "m4", "name_as_written": "Old item", "schedule_text": "", "source": "imported"},
    ],
    "prescriptions": [{"id": "x1", "status": "signed", "signed_at": "2026-03-09T20:00:00+00:00", "doctor_name": "Dr Farah (synthetic)", "items": 2}],
}
APPTS = [
    {"id": "a1", "starts_at": "2026-03-10T04:30:00+00:00", "doctor_name": "Dr Farah (synthetic)", "clinic": "Synthetic Clinic", "mode": "video", "status": "completed"},
    {"id": "a2", "starts_at": "2026-12-31T04:30:00+00:00", "doctor_name": "Dr Kiran (synthetic)", "organisation": "Org", "mode": "in_person", "status": "confirmed"},
    {"id": "a3", "starts_at": "2026-04-01T04:30:00+00:00", "doctor_name": "Dr X", "status": "cancelled_by_patient"},
    {"id": "a4", "starts_at": "2026-04-02T04:30:00+00:00", "doctor_name": "Dr Y", "status": "pending_payment"},
]


def test_trends_use_clear_readings_one_unit_and_two_days():
    t = {(g["test_id"], g["unit"]): g for g in tl.trends(REPORTS)}
    assert set(t) == {("hemoglobin", "g/dL")}  # g/L has one reading; TSH one clear (sample and unreadable skipped); CRP has a comparator
    hb = t[("hemoglobin", "g/dL")]
    assert [(p["date"], p["value"]) for p in hb["points"]] == [("2026-01-02", 12.1), ("2026-03-10", 12.1), ("2026-06-01", 10.9)]
    assert hb["direction"] == "lower" and hb["latest"]["flag"] == "low" and hb["points"][0]["value_text"] == "12.1"


def test_trend_direction_is_arithmetic_only():
    mk = lambda a, b: [{"id": "1", "report_date": "2026-01-01", "values": [_v("x", a)]}, {"id": "2", "report_date": "2026-02-01", "values": [_v("x", b)]}]  # noqa: E731
    assert tl.trends(mk(1, 2))[0]["direction"] == "higher"
    assert tl.trends(mk(2, 1))[0]["direction"] == "lower"
    assert tl.trends(mk(2, 2))[0]["direction"] == "same"
    same_day = [{"id": "1", "report_date": "2026-01-01", "values": [_v("x", 1)]}, {"id": "2", "report_date": "2026-01-01", "values": [_v("x", 9)]}]
    assert tl.trends(same_day) == []
    assert tl.trends([{"id": "1", "report_date": "2026-01-01", "values": [_v("x", "abc")]}, {"id": "2", "report_date": "2026-02-01", "values": [_v("x", "nan")]}]) == []


def test_build_owner_has_every_area_events_newest_first_with_sources():
    h = tl.build(RECORDS, APPTS, "2026-12-29")
    assert h["shared"] == {"reports": True, "prescriptions": True, "medicines": True, "visits": True}
    ev = [(e["kind"], e["date"], e["id"]) for e in h["events"]]
    assert ev == [
        ("visit", "2026-12-31", "a2"),
        ("report", "2026-06-01", "r3"),
        ("medicine", "2026-05-01", "m3"),
        ("visit", "2026-03-10", "a1"),
        ("prescription", "2026-03-10", "x1"),  # signed 20:00 UTC on 9 March = 10 March in India
        ("report", "2026-03-10", "r2"),
        ("medicine", "2026-03-10", "m1"),
        ("report", "2026-01-02", "r1"),
        ("report", "2025-11-02", "r0"),
    ]
    by = {e["id"]: e for e in h["events"]}
    assert by["a2"]["upcoming"] and not by["a1"]["upcoming"]
    assert by["r3"]["source"] == "self" and by["r2"]["source"] == "device_confirmed" and by["r0"]["source"] == "sample_data"
    assert by["r3"]["outside_range"] == 1 and by["r2"]["unclear"] == 1 and by["r1"]["unclear"] == 1  # a comparator is not a clear reading
    assert by["x1"]["source"] == "doctor_signed" and by["x1"]["items"] == 2
    assert {m["id"]: m["source"] for m in h["medicines"]} == {"m1": "doctor_confirmed", "m2": "self", "m3": "photo", "m4": "imported"}
    assert h["undated_medicines"] == 2
    assert "a3" not in by and "a4" not in by


def test_events_sort_newest_first_and_same_day_visit_before_prescription_before_report():
    h = tl.build(RECORDS, APPTS, "2026-12-29")
    days = [e["date"] for e in h["events"]]
    assert days == sorted(days, reverse=True)
    same = [e["kind"] for e in h["events"] if e["date"] == "2026-03-10"]
    assert same == ["visit", "prescription", "report", "medicine"]


def test_areas_not_shared_stay_none():
    fam = {"patient_id": "p1", "relation": "family", "my_scopes": ["view_summary", "view_reports"], "reports": REPORTS, "medicines": None, "prescriptions": None}
    h = tl.build(fam, None, "2026-12-29")
    assert h["shared"] == {"reports": True, "prescriptions": False, "medicines": False, "visits": False}
    assert h["medicines"] is None and h["undated_medicines"] is None and {e["kind"] for e in h["events"]} == {"report"}
    none = tl.build({"patient_id": "p1", "relation": "family", "reports": None, "medicines": None, "prescriptions": None}, None, "2026-12-29")
    assert none["trends"] is None and none["events"] == [] and not any(none["shared"].values())


def test_empty_records_give_empty_lists_not_none():
    h = tl.build({"patient_id": "p1", "relation": "owner", "reports": [], "medicines": [], "prescriptions": []}, [], "2026-12-29")
    assert h["events"] == [] and h["trends"] == [] and h["medicines"] == [] and all(h["shared"].values())


def test_days_count_on_the_india_calendar():
    assert tl.iso_day("2026-03-09T20:00:00+00:00") == "2026-03-10"
    assert tl.iso_day("2026-03-09T20:00:00Z") == "2026-03-10"
    assert tl.iso_day("2026-03-09") == "2026-03-09"
    assert tl.iso_day(datetime(2026, 3, 9, 20, tzinfo=UTC)) == "2026-03-10"
    assert tl.iso_day("") is None and tl.iso_day(None) is None and tl.iso_day("not a date") is None
    assert tl.today_india(datetime(2026, 12, 28, 19, 0, tzinfo=UTC)) == "2026-12-29"


def test_trend_points_are_capped_to_the_latest():
    reps = [{"id": str(i), "report_date": f"2026-{1 + i // 28:02d}-{1 + i % 28:02d}", "values": [_v("x", float(i))]} for i in range(40)]
    (g,) = tl.trends(reps)
    assert len(g["points"]) == tl.MAX_POINTS and g["points"][-1]["value"] == 39.0
