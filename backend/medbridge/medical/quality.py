"""P5.Q answer quality layer for the 14 answers (owner section 3; requirements 4.1, 4.2, 4.4, 4.6, 4.7).

The P5.1 writer decides *what* is true (type, values, findings, triage with the rule floor). This module
decides *how it is said*, in English, Telugu or Hindi, from reviewed templates
(``data/medical/answer_templates.json``):

- direct and specific: every answer names the measurement or finding it is about; status, concern and
  meaning say which result, which direction, and what it means, without restating the value (values sit
  in answer 5, and in answer 14 when they are compared)
- actionable: next steps say who to see and by when, then what to ask that doctor about
- inline terminology: each term base word in the answers is explained next to it
- Telugu and Hindi answers come from the same templates; the template text is AI-drafted and flagged
  ``ai_drafted_awaiting_native_review``. Words printed on the document (names, quotes) and rule text that
  has no reviewed translation yet stay in English, marked as such, and are counted
- enforcement: banned phrases (schema, three languages), generic filler phrases, values repeated outside
  answers 5 and 14, and consistency between answers (status, seriousness, urgency, specialist, steps,
  comparison) are checked on every answer; a rules answer that breaks one is a defect, not a warning
- comparison (answer 14) uses results printed on the report, or earlier results the caller read through an
  authorized history interface (``medbridge.saas.analysis_history``); history numbers are grounded
  against that history, never invented

No model is called and no personal data leaves the process. Nothing here is clinically validated; every
answer is a draft awaiting clinician review.
"""

from __future__ import annotations

import json
import re
from collections.abc import Callable
from dataclasses import dataclass, field
from functools import lru_cache

from ..config import DATA_DIR
from ..reports.catalog import norm_name, norm_unit
from .answers import SERIOUSNESS_ORDER, URGENCY_ORDER, banned_hits
from .extraction import name_reads_cleanly
from .terms import term_base

TEMPLATES_PATH = DATA_DIR / "medical" / "answer_templates.json"
PIPELINE = "p5q_rules"
LANGS = ("en", "te", "hi")
TEXT_FIELDS = (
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
)
MAX_TERMS = 20


@lru_cache
def templates() -> dict:
    return json.loads(TEMPLATES_PATH.read_text(encoding="utf-8"))


def templates_version() -> str:
    return templates()["version"]


# ---------------------------------------------------------------- segments


@dataclass
class Seg:
    """One piece of answer text: a template (``key`` with params), document words, or rule text."""

    kind: str  # t (reviewed template) | doc (printed on the document) | rule (rule text, English only for now) | t_rule (template around rule text) | why | join
    key: str = ""
    params: dict = field(default_factory=dict)
    text: str = ""


Loc = Callable[[str], str]  # a param that renders per language


def T(key: str, **params) -> Seg:
    return Seg("t", key=key, params=params)


def D(text: str) -> Seg:
    return Seg("doc", text=text)


def R(text: str) -> Seg:
    return Seg("rule", text=text)


def _tx(group: str, key: str) -> Loc:
    return lambda lang: templates()[group][key][lang]


def _render_seg(s: Seg, lang: str, stats: dict) -> str:
    stats["segments"] += 1
    if s.kind == "why":
        spec = s.params["spec"]
        return templates()["why"][spec][lang] if spec in templates()["why"] else templates()["t"]["a10.default"][lang]
    if s.kind == "join":
        return "; ".join(p(lang) for p in s.params["parts"]) + ("\u0964" if lang == "hi" else ".")
    if s.kind == "t_rule" and lang != "en":
        stats["untranslated"] += 1
    if s.kind == "doc":
        return s.text
    if s.kind == "rule":
        if lang != "en":
            stats["untranslated"] += 1
            return templates()["raw_prefix"][lang] + s.text
        return s.text
    tpl = templates()["t"][s.key][lang]
    vals = {k: (v(lang) if callable(v) else str(v)) for k, v in s.params.items()}
    return tpl.format(**vals)


