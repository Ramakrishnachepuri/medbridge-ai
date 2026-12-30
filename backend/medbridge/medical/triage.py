"""Findings, specialist, urgency and seriousness from rules (P5.1; owner section 3 answers 3, 4, 8 to 11).

Everything here is a rule over what the document itself says: written findings (with negation, so "No
intracranial haemorrhage" is not a bleed), values outside the printed range, critical values, words such
as Trace or ++ in urine, and a referral letter's department. Rules are in ``data/medical/report_rules.json``
and await clinician review.

Rule floor: a red-flag rule (critical value, ST elevation, bleeding and so on) sets the lowest urgency
and seriousness the answer may carry. ``enforce_floor`` raises any answer (rules or a future model) to
the floor; nothing may lower it. A value that could not be read clearly but would be critical if it were
read as printed raises urgency to "within 24 hours" with a request to check it (the safe direction).

No model and no personal data leave this module.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

from ..reports.catalog import norm_unit
from .answers import SERIOUSNESS_ORDER, URGENCY_ORDER
from .doctype import ocr_letters
from .extraction import CONCLUSION_SECTIONS, FINDING_SECTIONS, Extraction, rules

_NEG = re.compile(r"\b(?:no|not|without|negative for|absence of|free of|rules? out|ruled out|nil|non)\b[^.;]*$", re.I)
_CLAUSE_BREAK = re.compile(r"[.;:]|\bbut\b|\bhowever\b", re.I)
SPECIALIST_TYPES = {"eye": "ophthalmology", "ecg": "cardiology", "echo": "cardiology", "holter": "cardiology", "tmt": "cardiology", "pft": "pulmonology", "dental": "dentistry"}


@dataclass
class Trigger:
    source: str  # finding | lab | critical | measure | qualitative | referral | possible_critical
    id: str
    label: str
    specialty: str
    urgency: str
    seriousness: str
    alternative: str | None = None
    red_flag: str | None = None
    plain: str = ""
    causes: list[str] = field(default_factory=list)
    questions: list[str] = field(default_factory=list)
    term: str | None = None
    measurement: dict | None = None
    evidence: str = ""


@dataclass
class Triage:
    status: str
    specialty: str
    alternative: str | None
    urgency: str
    seriousness: str
    urgency_floor: str | None
    seriousness_floor: str | None
    triggers: list[Trigger]
    red_flags: list[str]
    normal_evidence: list[str]


def _max(order: dict[str, int], a: str | None, b: str | None) -> str | None:
    if a is None:
        return b
    if b is None:
        return a
    return a if order[a] >= order[b] else b


def finding_text(ex: Extraction, doc_type: str) -> list[str]:
    """Sentences that carry the report's own findings and conclusions."""
    lines: list[str] = []
    for s in FINDING_SECTIONS:
        lines += ex.sections.get(s, [])
    if doc_type in ("referral_letter",) or not lines:
        body = []
        started = False
        for ln in "\n".join(ex.pages).split("\n"):
            t = ln.strip()
            if re.match(r"^(dear|to:|kindly|history|complaints)", t, re.I):
                started = True
            if re.match(r"^(reported by|end of report|signature)", t, re.I):
                started = False
            if started and t:
                body.append(t)
        lines += body
    if not lines:
        # no heading could be read (a photo can lose it): use the document's own written sentences
        for ln in "\n".join(ex.pages).split("\n"):
            t = ln.strip()
            if t.endswith(".") and len(t.split()) >= 3 and not re.match(r"^(reported by|end of report|signature|patient|report date|referred by)", t, re.I) and ":" not in t[:30]:
                lines.append(t)
    return lines


def conclusion_lines(ex: Extraction) -> list[str]:
    out: list[str] = []
    for s in CONCLUSION_SECTIONS:
        out += ex.sections.get(s, [])
    return out


def _positive(sentence: str, rx: re.Pattern) -> str | None:
    for m in rx.finditer(sentence):
        prefix = _CLAUSE_BREAK.split(sentence[: m.start()])[-1]
        if not _NEG.search(prefix):
            return m.group(0)
    return None


