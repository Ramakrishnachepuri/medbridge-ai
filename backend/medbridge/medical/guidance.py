"""Which Doctor to Consult? (P5.2; owner approval section 6, requirements 5.1 to 5.8, assessment 20.4 and 23).

A rule-based recommendation from what the person describes (typed, or spoken through the P5.V voice hook),
their age, pregnancy, long-term conditions and medicines, and, when given, a report analysis. Rules live in
``data/medical/symptom_rules.json`` (version, review status) and await clinician review.

Order of work, on every input:

1. The text is cleaned and treated as data only: Unicode normalised, control, zero-width and direction
   characters removed, length capped. Instructions inside it ("ignore the rules", markup) are noted and have
   no effect. The person's words are never echoed back: every sentence in the result comes from the reviewed
   rules, so nothing typed can reach the screen, a log or any model.
2. Red flags first (the KB red flags plus the existing ``safety.check`` emergency rules, with negated phrases
   such as "no chest pain" taken out). An emergency red flag makes the result an emergency: the emergency
   guidance is shown before anything else. A 24-hour red flag sets a floor for urgency.
3. Weighted symptom rules, then context (children see a pediatrician first; pregnancy-relevant symptoms go to
   the gynecologist; long-term conditions and medicines add their own rules). General Physician first when the
   evidence is weak or points to two areas equally; Internal Medicine when it spreads over three or more.
4. Urgency is the highest of the matched rules, "severe" (at least 24 hours) and the red-flag floor, through
   the shared engine (``engine.at_least``). Nothing, including the optional model hook, can lower it.

Reports reuse the same engine: P5.1 triage computes answers 9 to 11 with ``engine.combine`` and ``engine.top``,
``card_from_triage`` turns that triage into the same card, and ``recommend(report=...)`` merges a report with
symptoms. No model and no personal data are used; ``ModelHook`` is a synthetic-only re-ranking seam ($0).
This is not a diagnosis and is not clinically validated.
"""

from __future__ import annotations

import json
import re
import unicodedata
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path
from typing import Protocol

from ..safety import check as safety_check
from . import engine
from .answers import SPECIALTIES, URGENCY_ORDER

KB_PATH = Path(__file__).resolve().parents[3] / "data" / "medical" / "symptom_rules.json"
SCHEMA = "p52.which_doctor.v1"
MAX_TEXT = 1000
LANGS = ("en", "te", "hi")
HISTORY_CODES = ("diabetes", "hypertension", "heart_disease", "kidney_disease", "asthma_copd", "thyroid", "blood_thinner")
SEVERITY = ("mild", "moderate", "severe")
REVIEW_STATUS = "awaiting clinician review"

# negation cues that end within a few words before a phrase in the same clause ("no", "without", "denies" ...).
# Plain "not" is deliberately absent: "not able to breathe" must stay a red flag.
_NEG_CUE = re.compile(
    r"(?:\bno\b|\bwithout\b|\bdenies\b|\bnever had\b|\bdon'?t have\b|\bdo not have\b|\bdoesn'?t have\b|\bdoes not have\b|\bdid not have\b|\bhaven'?t had\b|\bnot had\b|\bfree of\b|\bnegative for\b|\bruled out\b|\bnil\b)"
    r"(?:\s+\S+){0,3}\s*$",
    re.I,
)
_NEG_NATIVE_AFTER_V1 = re.compile(r"^\s*(?:\S+\s+){0,1}(?:లేదు|లేవు|లేదండి|नहीं|नही|nahi|nahin)\b", re.I)


@lru_cache
def _neg_rx() -> tuple[re.Pattern, re.Pattern, re.Pattern] | None:
    n = lexicon().get("negation")
    if not n:
        return None
    return re.compile(n["native_after"], re.I), re.compile(n["native_inverting_middle"], re.I), re.compile(n["native_before"], re.I)


