"""P5.4: where medicine information comes from, with each source's licence (requirements 3.2, 3.10, 3.12).

Only sources usable at $0 under a clear licence give text to a person; a source that needs a licence has
an adapter here that stays off ("paid/licensed activation") until a licence is bought and configured. No
page is scraped. Every piece of text carries its citation, and every view says it awaits pharmacist review.

Sources (``SOURCES`` below is the register the report prints):

* ``openfda_label``: U.S. FDA drug labels through openFDA. Public domain, CC0 1.0 (open.fda.gov/license).
  Read from the project's cache (``data/cache/medicines``, filled by ``medbridge.medicines.sources``); U.S.
  labels can differ from Indian labelling, which the view says.
* ``rxnorm_names``: RxNorm normalized names and codes from NLM RxNav. Public domain (NLM RxNorm terms of
  service); NLM acknowledgement requested. Used for ingredient and U.S. brand names only.
* ``medlineplus_link``: MedlinePlus drug pages are licensed (ASHP); only the link is shown, never the text.
* ``project_lexicon``: generic names written for this project (``data/medical/medicine_lexicon.json``).
* ``licensed_india_brands``: Indian brand to generic data (for example CIMS, MIMS or a pharmacy database)
  needs a commercial licence; quote not obtained. Adapter only, off.
* ``synthetic_reference``: the synthetic test set (``data/medical/medicine_reference_synthetic.json``),
  only for data class ``synthetic``.

Interactions are rule-based: a pair is listed when a source says so (for the FDA label: one medicine's label
text names the other medicine or its class, ``medbridge.medicines.assistant.label_mentions``), with the
citation. A missing pair never means "safe".
"""

from __future__ import annotations

import itertools
import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Protocol

ROOT = Path(__file__).resolve().parents[3]
SYNTHETIC_REF = ROOT / "data" / "medical" / "medicine_reference_synthetic.json"
REVIEW_STATUS = "awaiting pharmacist review"

SOURCES = [
    {
        "id": "openfda_label",
        "name": "openFDA drug labels (U.S. Food and Drug Administration)",
        "licence": "public domain, CC0 1.0 Universal",
        "licence_url": "https://open.fda.gov/license/",
        "status": "working at $0 (cached copy; live lookups only where LIVE_MEDICINE_APIS is on)",
        "used_for": "uses, side effects, precautions, label interaction text",
        "note": "U.S. labels; Indian labelling can differ",
    },
    {
        "id": "rxnorm_names",
        "name": "RxNorm normalized names and codes (U.S. National Library of Medicine, RxNav)",
        "licence": "public domain (RxNorm terms of service); NLM acknowledgement requested; full release needs a free UMLS licence",
        "licence_url": "https://www.nlm.nih.gov/research/umls/rxnorm/docs/termsofservice.html",
        "status": "working at $0 (cached copy)",
        "used_for": "ingredient names, U.S. brand names",
        "note": "This product uses publicly available data courtesy of the U.S. National Library of Medicine (NLM); NLM does not endorse it",
    },
    {
        "id": "medlineplus_link",
        "name": "MedlinePlus drug pages",
        "licence": "page text licensed (ASHP); link only",
        "licence_url": "https://medlineplus.gov/medlineplus-connect/technical-information/",
        "status": "link only",
        "used_for": "a link for further reading",
        "note": "text never copied",
    },
    {
        "id": "project_lexicon",
        "name": "MedBridge generic name list",
        "licence": "written for this project (generic names are facts)",
        "licence_url": None,
        "status": "working at $0",
        "used_for": "checking that a read name is a known generic name",
        "note": "copied from frontend/src/app/lib/rxLexicon.ts RX_GENERICS",
    },
    {
        "id": "licensed_india_brands",
        "name": "Indian brand and medicine database (licensed provider to be chosen)",
        "licence": "commercial licence required; quote not obtained",
        "licence_url": None,
        "status": "paid/licensed activation (adapter built, off)",
        "used_for": "Indian brand to generic, Indian label text, interactions",
        "note": "no scraping; owner decision D8 and D29",
    },
    {
        "id": "synthetic_reference",
        "name": "MedBridge synthetic medicine reference (tests only)",
        "licence": "written for this project; synthetic",
        "licence_url": None,
        "status": "tests and synthetic evaluation only",
        "used_for": "invented -SYN brands, placeholder text, three placeholder interaction rules",
        "note": "not medical information",
    },
]


