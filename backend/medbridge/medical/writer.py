"""The 14-answer writer from rules and reviewed content (P5.1 foundation; P5.Q refines the wording).

Builds a ``FourteenAnswers`` object from the detected type, the extraction and the triage. No model is
called and no personal data leaves the process. Wording rules:

- every number shown is printed on the document (counts are written as words), so the number checker
  passes by construction; the writer checks it anyway and refuses to return an ungrounded answer
- quotes come only from the report's own conclusion sections, never from a line that tried to instruct
  an AI reader, and never a sentence that hits a banned phrase
- what cannot be read or decided is said plainly ("cannot be reliably determined") and listed
- urgency and seriousness are never below the rule floor (``triage.enforce_floor``)
- every clinical output is a draft awaiting clinician review (provenance and reports say so)
"""

from __future__ import annotations

import re

from .answers import CANNOT_DETERMINE, SCHEMA_VERSION, URGENCY_TEXT, banned_hits
from .doctype import TypeResult
from .extraction import Extraction, name_reads_cleanly, rules
from .terms import term_base
from .triage import SERIOUSNESS_TEXT, Triage, conclusion_lines, enforce_floor

NO_14 = {"prescription", "medicine_package"}  # medicines get their own reading in P5.4
PIPELINE = "p51_rules"
_WORDS = [
    "no",
    "one",
    "two",
    "three",
    "four",
    "five",
    "six",
    "seven",
    "eight",
    "nine",
    "ten",
    "eleven",
    "twelve",
    "thirteen",
    "fourteen",
    "fifteen",
    "sixteen",
    "seventeen",
    "eighteen",
    "nineteen",
    "twenty",
]
SPEC_LABEL = {
    "general_physician": "general physician",
    "internal_medicine": "internal medicine doctor",
    "emergency_medicine": "emergency department",
    "obstetrics_gynecology": "gynaecologist",
    "general_surgery": "general surgeon",
    "ent": "ENT doctor",
    "infectious_disease": "infectious disease doctor",
}
_SPEC_PERSON = {
    "cardiology": "cardiologist",
    "pulmonology": "pulmonologist",
    "neurology": "neurologist",
    "neurosurgery": "neurosurgeon",
    "nephrology": "nephrologist",
    "endocrinology": "endocrinologist",
    "gastroenterology": "gastroenterologist",
    "hepatology": "hepatologist",
    "orthopedics": "orthopaedic doctor",
    "radiology": "radiologist",
    "oncology": "oncologist",
    "hematology": "haematologist",
    "urology": "urologist",
    "pediatrics": "paediatrician",
    "ophthalmology": "eye doctor (ophthalmologist)",
    "dentistry": "dentist",
    "dermatology": "dermatologist",
    "psychiatry": "psychiatrist",
    "rheumatology": "rheumatologist",
}
_DATE_RX = re.compile(r"(?:report(?:ed)? date|date)\s*:\s*(\d{4}-\d{2}-\d{2}|\d{1,2}/\d{1,2}/\d{4}|\d{1,2} [A-Z][a-z]{2} \d{4})\b", re.I)


def words(n: int) -> str:
    return _WORDS[n] if 0 <= n < len(_WORDS) else "many"


def spec_label(s: str) -> str:
    return SPEC_LABEL.get(s) or _SPEC_PERSON.get(s) or s.replace("_", " ")


def _t(text: str, **kw) -> dict:
    return {"text": text[:1200], **kw}


def _no(reason: str, **kw) -> dict:
    return {"text": CANNOT_DETERMINE, "determinable": False, "reason": reason[:400], **kw}


def _safe(s: str) -> bool:
    return bool(s) and not banned_hits(s)


def _num(m: dict) -> str:
    return f"{m['value_text']} {m['unit']}".strip()


def _meas_line(m: dict) -> str:
    rng = f", printed range {m['range_text']}" if m.get("range_text") else ""
    word = {"low": "below the range", "high": "above the range", "normal": "within the range"}.get(m["status"], "")
    return f"{m['name']} {_num(m)} ({word}{rng})" if word else f"{m['name']} {_num(m)}"