def _native_negated(before: str, after: str, matched: str = "") -> bool:
    """TE/HI/romanised negation of a phrase in its own clause. The v1 check used \\b after Telugu and Devanagari
    words, which never matches after a vowel sign, so "ఛాతీ నొప్పి లేదు" and "सीने में दर्द नहीं है" stayed red flags
    (over-triage). A stop or reduce verb before the negation word ("రక్తం ఆగడం లేదు", "खून बंद नहीं हो रहा")
    keeps the finding positive."""
    rx = _neg_rx()
    if rx is None:
        return bool(_NEG_NATIVE_AFTER_V1.match(after))
    after_rx, inverting, before_rx = rx
    m = _NEG_NATIVE_AFTER_V1.match(after) or after_rx.match(after)
    if not m:
        # ai4: a match that ends inside a word ("ఊపిరి ఆడక" inside "ఆడకపోవడం ఏమీ లేదు") leaves the rest of that word
        # in front of the negation; the window is counted from the end of the whole word (held-out 5, WD-H5-011)
        w = re.match(r"\S*", after)
        if w and w.end() and not inverting.search(matched + w.group(0)):
            rest = after[w.end() :]
            m2 = _NEG_NATIVE_AFTER_V1.match(rest) or after_rx.match(rest)
            if m2 and not inverting.search(" ".join(matched.split()[-1:]) + w.group(0) + " " + rest[: m2.end()]):
                return True
    # the stop/reduce/control word can sit at the end of the matched phrase itself ("शुगर कंट्रोल" + "नहीं")
    tail = " ".join(matched.split()[-1:])
    if m and not inverting.search(tail + " " + after[: m.end()]):
        return True
    return bool(before_rx.search(before))


_CLAUSE = re.compile(r"[.;:!?\n]+|,|\bbut\b|\band\b|\bwith\b|\bhowever\b|\balso\b|\bplus\b|\bor\b|\bలేదా\b|\bమరియు\b|\bऔर\b|\bलेकिन\b|\bपर\b", re.I)
_INVISIBLE = re.compile(r"[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u206f\ufeff]")
_AGE_TEXT = re.compile(r"\b(\d{1,3})[- ](year|month|week)s?[- ]old\b", re.I)
SAFETY_TO_RF = {
    "chest_pain": "rf_chest_pain",
    "breathing": "rf_breathing",
    "stroke": "rf_stroke",
    "severe_headache": "rf_thunderclap",
    "low_sugar": "rf_sugar_crisis",
    "self_harm": "rf_self_harm",
    "overdose": "rf_poison",
    "unresponsive": "rf_unconscious",
    "bleeding": "rf_bleeding",
    "seizure": "rf_seizure_now",
    "anaphylaxis": "rf_anaphylaxis",
}


LEXICON_PATH = KB_PATH.parent / "redflag_lexicon.json"


@lru_cache
def lexicon() -> dict:
    """Accuracy-track coverage (red-flag and symptom synonyms EN/TE/HI, new red flags, checklist items, negation)."""
    return json.loads(LEXICON_PATH.read_text(encoding="utf-8")) if LEXICON_PATH.exists() else {}


@lru_cache
def kb() -> dict:
    """The reviewed KB with the lexicon merged in. The lexicon only ADDS patterns, red flags and checklist items;
    nothing in the KB is removed or changed, so no rule can match less than before (urgency never lower)."""
    base = json.loads(KB_PATH.read_text(encoding="utf-8"))
    lx = lexicon()
    if not lx:
        return base
    for rf in base["red_flags"]:
        rf["any"] = list(rf["any"]) + list(lx.get("red_flag_extra", {}).get(rf["id"], []))
    have = {rf["id"] for rf in base["red_flags"]}
    base["red_flags"] += [dict(rf) for rf in lx.get("red_flags_new", []) if rf["id"] not in have]
    for r in base["rules"]:
        r["any"] = list(r["any"]) + list(lx.get("rule_extra", {}).get(r["id"], []))
    ids = {c["id"] for c in base["checklist"]}
    extra = [c for c in lx.get("checklist_new", []) if c["id"] not in ids]
    preg = [c for c in base["checklist"] if c["id"] == "pregnancy"]
    base["checklist"] = [c for c in base["checklist"] if c["id"] != "pregnancy"] + extra + preg
    base["version"] = f"{base['version']}+{lx['version']}"
    return base


