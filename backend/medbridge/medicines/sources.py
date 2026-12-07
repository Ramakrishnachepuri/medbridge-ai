"""Public medicine data sources, all free and without API keys.

* RxNav (RxNorm, U.S. National Library of Medicine): identifies the medicine, its ingredients
  and brand names. https://lhncbc.nlm.nih.gov/RxNav/APIs/
* openFDA drug labels (U.S. FDA, public domain): uses, side effects, warnings and the label's
  own drug interaction text. https://open.fda.gov/apis/drug/label/
* DailyMed: link to the same label, using its set id.
* MedlinePlus Connect: link to the MedlinePlus drug page for the RxNorm code. The page itself
  is licensed (ASHP), so only the link is shown, never its text.

Note: the RxNav drug-drug interaction API was discontinued by NLM in January 2024, so the
interaction view here only reports what each FDA label says about the other medicines.

Responses are cached in data/cache/medicines/<name>.json. With LIVE_MEDICINE_APIS=false (CI and
offline use) only the cache is read.
"""

from __future__ import annotations

import json
import re
import time
from datetime import UTC, datetime
from pathlib import Path
from urllib.parse import quote, urlsplit, urlunsplit

import httpx

from ..config import get_settings

UA = {"User-Agent": "medbridge-ai/1.0 (educational portfolio project)"}
RXNAV = "https://rxnav.nlm.nih.gov/REST"
OPENFDA = "https://api.fda.gov/drug/label.json"
CONNECT = "https://connect.medlineplus.gov/service"
LABEL_FIELDS = [
    "indications_and_usage",
    "purpose",
    "boxed_warning",
    "warnings",
    "warnings_and_cautions",
    "contraindications",
    "adverse_reactions",
    "drug_interactions",
    "ask_doctor_or_pharmacist",
    "do_not_use",
    "stop_use",
    "active_ingredient",
]


class SourceError(RuntimeError):
    pass


def _get(client: httpx.Client, url: str, params: dict | None = None) -> dict:
    for attempt in range(3):
        try:
            r = client.get(url, params=params)
            if r.status_code == 404:
                return {}
            r.raise_for_status()
            return r.json()
        except (httpx.HTTPError, ValueError) as exc:
            if attempt == 2:
                raise SourceError(f"{url}: {exc}") from exc
            time.sleep(0.8 * (attempt + 1))
    return {}


def _strip_utm(url: str) -> str:
    p = urlsplit(url)
    q = "&".join(kv for kv in p.query.split("&") if kv and not kv.startswith("utm_"))
    return urlunsplit((p.scheme, p.netloc, p.path, q, ""))


def fetch_rxnav(client: httpx.Client, name: str) -> dict:
    url = f"{RXNAV}/rxcui.json?name={quote(name)}&search=2"
    d = _get(client, f"{RXNAV}/rxcui.json", {"name": name, "search": 2})
    ids = (d.get("idGroup") or {}).get("rxnormId") or []
    if not ids:
        return {"found": False, "query_url": url}
    rxcui = ids[0]
    rel_url = f"{RXNAV}/rxcui/{rxcui}/related.json?tty=IN+BN"
    rel = _get(client, f"{RXNAV}/rxcui/{rxcui}/related.json", {"tty": "IN BN"})
    ingredients, brands = [], []
    for grp in (rel.get("relatedGroup") or {}).get("conceptGroup") or []:
        for cp in grp.get("conceptProperties") or []:
            (ingredients if grp.get("tty") == "IN" else brands).append(cp["name"])
    return {"found": True, "rxcui": rxcui, "ingredients": sorted(set(ingredients)), "brands": sorted(set(brands))[:12], "query_url": url, "related_url": rel_url}


def _single_ingredient(generic: str, name: str) -> bool:
    g = generic.lower()
    return g.startswith(name.lower()) and not re.search(r"\band\b|,|/", g)


def fetch_openfda(client: httpx.Client, name: str) -> dict:
    d = _get(client, OPENFDA, {"search": f'openfda.generic_name:"{name}"', "limit": 25, "sort": "effective_time:desc"})
    best = None
    for r in d.get("results") or []:
        generics = (r.get("openfda") or {}).get("generic_name") or []
        if not any(_single_ingredient(g, name) for g in generics):
            continue
        has = sum(1 for k in ("indications_and_usage", "adverse_reactions", "drug_interactions", "ask_doctor_or_pharmacist", "warnings") if k in r)
        if best is None or has > best[0]:
            best = (has, r)
        if has >= 3:
            break
    if best is None:
        return {"found": False, "query_url": f"{OPENFDA}?search=openfda.generic_name:%22{quote(name)}%22"}
    r = best[1]
    o = r.get("openfda") or {}
    set_id = r.get("set_id")
    return {
        "found": True,
        "label_id": r.get("id"),
        "set_id": set_id,
        "effective_time": r.get("effective_time"),
        "generic_name": (o.get("generic_name") or [""])[0],
        "brand_name": (o.get("brand_name") or [""])[0],
        "manufacturer": (o.get("manufacturer_name") or [""])[0],
        "product_type": (o.get("product_type") or [""])[0],
        "sections": {k: " ".join(r[k])[:6000] for k in LABEL_FIELDS if k in r},
        "label_url": f"{OPENFDA}?search=set_id:%22{set_id}%22",
        "dailymed_url": f"https://dailymed.nlm.nih.gov/dailymed/drugInfo.cfm?setid={set_id}" if set_id else None,
    }


def fetch_connect(client: httpx.Client, rxcui: str) -> dict:
    d = _get(
        client,
        CONNECT,
        {
            "mainSearchCriteria.v.cs": "2.16.840.1.113883.6.88",
            "mainSearchCriteria.v.c": rxcui,
            "knowledgeResponseType": "application/json",
            "informationRecipient.languageCode.c": "en",
        },
    )
    entries = ((d.get("feed") or {}).get("entry")) or []
    links = []
    for e in entries:
        for ln in e.get("link") or []:
            href = ln.get("href")
            if href:
                links.append({"title": (e.get("title") or {}).get("_value", ""), "url": _strip_utm(href)})
    return {"links": links[:3]}


def fetch_all(name: str) -> dict:
    with httpx.Client(headers=UA, timeout=20, follow_redirects=True) as client:
        rx = fetch_rxnav(client, name)
        fda = fetch_openfda(client, name)
        mp = fetch_connect(client, rx["rxcui"]) if rx.get("found") else {"links": []}
    return {"name": name, "fetched_at": datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"), "rxnav": rx, "openfda": fda, "medlineplus": mp}


def cache_path(name: str) -> Path:
    return get_settings().medicine_cache_dir / f"{re.sub(r'[^a-z0-9-]+', '-', name.lower())}.json"


def get_medicine(name: str, live: bool | None = None) -> tuple[dict | None, str]:
    """Returns (data, origin) where origin is 'live', 'cache' or 'cache (live failed)'."""
    s = get_settings()
    live = s.live_medicine_apis if live is None else live
    path = cache_path(name)
    if live:
        try:
            data = fetch_all(name)
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(json.dumps(data, indent=1, ensure_ascii=False), encoding="utf-8")
            return data, "live"
        except SourceError:
            if path.exists():
                return json.loads(path.read_text(encoding="utf-8")), "cache (live failed)"
            raise
    if path.exists():
        return json.loads(path.read_text(encoding="utf-8")), "cache"
    return None, "missing"