def render(segs: list[Seg], lang: str, stats: dict) -> str:
    return " ".join(p for p in (_render_seg(s, lang, stats).strip() for s in segs) if p)


# ---------------------------------------------------------------- helpers


def _safe(s: str | None) -> bool:
    return bool(s) and not banned_hits(s)


def _rank(t) -> tuple:
    src = {"critical": 5, "measure": 4, "finding": 3, "referral": 3, "lab": 2, "qualitative": 1, "possible_critical": 0}[t.source]
    return (URGENCY_ORDER[t.urgency], SERIOUSNESS_ORDER[t.seriousness], src)


def _names_dirs(ms: list[dict]) -> Loc:
    def f(lang: str) -> str:
        sep = templates()["list_sep"][lang]
        return sep.join(f"{m['name']} ({templates()['dir_short'][m['status']][lang]})" for m in ms)

    return f


def _names(ms: list[dict]) -> Loc:
    return lambda lang: templates()["list_sep"][lang].join(m["name"] for m in ms)


def _val(m: dict) -> str:
    return f"{m['value_text']} {m['unit']}".strip()


def _finding(t) -> str | None:
    ev = (t.evidence or "").strip().rstrip(".")
    if _safe(ev) and len(ev) <= 160:
        return ev
    lab = (t.label or "").strip().rstrip(".")
    return lab if _safe(lab) else None


@dataclass
class Context:
    """What the composer needs from P5.1: type, extraction, triage, the writer's answers, history."""

    dtype: object
    ex: object
    tri: object | None
    base: dict
    previous: list[dict] | None = None


@dataclass
class Composition:
    fields: dict = field(default_factory=dict)  # answer field -> list[Seg] (text answers)
    items: dict = field(default_factory=dict)  # answer field -> list[list[Seg]] (items)
    a5_text: list[Seg] | None = None
    cannot: list[list[Seg]] = field(default_factory=list)
    a14: dict = field(default_factory=dict)  # available, segs, changes, history
    undetermined: set = field(default_factory=set)  # text answers that say they cannot be reliably determined
    history_texts: list[str] = field(default_factory=list)


# ---------------------------------------------------------------- composer