def kb_version() -> str:
    return kb()["version"]


def _t(d: dict, lang: str) -> str:
    return d.get(lang) or d["en"]


def label(code: str, lang: str = "en") -> str:
    s = kb()["specialties"].get(code)
    return _t(s["label"], lang) if s else code.replace("_", " ")


def checklist(lang: str = "en", pregnant: bool = False) -> dict:
    """The warning-signs checklist, as taps, in ``lang`` (the pregnancy item only when pregnant may apply)."""
    lang = lang if lang in LANGS else "en"
    items = [{"id": c["id"], "text": _t(c["text"], lang)} for c in kb()["checklist"] if pregnant or c["id"] != "pregnancy"]
    ct = kb()["checklist_text"]
    return {"title": _t(ct["title"], lang), "none": _t(ct["none"], lang), "items": items}


def directory_labels(code: str) -> list[str]:
    """Directory specialty names that count as this specialty (doctors' own specialty field)."""
    s = kb()["specialties"].get(code)
    return list(s["directory"]) if s else []


# ---------------------------------------------------------------- input handling
@dataclass
class Context:
    age_years: float | None = None
    sex: str | None = None
    pregnant: bool | None = None
    history: tuple[str, ...] = ()
    medicines: tuple[str, ...] = ()
    duration: str | None = None  # one of kb duration choices
    severity: str | None = None  # mild | moderate | severe
    data_class: str = "personal"
    warning_signs: tuple[str, ...] = ()  # checklist ids the person ticked (kb "checklist")


def clean_text(text: str | None) -> tuple[str, list[str]]:
    """Plain text only, capped; returns the cleaned text and notes (never the text itself in any output)."""
    notes: list[str] = []
    t = unicodedata.normalize("NFKC", text or "")
    t = _INVISIBLE.sub(" ", t)
    t = re.sub(r"[\u2014\u2013]", " ", t)
    t = " ".join(t.split())
    if len(t) > MAX_TEXT:
        t = t[:MAX_TEXT]
        notes.append("text_truncated")
    if any(re.search(p, t, re.I) for p in kb()["injection_markers"]):
        notes.append("instructions_ignored")
    return t, notes


def clauses(text: str) -> list[str]:
    return [c.strip() for c in _CLAUSE.split(text.lower()) if c and c.strip()]


_NEG_WORD = re.compile(
    r"\b(?:no|without|denies|denied|never had|don'?t have|do not have|doesn'?t have|does not have|did not have|haven'?t had|not had|free of|negative for|nil)\b",
    re.I,
)
_NEG_NATIVE_WORD = re.compile(r"(?:^|\s)(?:లేదు|లేవు|లేదండి|नहीं|नही|ledu|ledhu|levu|nahi|nahin|nahee|nhi)(?=$|\s|[,.;!?।])", re.I)


def _span_negated(text: str, m: re.Match, rx: re.Pattern) -> bool:
    """ai4: negation INSIDE a matched span. Proximity patterns ("testicle .{0,40} sudden", "back .{0,80} numb") can
    run across a clause and swallow its own negation: "lump on my testicle, no sudden pain" (WD-H5-059), "back ache,
    bowels normal, no numbness" (WD-H5-061). The match is negated when (a) a negation word sits in its last clause at
    most three words before the end and is not part of the pattern itself (replacing it keeps the match), or (b) the
    span crosses a clause and its first clause carries a TE/HI negation word ("జ్వరం లేదు, ...", "बुखार नहीं, ...").
    A span that is not negated this way is kept (the safe direction)."""
    span = m.group(0)
    bounds = [b.end() for b in _CLAUSE.finditer(span)]
    tail_at = bounds[-1] if bounds else 0
    tail = span[tail_at:]
    cues = list(_NEG_WORD.finditer(tail))
    if cues:
        c = cues[-1]
        if len(tail[c.end() :].split()) <= 3:
            a, b = tail_at + c.start(), tail_at + c.end()
            if rx.search(span[:a] + "x" * (b - a) + span[b:]):
                return True
    if bounds:
        head = span[: bounds[0]]
        rx_inv = _neg_rx()[1] if _neg_rx() else None
        if _NEG_NATIVE_WORD.search(head) and not (rx_inv and rx_inv.search(head)):
            return True
    return False


