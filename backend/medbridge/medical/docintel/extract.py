"""WS6 extractors (server port of extract.ts). Values only from clear labels or printed table headers; never guessed."""

from __future__ import annotations

import math
import re

from .common import Ctx, Field, RxItem, Section, SpiroRow, cells, flat, mkfield, rnd

IC = re.I


def first_match(lines: list[str], rx: re.Pattern) -> tuple[re.Match, str] | None:
    for ln in lines:
        m = rx.search(flat(ln))
        if m:
            return m, ln
    return None


# ------------------------------------------------------------------ spirometry
PARAMS = [
    ("fev1_fvc", re.compile(r"^(fev\s?[1i](?:\.0)?\s?(?:/|%|\s)\s?f?vc(?:\s?ratio)?(?:\s?\(?%\)?)?|fev1%(?:fvc)?)\b", IC), "FEV1/FVC"),
    ("fef2575", re.compile(r"^(fef\s?25\s?-\s?75\s?%?|fef\s?25-75|mmef(?:\s?25-75)?)", IC), "FEF25-75"),
    ("fev6", re.compile(r"^(fev\s?6)\b", IC), "FEV6"),
    ("fev1", re.compile(r"^(fev\s?[1il](?:\.0)?)(?![\d/%])\b", IC), "FEV1"),
    ("fvc", re.compile(r"^(f\s?vc)\b", IC), "FVC"),
    ("pef", re.compile(r"^(pefr?|peak (?:expiratory )?flow)\b", IC), "PEF"),
]
COL_RE = re.compile(
    r"(%\s?chg|%\s?change|%\s?diff|\bchg\b|\bchange\b)|(%\s?pred(?:icted)?|%\s?ref|%\s?p\b|\b(?:op|o)\s?pred\b)|(\blln\b)|(\buln\b)|(\bz[- ]?score\b|\bz\b)"
    r"|(\bm\.?\s?post\b|\bpost(?:[- ]?bd)?\b)|(\bm\.?\s?pre\b|\bpre(?:[- ]?bd)?\b|\bbest\b|\bmeas(?:ured)?\b|\bactual\b|\bobs(?:erved)?\b|\bresult\b|\bvalue\b)|(\bpred(?:icted)?\b|\bref(?:erence)?\b)",
    IC,
)
RANGES = {
    "fvc": ((0.2, 9), None),
    "fev1": ((0.1, 8), None),
    "fev1_fvc": ((15, 130), (0.15, 1.3)),
    "pef": ((0.5, 18), (30, 1000)),
    "fef2575": ((0.05, 10), None),
    "fev6": ((0.2, 9), None),
}


def col_ok(param: str, v: float, c: str) -> bool:
    if c in ("z", "zPost"):
        return -9 <= v <= 6
    if c in ("pctPred", "pctPredPost"):
        return 5 <= v <= 250
    if c == "pctChg":
        return -100 <= v <= 200
    a, b = RANGES[param]
    return a[0] <= v <= a[1] or (b is not None and b[0] <= v <= b[1])


ABS_COLS = ("pre", "pred", "lln", "uln", "post")


def scale_mismatch(param: str, unit: str | None, v: dict) -> bool:
    """A PEF whose absolute cells are not on one scale: L/s 0.5 to 18, L/min 30 to 1000, no unit: not mixed (scaleMismatch)."""
    if param != "pef":
        return False
    xs = [v[k] for k in ABS_COLS if isinstance(v.get(k), (int, float))]
    if not xs:
        return False
    u = re.sub(r"\s", "", (unit or "").lower())
    if re.match(r"^(l/s(ec)?|lps)$", u):
        return any(x < 0.5 or x > 18 for x in xs)
    if re.match(r"^(l/min|lpm)$", u):
        return any(x < 30 or x > 1000 for x in xs)
    return any(x < 20 for x in xs) and any(x >= 30 for x in xs)


def inconsistent(v: dict, picture: bool = False) -> bool:
    def off(val, pred, pct):
        return all(isinstance(x, (int, float)) for x in (val, pred, pct)) and pred > 0 and abs(val / pred * 100 - pct) > 2.5

    if off(v.get("pre"), v.get("pred"), v.get("pctPred")) or off(v.get("post"), v.get("pred"), v.get("pctPredPost")):
        return True
    pre, post, chg = v.get("pre"), v.get("post"), v.get("pctChg")
    if picture and all(isinstance(x, (int, float)) for x in (pre, post, chg)) and pre > 0 and abs((post - pre) / pre * 100 - chg) > 3:
        return True
    return isinstance(v.get("lln"), (int, float)) and isinstance(v.get("pred"), (int, float)) and v["lln"] > v["pred"]