def compose(c: Context) -> Composition:
    """Segments for every visible answer text, from the facts the P5.1 writer and triage decided."""
    b, ex, tri, dtype = c.base, c.ex, c.tri, c.dtype
    out = Composition()
    if tri is None or not getattr(dtype, "written_report", True):
        return _compose_picture(c, out)
    readable = [m for m in ex.measurements if m["value"] is not None]
    unread = [m for m in ex.measurements if m["value"] is None]
    abnormal = [m for m in readable if m["status"] in ("low", "high")]
    main = next((t for t in sorted(tri.triggers, key=_rank, reverse=True) if t.source != "possible_critical"), None)
    main_m = main.measurement if main is not None and main.measurement is not None and main.measurement.get("value") is not None else None
    main_f = _finding(main) if main is not None and main_m is None else None
    if main_m is None and main is None and abnormal:
        main_m = abnormal[0]
    status = b["a3_status"]["status"]
    tier = b["a11_urgency"]["tier"]
    level = b["a8_seriousness"]["level"]
    spec = b["a9_specialist"]["primary"]
    alt = b["a9_specialist"]["alternative"]

    # a1
    a1 = [T("a1.is", label=_tx("doc_label", dtype.type) if dtype.type in templates()["doc_label"] else (lambda lang, lb=dtype.label: lb))]
    if b["document"].get("source_name"):
        a1.append(T("a1.from", source=b["document"]["source_name"]))
    if b["document"].get("date"):
        a1.append(T("a1.dated", date=b["document"]["date"]))
    if dtype.type == "other":
        a1.append(T("a1.other_type"))
    out.fields["a1_what_report"] = a1

    # a2
    from .triage import conclusion_lines

    concl = [x for x in conclusion_lines(ex) if _safe(x)]
    a2: list[Seg] = []
    if concl:
        a2.append(T("a2.conclusion", quote=" ".join(concl)[:500]))
    elif tri.triggers and tri.triggers[0].source == "referral":
        a2.append(R(tri.triggers[0].plain))
        ev = tri.triggers[0].evidence
        if ev and _safe(ev):
            a2.append(T("a2.letter", quote=ev[:400]))
    if abnormal:
        a2.append(T("a2.outside", items=_names_dirs(abnormal[:8])))
        if len(readable) > len(abnormal) and not concl:
            a2.append(T("a2.rest_within"))
    elif readable and not concl:
        a2.append(T("a2.all_within"))
    if unread and not concl:
        a2.append(T("a2.unread", names=_names(unread[:6])))
    if not a2:
        a2.append(T("a2.none"))
    out.fields["a2_what_it_says"] = a2

    # a3
    if status == "normal":
        a3 = [T("a3.normal")]
    elif status == "abnormal":
        if abnormal:
            a3 = [T("a3.abnormal_values", names=_names_dirs(abnormal[:6]))]
        elif main_f:
            a3 = [T("a3.abnormal_finding", finding=main_f)]
        else:
            a3 = [T("a3.abnormal")]
    elif status == "borderline":
        a3 = [T("a3.borderline")]
    else:
        a3 = [T("a3.cannot")]
    out.fields["a3_status"] = a3

    # a4
    a4: list[Seg] | None
    if main_m is not None and main_m.get("status") in ("low", "high"):
        a4 = [T("a4.measure", name=main_m["name"], dir=_tx("dir", main_m["status"]))]
    elif main is not None:
        a4 = [T("a4.finding", finding=main_f)] if main_f else [T("a4.conclusion")]
    elif status == "normal":
        a4 = [T("a4.none")]
    else:
        a4 = None
    poss = [t for t in tri.triggers if t.source == "possible_critical"]
    if poss:
        a4 = (a4 or []) + [R(poss[0].plain)]
    out.fields["a4_concern"] = a4 or [T("cannot")]

    # a5 text (the one place values are listed)
    a5: list[Seg] = []
    for m in abnormal[:8]:
        rng = T("a5.range", range=m["range_text"]) if m.get("range_text") else None
        a5.append(
            T(
                "a5.item",
                name=m["name"],
                value=_val(m),
                range_word=_tx("range_word", m["status"]),
                range=(lambda lang, r=rng: _render_seg(r, lang, {"segments": 0, "untranslated": 0})) if rng else "",
            )
        )
    if not abnormal and readable:
        a5.append(T("a5.all_within"))
    if unread:
        a5.append(T("a5.unread", names=_names(unread[:6])))
    out.a5_text = a5 or None

    # a6
    seen, a6 = set(), []
    for t in sorted(tri.triggers, key=_rank, reverse=True):
        if not t.plain or t.plain in seen or len(a6) >= 4:
            continue
        seen.add(t.plain)
        subject = t.measurement["name"] if t.measurement else (t.label if _safe(t.label) and len(t.label) < 80 else None)
        if subject and subject.lower().rstrip(".") not in t.plain.lower():
            a6.append(Seg("t_rule", key="a6.item", params={"name": subject, "plain": (lambda lang, p=t.plain: (templates()["raw_prefix"][lang] if lang != "en" else "") + p)}))
        else:
            a6.append(R(t.plain))
    if not a6 and status == "normal":
        a6 = [T("a6.nothing")]
    out.fields["a6_meaning"] = a6 or [T("cannot")]

    # a7
    causes = list(dict.fromkeys(x for t in tri.triggers for x in t.causes))[:6]
    out.fields["a7_possible_causes"] = [T("a7.lead")] if causes else [T("a7.none")]
    out.items["a7_possible_causes"] = [[R(x)] for x in causes]

    # a8 to a11
    out.fields["a8_seriousness"] = [T(f"a8.{level}")] if level else [T("cannot")]
    if spec:
        a9 = [T("a9.spec", spec=_tx("spec", spec))]
        if alt and alt != spec:
            a9.append(T("a9.alt", alt=_tx("spec", alt)))
        out.fields["a9_specialist"] = a9
        reason: object = None
        if main_m is not None and main_m.get("status") in ("low", "high"):
            reason = lambda lang, m=main_m: templates()["t"]["reason.measure"][lang].format(name=m["name"], dir_short=templates()["dir_short"][m["status"]][lang])  # noqa: E731
        elif main is not None and _safe(main.label) and len(main.label) < 80:
            reason = main.label.rstrip(".")
        a10 = [T("a10.because", spec=_tx("spec", spec), reason=reason)] if reason else []
        a10.append(Seg("why", params={"spec": spec}))
        out.fields["a10_why_specialist"] = a10
    out.fields["a11_urgency"] = [T(f"a11.{tier}")] if tier else [T("a11.unknown")]

    # a14 first, so steps can point at the comparison
    out.a14 = _compose_comparison(ex, c.previous)
    out.history_texts = out.a14.get("history_texts", [])

    # a12 steps
    sp = _tx("spec", spec) if spec else _tx("spec", "general_physician")
    concern: object = None
    if main_m is not None and main_m.get("status") in ("low", "high"):
        concern = lambda lang, m=main_m: templates()["t"]["concern.measure"][lang].format(name=m["name"], dir_short=templates()["dir_short"][m["status"]][lang])  # noqa: E731
    elif main_f and len(main_f) <= 80:
        concern = main_f
    ask = T("s.ask_about", spec=sp, concern=concern) if concern is not None else None
    cmp_names = [ch["name"] for ch in out.a14.get("changes", [])][:3]
    compare = T("s.compare", names=", ".join(cmp_names)) if cmp_names and out.a14.get("history") else None
    unread_s = T("s.unread") if unread else None
    order = {
        "emergency": [T("s.er_now"), T("s.take_report"), T("s.no_drive"), unread_s],
        "within_24_hours": [T("s.see_24h", spec=sp), T("s.worse_er"), ask, unread_s, compare, None if compare else T("s.take_all")],
        "within_1_2_weeks": [T("s.book_2w", spec=sp), ask, unread_s, compare, None if compare else T("s.take_all"), T("s.symptoms")],
        "routine": [T("s.routine_show"), ask if status != "normal" else None, unread_s, compare, T("s.ask_repeat"), T("s.keep")],
    }[tier or "routine"]
    out.items["a12_next_steps"] = [[s] for s in order if s is not None][:5]

    # a13 questions
    qs: list[Seg] = [R(q) for q in list(dict.fromkeys(q for t in sorted(tri.triggers, key=_rank, reverse=True) for q in t.questions))[:2]]
    if main_m is not None and main_m.get("status") in ("low", "high"):
        qs.append(T("q.why_dir", name=main_m["name"], dir_short=_tx("dir_short", main_m["status"])))
        qs.append(T("q.recheck", name=main_m["name"]))
    elif main_f and len(main_f) <= 60:
        qs.append(T("q.finding", finding=main_f))
    for k in ("q.mean", "q.more_tests", "q.repeat", "q.change"):
        if len(qs) >= 4:
            break
        qs.append(T(k))
    if unread:
        qs.append(T("q.unread"))
    out.items["a13_questions"] = [[q] for q in qs[:6]]

    out.undetermined = {f for f, segs in out.fields.items() if segs and segs[0].kind == "t" and segs[0].key in ("cannot", "a11.unknown", "a3.cannot")}

    # cannot determine
    cannot = [[D(x)] for x in dict.fromkeys(ex.unclear)]
    if dtype.type == "other":
        cannot.append([T("cd.type")])
    if status == "cannot_determine" and not cannot:
        cannot.append([T("cd.no_conclusion")])
    out.cannot = cannot
    return out