def _positive_in(clause: str, rx: re.Pattern) -> bool:
    ends = [b.start() for b in _CLAUSE.finditer(clause)] + [len(clause)]
    for endpos in sorted(set(ends), reverse=True):  # a negated long span must not hide a shorter positive one
        for m in rx.finditer(clause, 0, endpos):
            if _NEG_CUE.search(clause[: m.start()]):
                continue
            if _native_negated(clause[: m.start()], clause[m.end() :], m.group(0)):
                continue
            if _span_negated(clause, m, rx):
                continue
            return True
    return False


def _positive(cl: list[str], patterns: list[str], whole: str, red: bool = False) -> bool:
    """A non-negated match in a clause; a pattern that spans clauses ("fever ... stiff neck") is read on the whole
    text. Red flags are always read on the whole text too (the safe direction: a clause split never hides one)."""
    for p in patterns:
        rx = re.compile(p, re.I)
        if any(_positive_in(c, rx) for c in cl):
            return True
        if rx.search(whole) and (red or not any(rx.search(c) for c in cl)) and _positive_in(whole.lower(), rx):
            return True
    return False


def _masked(text: str) -> str:
    """The text with negated phrases removed, for the existing safety.check (which has no negation)."""
    out = []
    for c in clauses(text):
        m = re.search(r"(?:\bno\b|\bwithout\b|\bdenies\b|\bnever had\b|\bdon'?t have\b|\bdo not have\b|\bdoesn'?t have\b|\bdoes not have\b|\bfree of\b|\bnegative for\b)", c)
        if m:
            rest = c[m.end() :].split()
            c = (c[: m.start()] + " " + " ".join(rest[4:])).strip()
        c = _mask_native(c)
        out.append(c)
    return ". ".join(out)


def _mask_native(clause: str) -> str:
    """Remove red-flag phrases that are negated in TE/HI/romanised form ("ఛాతీ నొప్పి లేదు", "सीने में दर्द नहीं है")
    together with their negation word, so the shared safety.check (no negation of its own) does not re-raise them.
    A phrase that is not negated, or that follows a stop or reduce verb, is kept (the safe direction)."""
    if _neg_rx() is None:
        return clause
    after_rx = _neg_rx()[0]
    spans: list[tuple[int, int]] = []
    for rf in kb()["red_flags"]:
        for p in rf["any"]:
            for m in re.finditer(p, clause, re.I):
                after = clause[m.end() :]
                if _native_negated(clause[: m.start()], after, m.group(0)):
                    n = after_rx.match(after) or _NEG_NATIVE_AFTER_V1.match(after)
                    spans.append((m.start(), m.end() + (n.end() if n else 0)))
    if not spans:
        return clause
    keep, last = [], 0
    for a, b in sorted(spans):
        if a >= last:
            keep.append(clause[last:a])
        last = max(last, b)
    keep.append(clause[last:])
    return " ".join(" ".join(keep).split())


def duration_days(text: str, choice: str | None) -> int | None:
    d = kb()["duration"]
    best = d["choices"].get(choice) if choice else None
    low = text.lower()
    units = "|".join(sorted((re.escape(u) for u in d["units"]), key=len, reverse=True))
    words = "|".join(d["words"])
    for m in re.finditer(rf"(?:(\d{{1,3}})|(?<![^\W\d_])({words}))\s*({units})", low):
        n = int(m.group(1)) if m.group(1) else d["words"][m.group(2)]
        days = n * d["units"][m.group(3)]
        best = days if best is None else max(best, days)
    for phrase, days in d.get("bare", {}).items():
        if phrase in low:
            best = days if best is None else max(best, days)
    for rx, days in ((r"\bsince yesterday\b", 1), (r"\bsince last week\b", 7), (r"\bsince last month\b", 30), (r"\bfor a long time\b", 30)):
        if re.search(rx, low):
            best = days if best is None else max(best, days)
    return best