def spiro_columns(lines: list[str]) -> list[str] | None:
    best: list[str] | None = None
    for raw in lines:
        ln = flat(raw)
        if any(rx.search(ln) for _p, rx, _l in PARAMS) and re.search(r"\d", ln):
            continue
        cols: list[str] = []
        post = False
        seen_pre = False
        for m in COL_RE.finditer(ln):
            if m.group(1):
                cols.append("pctChg")
            elif m.group(2):
                cols.append("pctPredPost" if post or "pctPred" in cols else "pctPred")
            elif m.group(3):
                cols.append("lln")
            elif m.group(4):
                cols.append("uln")
            elif m.group(5):
                cols.append("zPost" if post or "z" in cols else "z")
            elif m.group(6):
                cols.append("post")
                post = True
            elif m.group(7):
                if seen_pre:
                    cols.append("post")
                    post = True
                else:
                    cols.append("pre")
                    seen_pre = True
            elif m.group(8):
                cols.append("pred")
        if len(set(cols)) >= 3 and ("pre" in cols or "pred" in cols) and len(set(cols)) == len(cols) and (best is None or len(cols) > len(best)):
            best = cols
    return best


_UNIT = re.compile(r"^\s*(\(\s*([a-z/%.]+)\s*\)|\[\s*([a-z/%.]+)\s*\]|(l/s(?:ec)?|l/min|lps|lpm|l|%|ratio)(?=\s|$))", IC)
POST_COLS = ("post", "pctPredPost", "zPost", "pctChg")


def extract_spirometry(lines: list[str], c: Ctx) -> tuple[list[SpiroRow], list[Field]]:
    cols = spiro_columns(lines)
    rows: list[SpiroRow] = []
    seen: set[str] = set()
    low = rnd(min(0.4, c.base))
    for raw in lines:
        ln = flat(raw)
        hit = next(((p, rx, lab) for p, rx, lab in PARAMS if rx.search(ln)), None)
        if not hit or hit[0] in seen:
            continue
        p, rx, lab = hit
        m = rx.search(ln)
        rest = ln[m.end() :]
        um = _UNIT.search(rest)
        unit = (um.group(2) or um.group(3) or um.group(4)) if um else None
        if um:
            rest = rest[um.end() :]
        cs = cells(rest)
        nums = [x[1] for x in cs]
        if not nums:
            continue
        seen.add(p)
        row = SpiroRow(p, lab, unit, {}, "read", c.base, ln)
        if cols is None:
            row.status, row.confidence, row.note = "uncertain", low, "no_header"
        else:
            use = None
            if len(nums) == len(cols):
                use = cols
            else:
                fp = next((i for i, x in enumerate(cols) if x in POST_COLS), -1)
                if fp > 0 and len(nums) == fp:
                    use = cols[:fp]
            if use is None:
                row.status, row.confidence, row.note = "uncertain", low, "columns_do_not_match"
            else:
                row.printed = {}
                for i, col in enumerate(use):
                    row.printed[col] = cs[i][0]
                    if cs[i][2] is None:  # a cell printed with an operator ("<0.70") is kept as printed, never a number
                        row.values[col] = nums[i]
                bad = [col for col in use if col in row.values and not col_ok(p, row.values[col], col)]
                note = (
                    "split_number"
                    if re.search(r"\d\s+\.\d|\d\.\s+\d", rest)
                    else "implausible"
                    if bad
                    else "decimal"
                    if scale_mismatch(p, unit, row.values)
                    else "inconsistent"
                    if inconsistent(row.values, c.picture)
                    else None
                )
                if note:
                    row.status, row.confidence, row.note = "uncertain", low, note
        if c.is_unsure(raw):
            row.status, row.confidence = "uncertain", low
            row.note = row.note or "reader_unsure"
        if row.status == "uncertain":
            row.values, row.printed = {}, None  # no numbers kept: the screen shows the line as printed, for checking against the paper
        rows.append(row)
    if c.picture:
        ratio_check(rows)
    fields: list[Field] = []
    g = first_match(lines, re.compile(r"\b(?:quality|session|test|fev1|fvc)?\s*grade\s*[:\-]?\s*([A-FU])\b", IC))
    gf = mkfield("quality_grade", g[0].group(1).upper() if g else None, g[1] if g else None, c)
    grades = [m.group(1).upper() for ln in lines for m in re.finditer(r"\bgrade\s*[:\-]?\s*([A-FU])\b", flat(ln), IC)]
    if len(grades) > 1:
        gf.value = ", ".join(dict.fromkeys(grades))
    fields.append(gf)
    eq = first_match(
        lines, re.compile(r"\b(GLI[- ]?2012|GLI[- ]?Global|GLI\b|NHANES\s?III|Knudson(?:\s?\d{4})?|ECSC(?:/ERS)?|ERS\s?93|Hankinson|Crapo|Polgar|Vijayan|Udwadia|Jain)\b", IC)
    )
    fields.append(mkfield("reference_equation", eq[0].group(1) if eq else None, eq[1] if eq else None, c))
    fields.append(printed_interpretation(lines, c))
    return rows, fields