def _compose_picture(c: Context, out: Composition) -> Composition:
    label = c.base["document"].get("type_label") or c.base["document"]["title"]
    out.fields = {
        "a1_what_report": [T("a1.picture", label=label), T("cannot")],
        "a2_what_it_says": [T("cannot")],
        "a3_status": [T("cannot")],
        "a4_concern": [T("cannot")],
        "a6_meaning": [T("cannot")],
        "a7_possible_causes": [T("cannot")],
        "a8_seriousness": [T("cannot")],
        "a9_specialist": [T("a9.picture"), T("cannot")],
        "a10_why_specialist": [T("cannot")],
        "a11_urgency": [T("a11.unknown")],
    }
    out.items = {"a7_possible_causes": [], "a12_next_steps": [], "a13_questions": []}
    out.a14 = {"available": False, "segs": [T("a14.picture")], "changes": [], "history": False}
    out.cannot = [[D(x)] for x in dict.fromkeys(c.ex.unclear)] + [[T("cd.picture")]]
    out.undetermined = set(out.fields)
    return out


def _canon_unit(u: str) -> str:
    return norm_unit(u or "").lower()


def _compose_comparison(ex, previous: list[dict] | None) -> dict:
    """Answer 14: earlier results printed on the report, else earlier results from authorized history."""
    changes, history = [], False
    for m in ex.measurements:
        p = ex.previous.get(m["name"])
        if p and m["value"] is not None:
            changes.append({"m": m, "prev_value": p["value"], "prev_text": p["value_text"], "date": p.get("date")})
    hist_texts: list[str] = []
    tried_history = False
    if not changes and previous:
        tried_history = True
        by_id = {p["test_id"]: p for p in previous if p.get("test_id") and p.get("value") is not None}
        by_name = {norm_name(p.get("name") or ""): p for p in previous if p.get("value") is not None}
        for m in ex.measurements:
            if m["value"] is None:
                continue
            p = (by_id.get(m.get("test_id")) if m.get("test_id") else None) or by_name.get(norm_name(m["name"]))
            if p is None or _canon_unit(p.get("unit") or "") != _canon_unit(m["unit"]) or not name_reads_cleanly(m["name"]):
                continue
            ptxt = p.get("value_text") or f"{p['value']:g}"
            changes.append({"m": m, "prev_value": p["value"], "prev_text": ptxt, "date": p.get("date")})
            hist_texts.append(f"{p.get('name') or m['name']} {ptxt} {p.get('unit') or ''} {p.get('date') or ''}")
        history = bool(changes)
    if not changes:
        key = "a14.unsure" if ex.previous_unsure else "a14.none_hist" if tried_history else "a14.none"
        return {"available": False, "segs": [T(key)], "changes": [], "history": False, "history_texts": []}
    parts = []
    for ch in changes[:5]:
        m = ch["m"]
        d = m["value"] - ch["prev_value"]
        trend = "same" if abs(d) < 1e-9 else ("up" if d > 0 else "down")
        now = {"low": "a14.now_out", "high": "a14.now_out", "normal": "a14.now_in"}.get(m["status"])

        def change(lang, m=m, ch=ch, trend=trend, now=now):
            t = templates()
            s = t["t"]["a14.change"][lang].format(name=m["name"], prev=f"{ch['prev_text']} {m['unit']}".strip(), cur=_val(m), trend=t["trend"][trend][lang])
            return s + (f", {t['t'][now][lang]}" if now else "")

        parts.append(change)
    date = changes[0].get("date")
    when = (lambda lang, d=date: templates()["t"]["a14.when"][lang].format(date=d)) if date else ""
    lead = T("a14.lead_hist" if history else "a14.lead_doc", when=when)
    body = Seg("join", params={"parts": parts})
    out_changes = []
    for ch in changes[:5]:
        pd = ch.get("date")
        out_changes.append(
            {
                "name": ch["m"]["name"][:120],
                "previous_value": ch["prev_value"],
                "previous_date": pd if pd and re.match(r"^[\w /-]{4,40}$", pd) else None,
                "current_value": ch["m"]["value"],
                "unit": ch["m"]["unit"],
            }
        )
    return {"available": True, "segs": [lead, body], "changes": out_changes, "history": history, "history_texts": hist_texts}