def context_codes(ctx: Context) -> set[str]:
    codes = {h for h in ctx.history if h in HISTORY_CODES}
    mc = kb()["medicine_context"]
    for name in ctx.medicines:
        for w in re.findall(r"[a-z]+", (name or "").lower()):
            if w in mc:
                codes.add(mc[w])
    return codes


def _when_ok(when: dict | None, ctx: Context, codes: set[str], age_months: float | None) -> bool:
    if not when:
        return True
    if "pregnant" in when and bool(ctx.pregnant) != when["pregnant"]:
        return False
    if "history" in when and when["history"] not in codes:
        return False
    if "age_months_max" in when and (age_months is None or age_months >= when["age_months_max"]):
        return False
    if "age_years_max" in when and (ctx.age_years is None or ctx.age_years >= when["age_years_max"]):
        return False
    return True


# ---------------------------------------------------------------- evidence
@dataclass
class Hit:
    source: str  # symptom_red_flag | symptom | report
    id: str
    specialty: str
    urgency: str
    seriousness: str
    red_flag: str | None
    label: dict
    weights: dict[str, int] = field(default_factory=dict)
    docs: list[str] = field(default_factory=list)
    pregnancy_relevant: bool = False
    alternative: str | None = None


@dataclass
class ReportEvidence:
    """What a report analysis contributes (from P5.1 triage or a stored 14-answer result)."""

    specialty: str
    alternative: str | None
    urgency: str
    urgency_floor: str | None
    red_flags: list[str]
    why: str = ""
    doc_type: str | None = None


def _cooccur(cl: list[str], whole: str, rid: str) -> bool:
    """ai4: an order-free combination red flag (lexicon "red_flag_cooccur"): every group has a non-negated match
    somewhere in the description, in any order and at any distance (fever + flank pain + urinary burning or rigors =
    possible kidney infection; fever + confusion = possible sepsis). Only adds: it can raise, never lower."""
    groups = lexicon().get("red_flag_cooccur", {}).get(rid)
    if not groups:
        return False
    return all(_positive(cl, g, whole) for g in groups)


def red_flags(text: str, ctx: Context) -> list[Hit]:
    t, _ = clean_text(text)
    cl = clauses(t)
    codes = context_codes(ctx)
    months = ctx.age_years * 12 if ctx.age_years is not None else None
    hits: list[Hit] = []
    seen: set[str] = set()
    for rf in kb()["red_flags"]:
        if not _when_ok(rf.get("when"), ctx, codes, months):
            continue
        if _positive(cl, rf["any"], t, red=True) or _cooccur(cl, t, rf["id"]):
            hits.append(Hit("symptom_red_flag", rf["id"], rf["specialty"], rf["tier"], "emergency" if rf["tier"] == "emergency" else "high", rf["id"], rf["label"]))
            seen.add(rf["id"])
    ticked = {c["id"]: c["red_flag"] for c in kb()["checklist"]}
    for cid in ctx.warning_signs:
        rid = ticked.get(cid)
        if rid and rid not in seen:
            rf = next(x for x in kb()["red_flags"] if x["id"] == rid)
            hits.append(Hit("symptom_red_flag", rid, rf["specialty"], rf["tier"], "emergency" if rf["tier"] == "emergency" else "high", rid, rf["label"]))
            seen.add(rid)
    sfy = safety_check(_masked(t)) if t else None
    if sfy and sfy.emergency:
        rid = SAFETY_TO_RF.get(sfy.emergency_reason or "", "rf_unconscious")
        if rid not in seen:
            rf = next(x for x in kb()["red_flags"] if x["id"] == rid)
            hits.append(Hit("symptom_red_flag", rid, rf["specialty"], "emergency", "emergency", rid, rf["label"]))
    return hits