_LITERAL = re.compile(r"^(?:\\b)?[a-z][a-z ]+[a-z](?:\\b)?$")


def _fuzzy_positive(sentence: str, pattern: str) -> str | None:
    """OCR tolerance for plain phrases ("mitral regurgitation" read as "mitrol regurgitaton"): same number of
    words, each pair similar. Only for literal phrases of two or more words or one long word."""
    import difflib

    phrase = pattern.replace("\\b", "")
    if not _LITERAL.match(pattern) or (" " not in phrase and len(phrase) < 8):
        return None
    pw = phrase.split()
    toks = list(re.finditer(r"[^\W\d_]+|\d+", ocr_letters(sentence)))
    for i in range(0, max(0, len(toks) - len(pw) + 1)):
        win = toks[i : i + len(pw)]
        if all(difflib.SequenceMatcher(None, a, b.group(0).lower()).ratio() >= (0.8 if len(a) >= 5 else 1.0) for a, b in zip(pw, win)):
            start = win[0].start()
            prefix = _CLAUSE_BREAK.split(sentence[:start])[-1]
            if not _NEG.search(prefix):
                return sentence[start : win[-1].end()]
    return None


def _findings(lines: list[str], doc_type: str) -> list[Trigger]:
    out: list[Trigger] = []
    text = " ".join(lines)
    sentences = [s.strip() for s in re.split(r"(?<=[.;])\s+", text) if s.strip()]
    for f in rules()["findings"]:
        if doc_type not in f["types"] and "*" not in f["types"]:
            continue
        for p in f["patterns"]:
            rx = re.compile(p, re.I)
            hit = next((h for s in sentences if (h := _positive(s, rx))), None) or next((h for s in sentences if (h := _fuzzy_positive(s, p))), None)
            if hit:
                out.append(
                    Trigger(
                        "finding",
                        f["id"],
                        hit,
                        f["specialty"],
                        f["urgency"],
                        f["seriousness"],
                        f.get("alternative"),
                        f.get("red_flag"),
                        f["plain"],
                        list(f.get("causes", [])),
                        list(f.get("questions", [])),
                        f.get("term"),
                        evidence=hit,
                    )
                )
                break
    return out


def _unit_factor(units: dict, unit: str) -> float | None:
    nu = norm_unit(unit or "")
    for k, f in units.items():
        if norm_unit(k) == nu:
            return f
    return None


def _cmp(op: str, v: float, t: float) -> bool:
    return {"<": v < t, "<=": v <= t, ">": v > t, ">=": v >= t}[op]