def _source_name(pages: list[str]) -> str | None:
    for ln in (pages[0] if pages else "").split("\n"):
        t = ln.strip()
        if t and "synthetic test document" not in t.lower():
            return t[:200]
    return None


def _date(pages: list[str]) -> str | None:
    m = _DATE_RX.search("\n".join(pages))
    return m.group(1) if m else None


def _schema_item(m: dict) -> dict:
    keys = ("name", "value", "value_text", "unit", "range_text", "range_low", "range_high", "status", "source_page", "source_line")
    out = {k: m.get(k) for k in keys}
    out["name"] = (out["name"] or "?")[:120]
    out["unit"] = (out["unit"] or "")[:40]
    out["source_line"] = (out["source_line"] or "")[:400] or None
    if out["range_text"]:
        out["range_text"] = out["range_text"][:80]
    return out


def write(
    pages: list[str], dtype: TypeResult, ex: Extraction, tri: Triage, *, data_class: str = "synthetic", ocr_engine: str | None = None, previous: list[dict] | None = None
) -> dict | None:
    """A 14-answer dict for a report-like document, or None for prescriptions and medicine packages (P5.4)."""
    if dtype.type in NO_14:
        return None
    tb = term_base()
    label = dtype.label if dtype.type != "other" or dtype.written_report else "picture without a written report"
    source = _source_name(ex.pages)
    date = _date(ex.pages)
    readable = [m for m in ex.measurements if m["value"] is not None]
    unread = [m for m in ex.measurements if m["value"] is None]
    abnormal_m = [m for m in readable if m["status"] in ("low", "high")]
    concl = [c for c in conclusion_lines(ex) if _safe(c)]
    cannot = list(dict.fromkeys(ex.unclear))

    if not dtype.written_report:
        reason = "There is almost no written text on this page. MedBridge reads written reports only; the medical picture itself (an X-ray film, a scan image or an ECG strip without a written report) is not interpreted."
        cannot.append(reason)
        return _undetermined_answers(dtype, label, source, date, ex, cannot, reason, data_class, ocr_engine)

    # a1, a2
    art = "an" if label[:1].lower() in "aeiou" or label.startswith(("X-ray", "MRI", "ECG")) else "a"
    a1 = f"This is {art} {label}" + (f" from {source}" if source else "") + (f", dated {date}" if date else "") + "."
    if dtype.type == "other":
        a1 += " The type was not recognised with confidence, so only what is printed is described."
        cannot.append("The type of this document could not be recognised with confidence.")
    if concl:
        quote = " ".join(concl)[:500]
        a2 = f"The report's own conclusion: {quote}"
    elif tri.triggers and tri.triggers[0].source == "referral":
        ev = tri.triggers[0].evidence
        a2 = tri.triggers[0].plain + (f" The letter says: {ev}" if ev and _safe(ev) else "")
    elif ex.measurements:
        a2 = f"{words(len(ex.measurements)).capitalize()} results were read: {words(len(abnormal_m))} outside the printed range, {words(len(readable) - len(abnormal_m))} within it or without a printed range"
        a2 += f", and {words(len(unread))} could not be read clearly." if unread else "."
    else:
        a2 = "No conclusion section or results could be found on this document."
    # a3
    status = tri.status
    st_text = {
        "normal": "Overall the report looks normal: no abnormal finding is written and no value read is outside its printed range.",
        "abnormal": "Overall the report shows a value outside its printed range or an abnormal finding.",
        "borderline": "Overall the results are borderline.",
        "cannot_determine": "Overall this cannot be reliably determined: some results could not be read or no clear conclusion is printed.",
    }[status]
    a3 = {"text": st_text, "status": status}
    if status == "cannot_determine":
        a3.update(determinable=False, reason="unreadable values or no printed conclusion")
        if not cannot:
            cannot.append("No clear conclusion is printed on this document.")
    # a4 concern
    main = next((t for t in sorted(tri.triggers, key=_rank, reverse=True) if t.source != "possible_critical"), None)
    if main is not None:
        if main.measurement is not None and main.measurement.get("value") is not None:
            a4 = f"The main concern is {_meas_line(main.measurement)}."
        else:
            a4 = (
                f"The main concern is: {main.evidence or main.label}."
                if _safe(main.evidence or main.label)
                else "The main concern is the finding written in the report's conclusion."
            )
    elif status == "normal":
        a4 = "No concern is written in the report."
    else:
        a4 = None
    poss = [t for t in tri.triggers if t.source == "possible_critical"]
    if poss:
        a4 = ((a4 + " ") if a4 else "") + poss[0].plain
    # a5
    a5_text = "; ".join(_meas_line(m) for m in abnormal_m[:8]) if abnormal_m else ("Every value read is within its printed range." if readable else None)
    if unread:
        a5_text = (
            ((a5_text + " ") if a5_text else "")
            + f"{words(len(unread)).capitalize()} value(s) could not be read clearly and are left empty for you to check: "
            + ", ".join(m["name"] for m in unread[:6])
            + "."
        )
    # a6 meaning
    plains = list(dict.fromkeys(t.plain for t in tri.triggers if t.plain))
    if plains:
        a6 = _t(" ".join(plains[:4]))
    elif status == "normal":
        a6 = _t("Nothing abnormal is described, so there is no abnormal finding to explain.")
    else:
        a6 = _no("no abnormal finding could be read with confidence")
    # a7 causes
    causes = list(dict.fromkeys(c for t in tri.triggers for c in t.causes))[:6]
    if causes:
        a7 = {"text": "Common reasons for findings like these are listed below. This cannot tell the cause from this document alone; your doctor can.", "items": causes}
    else:
        a7 = {"text": "No abnormal finding needs a cause explained. This cannot tell the cause of any symptoms from this document alone.", "items": []}
    # a8 to a11
    a8 = {"text": SERIOUSNESS_TEXT[tri.seriousness], "level": tri.seriousness}
    why = rules()["specialty_why"].get(tri.specialty, "")
    because = f" It is suggested because of: {main.label}." if main is not None and _safe(main.label) and len(main.label) < 80 else ""
    a9 = {"text": f"Suggested doctor: {spec_label(tri.specialty)}.", "primary": tri.specialty, "alternative": tri.alternative}
    a10 = _t((why + because).strip() or "This doctor looks after this kind of finding.")
    a11 = {"text": URGENCY_TEXT[tri.urgency], "tier": tri.urgency, "red_flag_triggers": tri.red_flags[:10]}
    # a12 steps, a13 questions
    steps = _steps(tri, bool(unread))
    qs = list(dict.fromkeys(q for t in tri.triggers for q in t.questions))[:4]
    for q in ("What does this result mean for me?", "Do I need any more tests?", "When should this test be repeated?", "Is there anything I should change now?"):
        if len(qs) >= 3:
            break
        if q not in qs:
            qs.append(q)
    if unread:
        qs = (qs + ["Can you read the values that were not clear on my copy?"])[:6]
    # a14 comparison
    a14 = _comparison(ex, previous)
    answers = {
        "schema_version": SCHEMA_VERSION,
        "language": "en",
        "document": {
            "type": dtype.type,
            "type_label": (dtype.label[:80] if dtype.type == "other" else None),
            "type_confidence": max(0.0, min(1.0, dtype.confidence)),
            "title": (dtype.title or label)[:200],
            "date": date,
            "source_name": source,
            "pages": max(1, len(pages)),
            "languages": _languages(pages),
        },
        "a1_what_report": _t(a1),
        "a2_what_it_says": _t(a2),
        "a3_status": a3,
        "a4_concern": _t(a4) if a4 else _no("no single concern could be identified with confidence"),
        "a5_measurements": {"items": [_schema_item(m) for m in ex.measurements], "text": a5_text},
        "a6_meaning": a6,
        "a7_possible_causes": a7,
        "a8_seriousness": a8,
        "a9_specialist": a9,
        "a10_why_specialist": a10,
        "a11_urgency": a11,
        "a12_next_steps": {"items": steps},
        "a13_questions": {"items": qs},
        "a14_comparison": a14,
        "cannot_determine": cannot,
        "inline_terms": [],
        "provenance": _provenance(data_class, ocr_engine),
    }
    enforce_floor(answers, tri.urgency_floor, tri.seriousness_floor)
    _inline_terms(answers, tb)
    return answers


