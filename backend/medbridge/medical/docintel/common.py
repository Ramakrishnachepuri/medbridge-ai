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


# One printed number cell of a table row, as printed ("2.0" stays "2.0"; "<0.70", "> 60", "<=5", "≥ 90" and "less than
# 1.0" keep their operator). A cell with an operator is a bound, not a measured number: shown as printed, never used as
# the number (WS6, owner 2027-01-01; same as frontend docintel/medical/text.ts cells).
_CELL = re.compile(r"(?<![\w.])(?:(<=|>=|≤|≥|<|>|less than|more than|greater than)\s?)?([-+]?\d+(?:\.\d+)?)(?![\w.])", re.I)
_OPS = {"≤": "<=", "≥": ">=", "less than": "<", "more than": ">", "greater than": ">"}


def cells(s: str) -> list[tuple[str, float, str | None]]:
    out = []
    for m in _CELL.finditer(s):
        w = (m.group(1) or "").lower()
        op = _OPS.get(w, w) or None
        n = re.sub(r"^([-+]?)0+(?=\d)", r"\1", m.group(2))  # decimals as printed ("2.0"); zero padding ("02.24") dropped
        text = ((m.group(1) if m.group(1)[0] in "<>≤≥" else m.group(1) + " ") + n) if m.group(1) else n
        out.append((text, float(m.group(2)), op))
    return out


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
    picture: bool = False  # read from a photo or scan (OCR): the spirometry cross-cell and cross-row checks apply

    def is_unsure(self, line: str | None) -> bool:
        return bool(line) and bool(self.unsure) and flat(line) in self.unsure


def ctx_of(source: str | None, ocr: float | None, unsure: list[str] | set[str] | None) -> Ctx:
    return Ctx(base_confidence(source, ocr), {flat(u) for u in (unsure or [])}, source == "ocr")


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
    printed: dict[str, str] | None = None  # each read cell as printed; a cell with an operator has no number in values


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
