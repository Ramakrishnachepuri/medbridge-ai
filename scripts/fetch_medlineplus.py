"""Fetch and cache the public domain MedlinePlus pages used as the knowledge base.

Only public domain MedlinePlus content is cached (see
https://medlineplus.gov/about/using/usingcontent/):
  * medical test pages (https://medlineplus.gov/lab-tests/...)
  * the summary section of health topic pages

A.D.A.M. encyclopedia articles and ASHP drug monographs are copyrighted, so they are
never cached. Medicines come from openFDA labels and RxNav instead (scripts/fetch_medicines.py).

Usage:  python scripts/fetch_medlineplus.py              -> data/corpus/medlineplus.jsonl (one JSON object per section)
        python scripts/fetch_medlineplus.py --symptoms   -> data/corpus/medlineplus-symptoms.jsonl

The symptom pages (fever, headache, cough, chest pain) are a separate file used only by the SaaS
patient Ask MedBridge (backend/medbridge/saas/ask_library.py), so the shared corpus, the hosted FAISS
index and the v1/v2 apps are unchanged.
"""

from __future__ import annotations

import json
import re
import sys
import time
from datetime import date
from pathlib import Path

import httpx
from bs4 import BeautifulSoup

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "data" / "corpus" / "medlineplus.jsonl"
OUT_SYMPTOMS = ROOT / "data" / "corpus" / "medlineplus-symptoms.jsonl"

LAB_TESTS = [
    "complete-blood-count-cbc",
    "hemoglobin-test",
    "hematocrit-test",
    "red-blood-cell-rbc-count",
    "white-blood-count-wbc",
    "platelet-tests",
    "cholesterol-levels",
    "triglycerides-test",
    "hemoglobin-a1c-hba1c-test",
    "blood-glucose-test",
    "tsh-thyroid-stimulating-hormone-test",
    "creatinine-test",
    "estimated-glomerular-filtration-rate-egfr-and-gfr-tests",
    "bun-blood-urea-nitrogen",
    "liver-function-tests",
    "alt-blood-test",
    "ast-test",
    "bilirubin-blood-test",
    "albumin-blood-test",
    "vitamin-d-test",
    "vitamin-b-test",
    "ferritin-blood-test",
    "iron-tests",
    "potassium-blood-test",
    "sodium-blood-test",
    "calcium-blood-test",
    "uric-acid-test",
    "basic-metabolic-panel-bmp",
    "comprehensive-metabolic-panel-cmp",
]

HEALTH_TOPICS = [
    "diabetes",
    "diabetestype2",
    "prediabetes",
    "highbloodpressure",
    "cholesterol",
    "ldlthebadcholesterol",
    "hdlthegoodcholesterol",
    "triglycerides",
    "anemia",
    "hypothyroidism",
    "hyperthyroidism",
    "chronickidneydisease",
    "steatoticliverdisease",
    "vitamind",
    "heartattack",
    "stroke",
    "laboratorytests",
    "medicines",
    "drugsafety",
    "talkingwithyourdoctor",
    "bloodglucose",
    "dehydration",
    "gout",
]

# Common symptoms patients ask about (M9 UAT-02: "What is fever?" had no page of its own).
SYMPTOM_TOPICS = ["fever", "headache", "cough", "chestpain"]

UA = {"User-Agent": "medbridge-ai-corpus/1.0 (portfolio project; educational use)"}


def clean(text: str) -> str:
    text = text.replace("\xa0", " ")
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n\s*\n+", "\n", text)
    return text.strip()


def block_text(el) -> str:
    parts: list[str] = []
    for child in el.find_all(["p", "li", "h3", "h4"], recursive=True):
        if child.name in ("h3", "h4"):
            continue
        t = clean(child.get_text(" "))
        if t:
            parts.append(t)
    return "\n".join(parts)


def parse_lab_test(html: str, url: str) -> list[dict]:
    soup = BeautifulSoup(html, "lxml") if _has_lxml() else BeautifulSoup(html, "html.parser")
    title = clean(soup.find("h1").get_text(" "))
    sections: list[dict] = []
    for content in soup.select("div.mp-content"):
        heading = content.find("h2")
        name = clean(heading.get_text(" ")) if heading else title
        if name.lower().startswith("references"):
            continue
        text = block_text(content)
        if len(text) > 80:
            sections.append({"url": url, "title": title, "section": name, "text": text, "kind": "lab-test"})
    return sections


# The agency credit line under a topic summary ("NIH: National Institute of ...") is not health text.
_ATTRIBUTION = re.compile(r"^(?:NIH|CDC|FDA|NLM|AHRQ|HHS)\s*:")


def parse_topic(html: str, url: str) -> list[dict]:
    soup = BeautifulSoup(html, "lxml") if _has_lxml() else BeautifulSoup(html, "html.parser")
    title = clean(soup.find("h1").get_text(" "))
    summary = soup.find(id="topic-summary")
    if summary is None:
        return []
    sections: list[dict] = []
    current = "Summary"
    buf: list[str] = []
    for el in summary.find_all(["h3", "p", "li"], recursive=True):
        if el.name == "h3":
            if buf:
                sections.append({"url": url, "title": title, "section": current, "text": "\n".join(buf), "kind": "health-topic"})
            current, buf = clean(el.get_text(" ")), []
        elif el.name == "p" or el.parent.name in ("ul", "ol"):
            t = clean(el.get_text(" "))
            if t and t not in buf and not _ATTRIBUTION.match(t):
                buf.append(t)
    if buf:
        sections.append({"url": url, "title": title, "section": current, "text": "\n".join(buf), "kind": "health-topic"})
    return [s for s in sections if len(s["text"]) > 60]


def _has_lxml() -> bool:
    try:
        import lxml  # noqa: F401

        return True
    except ImportError:
        return False


def main() -> int:
    rows: list[dict] = []
    failed: list[str] = []
    today = date.today().isoformat()
    symptoms = "--symptoms" in sys.argv[1:]
    out = OUT_SYMPTOMS if symptoms else OUT
    prefix = "mps" if symptoms else "mp"
    with httpx.Client(headers=UA, follow_redirects=True, timeout=30) as client:
        if symptoms:
            targets = [(f"https://medlineplus.gov/{s}.html", parse_topic) for s in SYMPTOM_TOPICS]
        else:
            targets = [(f"https://medlineplus.gov/lab-tests/{s}/", parse_lab_test) for s in LAB_TESTS]
            targets += [(f"https://medlineplus.gov/{s}.html", parse_topic) for s in HEALTH_TOPICS]
        for url, parser in targets:
            try:
                r = client.get(url)
                r.raise_for_status()
                secs = parser(r.text, str(r.url))
                if not secs:
                    failed.append(f"{url} (no sections)")
                for s in secs:
                    s["fetched"] = today
                rows.extend(secs)
                print(f"ok   {len(secs):2d} sections  {r.url}")
            except Exception as exc:  # noqa: BLE001
                failed.append(f"{url} ({exc})")
                print(f"FAIL {url}: {exc}", file=sys.stderr)
            time.sleep(0.4)
    out.parent.mkdir(parents=True, exist_ok=True)
    with out.open("w", encoding="utf-8") as f:
        for i, row in enumerate(rows):
            row = {"id": f"{prefix}-{i:04d}", **row}
            f.write(json.dumps(row, ensure_ascii=False) + "\n")
    print(f"\n{len(rows)} sections from {len({r['url'] for r in rows})} pages -> {out.relative_to(ROOT)}")
    if failed:
        print("Failed:", *failed, sep="\n  ")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