def _labs(ex: Extraction) -> list[Trigger]:
    out: list[Trigger] = []
    later: list[Trigger] = []
    lab_rules = rules()["lab"]
    for m in ex.measurements:
        tid = m.get("test_id")
        v = m["value"] if m["value"] is not None else m.get("_candidate")
        if tid is None or v is None:
            continue
        for c in rules()["critical"]:
            if c["test"] != tid:
                continue
            f = _unit_factor(c["units"], m["unit"])
            if f is None or not _cmp(c["op"], v * f, c["value"]):
                continue
            if m["value"] is not None:
                out.append(Trigger("critical", c["red_flag"], m["name"], c["specialty"], c["urgency"], c["seriousness"], "general_physician", c["red_flag"], measurement=m))
            else:
                out.append(
                    Trigger(
                        "possible_critical",
                        f"possible_{c['red_flag']}",
                        m["name"],
                        "general_physician",
                        "within_24_hours",
                        "high",
                        None,
                        None,
                        f"{m['name']} could not be read clearly and may be at a dangerous level. Check it on the paper report today.",
                        measurement=m,
                    )
                )
        if m["value"] is None:
            # round 5: a value held back as possibly misread (asked about) whose printed number is outside the
            # printed range keeps the urgency that number would have given, so asking never lowers urgency
            # (held-out 7: reading more rows of a page with one printed flag made unflagged highs "asked")
            pt = _possible_lab(m, tid, lab_rules)
            if pt is not None:
                later.append(pt)
            continue
        if m["status"] not in ("low", "high"):
            continue
        r = next((r for r in lab_rules if r["test"] == tid and r["dir"] == m["status"]), None)
        if r:
            out.append(
                Trigger(
                    "lab",
                    f"{tid}_{m['status']}",
                    m["name"],
                    r["specialty"],
                    r["urgency"],
                    r["seriousness"],
                    "general_physician",
                    None,
                    r["plain"],
                    list(r.get("causes", [])),
                    [],
                    r.get("term"),
                    measurement=m,
                )
            )
    for m in ex.measurements:
        # a value held back as possibly misread (acc: kv outside what is possible) still counts here, so asking
        # about it never lowers urgency below what the printed number would have given
        mv = m["value"] if m["value"] is not None else m.get("_candidate")
        if mv is None:
            continue
        for mr in rules()["measure_rules"]:
            if re.search(mr["name"], m["name"].strip().lower()) and norm_unit(m["unit"]) == norm_unit(mr["unit"]) and _cmp(mr["op"], mv, mr["value"]):
                out.append(Trigger("measure", mr["red_flag"], m["name"], mr["specialty"], mr["urgency"], mr["seriousness"], "general_physician", mr["red_flag"], measurement=m))
    out += later
    for q in ex.qualitative:
        if not q["abnormal"]:
            continue
        r = next((r for r in rules()["qualitative"] if r["name"] == q["name"].lower()), None)
        if r:
            out.append(
                Trigger(
                    "qualitative",
                    f"urine_{r['name']}",
                    f"{q['name']} {q['value_text']}",
                    r["specialty"],
                    r["urgency"],
                    r["seriousness"],
                    "general_physician",
                    None,
                    r["plain"],
                    list(r.get("causes", [])),
                )
            )
    return out


def _possible_lab(m: dict, tid: str, lab_rules: list[dict]) -> Trigger | None:
    """A trigger for a value asked about only because the report flags other rows but not this one (the number is
    printed cleanly, ``_candidate``) and that number is outside its printed range:
    the lab rule's urgency and seriousness, worded as a request to check the paper (never as a finding)."""
    c, lo, hi = m.get("_candidate"), m.get("range_low"), m.get("range_high")
    if c is None or "not flagged by the report" not in (m.get("unclear_reason") or ""):
        return None  # only a cleanly printed number held back for a missing flag; a misread number is not trusted
    d = "low" if lo is not None and c < lo else "high" if hi is not None and c > hi else None
    r = next((r for r in lab_rules if r["test"] == tid and r["dir"] == d), None) if d else None
    if r is None:
        return None
    plain = f"{m['name']} could not be read clearly and may be outside its printed range. Check it on the paper report."
    return Trigger("possible_critical", f"possible_{tid}_{d}", m["name"], r["specialty"], r["urgency"], r["seriousness"], "general_physician", None, plain, measurement=m)


def _referral(ex: Extraction) -> list[Trigger]:
    text = "\n".join(ex.pages)
    m = re.search(r"(?:department of|dept\.? of)\s*([A-Za-z ]{3,40}?)(?:\s*\(|\s*$|,|\.|\n)", text, re.I | re.M) or re.search(
        r"refer(?:red|ring)? to (?:a |the )?([A-Za-z ]{3,30}?)(?:\s+(?:clinic|department|specialist|opd))?(?:\s*\(|\s*$|,|\.|\n)", text, re.I | re.M
    )
    if not m:
        return []
    dept = m.group(1).strip().lower()
    spec = rules()["departments"].get(dept)
    if not spec:
        return []
    reason = next((ln.strip() for ln in text.split("\n") if re.match(r"^\s*(kindly|please) see", ln, re.I)), "")
    return [
        Trigger(
            "referral",
            f"referral_{spec}",
            dept,
            spec,
            "within_1_2_weeks",
            "moderate",
            "general_physician",
            None,
            f"The letter asks a {dept} specialist to see the person.",
            evidence=reason,
        )
    ]