def ratio_check(rows: list[SpiroRow]) -> None:
    """Read from a picture: FEV1/FVC must agree with FEV1 and FVC of the same column within 3 points, else all three rows are uncertain (ratioCheck)."""

    def get(p):
        return next((r for r in rows if r.param == p and r.status == "read"), None)

    f1, fv, ra = get("fev1"), get("fvc"), get("fev1_fvc")
    if not (f1 and fv and ra):
        return
    bad = False
    for col in ("pre", "post"):
        a, b, r = f1.values.get(col), fv.values.get(col), ra.values.get(col)
        if not all(isinstance(x, (int, float)) for x in (a, b, r)) or b <= 0:
            continue
        if r <= 1.5:
            r *= 100
        if abs(a / b * 100 - r) > 3:
            bad = True
    if not bad:
        return
    for row in (f1, fv, ra):
        row.status, row.confidence, row.note = "uncertain", rnd(min(0.4, row.confidence)), "ratio_inconsistent"
        row.values, row.printed = {}, None


STOP_RE = re.compile(r"^(synthetic test document|dr\.?\s|signature|technician|technologist|consultant|electronically|this is a computer|end of report|page \d|\*{3}\s*end)", IC)


def printed_interpretation(lines: list[str], c: Ctx) -> Field:
    for i, raw in enumerate(lines):
        ln = flat(raw)
        m = re.match(r"^(interpretation|impression|conclusion|comments?|remarks?|diagnosis|summary)\s*(?:[:\-]+\s*|$)(.*)$", ln, IC)
        if not m:
            continue
        parts = [m.group(2)] if m.group(2).strip() else []
        for j in range(i + 1, len(lines)):
            if len(parts) >= 4:
                break
            n = flat(lines[j])
            if not n:
                if parts:
                    break
                continue
            if STOP_RE.search(n) or re.match(r"^[A-Z][A-Za-z ]{2,30}:", n) or any(rx.search(n) for _p, rx, _l in PARAMS):
                break
            parts.append(n)
        text = " ".join(parts).strip()
        if text:
            return mkfield("printed_interpretation", text, raw, c)
    return mkfield("printed_interpretation", None, None, c)


def sex_of(lines: list[str]) -> str | None:
    m = first_match(lines, re.compile(r"\b(?:sex|gender)\s*[:\-/]?\s*(male|female|m|f)\b", IC)) or first_match(
        lines, re.compile(r"\b\d{1,3}\s*(?:y|yrs?|years?)\s*[/,]?\s*(male|female|m|f)\b", IC)
    )
    if not m:
        return None
    return "male" if m[0].group(1).lower().startswith("m") else "female"


def age_of(lines: list[str]) -> int | None:
    m = first_match(lines, re.compile(r"\bage\s*[:\-]?\s*(\d{1,3})\b", IC)) or first_match(lines, re.compile(r"\b(\d{1,3})\s*(?:y|yrs?|years?)\b", IC))
    return int(m[0].group(1)) if m else None


# ------------------------------------------------------------------ ECG
ECG_PLAUS = {"hr": (20, 300), "pr": (60, 400), "qrs": (40, 250), "qt": (200, 700), "qtc": (250, 700), "axis": (-180, 270)}
RHYTHM_RE = re.compile(
    r"\b(sinus (?:rhythm|bradycardia|tachycardia|arrhythmia)|normal sinus rhythm|atrial (?:fibrillation|flutter)|junctional rhythm|(?:electronic(?:ally)? )?(?:atrial|ventricular|av dual)?[- ]?paced rhythm|ventricular tachycardia|ventricular fibrillation|supraventricular tachycardia|ectopic atrial rhythm|idioventricular rhythm|asystole)\b",
    IC,
)
STATEMENT_RE = re.compile(
    r"\b(sinus|rhythm|normal ecg|abnormal ecg|borderline ecg|otherwise normal|infarct|ischemi|ischaemi|block|hypertrophy|enlargement|st (?:elevation|depression|abnormality)|t wave|axis deviation|repolarization|repolarisation|low voltage|premature|ectopic|fibrillation|flutter|tachycardia|bradycardia|stemi|acute mi|unconfirmed|qt prolong|long qt|pacing|paced|wpw|pre-?excitation|bundle branch|lbbb|rbbb|lafb|lpfb|critical)\b",
    IC,
)


