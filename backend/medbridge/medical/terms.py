"""Term base schema for inline terminology explanations (P5.0; owner section 3, requirement 4.4).

There is no standalone "What It Means" screen. Each term found in an answer is explained inline, next
to the word, from this term base. Every entry is a draft written for MedBridge and stays marked
"awaiting clinician review" until a named clinician signs it; Telugu and Hindi entries additionally
await translator review. Nothing in this file is clinically validated.
"""

from __future__ import annotations

import json
import re
from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from ..config import DATA_DIR

TERMS_PATH = DATA_DIR / "medical" / "terms_en.json"

ReviewStatus = Literal["awaiting_clinician_review", "clinician_reviewed"]
Category = Literal["anatomy", "test", "measurement", "finding", "condition", "procedure", "abbreviation", "medicine", "general"]


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class LocalText(_Strict):
    term: str = Field(min_length=1, max_length=80)
    plain: str = Field(min_length=1, max_length=300, description="one or two short sentences in simple words")
    review: Literal["awaiting_translator_review", "translator_reviewed"] | None = None


class Review(_Strict):
    status: ReviewStatus = "awaiting_clinician_review"
    reviewer: str | None = None
    reviewed_at: str | None = None

    @model_validator(mode="after")
    def _signed(self):
        if self.status == "clinician_reviewed" and not (self.reviewer and self.reviewed_at):
            raise ValueError("a reviewed term needs a reviewer and a date")
        return self


class Term(_Strict):
    id: str = Field(pattern=r"^[a-z0-9][a-z0-9_]{1,60}$")
    category: Category
    en: LocalText
    te: LocalText | None = None
    hi: LocalText | None = None
    aliases: list[str] = Field(default_factory=list, description="other spellings and abbreviations as printed")
    review: Review = Field(default_factory=Review)


class TermBase(_Strict):
    version: str
    note: str
    terms: list[Term]

    @model_validator(mode="after")
    def _unique(self):
        ids, surfaces = set(), {}
        for t in self.terms:
            if t.id in ids:
                raise ValueError(f"duplicate term id {t.id}")
            ids.add(t.id)
            for s in [t.en.term, *t.aliases]:
                k = s.lower()
                if k in surfaces and surfaces[k] != t.id:
                    raise ValueError(f"surface {s!r} used by both {surfaces[k]} and {t.id}")
                surfaces[k] = t.id
        return self

    def ids(self) -> set[str]:
        return {t.id for t in self.terms}

    def get(self, term_id: str) -> Term | None:
        return next((t for t in self.terms if t.id == term_id), None)

    def find(self, text: str) -> list[tuple[str, str]]:
        """(term_id, surface as written) for terms found in an English text, longest surface first."""
        found: list[tuple[str, str]] = []
        taken: list[tuple[int, int]] = []
        for surface, tid in _surface_index(self):
            for m in re.finditer(rf"(?<![A-Za-z0-9]){re.escape(surface)}(?![A-Za-z0-9])", text, 0 if _is_abbrev(surface) else re.I):
                if any(a < m.end() and m.start() < b for a, b in taken):
                    continue
                taken.append((m.start(), m.end()))
                found.append((tid, m.group(0)))
        return found


def _is_abbrev(s: str) -> bool:
    return len(s) <= 6 and s.upper() == s and any(c.isalpha() for c in s)


def _surface_index(tb: TermBase) -> list[tuple[str, str]]:
    pairs = []
    for t in tb.terms:
        for s in [t.en.term, *t.aliases]:
            pairs.append((s, t.id))
    pairs.sort(key=lambda p: (-len(p[0]), p[0]))
    return pairs


def load_term_base(path: Path | None = None) -> TermBase:
    return TermBase.model_validate(json.loads((path or TERMS_PATH).read_text(encoding="utf-8")))


@lru_cache
def term_base() -> TermBase:
    return load_term_base()