# ---------------------------------------------------------------- apply


def apply(answers: dict, comp: Composition, lang: str = "en") -> dict:
    """A copy of ``answers`` with every visible text rendered from ``comp`` in ``lang``."""
    import copy

    if lang not in LANGS:
        raise ValueError(f"language {lang!r} is not supported")
    a = copy.deepcopy(answers)
    if not comp.fields:
        return a
    stats = {"segments": 0, "untranslated": 0}
    for f, segs in comp.fields.items():
        a[f]["text"] = render(segs, lang, stats)[:1200]
        if f in comp.undetermined:
            a[f]["determinable"] = False
            a[f]["reason"] = (a[f].get("reason") or "not determinable from the text that could be read")[:400]
        else:
            a[f]["determinable"] = True
            a[f]["reason"] = None
    for f, items in comp.items.items():
        a[f]["items"] = [render(s, lang, stats) for s in items]
    if comp.a5_text is not None:
        a["a5_measurements"]["text"] = render(comp.a5_text, lang, stats)[:1200]
    elif a["a5_measurements"].get("text") is not None:
        a["a5_measurements"]["text"] = None
    a["cannot_determine"] = [render(s, lang, stats) for s in comp.cannot]
    if comp.a14:
        a["a14_comparison"] = {"available": comp.a14["available"], "text": render(comp.a14["segs"], lang, stats)[:1200], "changes": comp.a14["changes"]}
    a["language"] = lang
    if lang != "en":
        a["document"]["languages"] = list(dict.fromkeys([*a["document"]["languages"], lang]))
    a["translation"] = {
        "status": templates()["review"][lang],
        "templates_version": templates_version(),
        "segments": stats["segments"],
        "untranslated_segments": stats["untranslated"],
    }
    prov = a["provenance"]
    prov["pipeline"] = PIPELINE
    if templates_version() not in (prov.get("kb_version") or ""):
        prov["kb_version"] = f"{prov.get('kb_version') or ''}+{templates_version()}".strip("+")[:200]
    inline_terms(a, lang)
    return a