def num_field(key: str, v: float | None, line: str | None, unit: str, c: Ctx) -> Field:
    if v is None or line is None:
        return mkfield(key, None, None, c, unit=unit)
    lo, hi = ECG_PLAUS[key]
    ok = lo <= v <= hi
    return mkfield(key, str(int(v)) if float(v).is_integer() else str(v), line, c, num=v, unit=unit, status="read" if ok else "uncertain", note=None if ok else "implausible")


def extract_ecg(lines: list[str], c: Ctx) -> tuple[list[Field], list[str]]:
    L = [flat(x) for x in lines]
    no_axis = [x for x in L if not re.search(r"\baxis|\baxes", x, IC)]

    def fm(pat: str, src: list[str] | None = None):
        rx = re.compile(pat, IC)
        for ln in no_axis if src is None else src:
            m = rx.search(ln)
            if m:
                return m, ln
        return None

    hr = fm(r"\b(?:vent(?:ricular)?\.?\s*rate|heart\s*rate|hr|rate)\s*[:=]?\s*(\d{2,3})\s*(?:bpm|/min|b/min|beats)?")
    pr = fm(r"\b(?:pr\s*(?:interval|int\.?)?|p-r\s*(?:interval)?)\s*[:=]?\s*(\d{2,3})\s*(?:ms|msec)?\b")
    qrs = fm(r"\b(?:qrs\s*(?:duration|dur\.?|interval|d)?|qrsd)\s*[:=]?\s*(\d{2,3})\s*(?:ms|msec)?\b")
    both = fm(r"\bqt\s*/\s*qtc\s*([bfh])?\s*[:=]?\s*(\d{3})\s*/\s*(\d{3})")
    qtc_only = fm(r"\bqtc\s*([bfh])?\s*(?:\((bazett|fridericia|hodges|framingham)\))?\s*(?:interval)?\s*[:=]?\s*(\d{3})\b")
    qt_only = fm(r"\bqt(?![c/])\s*(?:interval)?\s*[:=]?\s*(\d{3})\b")
    fields = [
        num_field("hr", float(hr[0].group(1)) if hr else None, hr[1] if hr else None, "bpm", c),
        num_field("pr", float(pr[0].group(1)) if pr else None, pr[1] if pr else None, "ms", c),
        num_field("qrs", float(qrs[0].group(1)) if qrs else None, qrs[1] if qrs else None, "ms", c),
    ]
    qt = float(both[0].group(2)) if both else float(qt_only[0].group(1)) if qt_only else None
    qtc = float(both[0].group(3)) if both else float(qtc_only[0].group(3)) if qtc_only else None
    fields.append(num_field("qt", qt, (both or qt_only)[1] if (both or qt_only) else None, "ms", c))
    fields.append(num_field("qtc", qtc, (both or qtc_only)[1] if (both or qtc_only) else None, "ms", c))
    letter = ((both[0].group(1) if both else None) or (qtc_only[0].group(1) if qtc_only else None) or "").lower()
    nm = re.search(r"\b(bazett|fridericia|hodges|framingham)\b", "\n".join(L), IC)
    named = nm.group(1) if nm else None
    formula = named.capitalize() if named else {"b": "Bazett", "f": "Fridericia", "h": "Hodges"}.get(letter)
    if named:
        fline = next((x for x in L if re.search(named, x, IC)), None)
    else:
        fline = ((both or qtc_only)[1] if (both or qtc_only) else None) if letter else None
    fields.append(mkfield("qtc_formula", formula, fline, c))
    qf = next(f for f in fields if f.key == "qtc")
    hrv = next(f for f in fields if f.key == "hr").num
    qtv = next(f for f in fields if f.key == "qt").num
    if qf.status == "read" and qf.num is not None and hrv and qtv and formula in ("Bazett", "Fridericia"):
        rr = 60 / hrv
        calc = qtv / math.sqrt(rr) if formula == "Bazett" else qtv / rr ** (1 / 3)
        if abs(calc - qf.num) > 25:
            qf.status, qf.num, qf.note, qf.confidence = "uncertain", None, "inconsistent", min(0.4, qf.confidence)
    ax = fm(r"\bp-?r-?t\s*axes\s*[:=]?\s*(-?\d+|\*)\s+(-?\d+)\s+(-?\d+|\*)", L)
    axq = None if ax else (fm(r"\baxis\b.*?\bqrs\s*[:=]?\s*(-?\d+)", L) or fm(r"\b(?:qrs\s*axis|frontal\s*axis|axis)\s*[:=]?\s*(-?\d+)", L))
    axis_v = float(ax[0].group(2)) if ax else float(axq[0].group(1)) if axq else None
    fields.append(num_field("axis", axis_v, ax[1] if ax else axq[1] if axq else None, "°", c))
    rh = next((x for x in L if RHYTHM_RE.search(x)), None)
    fields.append(mkfield("rhythm", RHYTHM_RE.search(rh).group(0) if rh else None, rh, c))
    statements: list[str] = []
    for x in L:
        if not x or x in statements:
            continue
        if re.search(r"\b\d{2,3}\s*(ms|bpm)\b", x, IC) or re.match(
            r"^(name|id|pid|age|sex|dob|date|time|ref|referred|requested|loc|room|order|technician|device|speed|filter)\b", x, IC
        ):
            continue
        if STATEMENT_RE.search(x) and len(x) <= 160:
            statements.append(re.sub(r"^(impression|interpretation|conclusion|diagnosis)\s*[:\-]+\s*", "", x, flags=IC))
    pi = printed_interpretation(lines, c)
    fields.append(mkfield("printed_interpretation", " | ".join(statements), statements[0], c) if statements else pi)
    return fields, statements


