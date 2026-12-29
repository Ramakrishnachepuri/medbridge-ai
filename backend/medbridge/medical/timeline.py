"""P5.5 connected medical history: one timeline and value trends from what the reader may already see.

Pure functions, no database, no network, no model. The caller reads the person's records and visits through
the interfaces that already enforce relation, consent and family scope and write the audit rows
(``mb.pt_records`` and ``mb.pt_appointments``, ``medbridge.saas.patient``) and passes the results here. This
module only reshapes them:

- an area the reader may not see stays ``None`` (not shared), never an empty list, so the page can say so
- every event keeps its day (ISO ``YYYY-MM-DD``; a time with a zone counts on the India calendar, where the
  service runs) and where it came from: a report's label (typed by the person, read on the device and
  confirmed, sample data), a medicine's source (``doctor_confirmed`` from a signed prescription, ``self``
  added by the person or family, ``photo`` read from a photo and confirmed, ``imported``), a prescription's
  signing doctor, a visit's doctor
- trends use only clear readings: no unreadable value, no value without a number, no value with a comparator
  ("<0.5"), no sample data; one test in one unit (units are never converted; a second unit is a second
  trend); readings on at least two different days. The direction is plain arithmetic between the last two
  readings (higher, lower, same); nothing here says whether a change is good or bad
- cancelled, refunded and unpaid bookings are not visits; a visit after ``today`` is ``upcoming``

Synthetic data only in tests. Not clinical validation.
"""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta, timezone

IST = timezone(timedelta(hours=5, minutes=30), "IST")  # India has one zone and no daylight saving
MED_SOURCE = {"prescription": "doctor_confirmed", "self": "self", "photo": "photo", "imported": "imported"}
REPORT_SOURCE = {"patient_entered": "self", "device_ocr_confirmed": "device_confirmed", "sample_data": "sample_data"}
NOT_VISITS = ("cancelled_by_patient", "cancelled_by_clinic", "refunded", "pending_payment")
MAX_POINTS = 24  # per trend, the most recent readings
KIND_ORDER = {"visit": 0, "prescription": 1, "report": 2, "medicine": 3}


def iso_day(v) -> str | None:
    """The calendar day of a date or an ISO date (as written), or of a time (with a zone: its India day)."""
    if v is None or v == "":
        return None
    if isinstance(v, datetime):
        return (v.astimezone(IST) if v.tzinfo else v).date().isoformat()
    if isinstance(v, date):
        return v.isoformat()
    s = str(v).strip()
    if len(s) > 10:
        try:
            return iso_day(datetime.fromisoformat(s.replace("Z", "+00:00")))
        except ValueError:
            pass
    try:
        return date.fromisoformat(s[:10]).isoformat()
    except ValueError:
        return None


def today_india(now: datetime | None = None) -> str:
    return (now or datetime.now(UTC)).astimezone(IST).date().isoformat()


def _clear(v: dict) -> bool:
    return not v.get("unreadable") and v.get("value") is not None and not v.get("comparator")


def _num(x) -> float | None:
    try:
        f = float(x)
    except (TypeError, ValueError):
        return None
    return f if f == f and f not in (float("inf"), float("-inf")) else None


def _key(v: dict) -> str:
    return (v.get("test_id") or v.get("name") or "").strip().lower()


def _unit(u) -> str:
    return " ".join(str(u or "").split()).lower()


def trends(reports: list[dict] | None) -> list[dict] | None:
    """Trends of clearly read values per test and unit, with readings on at least two days (oldest first)."""
    if reports is None:
        return None
    groups: dict[tuple[str, str], dict] = {}
    for rep in reports:
        day = iso_day(rep.get("report_date"))
        if day is None or rep.get("label") == "sample_data":
            continue
        for v in rep.get("values") or []:
            val = _num(v.get("value"))
            if not _clear(v) or val is None or not _key(v):
                continue
            g = groups.setdefault(
                (_key(v), _unit(v.get("unit"))),
                {"test_id": v.get("test_id") or None, "name": v.get("name") or v.get("test_id"), "unit": v.get("unit") or "", "points": []},
            )
            g["points"].append(
                {
                    "date": day,
                    "value": val,
                    "value_text": (v.get("value_text") or f"{val:g}").strip(),
                    "flag": v.get("flag") if v.get("flag") in ("low", "normal", "high") else "unknown",
                    "report_id": rep.get("id"),
                    "corrected": bool(v.get("corrected")),
                }
            )
    out = []
    for g in groups.values():
        pts = sorted(g["points"], key=lambda p: (p["date"], str(p["report_id"] or "")))
        if len({p["date"] for p in pts}) < 2:
            continue
        pts = pts[-MAX_POINTS:]
        a, b = pts[-2]["value"], pts[-1]["value"]
        g["points"] = pts
        g["direction"] = "higher" if b > a else "lower" if b < a else "same"
        g["latest"] = pts[-1]
        out.append(g)
    out.sort(key=lambda g: (-len(g["points"]), str(g["name"]).lower()))
    return out