def symptom_hits(text: str, ctx: Context) -> tuple[list[Hit], int | None]:
    t, _ = clean_text(text)
    cl = clauses(t)
    codes = context_codes(ctx)
    months = ctx.age_years * 12 if ctx.age_years is not None else None
    days = duration_days(t, ctx.duration)
    hits = []
    for r in kb()["rules"]:
        if not _when_ok(r.get("when"), ctx, codes, months):
            continue
        if r.get("min_days") and (days is None or days < r["min_days"]):
            continue
        if r.get("max_days") and days is not None and days > r["max_days"]:
            continue
        if not _positive(cl, r["any"], t):
            continue
        if r.get("all") and not _positive(cl, r["all"], t):
            continue
        top = max(r["specialties"].items(), key=lambda kv: kv[1])[0]
        hits.append(
            Hit(
                "symptom",
                r["id"],
                top,
                r["urgency"],
                "moderate" if URGENCY_ORDER[r["urgency"]] >= 1 else "low",
                None,
                r["label"],
                dict(r["specialties"]),
                list(r.get("docs", [])),
                bool(r.get("pregnancy_relevant")),
                r.get("alternative"),
            )
        )
    return hits, days


# ---------------------------------------------------------------- the card
class ModelHook(Protocol):
    """Optional re-ranking among rule candidates (synthetic data only, $0). It sees rule ids and codes, never text,
    may only pick among the candidates, and never touches urgency, the floor or red flags."""

    def rerank(self, candidates: list[str], features: dict) -> list[str]: ...


class PersonalDataRefused(PermissionError):
    pass


def _detect_context(text: str, ctx: Context) -> Context:
    t, _ = clean_text(text)
    cl = clauses(t)
    if ctx.pregnant is None and ctx.sex != "male" and _positive(cl, [kb()["pregnant_text"]], t):
        ctx = Context(**{**ctx.__dict__, "pregnant": True})
    if ctx.age_years is None:
        m = _AGE_TEXT.search(t)
        if m:
            n = int(m.group(1))
            ctx = Context(**{**ctx.__dict__, "age_years": n if m.group(2).lower() == "year" else n / 12 if m.group(2).lower() == "month" else n / 52})
    if ctx.severity is None and _positive(cl, [kb()["severe_text"]], t):
        ctx = Context(**{**ctx.__dict__, "severity": "severe"})
    return ctx


