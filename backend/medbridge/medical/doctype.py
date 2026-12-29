"""Automatic document type detection (P5.1; owner section 3, requirements 1.13, 1.14, 1.20).

No manual category: the type comes from the document's own words. Evidence is scored from three places:

- the title lines (the lines near the top that are not the organisation's name, address or notice),
  with exact cues and a tolerant word match so a photo that lost a letter still counts;
- body cues anywhere in the text (section words, measurement names, abbreviations);
- result rows that the lab parser recognises (a lab table is strong evidence of a lab report).

Profiles live in ``data/medical/doc_types.json``. The list is open: a profile can be added there without
a code change, and when no profile has enough evidence the answer is type ``other`` with a free label
taken from the document's title line. A page with almost no written text is reported as not a written
report (a photo or a film); MedBridge never interprets the medical image itself (requirement 1.14).

Pure functions, no network, no model.
"""

from __future__ import annotations

import difflib
import json
import re
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path

from ..config import DATA_DIR
from .answers import DOC_TYPES

PROFILES_PATH = DATA_DIR / "medical" / "doc_types.json"
NOTICE_RX = re.compile(r"synthetic test document", re.I)
_ORG_RX = re.compile(r"\b(hospital|clinic|centre|center|institute|labs?|diagnostics?|care|kendra|health|imaging|scan|nursing home|medical college)\b", re.I)
_DOC_NOUN_RX = re.compile(r"\b(report|summary|letter|note|prescription|examination|test|study|profile|monitoring|record)\b", re.I)
_SKIP_TITLE_RX = re.compile(r"\b(phone|address|patient name|age:|sex:|report date|sample id|referred by|page \d)\b|https?://|@", re.I)
MIN_SCORE = 4.0  # below this no profile is trusted and the type is "other"
MIN_WRITTEN_CHARS = 60  # fewer letters than this (outside the notice) is not a written report


@dataclass(frozen=True)
class Profile:
    id: str
    label: str
    category: str
    title: tuple[re.Pattern, ...]
    title_words: tuple[str, ...]
    body: tuple[re.Pattern, ...]
    lab_rows: float = 0.0


@dataclass
class TypeResult:
    type: str  # an id from answers.DOC_TYPES, or "other"
    label: str
    confidence: float
    written_report: bool = True
    profile: str | None = None  # the profile id that won (may be outside DOC_TYPES)
    title: str | None = None
    scores: dict[str, float] = field(default_factory=dict)
    alternatives: list[tuple[str, float]] = field(default_factory=list)
    reason: str = ""


@lru_cache
def profiles(path: Path | None = None) -> tuple[Profile, ...]:
    raw = json.loads((path or PROFILES_PATH).read_text(encoding="utf-8"))
    out = []
    for t in raw["types"]:
        out.append(
            Profile(
                id=t["id"],
                label=t["label"],
                category=t.get("category", "other"),
                title=tuple(re.compile(p, re.I) for p in t.get("title", [])),
                title_words=tuple(w.lower() for w in t.get("title_words", [])),
                body=tuple(re.compile(p, re.I | re.M) for p in t.get("body", [])),
                lab_rows=float(t.get("lab_rows", 0.0)),
            )
        )
    return tuple(out)


def profiles_version(path: Path | None = None) -> str:
    return json.loads((path or PROFILES_PATH).read_text(encoding="utf-8"))["version"]


def written_text(pages: list[str]) -> str:
    return "\n".join(ln for p in pages for ln in p.splitlines() if not NOTICE_RX.search(ln))


def title_lines(pages: list[str], limit: int = 8) -> list[str]:
    """Lines near the top of page 1 that can carry the document's title (not the organisation or the notice)."""
    out = []
    lines = [ln.strip() for ln in (pages[0] if pages else "").splitlines() if ln.strip()]
    for i, ln in enumerate(lines[:limit]):
        if NOTICE_RX.search(ln) or _SKIP_TITLE_RX.search(ln):
            continue
        if i == 0 and not _DOC_NOUN_RX.search(ln):
            continue  # the first line is the organisation's name unless it reads like a title
        if _ORG_RX.search(ln) and not _DOC_NOUN_RX.search(ln):
            continue
        out.append(ln)
    return out


