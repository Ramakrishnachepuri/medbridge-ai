"""Health topic information from MedlinePlus (SAAS_HEALTH_INFO_ADAPTER).

* ``medlineplus_local`` (functional, default): searches the MedlinePlus passages already cached in
  the repository (data/corpus/medlineplus.jsonl, the same corpus the doctor assistant cites). No
  network at all, so nothing about the question leaves the server.
* ``medlineplus_ws`` (functional, opt-in): the public MedlinePlus Web Service of the U.S. National
  Library of Medicine, https://wsearch.nlm.nih.gov/ws/query (free, "does not require registration or
  licensing"; English and Spanish; at most 85 requests per minute per IP; NLM recommends caching for
  12 to 24 hours; results must say they are from MedlinePlus.gov, without the MedlinePlus logo:
  https://medlineplus.gov/about/developers/webservices/, read 13 Dec 2026). Only the search words are
  sent: no user id, no cookie, no email parameter. Words are limited to letters, spaces and hyphens
  (no digits, no @), so a phone number, an id or a test value cannot be sent by mistake.
  The client keeps to 60 requests per minute and caches answers for 12 hours.
* ``mock`` (demo/test only): one fixed topic.
"""

from __future__ import annotations

import html
import re
import threading
import time
import xml.etree.ElementTree as ET
from dataclasses import dataclass, field

from ..adapters import AdapterRefused

ATTRIBUTION = "Information from MedlinePlus.gov, U.S. National Library of Medicine. Not medical advice."
WS_URL = "https://wsearch.nlm.nih.gov/ws/query"
_QUERY = re.compile(r"^[A-Za-z][A-Za-z \-']{1,79}$")
_TAG = re.compile(r"<[^>]+>")


def check_query(q: str) -> str:
    q = " ".join((q or "").split())
    if not _QUERY.match(q):
        raise AdapterRefused("query_not_allowed")
    return q


def _clean(s: str, n: int = 400) -> str:
    s = " ".join(html.unescape(_TAG.sub(" ", s or "")).split())
    return s if len(s) <= n else s[: n - 1].rsplit(" ", 1)[0] + "\u2026"


def _result(provider: str, topics: list[dict], lang: str, cached: bool = False, languages: tuple[str, ...] = ("en", "es")) -> dict:
    if lang in languages:
        return {"provider": provider, "topics": topics, "attribution": ATTRIBUTION, "language": lang, "note": "", "cached": cached}
    note = "MedlinePlus has English and Spanish only; showing English." if "es" in languages else "The local MedlinePlus library is English only; showing English."
    return {"provider": provider, "topics": topics, "attribution": ATTRIBUTION, "language": "en", "note": note, "cached": cached}


@dataclass
class LocalMedlinePlus:
    name: str = "medlineplus_local"

    def search(self, query: str, lang: str = "en", limit: int = 5) -> dict:
        from .. import clinical_ai

        q = check_query(query)
        limit = max(1, min(int(limit), 10))
        r = clinical_ai.ask_keyword(q, k=limit)
        topics, seen = [], set()
        for c in r["citations"]:
            if c["url"] in seen:
                continue
            seen.add(c["url"])
            text = next((p.text for p in clinical_ai.corpus() if p.url == c["url"] and p.section == c["section"]), "")
            topics.append({"title": c["title"], "url": c["url"], "summary": _clean(text)})
        return _result(self.name, topics, lang, languages=("en",))  # the cached corpus is English only


@dataclass
class MedlinePlusWebService:
    """Public NLM web service through an httpx client (tests pass an httpx.MockTransport; no key)."""

    name: str = "medlineplus_ws"
    transport: object | None = None
    timeout_s: float = 8.0
    per_minute: int = 60
    cache_s: float = 12 * 3600
    _cache: dict = field(default_factory=dict, repr=False)
    _calls: list = field(default_factory=list, repr=False)
    _lock: threading.Lock = field(default_factory=threading.Lock, repr=False)

    def _take_slot(self) -> None:
        now = time.monotonic()
        with self._lock:
            self._calls[:] = [t for t in self._calls if now - t < 60]
            if len(self._calls) >= self.per_minute:
                raise AdapterRefused("rate_limited")
            self._calls.append(now)

    def search(self, query: str, lang: str = "en", limit: int = 5) -> dict:
        import httpx

        q = check_query(query)
        limit = max(1, min(int(limit), 10))
        db = "healthTopicsSpanish" if lang == "es" else "healthTopics"
        key = (db, q.lower(), limit)
        with self._lock:
            hit = self._cache.get(key)
            if hit and time.monotonic() - hit[0] < self.cache_s:
                return _result(self.name, hit[1], lang, cached=True)
        self._take_slot()
        params = {"db": db, "term": q, "retmax": str(limit), "rettype": "brief", "tool": "medbridge_saas"}
        try:
            with httpx.Client(
                transport=self.transport, timeout=self.timeout_s, follow_redirects=False, headers={"User-Agent": "MedBridge-SaaS/1 (+https://medbridge.rsprsai.com)"}
            ) as c:
                r = c.get(WS_URL, params=params)
        except httpx.HTTPError as e:
            raise AdapterRefused("upstream_unavailable") from e
        if r.status_code != 200 or len(r.content) > 1_000_000:
            raise AdapterRefused("upstream_unavailable")
        topics = parse_ws(r.content, limit)
        with self._lock:
            self._cache[key] = (time.monotonic(), topics)
            if len(self._cache) > 500:
                self._cache.pop(next(iter(self._cache)))
        return _result(self.name, topics, lang)


def parse_ws(xml_bytes: bytes, limit: int = 10) -> list[dict]:
    """Brief-format nlmSearchResult -> topics. Only https://medlineplus.gov/ links are kept."""
    if b"<!DOCTYPE" in xml_bytes or b"<!ENTITY" in xml_bytes:
        raise AdapterRefused("upstream_malformed")  # never expand entities from a remote document
    try:
        root = ET.fromstring(xml_bytes)
    except ET.ParseError as e:
        raise AdapterRefused("upstream_malformed") from e
    topics = []
    for d in root.iter("document"):
        url = d.get("url", "")
        if not url.startswith("https://medlineplus.gov/"):
            continue
        parts: dict[str, str] = {}
        for c in d.findall("content"):
            n = c.get("name", "")
            if n and n not in parts:
                parts[n] = "".join(c.itertext())
        title = _clean(parts.get("title", ""), 150)
        if not title:
            continue
        topics.append({"title": title, "url": url, "summary": _clean(parts.get("FullSummary") or parts.get("snippet", ""))})
        if len(topics) >= limit:
            break
    return topics


@dataclass
class MockHealthInfo:
    name: str = "mock"

    def search(self, query: str, lang: str = "en", limit: int = 5) -> dict:
        check_query(query)
        t = {"title": "[MOCK] Diabetes", "url": "https://medlineplus.gov/diabetes.html", "summary": "Mock topic for demo and tests. Not real content."}
        return _result(self.name, [t][: max(1, min(int(limit), 10))], lang)


def make(name: str, env: str):
    return {"medlineplus_local": LocalMedlinePlus, "medlineplus_ws": MedlinePlusWebService, "mock": MockHealthInfo}[name]()