def recommend(text: str | None, ctx: Context | None = None, lang: str = "en", report: ReportEvidence | None = None, hook: ModelHook | None = None) -> dict:
    """The Which Doctor card (schema ``p52.which_doctor.v1``) in ``lang``. Deterministic; no model unless a
    synthetic-only hook is given."""
    lang = lang if lang in LANGS else "en"
    ctx = ctx or Context()
    raw, notes = clean_text(text)
    ctx = _detect_context(raw, ctx)
    reds = red_flags(raw, ctx) if (raw or ctx.warning_signs) else []
    hits, days = symptom_hits(raw, ctx) if raw else ([], None)
    T = kb()["text"]
    why: list[str] = []

    # scores per specialty
    score: dict[str, int] = {}
    for h in hits:
        for s, w in h.weights.items():
            score[s] = score.get(s, 0) + w
    for h in reds:  # a 24-hour red flag also points to its own specialist
        if h.urgency != "emergency":
            score[h.specialty] = score.get(h.specialty, 0) + 3
    evidence: list = list(reds) + list(hits)
    if report is not None:
        w = 4 if report.red_flags or report.urgency == "emergency" else 3
        score[report.specialty] = score.get(report.specialty, 0) + w
        evidence.append(Hit("report", "report", report.specialty, report.urgency, "moderate", report.red_flags[0] if report.red_flags else None, {"en": ""}))
        if report.urgency_floor:
            evidence.append(Hit("report", "report_floor", report.specialty, report.urgency_floor, "high", "report_floor", {"en": ""}))

    gp_first = False
    order = list(kb()["specialties"])
    ranked = sorted(score.items(), key=lambda kv: (-kv[1], order.index(kv[0]) if kv[0] in order else 99))
    if not ranked:
        primary, alternative = "general_physician", None
        if not reds:
            gp_first = True
            why.append(_t(T["no_match"], lang))
    else:
        primary = ranked[0][0]
        others = [s for s, _ in ranked[1:] if s != primary]
        non_gp = [(s, v) for s, v in ranked if s != "general_physician"]
        if primary == "general_physician":
            gp_first = True
            alternative = non_gp[0][0] if non_gp else next((h.alternative for h in hits if h.alternative), None)
        elif len(non_gp) >= 2 and non_gp[0][1] == non_gp[1][1] and report is None:
            gp_first = True
            alternative = primary
            primary = "general_physician"
            why.append(_t(T["gp_first"], lang).format(alt=label(alternative, lang)))
        elif len([1 for s, v in non_gp if v >= 2]) >= 3 and report is None:
            alternative = "general_physician"
            primary = "internal_medicine"
        else:
            alternative = others[0] if others else ("general_physician" if primary != "general_physician" else None)
    if report is not None and not ranked[1:]:
        alternative = report.alternative if report.alternative != primary else alternative

    # context overlays
    if ctx.age_years is not None and ctx.age_years < 16 and primary not in ("pediatrics", "dentistry"):
        alternative = primary if primary not in ("general_physician", "internal_medicine") else alternative
        primary = "pediatrics"
        why.append(_t(T["child"], lang))
    if ctx.pregnant and (any(h.pregnancy_relevant for h in hits) or not hits) and primary != "obstetrics_gynecology":
        alternative = primary if primary != "general_physician" else alternative
        primary = "obstetrics_gynecology"
        why.append(_t(T["pregnancy"], lang))

    # urgency through the shared engine, then the floor
    urgency, _ser, floor, _sf, red_ids = engine.combine(evidence) if evidence else ("routine", "low", None, None, [])
    if ctx.severity == "severe" and (hits or report is not None):
        urgency = engine.at_least(urgency, "within_24_hours")
        why.append(_t(T["severe"], lang))
    urgency = engine.at_least(urgency, floor)
    emergency = any(h.urgency == "emergency" for h in reds) or (report is not None and report.urgency == "emergency" and bool(report.red_flags))

    if emergency:
        first = engine.top([h for h in reds if h.urgency == "emergency"]) if reds else None
        follow = first.specialty if first else (report.specialty if report else primary)
        if follow == "emergency_medicine":  # the follow-up doctor after emergency care
            follow = report.alternative if report is not None and report.alternative else (primary if primary != "emergency_medicine" else None)
        alternative = follow
        primary = "emergency_medicine"
        gp_first = False
        why.insert(0, _t(T["emergency_first"], lang))
    for h in reds:
        why.append(_t(T["warning_sign"], lang).format(label=_t(h.label, lang)))
    for h in sorted(hits, key=lambda h: -max(h.weights.values()))[:3]:
        why.append(_t(T["because"], lang).format(label=_t(h.label, lang)))
    if report is not None and report.why:
        why.append(report.why)
    sp = kb()["specialties"].get(primary)
    if sp:
        why.append(_t(sp["why"], lang))

    # model hook: synthetic only, re-ranks the candidates, never urgency
    model_used = None
    if hook is not None:
        if ctx.data_class != "synthetic":
            raise PersonalDataRefused("the model hook is for synthetic data only; personal data never goes to a model")
        cands = [primary] + [s for s, _ in ranked if s != primary]
        picked = [s for s in hook.rerank(list(cands), {"rule_ids": [h.id for h in reds + hits], "urgency": urgency}) if s in cands and s in SPECIALTIES]
        if picked and not emergency:
            if picked[0] != primary:
                alternative = primary
            primary = picked[0]
        model_used = "synthetic_hook"
        urgency = engine.at_least(urgency, floor)

    # documents and questions
    docs = []
    for code in kb()["specialty_documents"].get(primary, []) + [d for h in hits for d in h.docs] + ["medicine_list"]:
        if code not in docs:
            docs.append(code)
    qs = [_t(q, lang) for q in kb()["questions_base"]]
    for s in (primary, alternative):
        q = kb()["questions_specialty"].get(s or "")
        if q and _t(q, lang) not in qs:
            qs.append(_t(q, lang))
    follow_up = []
    if not emergency:
        weak = not hits or all(set(h.weights) <= {"general_physician"} for h in hits)
        if weak:
            follow_up += ["site", "associated"]
        if days is None and raw:
            follow_up.append("onset")
        if ctx.severity is None and raw:
            follow_up.append("severity")
        if not ctx.history and weak:
            follow_up.append("history")
    fu = {f["id"]: f["text"] for f in kb()["follow_up"]}
    tiers_rules = sorted({h.id for h in reds + hits})
    return {
        "schema": SCHEMA,
        "status": "emergency" if emergency else "recommendation",
        "emergency": {"show_first": True, "warning_signs": [_t(h.label, lang) for h in reds if h.urgency == "emergency"]} if emergency else None,
        "specialty": {"code": primary, "label": label(primary, lang)},
        "alternative": {"code": alternative, "label": label(alternative, lang)} if alternative and alternative != primary else None,
        "gp_first": gp_first,
        "urgency": {"tier": urgency, "text": _t(kb()["urgency_text"][urgency], lang)},
        "urgency_floor": floor,
        "why": list(dict.fromkeys(w for w in why if w))[:8],
        "matched": [{"rule_id": h.id, "label": _t(h.label, lang)} for h in reds + hits],
        "next_steps": [_t(x, lang) for x in kb()["next_steps"]["emergency" if emergency else urgency]],
        "questions": qs[:6],
        "documents": [_t(kb()["documents"][d], lang) for d in docs[:5]],
        "follow_up": [_t(fu[f], lang) for f in dict.fromkeys(follow_up)][:3],
        "directory_specialties": directory_labels(alternative if emergency and alternative else primary),
        "book_specialty": alternative if emergency and alternative else primary,
        "rule_ids": tiers_rules + (["report"] if report is not None else []),
        "red_flags": sorted(set(h.id for h in reds) | set(report.red_flags if report else [])),
        "kb_version": kb_version(),
        "review_status": REVIEW_STATUS,
        "language": lang,
        "translation_note": _t(T["translation_note"], lang) or None,
        "foot_line": _t(T["foot_line"], lang),
        "review_note": _t(T["review_note"], lang),
        "input_notes": notes,
        "model": model_used,
        "duration_days": days,
    }