_OCR_DIGITS = str.maketrans({"0": "o", "1": "i", "5": "s", "8": "b"})


def ocr_letters(s: str) -> str:
    """Digits a reader puts inside a word (PRESCR1PTION, COL0NOSCOPY) read back as the letters they replaced;
    used only to match title words, never on values."""
    return re.sub(r"[A-Za-z0-9]*[A-Za-z][A-Za-z0-9]*", lambda m: m.group(0).translate(_OCR_DIGITS), s)


def _tokens(s: str) -> list[str]:
    return re.findall(r"[a-z][a-z-]{3,}", ocr_letters(s).lower())


def _count_lab_rows(pages: list[str]) -> int:
    from ..reports.parse import normalise_text, parse_line

    n = 0
    for p in pages:
        for ln in normalise_text(p).splitlines():
            v = parse_line(ln)
            if v is not None and v.test_id is not None and v.ref is not None:
                n += 1
    return n


def detect(pages: list[str], hints: dict | None = None) -> TypeResult:
    """The most likely document type with a confidence, alternatives and the evidence scores."""
    text = written_text(pages)
    letters = len(re.findall(r"[^\W\d_]", text))
    if letters < MIN_WRITTEN_CHARS:
        return TypeResult(
            "other",
            "picture without a written report",
            0.0,
            written_report=False,
            reason="almost no written text: a photo, a scan film or a blank page; the medical image itself is not interpreted",
        )
    titles = title_lines(pages)
    title_text = "\n".join(titles)
    title_fixed = ocr_letters(title_text)
    title_toks = _tokens(title_text)
    lab_rows = _count_lab_rows(pages)
    scores: dict[str, float] = {}
    for pr in profiles():
        s = 0.0
        hit_title = sum(1 for rx in pr.title if rx.search(title_text) or rx.search(title_fixed))
        if not hit_title and pr.title_words:
            # tolerant word match: a reader that dropped or swapped a letter still finds the title word
            hit_title = sum(1 for w in pr.title_words if any(difflib.SequenceMatcher(None, w, t).ratio() >= 0.84 for t in title_toks))
        s += 6.0 * min(hit_title, 2)
        hit_body = sum(1 for rx in pr.body if rx.search(text))
        s += 1.0 * min(hit_body, 6)
        if pr.lab_rows:
            s += min(pr.lab_rows * lab_rows, 8.0)
        scores[pr.id] = s
    # a urine report also has lab rows (pH, pus cells); its own title decides between the two
    if scores.get("urine_test", 0) >= 6 and scores.get("blood_test", 0) > 0 and not any(rx.search(title_text) for rx in _profile("blood_test").title):
        scores["blood_test"] = min(scores["blood_test"], scores["urine_test"] - 1)
    ranked = sorted(scores.items(), key=lambda kv: (-kv[1], kv[0]))
    best, best_s = ranked[0]
    second_s = ranked[1][1] if len(ranked) > 1 else 0.0
    title = titles[0] if titles else None
    if best_s < MIN_SCORE:
        return TypeResult(
            "other", _free_label(title), round(min(0.5, best_s / 10), 2), title=title, scores=scores, alternatives=ranked[:3], reason="no profile had enough evidence"
        )
    conf = best_s / (best_s + second_s) if best_s + second_s else 0.0
    conf = round(min(0.99, conf * min(1.0, best_s / 10.0) + (0.0 if best_s < 10 else 0.05)), 2)
    pr = _profile(best)
    if best in DOC_TYPES:
        return TypeResult(best, pr.label, conf, profile=best, title=title, scores=scores, alternatives=ranked[1:4])
    return TypeResult("other", pr.label, conf, profile=best, title=title, scores=scores, alternatives=ranked[1:4], reason="profile outside the schema list")


def _profile(pid: str) -> Profile:
    return next(p for p in profiles() if p.id == pid)


def _free_label(title: str | None) -> str:
    if not title:
        return "medical document (type not recognised)"
    t = re.sub(r"\s+", " ", title.split(" / ")[-1]).strip(" :.-")
    return (t[:60] or "medical document").lower()
