"""Citation verification: every claim must point to a source that was actually retrieved.

For each sentence of a draft answer:
  * no citation              -> removed (unless it is only advice to talk to a doctor or pharmacist)
  * citation not retrieved   -> removed (invalid citation)
  * cited source does not
    support the sentence     -> removed (unsupported claim)

Two hard rules come first: every number in the sentence must appear in the cited section, and
a word that appears nowhere in the knowledge base (for example "mangoes") must appear in the
cited section. Then support is measured two ways and either one is enough: the share of the sentence's content
words found in the cited section (>= 0.6), or the embedding similarity between the sentence and
its best matching sentence in that section (>= 0.75). Removed sentences are returned so the
UI can show what was taken out and why.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

from ..knowledge.store import Hit, KnowledgeBase
from ..models import Sentence
from .writer import protect_abbreviations, restore, split_sentences

WORD_SUPPORT = 0.6
EMBED_SUPPORT = 0.75
_CITE = re.compile(r"\[(\d+(?:\s*[,;]\s*\d+)*)\]")
_ADVICE = re.compile(r"\b(talk|speak|ask|check|consult|see)\b.{0,30}\b(doctor|provider|pharmacist|health ?care)\b", re.I)


@dataclass
class Verification:
    kept: list[Sentence] = field(default_factory=list)
    removed: list[Sentence] = field(default_factory=list)
    reasons: list[str] = field(default_factory=list)

    @property
    def total(self) -> int:
        return len(self.kept) + len(self.removed)


def _split_with_markers(answer: str) -> list[tuple[str, list[int]]]:
    # keep markers attached to the sentence they follow: "... sugar [1]. Next" or "... sugar. [1] Next"
    answer = protect_abbreviations(re.sub(r"\s+", " ", answer.replace("\n", " ")).strip())
    answer = re.sub(r"([.!?])\s*((?:\[\d+(?:\s*[,;]\s*\d+)*\]\s*)+)", r" \2\1 ", answer)
    out = []
    for s in re.split(r"(?<=[.!?])\s+", answer):
        s = s.strip()
        if not s:
            continue
        cites = sorted({int(n) for g in _CITE.findall(s) for n in re.split(r"[,;]", g)})
        text = re.sub(r"\s+([.!?])", r"\1", _CITE.sub("", s)).strip()
        text = restore(re.sub(r"\s{2,}", " ", text))
        if len(re.findall(r"[A-Za-z]", text)) >= 3:
            out.append((text, cites))
    return out


def verify(answer: str, hits: list[Hit], kb: KnowledgeBase) -> Verification:
    v = Verification()
    for text, cites in _split_with_markers(answer):
        if not cites:
            if _ADVICE.search(text):
                v.kept.append(Sentence(text=text, citations=[], supported=True, support_score=None))
            else:
                v.removed.append(Sentence(text=text, citations=[], supported=False))
                v.reasons.append("no_citation")
            continue
        valid = [c for c in cites if 1 <= c <= len(hits)]
        if not valid:
            v.removed.append(Sentence(text=text, citations=cites, supported=False))
            v.reasons.append("invalid_citation")
            continue
        cited_text = " ".join(hits[c - 1].chunk.text for c in valid)
        missing_numbers = [n for n in re.findall(r"\d+(?:\.\d+)?", text) if not re.search(rf"(?<![\d.]){re.escape(n)}(?![\d])", cited_text)]
        unknown_terms = kb.unknown_terms(text, cited_text)
        if missing_numbers or unknown_terms:
            v.removed.append(Sentence(text=text, citations=valid, supported=False, support_score=0.0))
            v.reasons.append("unsupported")
            continue
        best = 0.0
        for c in valid:
            best = max(best, kb.support(text, hits[c - 1].chunk.text))
        ok = best >= WORD_SUPPORT
        if not ok:
            for c in valid:
                sents = split_sentences(hits[c - 1].chunk.text) or [hits[c - 1].chunk.text]
                sim = kb.max_similarity(text, sents[:25])
                if sim >= EMBED_SUPPORT:
                    ok, best = True, max(best, sim)
                    break
        s = Sentence(text=text, citations=valid, supported=ok, support_score=round(best, 3))
        if ok:
            v.kept.append(s)
        else:
            v.removed.append(s)
            v.reasons.append("unsupported")
    return v
