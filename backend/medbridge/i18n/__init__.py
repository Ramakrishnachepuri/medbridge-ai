"""Shared UI and answer strings in English, Telugu and Hindi (data/i18n.json)."""

from __future__ import annotations

import json
from functools import lru_cache
from typing import Literal

from ..config import DATA_DIR

Lang = Literal["en", "te", "hi"]
LANGS: tuple[Lang, ...] = ("en", "te", "hi")


@lru_cache
def _data() -> dict:
    return json.loads((DATA_DIR / "i18n.json").read_text(encoding="utf-8"))


def t(key: str, lang: str = "en", **kw: object) -> str:
    entry = _data()["strings"][key]
    text = entry.get(lang) or entry["en"]
    return text.format(**kw) if kw else text


def is_machine_translated(lang: str) -> bool:
    return lang != "en"