# ---------------------------------------------------------------- report analysis reuse (answers 9 to 11)
def evidence_from_triage(tri, doc_type: str | None = None, why: str = "") -> ReportEvidence:
    """P5.1 triage (computed through ``engine``) as Which Doctor evidence."""
    return ReportEvidence(tri.specialty, tri.alternative, tri.urgency, tri.urgency_floor, list(tri.red_flags), why, doc_type)


def evidence_from_answers(answers: dict) -> ReportEvidence:
    """A stored 14-answer result (answers 9 to 11) as Which Doctor evidence."""
    a9 = answers.get("a9_specialist") or {}
    a10 = answers.get("a10_why_specialist") or {}
    a11 = answers.get("a11_urgency") or {}
    tier = a11.get("tier") or "routine"
    red = list(a11.get("red_flag_triggers") or [])
    spec = a9.get("primary") if a9.get("primary") in SPECIALTIES else "general_physician"
    alt = a9.get("alternative") if a9.get("alternative") in SPECIALTIES else None
    return ReportEvidence(spec, alt, tier, tier if red else None, red, (a10.get("text") or "") if a10.get("determinable", True) else "")


def card_from_triage(tri, doc_type: str | None = None, lang: str = "en", why: str = "") -> dict:
    """The Which Doctor card that is included automatically after every report analysis (requirement 5.7)."""
    return recommend(None, Context(), lang, report=evidence_from_triage(tri, doc_type, why))