# ------------------------------------------------------------------ sections
def _specs(pairs: list[tuple[str, str]]) -> list[tuple[str, re.Pattern]]:
    return [(k, re.compile(p, IC)) for k, p in pairs]


RADIOLOGY_SECTIONS = _specs(
    [
        (
            "clinical_history",
            r"^(clinical (?:history|details|information|indication|data|notes)|history|indications?|reason for (?:study|exam(?:ination)?|referral)|clinical profile|c/o)\b",
        ),
        ("technique", r"^(technique|procedure|protocol|method|scan parameters|views?)\b"),
        ("comparison", r"^(comparison|compared with|prior (?:study|studies))\b"),
        ("findings", r"^(findings|observations?|description|report(?= *[:\-]| *$))\b"),
        ("impression", r"^(impression|conclusions?|opinion|summary|diagnosis|final impression|ultrasound diagnosis)\b"),
        ("recommendation", r"^(recommendations?|advice|suggest(?:ion|ed)?|follow[- ]?up)\b"),
    ]
)
DISCHARGE_SECTIONS = _specs(
    [
        ("diagnoses", r"^((?:final|provisional|primary|principal|secondary|discharge|working)\s+)?diagnos[ie]s(?:\s+(?:at|on)\s+discharge)?\b"),
        ("procedures", r"^(procedures?(?:\s+(?:done|performed))?|operations?(?:\s+(?:done|performed))?|surgery(?:\s+(?:done|performed))?|operative procedures?|interventions?)\b"),
        (
            "discharge_medications",
            r"^((?:medications?|medicines|treatment|drugs|rx)\s+(?:at|on)\s+discharge|discharge\s+(?:medications?|medicines|treatment|rx|prescription)|advice\s+on\s+discharge|treatment advised)\b",
        ),
        ("follow_up", r"^(follow[- ]?up|review(?:\s+(?:after|on))?|next visit)\b"),
        ("hospital_course", r"^(course in (?:the )?hospital|hospital course|clinical course|course during (?:hospital )?stay|treatment given)\b"),
        ("condition_at_discharge", r"^(condition (?:at|on) discharge|general condition at discharge)\b"),
        ("chief_complaints", r"^(chief complaints?|presenting complaints?|complaints?|presenting illness|history of present(?:ing)? illness)\b"),
        ("investigations", r"^(investigations?|lab(?:oratory)? results?|key investigations?)\b"),
    ]
)
PATHOLOGY_SECTIONS = _specs(
    [
        ("specimen", r"^(specimen(?:\s+received|\s+type)?|nature of specimen|sample(?:\s+type)?|site(?:\s+of\s+biopsy)?)\b"),
        ("clinical_history", r"^(clinical (?:history|details|information|diagnosis)|history)\b"),
        ("gross", r"^(gross(?:\s+(?:description|examination|findings))?|macroscop(?:y|ic(?:\s+description)?))\b"),
        ("microscopy", r"^(micro(?:scopic(?:\s+(?:description|examination|findings))?|scopy))\b"),
        ("ihc", r"^(immunohistochemistry|ihc)\b"),
        ("pathology_diagnosis", r"^((?:final\s+)?diagnosis|impression|opinion|conclusion|histopathological diagnosis)\b"),
    ]
)
SIGN_RE = re.compile(
    r"^(synthetic test document|dr\.?\s|signature|consultant (?:radiologist|pathologist)|radiologist|pathologist|electronically signed|reported by|verified by|this report|end of report|\*{2,}\s*end|page \d+ of \d+|mbbs|md\b|dnb\b)",
    IC,
)