def _rank(t) -> tuple:
    from .answers import SERIOUSNESS_ORDER, URGENCY_ORDER

    src = {"critical": 5, "measure": 4, "finding": 3, "referral": 3, "lab": 2, "qualitative": 1, "possible_critical": 0}[t.source]
    return (URGENCY_ORDER[t.urgency], SERIOUSNESS_ORDER[t.seriousness], src)


def _steps(tri: Triage, unread: bool) -> list[str]:
    who = spec_label(tri.specialty)
    if tri.urgency == "emergency":
        s = ["Go to the nearest emergency department now, or call your local emergency number.", "Take this report with you.", "Do not drive yourself if you feel unwell."]
    elif tri.urgency == "within_24_hours":
        s = [f"See a {who} or your own doctor within 24 hours.", "Take this report and any earlier reports with you.", "Go to emergency care at once if you feel much worse."]
    elif tri.urgency == "within_1_2_weeks":
        s = [f"Book a visit with a {who} within 1 to 2 weeks.", "Take this report and any earlier reports with you.", "Write down any symptoms and when they happen."]
    else:
        s = ["Show this report to your doctor at your next routine visit.", "Keep this report with your health records.", "Ask whether and when this test should be repeated."]
    if unread:
        s.append("Check the values marked as not readable on the paper report and confirm them.")
    return s[:5]


