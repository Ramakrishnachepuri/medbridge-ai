"""Earlier results for answer 14, from authorized history only (P5.Q; requirement 4.6).

The analysis never reads the database itself. The caller reads the person's records through an interface that
already enforces consent and scope (``mb.pt_records`` via ``medbridge.saas.analysis_history``, which checks the
reader's relation and ``reports`` scope and writes the audit row) and passes the result here. This module only
reshapes it into the ``previous`` list the pipeline takes:

- values the person confirmed are used; unreadable values, values without a number, values with a comparator
  ("<0.5") and sample data are skipped, so nothing is compared that was not a clear reading
- only reports dated before the current one are used, the most recent value per test
- every entry keeps its date and source label, and the pipeline grounds every history number it shows against
  these entries (``Composition.history_texts``), never against invented text
"""

from __future__ import annotations

from datetime import date


def _iso(d) -> str | None:
    if d is None:
        return None
    if isinstance(d, date):
        return d.isoformat()
    s = str(d)[:10]
    try:
        return date.fromisoformat(s).isoformat()
    except ValueError:
        return None


def previous_from_records(records: dict | None, *, before: str | None = None, exclude_report_id: str | None = None) -> list[dict]:
    """``previous`` entries from a ``pt_records`` result (reports newest first), most recent value per test."""
    reports = (records or {}).get("reports") or []
    cut = _iso(before)
    rows = sorted(reports, key=lambda r: _iso(r.get("report_date")) or "", reverse=True)
    seen: set[str] = set()
    out: list[dict] = []
    for rep in rows:
        rd = _iso(rep.get("report_date"))
        if rd is None or (cut is not None and rd >= cut) or rep.get("id") == exclude_report_id or rep.get("label") == "sample_data":
            continue
        for v in rep.get("values") or []:
            if v.get("unreadable") or v.get("value") is None or v.get("comparator"):
                continue
            key = (v.get("test_id") or v.get("name") or "").strip().lower()
            if not key or key in seen:
                continue
            seen.add(key)
            val = float(v["value"])
            out.append(
                {
                    "test_id": v.get("test_id"),
                    "name": v.get("name") or v.get("test_id"),
                    "value": val,
                    "value_text": (v.get("value_text") or f"{val:g}").strip(),
                    "unit": v.get("unit") or "",
                    "date": rd,
                    "source": f"records:{rep.get('label') or rep.get('source') or 'report'}",
                }
            )
    return out