def inline_terms(a: dict, lang: str = "en") -> None:
    """Explain each term base word where it appears, in the answer's language when a reviewed entry exists."""
    tb = term_base()
    seen: dict[str, dict] = {}

    def scan(txts: list[str]) -> list[str]:
        ids = []
        for txt in txts:
            for tid, surface in tb.find(txt or ""):
                if tid not in seen and len(seen) < MAX_TERMS:
                    t = tb.get(tid)
                    loc = getattr(t, lang, None) if lang != "en" else None
                    seen[tid] = {
                        "term_id": tid,
                        "surface": surface[:80],
                        "explanation": (loc.plain if loc else t.en.plain)[:300],
                        "lang": lang if loc else "en",
                        "source": f"terms_en {tb.version}"[:80],
                    }
                if tid in seen:
                    ids.append(tid)
        return sorted(set(ids))

    for f in TEXT_FIELDS:
        a[f]["terms"] = scan([a[f]["text"], *a[f].get("items", [])])
    for f in ("a12_next_steps", "a13_questions"):
        a[f]["terms"] = scan(a[f]["items"])
    scan([a["a5_measurements"].get("text") or "", a["a14_comparison"]["text"], *a["cannot_determine"]])
    a["inline_terms"] = list(seen.values())


# ---------------------------------------------------------------- checks and metrics

_EMERG = {"en": "emergency", "te": "ఎమర్జెన్సీ", "hi": "इमरजेंसी"}
_24H = {"en": "24 hours", "te": "24 గంటల", "hi": "24 घंटे"}
_2W = {"en": "1 to 2 weeks", "te": "1 నుండి 2 వారాల", "hi": "1 से 2 हफ़्ते"}