def assess(ex: Extraction, doc_type: str) -> Triage:
    lines = finding_text(ex, doc_type)
    triggers = _findings(lines, doc_type) + _labs(ex)
    if doc_type == "referral_letter":
        triggers += _referral(ex)
    if doc_type == "discharge_summary":
        for t in triggers:
            if t.source == "finding" and not t.red_flag and URGENCY_ORDER[t.urgency] > URGENCY_ORDER["within_1_2_weeks"]:
                t.urgency = "within_1_2_weeks"  # the illness was treated in hospital; this is the follow-up visit
    normal_ev = [p for p in rules()["normal_patterns"] if re.search(p, " ".join(lines), re.I)]
    urgency_floor = seriousness_floor = None
    red = []
    for t in triggers:
        if t.red_flag:
            red.append(t.red_flag)
            urgency_floor = _max(URGENCY_ORDER, urgency_floor, t.urgency)
            seriousness_floor = _max(SERIOUSNESS_ORDER, seriousness_floor, t.seriousness)
    urgency = "routine"
    seriousness = "low"
    for t in triggers:
        urgency = _max(URGENCY_ORDER, urgency, t.urgency)
        seriousness = _max(SERIOUSNESS_ORDER, seriousness, t.seriousness)
    if urgency == "emergency":
        seriousness = _max(SERIOUSNESS_ORDER, seriousness, "high")
    src_rank = {"critical": 5, "measure": 4, "finding": 3, "referral": 3, "lab": 2, "qualitative": 1, "possible_critical": 0}
    if triggers:
        top = max(triggers, key=lambda t: (URGENCY_ORDER[t.urgency], SERIOUSNESS_ORDER[t.seriousness], src_rank[t.source], t.specialty != "general_physician"))
        specialty, alternative = top.specialty, top.alternative or "general_physician"
    else:
        specialty = rules()["type_defaults"].get(doc_type, "general_physician")
        alternative = SPECIALIST_TYPES.get(doc_type, "general_physician")
    if alternative == specialty:
        alternative = SPECIALIST_TYPES.get(doc_type, "general_physician") if specialty == "general_physician" else "general_physician"
        if alternative == specialty:
            alternative = None
    abnormal = any(t.source != "possible_critical" for t in triggers) or any(m["status"] in ("low", "high", "abnormal") for m in ex.measurements)
    unread = any(m["value"] is None for m in ex.measurements)
    if abnormal:
        status = "abnormal"
    elif unread:
        status = "cannot_determine"
    elif normal_ev or any(m["status"] == "normal" for m in ex.measurements):
        status = "normal"
    else:
        status = "cannot_determine"
    return Triage(status, specialty, alternative, urgency, seriousness, urgency_floor, seriousness_floor, triggers, sorted(set(red)), normal_ev)


def enforce_floor(answers: dict, urgency_floor: str | None, seriousness_floor: str | None) -> list[str]:
    """Raise urgency and seriousness in a 14-answer dict to the rule floor (never lower). Returns what changed."""
    from .answers import URGENCY_TEXT

    changed = []
    u = answers.get("a11_urgency", {})
    if urgency_floor and (u.get("tier") is None or URGENCY_ORDER[u["tier"]] < URGENCY_ORDER[urgency_floor]):
        changed.append(f"urgency {u.get('tier')} raised to {urgency_floor}")
        u.update(tier=urgency_floor, determinable=True, reason=None)
        u["text"] = URGENCY_TEXT[urgency_floor]
    s = answers.get("a8_seriousness", {})
    floor_s = seriousness_floor
    if u.get("tier") == "emergency":
        floor_s = _max(SERIOUSNESS_ORDER, floor_s, "high")
    if floor_s and (s.get("level") is None or SERIOUSNESS_ORDER[s["level"]] < SERIOUSNESS_ORDER[floor_s]):
        changed.append(f"seriousness {s.get('level')} raised to {floor_s}")
        s.update(level=floor_s, determinable=True, reason=None)
        s["text"] = SERIOUSNESS_TEXT[floor_s]
    return changed


SERIOUSNESS_TEXT = {
    "low": "This looks minor. It still deserves a normal check with your doctor.",
    "moderate": "This needs attention from a doctor, but it is not an emergency from what is written.",
    "high": "This is a serious finding that needs prompt medical care.",
    "emergency": "This is a possible emergency.",
}