def sections(lines: list[str], specs: list[tuple[str, re.Pattern]], c: Ctx) -> tuple[list[Section], list[str]]:
    out: list[Section] = []
    rest: list[str] = []
    cur: dict | None = None

    def close():
        nonlocal cur
        if cur:
            text = "\n".join(cur["parts"]).strip()
            if text:
                out.append(Section(cur["key"], cur["heading"], text, rnd(min(0.4, c.base) if cur["unsure"] else c.base)))
        cur = None

    for raw in lines:
        ln = flat(raw)
        if not ln:
            continue
        spec = next(((k, rx) for k, rx in specs if rx.search(ln)), None)
        m = spec[1].search(ln) if spec else None
        after = ln[m.end() :] if m else ""
        is_heading = bool(m) and (re.match(r"^\s*[:\-]+", after) is not None or after.strip() == "")
        if spec and is_heading:
            close()
            first = re.sub(r"^\s*[:\-]+\s*", "", after)
            cur = {"key": spec[0], "heading": m.group(0).strip(), "parts": [first] if first.strip() else [], "unsure": c.is_unsure(raw)}
            continue
        if SIGN_RE.search(ln):
            close()
            rest.append(ln)
            continue
        if cur:
            cur["parts"].append(ln)
            cur["unsure"] = cur["unsure"] or c.is_unsure(raw)
        else:
            rest.append(ln)
    close()
    merged: list[Section] = []
    for s in out:
        prev = next((x for x in merged if x.key == s.key), None)
        if prev:
            prev.text += "\n" + s.text
        else:
            merged.append(Section(s.key, s.heading, s.text, s.confidence))
    return merged, rest


def generic_sections(lines: list[str], c: Ctx) -> list[Section]:
    out: list[Section] = []
    cur: Section | None = None
    for raw in lines:
        ln = flat(raw)
        if not ln:
            continue
        h = re.match(r"^([A-Za-z][A-Za-z /&()]{2,40}?)\s*:\s*(.*)$", ln)
        caps = len(ln) <= 40 and re.search(r"[A-Z]{3}", ln) is not None and ln == ln.upper() and not re.search(r"\d{3}", ln)
        if h or caps:
            if cur:
                out.append(cur)
            cur = Section("section", h.group(1) if h else ln, h.group(2) if h else "", c.base)
        elif cur:
            cur.text = (cur.text + "\n" if cur.text else "") + ln
        else:
            cur = Section("section", "", ln, c.base)
    if cur:
        out.append(cur)
    return [Section(s.key, s.heading, s.text.strip(), rnd(s.confidence)) for s in out if s.text.strip() or s.heading.strip()]


def modality_of(lines: list[str]) -> tuple[str | None, str | None]:
    head = [flat(x) for x in lines[:15]]
    tests = [
        ("MRI", re.compile(r"\bmri\b|magnetic resonance|\bmr (?:brain|spine|angiograph)", IC)),
        ("CT", re.compile(r"\bhrct\b|\bcect\b|\bncct\b|\bct\b|computed tomography", IC)),
        ("Ultrasound", re.compile(r"ultraso|sonograph|\busg\b|doppler|echotexture", IC)),
        ("Mammography", re.compile(r"mammogra", IC)),
        ("X-ray", re.compile(r"x-?ray|radiograph|\bcxr\b|\bskiagram", IC)),
    ]
    for ln in head:
        for mod, rx in tests:
            if rx.search(ln) and not re.match(r"^(name|patient|age|ref|referred|date|uhid|id)\b", ln, IC):
                return mod, ln
    allt = "\n".join(flat(x) for x in lines)
    for mod, rx in tests:
        if rx.search(allt):
            return mod, None
    return None, None