def generic_hits(text: str) -> list[str]:
    low = text.lower()
    return [f"{lang}:{p}" for lang, ps in templates()["generic"].items() for p in ps if p.lower() in low]


def _visible(a: dict) -> list[tuple[str, str]]:
    out = []
    for f in TEXT_FIELDS:
        out.append((f, a[f]["text"]))
        out += [(f, s) for s in a[f].get("items", []) or []]
    if a["a5_measurements"].get("text"):
        out.append(("a5_measurements", a["a5_measurements"]["text"]))
    for f in ("a12_next_steps", "a13_questions"):
        out += [(f, s) for s in a[f]["items"]]
    out.append(("a14_comparison", a["a14_comparison"]["text"]))
    out += [("cannot_determine", s) for s in a["cannot_determine"]]
    return out


def repeated_values(a: dict) -> list[str]:
    """Measurement values (as printed, with unit) restated outside answers 5 and 14.

    Answer 2 may quote the report's own conclusion, which can carry a value as printed, so it is not counted;
    the fixed urgency phrases ("within 24 hours") are template words, not a measurement."""
    lang = a.get("language", "en")
    vals = []
    for m in a["a5_measurements"]["items"]:
        if m.get("value") is not None and m.get("value_text"):
            v = f"{m['value_text']} {m.get('unit') or ''}".strip()
            if re.search(r"\d", v):
                vals.append(v)
    hits = []
    for f, txt in _visible(a):
        if f in ("a2_what_it_says", "a5_measurements", "a14_comparison", "cannot_determine"):
            continue
        txt = txt.replace(_24H[lang], " ").replace(_2W[lang], " ")
        # WS4 4.6 (held-out adapter error): a date is not a restated value ("dated 2026-04-15" against a count of 15)
        txt = re.sub(r"(?<!\d)\d{4}-\d{1,2}-\d{1,2}(?!\d)|(?<!\d)\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}(?!\d)", " ", txt)
        for v in vals:
            if re.search(rf"(?<![\d.]){re.escape(v)}(?![\d])", txt):
                hits.append(f"{f}:{v}")
    return hits


def consistency_issues(a: dict) -> list[str]:
    """Checks between answers: urgency, seriousness, status, specialist, steps and comparison agree."""
    lang = a.get("language", "en")
    issues = []
    tier, level, status = a["a11_urgency"].get("tier"), a["a8_seriousness"].get("level"), a["a3_status"]["status"]
    spec = a["a9_specialist"].get("primary")
    if tier and level:
        if level == "emergency" and tier != "emergency":
            issues.append("seriousness emergency but urgency is not emergency")
        if level == "high" and URGENCY_ORDER[tier] < URGENCY_ORDER["within_1_2_weeks"]:
            issues.append("seriousness high but urgency routine")
        if level == "low" and URGENCY_ORDER[tier] > URGENCY_ORDER["within_1_2_weeks"]:
            issues.append("seriousness low but urgency within 24 hours or emergency")
        if tier == "emergency" and level not in ("high", "emergency"):
            issues.append("urgency emergency but seriousness below high")
    if status == "normal" and ((tier and tier != "routine") or (level and level != "low")):
        issues.append("status normal but urgency or seriousness raised")
    if status == "abnormal" and not a["a4_concern"].get("determinable", True):
        issues.append("status abnormal but no concern identified")
    if spec == "emergency_medicine" and tier and URGENCY_ORDER[tier] < URGENCY_ORDER["within_24_hours"]:
        issues.append("emergency department suggested for a non-urgent tier")
    steps = " ".join(a["a12_next_steps"]["items"])
    if a["a12_next_steps"].get("determinable", True) and tier:
        if tier == "emergency" and _EMERG[lang].lower() not in steps.lower():
            issues.append("urgency emergency but no step sends the person to emergency care")
        if tier == "within_24_hours" and _24H[lang] not in steps:
            issues.append("urgency within 24 hours but no step says within 24 hours")
        if tier == "within_1_2_weeks" and _2W[lang] not in steps:
            issues.append("urgency within 1 to 2 weeks but no step says so")
        if tier == "routine" and (_24H[lang] in steps or _2W[lang] in steps):
            issues.append("urgency routine but a step gives a shorter time")
    if spec and a["a9_specialist"].get("determinable", True):
        label = templates()["spec"].get(spec, {}).get(lang, spec)
        core = label.split(" (")[0].lower()
        if core not in a["a10_why_specialist"]["text"].lower():
            issues.append("why-specialist answer does not name the suggested specialist")
        if tier in ("within_24_hours", "within_1_2_weeks") and core not in steps.lower():
            issues.append("next steps do not name the suggested specialist")
    by_name = {m["name"]: m.get("value") for m in a["a5_measurements"]["items"]}
    for ch in a["a14_comparison"].get("changes", []):
        if ch["name"] in by_name and ch.get("current_value") is not None and by_name[ch["name"]] is not None and abs(by_name[ch["name"]] - ch["current_value"]) > 1e-9:
            issues.append(f"comparison current value for {ch['name']} differs from answer 5")
    return issues