class LicensedSourceDisabled(RuntimeError):
    """The source needs a licence that is not configured (paid/licensed activation)."""


@dataclass
class Info:
    generic: str
    purpose: list[dict] = field(default_factory=list)  # {"text", "source", "url"}
    side_effects: list[dict] = field(default_factory=list)
    precautions: list[dict] = field(default_factory=list)
    links: list[dict] = field(default_factory=list)
    sources: list[str] = field(default_factory=list)
    review_status: str = REVIEW_STATUS


class MedicineSource(Protocol):
    id: str

    def brand_to_generic(self, brand: str) -> str | None: ...

    def strengths(self, generic: str) -> list[tuple[float, str]] | None: ...

    def info(self, generic: str) -> Info | None: ...

    def interactions(self, generics: list[str]) -> list[dict]: ...


class SyntheticReferenceSource:
    """The synthetic set; refuses to serve anything but synthetic data."""

    id = "synthetic_reference"

    def __init__(self, data_class: str = "synthetic", path: Path = SYNTHETIC_REF):
        if data_class != "synthetic":
            raise LicensedSourceDisabled("the synthetic reference serves synthetic data only")
        d = json.loads(path.read_text(encoding="utf-8"))
        self._meds = {m["generic"].lower(): m for m in d["medicines"]}
        self._brands = {m["brand"].lower(): m["generic"] for m in d["medicines"]}
        self._rules = d["interaction_rules"]

    def brand_to_generic(self, brand: str) -> str | None:
        return self._brands.get(brand.lower())

    def strengths(self, generic: str) -> list[tuple[float, str]] | None:
        m = self._meds.get(generic.lower())
        return [(float(v), u) for v, u in m["strengths"]] if m else None

    def info(self, generic: str) -> Info | None:
        m = self._meds.get(generic.lower())
        if not m:
            return None
        cite = {"source": self.id, "url": None, "id": m["citation"]["id"]}
        return Info(
            generic=m["generic"],
            purpose=[{"text": m["purpose"], **cite}],
            side_effects=[{"text": t, **cite} for t in m["side_effects"]],
            precautions=[{"text": t, **cite} for t in m["precautions"]],
            sources=[self.id],
        )

    def interactions(self, generics: list[str]) -> list[dict]:
        have = {g.lower() for g in generics}
        out = []
        for r in self._rules:
            if r["a"].lower() in have and r["b"].lower() in have:
                out.append(
                    {"a": r["a"], "b": r["b"], "severity": r["severity"], "text": r["text"], "source": self.id, "rule_id": r["id"], "url": None, "review_status": REVIEW_STATUS}
                )
        return out


