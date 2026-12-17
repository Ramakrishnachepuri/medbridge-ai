"""Calendar files (SAAS_CALENDAR_ADAPTER): an RFC 5545 .ics event the person adds to any calendar app.

* ``ics`` (functional, default): builds the file on the server. No calendar account, no network.
* ``mock`` (demo/test only): the same shape with "[MOCK]" in the title.

Privacy: the caller passes only a neutral title ("MedBridge appointment"), the time, the place type
and a link-free note; never a reason for the visit, a speciality or a diagnosis, because calendar
files are often synced to third-party calendar services.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from ..adapters import AdapterRefused

PRODID = "-//MedBridge//MedBridge SaaS//EN"  # M10 BRAND-01: MedBridge alone


def _esc(v: str) -> str:
    return v.replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,").replace("\r\n", "\\n").replace("\n", "\\n").replace("\r", "")


def _fold(line: str) -> str:
    """RFC 5545 3.1: lines longer than 75 octets are folded (CRLF + one space), never inside a UTF-8 character."""
    out, cur = [], b""
    for ch in line:
        b = ch.encode("utf-8")
        if len(cur) + len(b) > (75 if not out else 74):
            out.append(cur.decode("utf-8"))
            cur = b""
        cur += b
    out.append(cur.decode("utf-8"))
    return "\r\n ".join(out)


def _ts(d: datetime) -> str:
    return d.astimezone(UTC).strftime("%Y%m%dT%H%M%SZ")


@dataclass(frozen=True)
class CalendarEvent:
    uid: str
    start: datetime
    end: datetime
    summary: str
    location: str = ""
    description: str = ""


@dataclass
class IcsCalendar:
    name: str = "ics"
    prefix: str = ""

    def event_ics(self, ev: CalendarEvent, stamp: datetime | None = None) -> bytes:
        if ev.start.tzinfo is None or ev.end.tzinfo is None:
            raise AdapterRefused("naive_datetime")
        if ev.end <= ev.start or ev.end - ev.start > timedelta(hours=12):
            raise AdapterRefused("invalid_time_range")
        if not ev.uid or len(ev.uid) > 200 or any(c in ev.uid for c in "\r\n;,"):
            raise AdapterRefused("invalid_uid")
        if not ev.summary or len(ev.summary) > 120 or len(ev.location) > 200 or len(ev.description) > 500:
            raise AdapterRefused("invalid_text")
        lines = [
            "BEGIN:VCALENDAR",
            "VERSION:2.0",
            f"PRODID:{PRODID}",
            "CALSCALE:GREGORIAN",
            "METHOD:PUBLISH",
            "BEGIN:VEVENT",
            f"UID:{ev.uid}",
            f"DTSTAMP:{_ts(stamp or datetime.now(UTC))}",
            f"DTSTART:{_ts(ev.start)}",
            f"DTEND:{_ts(ev.end)}",
            f"SUMMARY:{_esc(self.prefix + ev.summary)}",
        ]
        if ev.location:
            lines.append(f"LOCATION:{_esc(ev.location)}")
        if ev.description:
            lines.append(f"DESCRIPTION:{_esc(ev.description)}")
        lines += ["BEGIN:VALARM", "ACTION:DISPLAY", "DESCRIPTION:Reminder", "TRIGGER:-PT1H", "END:VALARM", "END:VEVENT", "END:VCALENDAR"]
        return ("\r\n".join(_fold(x) for x in lines) + "\r\n").encode("utf-8")


def make(name: str, env: str):
    return IcsCalendar() if name == "ics" else IcsCalendar(name="mock", prefix="[MOCK] ")