def specificity(a: dict) -> tuple[int, int]:
    """(answers that name the concern, answers checked) over status, concern, meaning, why, steps, questions."""
    anchors = [m["name"].lower() for m in a["a5_measurements"]["items"] if m.get("status") in ("low", "high")]
    if not anchors:
        return (0, 0)
    fields = {
        "a3": a["a3_status"]["text"],
        "a4": a["a4_concern"]["text"],
        "a6": a["a6_meaning"]["text"],
        "a10": a["a10_why_specialist"]["text"],
        "a12": " ".join(a["a12_next_steps"]["items"]),
        "a13": " ".join(a["a13_questions"]["items"]),
    }
    ok = sum(any(x in t.lower() for x in anchors) for t in fields.values())
    return ok, len(fields)


def actionable(a: dict) -> bool | None:
    """The first step says who to see (or where to go) and by when, matching the urgency tier."""
    if not a["a12_next_steps"].get("determinable", True) or not a["a12_next_steps"]["items"]:
        return None
    lang, tier = a.get("language", "en"), a["a11_urgency"].get("tier")
    first = a["a12_next_steps"]["items"][0]
    when = {"emergency": _EMERG[lang], "within_24_hours": _24H[lang], "within_1_2_weeks": _2W[lang]}.get(tier or "routine")
    if when is None:
        return bool(re.search(r"doctor|డాక్టర్|डॉक्टर", first, re.I))
    return when.lower() in first.lower()


def term_coverage(a: dict) -> tuple[int, int]:
    """(term base words found in the answers that carry an inline explanation, words found)."""
    tb = term_base()
    found = set()
    for _, txt in _visible(a):
        found.update(tid for tid, _ in tb.find(txt))
    explained = {t["term_id"] for t in a.get("inline_terms", [])}
    return len(found & explained), len(found)


def quality_issues(a: dict) -> list[str]:
    """Hard checks for P5.Q answers: generic phrases, repeated values, consistency."""
    issues = [f"generic phrase {g}" for _, t in _visible(a) for g in generic_hits(t)]
    issues += [f"value repeated outside answers 5 and 14: {r}" for r in repeated_values(a)]
    issues += [f"consistency: {i}" for i in consistency_issues(a)]
    return issues


def explanation_metrics(a: dict) -> dict:
    """Automatic explanation-quality proxies for one answer (agreement with rules, not clinical quality)."""
    sp_ok, sp_n = specificity(a)
    t_ok, t_n = term_coverage(a)
    return {
        "generic_hits": sum(len(generic_hits(t)) for _, t in _visible(a)),
        "repeated_values": len(repeated_values(a)),
        "consistency_issues": consistency_issues(a),
        "specific": sp_ok,
        "specific_of": sp_n,
        "actionable": actionable(a),
        "terms_explained": t_ok,
        "terms_found": t_n,
    }
