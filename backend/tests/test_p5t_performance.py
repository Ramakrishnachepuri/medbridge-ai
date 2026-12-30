"""P5.T performance pack (owner section 15; 11.12 response time): in-process time budgets for the P5 engines on
synthetic data, so a slow regression fails CI long before it reaches a person. The budgets are about twenty times
the times measured in the 2 CPU sandbox on 2026-12-29 (document analysis p95 53 ms, Which Doctor p95 1.3 ms, voice
turn p95 6 ms), so runner noise does not fail them while an order-of-magnitude slowdown does. Route p95 through the
live stack (network, database) belongs to the integration phase on saas-int."""

from __future__ import annotations

import json
import time
from pathlib import Path

import pytest

from medbridge.medical import guidance as G
from medbridge.medical import voice_dialogue as V
from medbridge.medical import which_doctor_eval as WD
from medbridge.medical.pipeline import analyze_report
from medbridge.medical.synthetic.generate import DEFAULT_SEED, generate

ROOT = Path(__file__).resolve().parents[2]
BUDGET_MS = {"analysis_p95": 1_000.0, "analysis_page_p95": 600.0, "which_doctor_p95": 30.0, "voice_turn_p95": 120.0}


def p95(xs: list[float]) -> float:
    xs = sorted(xs)
    return xs[min(len(xs) - 1, int(0.95 * len(xs)))]


@pytest.fixture(scope="module")
def docs():
    return generate(120, DEFAULT_SEED)


def test_document_analysis_p95_and_per_page_p95_within_budget(docs):
    analyze_report(docs[0]["observed_pages"])  # warm the caches once, as a running server would be
    per_doc, per_page = [], []
    for d in docs:
        t0 = time.perf_counter()
        a = analyze_report(d["observed_pages"])
        ms = (time.perf_counter() - t0) * 1000
        per_doc.append(ms)
        per_page.append(ms / max(1, len(d["observed_pages"])))
        assert a.numbers_ungrounded == 0
    assert p95(per_doc) < BUDGET_MS["analysis_p95"], p95(per_doc)
    assert p95(per_page) < BUDGET_MS["analysis_page_p95"], p95(per_page)


def test_which_doctor_p95_within_budget():
    res = WD.evaluate()
    assert res["all"]["n"] > 500 and res["all"]["p95_ms"] < BUDGET_MS["which_doctor_p95"], res["all"]["p95_ms"]


def test_voice_turn_p95_within_budget():
    data = json.loads((ROOT / "data" / "synthetic" / "voice_transcripts.json").read_text(encoding="utf-8"))
    times = []
    for d in data["dialogues"]:
        st = None
        for t in d["turns"]:
            t0 = time.perf_counter()
            r = V.turn(st, t.get("say"), d["lang"], G.Context(age_years=45, sex="female"), choice=t.get("tap"), synthetic=True)
            times.append((time.perf_counter() - t0) * 1000)
            st = r["state"]
            if r["status"] == "emergency":
                break
    assert len(times) > 150 and p95(times) < BUDGET_MS["voice_turn_p95"], p95(times)