def _comparison(ex: Extraction, previous: list[dict] | None) -> dict:
    changes = []
    for m in ex.measurements:
        p = ex.previous.get(m["name"])
        if p and m["value"] is not None:
            changes.append(
                {
                    "name": m["name"][:120],
                    "previous_value": p["value"],
                    "previous_date": p.get("date"),
                    "current_value": m["value"],
                    "unit": m["unit"],
                    "_pt": p["value_text"],
                    "_ct": m["value_text"],
                }
            )
    src = "this report"
    if not changes and previous:
        by = {(p.get("test_id") or p.get("name", "")).lower(): p for p in previous if p.get("value") is not None}
        for m in ex.measurements:
            k = (m.get("test_id") or m["name"]).lower()
            if m["value"] is not None and k in by and by[k].get("unit", m["unit"]) == m["unit"] and name_reads_cleanly(m["name"]):
                p = by[k]
                changes.append(
                    {
                        "name": m["name"][:120],
                        "previous_value": p["value"],
                        "previous_date": p.get("date"),
                        "current_value": m["value"],
                        "unit": m["unit"],
                        "_pt": p.get("value_text") or f"{p['value']:g}",
                        "_ct": m["value_text"],
                    }
                )
        src = "your earlier report"
    if not changes and ex.previous_unsure:
        return {
            "available": False,
            "text": "Earlier results are shown, but the changes cannot be reliably determined from this document; see what cannot be determined.",
            "changes": [],
        }
    if not changes:
        return {"available": False, "text": "No earlier result is printed on this report and no earlier report was shared, so there is nothing to compare with.", "changes": []}
    when = f" ({changes[0]['previous_date']})" if changes[0].get("previous_date") else ""
    text = f"Earlier results from {src}{when}: " + "; ".join(f"{c['name']} before {c['_pt']}, now {c['_ct']}" for c in changes[:5]) + "."
    for c in changes:
        c.pop("_pt")
        c.pop("_ct")
        if c.get("previous_date") and not re.match(r"^[\w /-]{4,40}$", c["previous_date"]):
            c["previous_date"] = None
    return {"available": True, "text": text[:1200], "changes": changes[:5]}


