"""WS6 document intelligence (server port of frontend/src/saas/docintel/medical): shared helpers and the data files."""

from __future__ import annotations

import json
import re
from dataclasses import asdict, dataclass, field
from functools import lru_cache

from ...config import DATA_DIR

DI = DATA_DIR / "medical" / "docintel"


@lru_cache(maxsize=16)
def data(name: str) -> dict:
    return json.loads((DI / f"{name}.json").read_text(encoding="utf-8"))


def norm_lines(text: str) -> list[str]:
    t = text.replace("\r", "")
    t = re.sub("[\u2212\u2012\u2013\u2014\u2015]", "-", t)
    t = re.sub("[\u00a0\u2007\u202f\t]", " ", t)
    return [re.sub(r" {2,}", "  ", ln).strip() for ln in t.split("\n")]


def flat(s: str) -> str:
    return re.sub(r"\s+", " ", s).strip()


_NUM = re.compile(r"(?<![\w.])[-+]?\d+(?:\.\d+)?(?![\w.])")


def numbers(s: str) -> list[float]:
    return [float(m.group(0)) for m in _NUM.finditer(s)]


def rnd(n: float, d: int = 2) -> float:
    return round(n + 0.0, d)


def base_confidence(source: str | None, ocr: float | None) -> float:
    if source in ("pdf-text", "server"):
        return 0.95
    c = max(0.0, min(100.0, float(ocr))) / 100 if isinstance(ocr, (int, float)) else 0.7
    return rnd(min(0.9, c * 0.95), 2)


@dataclass
class Ctx:
    base: float
    unsure: set[str]

    def is_unsure(self, line: str | None) -> bool:
        return bool(line) and bool(self.unsure) and flat(line) in self.unsure


def ctx_of(source: str | None, ocr: float | None, unsure: list[str] | set[str] | None) -> Ctx:
    return Ctx(base_confidence(source, ocr), {flat(u) for u in (unsure or [])})


@dataclass
class Field:
    key: str
    value: str | None
    num: float | None
    unit: str | None
    status: str
    confidence: float
    line: str | None
    note: str | None = None

    def to_dict(self) -> dict:
        d = asdict(self)
        if d["note"] is None:
            d.pop("note")
        return d


def mkfield(key: str, value: str | None, line: str | None, c: Ctx, num: float | None = None, unit: str | None = None, status: str | None = None, note: str | None = None) -> Field:
    unsure = c.is_unsure(line)
    st = "missing" if value is None else "uncertain" if unsure else (status or "read")
    conf = 0.0 if value is None else min(0.4, c.base) if unsure else (min(0.5, c.base) if st == "uncertain" else c.base)
    return Field(key, value, num if st == "read" else None, unit, st, rnd(conf), flat(line) if line else None, note)


@dataclass
class SpiroRow:
    param: str
    label: str
    unit: str | None
    values: dict[str, float] = field(default_factory=dict)
    status: str = "read"
    confidence: float = 0.0
    line: str = ""
    note: str | None = None


@dataclass
class Section:
    key: str
    heading: str
    text: str
    confidence: float


@dataclass
class RxItem:
    line: str
    name: str | None
    strength: str | None
    form: str | None
    frequency: str | None
    duration: str | None
    instructions: str | None
    status: str
    confidence: float