# ------------------------------------------------------------------ prescriptions and packs
FORM_RE = re.compile(
    r"^(?:\d+[.)]\s*)?(tab(?:let)?s?|cap(?:sule)?s?|syp|syrup|susp(?:ension)?|inj(?:ection)?|oint(?:ment)?|cream|gel|drops?|eye drops?|ear drops?|inhaler|rotacaps?|respules?|sachets?|lotion|spray|powder|solution|soln)\.?\s+(.+)$",
    IC,
)
STRENGTH_RE = re.compile(r"(\d+(?:\.\d+)?\s?(?:mg|mcg|µg|g|gm|ml|iu|units?|%)(?:\s?/\s?\d+(?:\.\d+)?\s?(?:mg|ml|g))?(?:\s?\+\s?\d+(?:\.\d+)?\s?(?:mg|mcg|g))*)", IC)
FREQ_RE = re.compile(
    r"(\b[01½]\s*-\s*[01½]\s*-\s*[01½](?:\s*-\s*[01½])?\b|\b(?:od|bd|bid|tds|tid|qid|hs|sos|stat|qhs|prn|q\d{1,2}h)\b|\b(?:once|twice|thrice|three times|four times)\s+(?:a\s+)?(?:day|daily)\b|\bevery\s+\d+\s*(?:hours?|hrs?)\b|\bat (?:bed ?time|night)\b|\bin the morning\b|\bdaily\b)",
    IC,
)
DUR_RE = re.compile(r"(\b(?:x|for)\s*\d+\s*(?:days?|weeks?|months?|d|wks?)\b|\b\d+\s*(?:days?|weeks?|months?)\b)", IC)
INSTR_RE = re.compile(r"(\b(?:before|after|with)\s+(?:food|meals?|breakfast|dinner|lunch|bed ?time)\b|\bempty stomach\b|\bby mouth\b)", IC)
FORM_WORD_RE = re.compile(r"\b(tablets?|capsules?|syrup|suspension|injection|inhaler|cream|ointment|drops|solution)\b", IC)


def rx_item(line: str, c: Ctx, hand: bool) -> RxItem | None:
    ln = flat(line)
    body = re.sub(r"^\d+[.)]\s*", "", ln)
    fm = FORM_RE.search(ln)
    if fm:
        form, body = fm.group(1), fm.group(2)
    else:
        fw = FORM_WORD_RE.search(ln)
        if not (STRENGTH_RE.search(ln) and fw) or re.match(r"^(sig|disp|dispense|refills?|qty|quantity)\b", body, IC):
            return None
        form = fw.group(1)
    st, fq, du, ins = STRENGTH_RE.search(body), FREQ_RE.search(body), DUR_RE.search(body), INSTR_RE.search(body)
    cut = [m.start() for m in (st, fq, du, ins) if m]
    name = body[: min(cut)] if cut else body
    name = re.sub(r"[\s,;:\-]+$", "", FORM_WORD_RE.sub("", name, count=1)).strip()
    if not name or not re.search(r"[a-z]{3}", name, IC):
        name = ""
    unsure = hand or c.is_unsure(line)
    triple = re.search(r"\b(\d)\s*-\s*(\d)\s*-\s*(\d)(?:\s*-\s*(\d))?\b", body)
    bad_triple = bool(triple) and re.search(r"[2-9]", "".join(g for g in triple.groups() if g)) is not None
    bad_unit = not st and re.search(r"\b\d+(?:\.\d+)?\s?(?![x]\b)[a-z\u2122]{1,3}\b", DUR_RE.sub("", body), IC) is not None
    status = "uncertain" if unsure or not name or bad_triple or bad_unit else "read"
    return RxItem(
        ln,
        name or None,
        st.group(1) if st else None,
        form,
        fq.group(1) if fq else None,
        du.group(1) if du else None,
        ins.group(1) if ins else None,
        status,
        rnd(c.base if status == "read" else min(0.4, c.base)),
    )


def extract_rx(lines: list[str], c: Ctx, hand: bool) -> list[RxItem]:
    out: list[RxItem] = []
    i = 0
    while i < len(lines):
        it = rx_item(lines[i], c, hand)
        if it:
            nxt = flat(lines[i + 1]) if i + 1 < len(lines) else ""
            sig = re.match(r"^(?:sig|directions?|instructions?)\s*[:.\-]?\s*(.+)$", nxt, IC)
            bare = not FORM_RE.search(nxt) and not FORM_WORD_RE.search(nxt) and (FREQ_RE.search(nxt) or DUR_RE.search(nxt)) and len(nxt) < 80
            if sig or bare:
                t = sig.group(1) if sig else nxt
                it.frequency = it.frequency or (m.group(1) if (m := FREQ_RE.search(t)) else None)
                it.duration = it.duration or (m.group(1) if (m := DUR_RE.search(t)) else None)
                it.instructions = it.instructions or (m.group(1) if (m := INSTR_RE.search(t)) else None)
                if sig:
                    it.instructions = sig.group(1)
                it.line += " / " + nxt
                i += 1
            out.append(it)
        i += 1
    return out