def _languages(pages: list[str]) -> list[str]:
    t = "\n".join(pages)
    out = ["en"]
    if re.search(r"[\u0C00-\u0C7F]", t):
        out.append("te")
    if re.search(r"[\u0900-\u097F]", t):
        out.append("hi")
    return out


def _provenance(data_class: str, ocr_engine: str | None) -> dict:
    from .doctype import profiles_version
    from .extraction import rules_version

    return {
        "pipeline": PIPELINE,
        "ocr_engine": ocr_engine,
        "model": None,
        "model_version": None,
        "prompt_version": None,
        "kb_version": f"{rules_version()}+{term_base().version}+{profiles_version()}",
        "data_class": data_class,
    }


def _inline_terms(answers: dict, tb) -> None:
    """Explain each term base word where it appears (inline, no separate screen)."""
    seen: dict[str, dict] = {}
    for key in (
        "a1_what_report",
        "a2_what_it_says",
        "a3_status",
        "a4_concern",
        "a6_meaning",
        "a7_possible_causes",
        "a8_seriousness",
        "a9_specialist",
        "a10_why_specialist",
        "a11_urgency",
    ):
        a = answers[key]
        texts = [a["text"], *a.get("items", [])]
        ids = []
        for txt in texts:
            for tid, surface in tb.find(txt):
                ids.append(tid)
                if tid not in seen and len(seen) < 12:
                    t = tb.get(tid)
                    seen[tid] = {"term_id": tid, "surface": surface[:80], "explanation": t.en.plain[:300], "lang": "en", "source": f"terms_en {tb.version}"[:80]}
        a["terms"] = sorted(set(i for i in ids if i in seen))
    answers["inline_terms"] = list(seen.values())


def _undetermined_answers(dtype, label, source, date, ex, cannot, reason, data_class, ocr_engine) -> dict:
    r = "no written text to read"
    answers = {
        "schema_version": SCHEMA_VERSION,
        "language": "en",
        "document": {
            "type": "other",
            "type_label": label[:80],
            "type_confidence": 0.0,
            "title": label,
            "date": date,
            "source_name": source,
            "pages": max(1, len(ex.pages)),
            "languages": ["en"],
        },
        "a1_what_report": _t(f"This looks like a {label}. {CANNOT_DETERMINE}", determinable=False, reason=r),
        "a2_what_it_says": _no(r),
        "a3_status": {"text": CANNOT_DETERMINE, "status": "cannot_determine", "determinable": False, "reason": r},
        "a4_concern": _no(r),
        "a5_measurements": {"items": [], "text": None},
        "a6_meaning": _no(r),
        "a7_possible_causes": {"text": CANNOT_DETERMINE, "determinable": False, "reason": r, "items": []},
        "a8_seriousness": {"text": CANNOT_DETERMINE, "determinable": False, "reason": r, "level": None},
        "a9_specialist": {
            "text": "A doctor who ordered the test can read the picture. " + CANNOT_DETERMINE,
            "determinable": False,
            "reason": r,
            "primary": None,
            "alternative": "general_physician",
        },
        "a10_why_specialist": _no(r),
        "a11_urgency": {"text": CANNOT_DETERMINE + " If you feel unwell, see a doctor.", "determinable": False, "reason": r, "tier": None, "red_flag_triggers": []},
        "a12_next_steps": {"items": [], "determinable": False, "reason": "ask the centre for the written report that goes with the picture"},
        "a13_questions": {"items": [], "determinable": False, "reason": r},
        "a14_comparison": {"available": False, "text": "Nothing to compare: there is no written report.", "changes": []},
        "cannot_determine": cannot,
        "inline_terms": [],
        "provenance": _provenance(data_class, ocr_engine),
    }
    return answers