class OpenFdaLabelSource:
    """FDA label text from the project's cache (public domain). No brand mapping for India; no strengths list."""

    id = "openfda_label"

    def __init__(self, live: bool = False):
        self.live = live

    def brand_to_generic(self, brand: str) -> str | None:
        return None  # U.S. brand names are not Indian brands; India brands need the licensed source

    def strengths(self, generic: str) -> list[tuple[float, str]] | None:
        return None

    def info(self, generic: str) -> Info | None:
        from ..medicines.assistant import medicine_view

        v = medicine_view(generic.lower(), live=self.live)
        if not v.get("found") or not v.get("sections"):
            return None
        sec = v["sections"]

        def pick(key):
            return [{"text": it["text"], "source": self.id, "label_section": it.get("source"), "url": it.get("url")} for it in sec.get(key) or [] if it.get("text")][:3]

        info = Info(
            generic=generic,
            purpose=pick("uses"),
            side_effects=pick("side_effects"),
            precautions=pick("warnings"),
            links=[{"name": s["name"], "url": s["url"]} for s in v.get("sources") or []],
            sources=[self.id] + (["rxnorm_names"] if v.get("rxcui") else []),
        )
        return info if (info.purpose or info.side_effects or info.precautions) else None

    def interactions(self, generics: list[str]) -> list[dict]:
        from ..medicines.assistant import interactions

        out = []
        for p in interactions([g.lower() for g in generics], live=self.live):
            if not p.get("mentioned"):
                continue
            for who, items in (("a", p["a_label_mentions_b"]), ("b", p["b_label_mentions_a"])):
                for it in items[:2]:
                    if not it.get("text"):
                        continue  # a sentence with a dose in it is never shown (existing rule)
                    out.append(
                        {
                            "a": p["a"],
                            "b": p["b"],
                            "severity": "check",
                            "text": it.get("text", ""),
                            "source": self.id,
                            "rule_id": f"label_mentions:{p[who]}",
                            "url": it.get("url"),
                            "review_status": REVIEW_STATUS,
                        }
                    )
        return out


class LicensedBrandSource:
    """Adapter for a licensed Indian brand and medicine database. Off until a licence is configured."""

    id = "licensed_india_brands"

    def __init__(self, licence_key: str | None = None):
        self.licence_key = licence_key

    def _off(self):
        raise LicensedSourceDisabled("paid/licensed activation: no licensed Indian medicine database is configured")

    def brand_to_generic(self, brand: str) -> str | None:
        self._off()

    def strengths(self, generic: str) -> list[tuple[float, str]] | None:
        self._off()

    def info(self, generic: str) -> Info | None:
        self._off()

    def interactions(self, generics: list[str]) -> list[dict]:
        self._off()


def sources_for(data_class: str, *, licence_key: str | None = None) -> list:
    """The sources a read may use, in order. Synthetic data uses the synthetic set first; personal data never does.
    The licensed source joins only when a licence key is configured (it still refuses until activated)."""
    out: list = []
    if data_class == "synthetic":
        out.append(SyntheticReferenceSource())
    if licence_key:
        out.append(LicensedBrandSource(licence_key))
    out.append(OpenFdaLabelSource())
    return out


def _safe(src, fn: str, *a):
    try:
        return getattr(src, fn)(*a)
    except LicensedSourceDisabled:
        return None


def brand_to_generic(sources: list, brand: str) -> tuple[str | None, str | None]:
    for s in sources:
        g = _safe(s, "brand_to_generic", brand)
        if g:
            return g, s.id
    return None, None


def known_strengths(sources: list, generic: str) -> list[tuple[float, str]] | None:
    for s in sources:
        st = _safe(s, "strengths", generic)
        if st:
            return st
    return None


def medicine_info(sources: list, generic: str) -> Info | None:
    for s in sources:
        i = _safe(s, "info", generic)
        if i:
            return i
    return None


def interaction_checks(sources: list, generics: list[str]) -> dict:
    """Rule-based checks between the medicines named; every hit cites its source. Awaiting pharmacist review."""
    names = sorted({g for g in generics if g}, key=str.lower)
    hits: list[dict] = []
    seen = set()
    for s in sources:
        for h in _safe(s, "interactions", names) or []:
            key = (h["a"].lower(), h["b"].lower(), h["rule_id"])
            if key not in seen:
                seen.add(key)
                hits.append(h)
    return {
        "pairs_checked": len(list(itertools.combinations(names, 2))),
        "hits": hits,
        "review_status": REVIEW_STATUS,
        "note": "Only pairs a source names are listed; a pair that is not listed is not known to be safe. Ask your pharmacist or doctor.",
    }