def medicines(rows: list[dict] | None) -> list[dict] | None:
    """The medicine list with where each entry came from (an unknown source counts as added by a person)."""
    if rows is None:
        return None
    return [
        {
            "id": m.get("id"),
            "name": m.get("name_as_written") or m.get("name") or "",
            "schedule": m.get("schedule_text") or "",
            "source": MED_SOURCE.get(m.get("source") or "", "self"),
            "start_on": iso_day(m.get("start_on")),
            "end_on": iso_day(m.get("end_on")),
        }
        for m in rows
    ]


def visits(rows: list[dict] | None, today: str) -> list[dict] | None:
    if rows is None:
        return None
    out = []
    for a in rows:
        day = iso_day(a.get("starts_at"))
        if day is None or a.get("status") in NOT_VISITS:
            continue
        out.append(
            {
                "id": a.get("id"),
                "date": day,
                "starts_at": a.get("starts_at"),
                "doctor_name": a.get("doctor_name") or "",
                "clinic": a.get("clinic") or a.get("organisation") or "",
                "mode": a.get("mode") or "",
                "status": a.get("status") or "",
                "upcoming": day > today,
            }
        )
    return out


def build(records: dict, appointments: list[dict] | None, today: str) -> dict:
    """The connected history: events newest first, trends, medicines with their source, what is shared.

    ``records`` is a ``pt_records`` result; ``appointments`` a ``pt_appointments`` result or ``None`` when the
    reader may not see visits; ``today`` the ISO day the caller counts from (upcoming visits)."""
    reps = records.get("reports")
    rx = records.get("prescriptions")
    meds = medicines(records.get("medicines"))
    vis = visits(appointments, today)
    events: list[dict] = []
    for r in reps or []:
        day = iso_day(r.get("report_date"))
        if day is None:
            continue
        vals = r.get("values") or []
        events.append(
            {
                "kind": "report",
                "id": r.get("id"),
                "date": day,
                "title": r.get("lab_name") or "",
                "source": REPORT_SOURCE.get(r.get("label") or "", "self"),
                "values": len(vals),
                "outside_range": sum(1 for v in vals if _clear(v) and v.get("flag") in ("low", "high")),
                "unclear": sum(1 for v in vals if not _clear(v)),
            }
        )
    for p in rx or []:
        day = iso_day(p.get("signed_at"))
        if day is not None:
            events.append(
                {"kind": "prescription", "id": p.get("id"), "date": day, "title": p.get("doctor_name") or "", "source": "doctor_signed", "items": int(p.get("items") or 0)}
            )
    for m in meds or []:
        if m["start_on"]:
            events.append({"kind": "medicine", "id": m["id"], "date": m["start_on"], "title": m["name"], "source": m["source"]})
    for v in vis or []:
        events.append(
            {"kind": "visit", "id": v["id"], "date": v["date"], "title": v["doctor_name"], "source": "visit", "mode": v["mode"], "status": v["status"], "upcoming": v["upcoming"]}
        )
    events.sort(key=lambda e: (e["date"], -KIND_ORDER[e["kind"]], str(e["id"] or "")), reverse=True)
    return {
        "patient_id": records.get("patient_id"),
        "relation": records.get("relation"),
        "shared": {"reports": reps is not None, "prescriptions": rx is not None, "medicines": meds is not None, "visits": vis is not None},
        "events": events,
        "trends": trends(reps),
        "medicines": meds,
        "undated_medicines": None if meds is None else sum(1 for m in meds if not m["start_on"]),
    }
