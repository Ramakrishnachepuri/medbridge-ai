"""Medicines (D29): the ``DrugKnowledge`` interface. Every answer names its source; an unknown name is answered
"not found", never with a guess (no fuzzy match, no closest brand).

Adapters (SAAS_DRUG_KNOWLEDGE_ADAPTER, default ``openfda_rxnorm``):
* ``openfda_rxnorm``   working  RxNorm (RxNav) and openFDA drug labels, public and keyless, through the existing
  medbridge.medicines.sources (cached; live only when LIVE_MEDICINE_APIS is true). Only a medicine name is sent,
  never a person.
* ``india_curated``    working  MedBridge's own reviewed list of Indian brands and generics. It ships empty: an
  entry is answered only once a clinician and a pharmacist have reviewed it (D36); until then every lookup is
  "not found".
* ``mock``             mock     fixed synthetic entries (tests)
* ``nlem_janaushadhi`` needs written confirmation of reuse terms before it is built (D29): disabled stub
* ``licensed_india``   needs paid activation (a licensed India drug database, after a quote): disabled stub
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from pathlib import Path

from .base import NotActivated, ProviderError

CURATED = Path(__file__).with_name("data") / "india_curated.json"


@dataclass(frozen=True)
class DrugInfo:
    found: bool
    query: str
    source: str  # always set, also for "not found"
    generic: str = ""
    brands: tuple[str, ...] = ()
    ingredients: tuple[str, ...] = ()
    uses: str = ""
    warnings: str = ""
    interactions: str = ""
    links: dict = field(default_factory=dict)


def normalise(name: str) -> str:
    n = re.sub(r"\s+", " ", (name or "").strip().lower())
    if not n or len(n) > 80 or not re.fullmatch(r"[a-z0-9][a-z0-9 ./+-]*", n):
        raise ProviderError("bad_name")
    return n


def _first(label: dict, key: str) -> str:
    v = label.get(key) or []
    return (v[0] if isinstance(v, list) and v else str(v or ""))[:1200]


class OpenFdaRxNorm:
    name = "openfda_rxnorm"
    source = "RxNorm (U.S. National Library of Medicine) and openFDA drug labels (U.S. FDA)"

    def __init__(self, live: bool | None = None):
        self.live = live

    def lookup(self, name: str) -> DrugInfo:
        from ...medicines import sources

        q = normalise(name)
        try:
            data, _origin = sources.get_medicine(q, live=self.live)
        except sources.SourceError as e:
            raise ProviderError("source_unavailable") from e
        rx, fda = (data or {}).get("rxnav") or {}, (data or {}).get("openfda") or {}
        if not (rx.get("found") or fda.get("found")):
            return DrugInfo(False, q, self.source)
        sec = fda.get("sections") or {}
        links = {"dailymed": fda.get("dailymed_url")} if fda.get("dailymed_url") else {}
        for ln in ((data.get("medlineplus") or {}).get("links") or [])[:1]:
            links["medlineplus"] = ln.get("url")
        return DrugInfo(
            True,
            q,
            self.source,
            generic=str(fda.get("generic_name") or (rx.get("ingredients") or [""])[0]).lower(),
            brands=tuple(rx.get("brands") or ())[:20],
            ingredients=tuple(rx.get("ingredients") or ())[:10],
            uses=_first(sec, "indications_and_usage"),
            warnings=_first(sec, "boxed_warning") or _first(sec, "warnings_and_cautions") or _first(sec, "warnings"),
            interactions=_first(sec, "drug_interactions"),
            links=links,
        )


class IndiaCurated:
    name = "india_curated"
    source = "MedBridge reviewed list (clinician and pharmacist review)"

    def __init__(self, path: Path = CURATED):
        rows = json.loads(path.read_text(encoding="utf-8"))["entries"]
        self.entries = {}
        for r in rows:
            if r.get("reviewed_by_clinician") and r.get("reviewed_by_pharmacist"):
                for n in [r["generic"], *r.get("brands", [])]:
                    self.entries[normalise(n)] = r

    def lookup(self, name: str) -> DrugInfo:
        q = normalise(name)
        r = self.entries.get(q)
        if r is None:
            return DrugInfo(False, q, self.source)
        return DrugInfo(
            True,
            q,
            self.source,
            generic=r["generic"],
            brands=tuple(r.get("brands", ())),
            ingredients=tuple(r.get("ingredients", ())),
            uses=r.get("uses", ""),
            warnings=r.get("warnings", ""),
        )


class MockDrugKnowledge:
    name = "mock"
    source = "Synthetic test data (not medical information)"
    ROWS = {"testamol": ("testamol", ("Testamol 500",), ("testamol",), "Synthetic entry for tests only.")}

    def lookup(self, name: str) -> DrugInfo:
        q = normalise(name)
        for generic, brands, ingr, uses in self.ROWS.values():
            if q == generic or q in (b.lower() for b in brands):
                return DrugInfo(True, q, self.source, generic=generic, brands=brands, ingredients=ingr, uses=uses)
        return DrugInfo(False, q, self.source)


class StubDrugKnowledge:
    def __init__(self, name: str):
        self.name = name
        self.source = name

    def lookup(self, name: str) -> DrugInfo:
        raise NotActivated(self.name)


def make(name: str, env: str):
    if name == "openfda_rxnorm":
        return OpenFdaRxNorm()
    if name == "india_curated":
        return IndiaCurated()
    if name == "mock":
        return MockDrugKnowledge()
    return StubDrugKnowledge(name)