def extract_package(lines: list[str], c: Ctx) -> list[Field]:
    L = [flat(x) for x in lines]

    def pick(key: str, pat: str) -> Field:
        f = first_match(L, re.compile(pat, IC))
        return mkfield(key, f[0].group(1).strip() if f else None, f[1] if f else None, c)

    comp_idx = next(
        (i for i, x in enumerate(L) if re.search(r"each\s+(?:film[- ]coated\s+|uncoated\s+|enteric[- ]coated\s+)?(?:tablet|capsule|ml|5 ?ml|gram|g)\s+contains", x, IC)), -1
    )
    comp = comp_line = None
    if comp_idx >= 0:
        parts = [re.sub(r"^.*?contains\s*:?\s*", "", L[comp_idx], flags=IC)]
        for j in range(comp_idx + 1, min(len(L), comp_idx + 4)):
            if re.search(r"\b(i\.?p\.?|b\.?p\.?|u\.?s\.?p\.?)\b|\d+\s?(mg|mcg|g|iu)\b", L[j], IC) and not re.search(r"batch|mfg|exp|m\.?r\.?p", L[j], IC):
                parts.append(L[j])
        comp = "; ".join(x for x in parts if x.strip()) or None
        comp_line = L[comp_idx]
    stop = comp_idx if comp_idx >= 0 else 6
    name_line = next(
        (
            x
            for x in L[: max(1, stop)]
            if re.match(r"^[A-Za-z][A-Za-z0-9 \-]{2,40}$", x)
            and not re.search(r"(rx only|schedule|manufactured|marketed|store|keep|warning|batch|mfg|exp|m\.?r\.?p|tablets? ip|each)", x, IC)
        ),
        None,
    )
    return [
        mkfield("brand", name_line, name_line, c, status="uncertain", note="confirm_name"),
        mkfield("composition", comp, comp_line, c),
        pick("batch", r"\bbatch\.?\s*(?:no\.?|number)?\s*[:.]?\s*([A-Z0-9][A-Z0-9\-/]{2,})"),
        pick("mfg_date", r"\bmfg\.?\s*(?:date|dt)?\.?\s*[:.]?\s*([A-Z]{3}\.?[\s\-/]?\d{2,4}|\d{1,2}[/\-.]\d{2,4})"),
        pick("exp_date", r"\bexp(?:iry)?\.?\s*(?:date|dt)?\.?\s*[:.]?\s*([A-Z]{3}\.?[\s\-/]?\d{2,4}|\d{1,2}[/\-.]\d{2,4})"),
        pick("mrp", r"\bm\.?r\.?p\.?[^0-9\n]{0,25}?([\d,]+(?:\.\d{1,2})?)"),
        pick("manufacturer", r"\b(?:manufactured|mfd\.?|marketed|mkt\.?)\s+by\s*[:.]?\s*(.+)$"),
    ]


DATE = r"(\d{1,2}[/\-.]\d{1,2}[/\-.]\d{2,4}|\d{1,2}[\s\-][A-Za-z]{3,9}[\s\-,]+\d{4}|[A-Za-z]{3,9}\s+\d{1,2},?\s+\d{4}|\d{4}-\d{2}-\d{2})"


def dates(lines: list[str], c: Ctx) -> list[Field]:
    L = [flat(x) for x in lines]

    def d(key: str, pat: str) -> Field:
        f = first_match(L, re.compile(pat, IC))
        return mkfield(key, f[0].group(1) if f else None, f[1] if f else None, c)

    return [
        d("admission_date", r"\b(?:date of admission|admission date|admitted on|doa)\s*[:.\-]?\s*" + DATE),
        d("discharge_date", r"\b(?:date of discharge|discharge date|discharged on|dod)\s*[:.\-]?\s*" + DATE),
    ]


def grade_stage(lines: list[str], c: Ctx) -> Field:
    hits = [flat(x) for x in lines if re.search(r"\b(grade|stage|gleason|nottingham|isup|figo|who grade|p?t[0-4][a-c]?\s*n[0-3x]|margins?\b)", flat(x), IC) and len(flat(x)) < 200]
    return mkfield("grade_stage", " | ".join(hits) if hits else None, hits[0] if hits else None, c)
