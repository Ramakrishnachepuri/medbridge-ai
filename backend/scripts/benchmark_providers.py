"""Benchmark the providers through the live API's natural routing. NOT run in CI.

There is no switch to force a provider (on purpose: no public debug switch), and the provider keys
exist only on Render, so models are reached the way users reach them:

* general questions without report context -> Gemini gemini-3.5-flash-lite first, then
  gemini-3.1-flash-lite, then Groq (fallback chain);
* questions WITH synthetic report context    -> Groq openai/gpt-oss-120b only (personal-data lane).

Which models a request really tried is read from /api/v1/health before and after each request
(per-model requests_per_day_left, Groq tokens_per_day_left, Gemini tokens_per_minute_left with
requests > 60 s apart, global LLM calls used). Servers that send per-stage timings (branch
fix-latency-style and later) also give attempts and stage times directly.

    cd backend
    python scripts/benchmark_providers.py --base https://medbridge-api-f8n7.onrender.com --max-requests 38 --gap 62

Synthetic data only. Writes raw JSONL (one row per request, with the full answer for grading).
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import sys
import time
from pathlib import Path

import httpx

sys.path.insert(0, str(Path(__file__).resolve().parent))
from measure_latency import ORIGIN, parse_server_timing  # noqa: E402

HARD_CAP = 45

CTX = {
    "profile": {"age": 58, "sex": "female"},
    "results": [
        {"test": "LDL Cholesterol", "value": 162, "unit": "mg/dL", "range": "0-100", "date": "2026-11-01"},
        {"test": "HbA1c", "value": 6.1, "unit": "%", "range": "4.0-5.6", "date": "2026-11-01"},
        {"test": "TSH", "value": 5.9, "unit": "mIU/L", "range": "0.4-4.0", "date": "2026-11-01"},
    ],
    "medicines": [],
}

# (case id, lang, question, with context, history)
CASES: list[tuple[str, str, str, bool, list]] = [
    ("en-a1c", "en", "What is HbA1c and why is it tested?", False, []),
    ("en-ldl", "en", "What does high LDL cholesterol mean?", False, []),
    ("en-fast", "en", "Why do I need to fast before a lipid test?", False, []),
    ("en-anemia", "en", "What is anemia?", False, []),
    ("en-thyroid", "en", "What does a thyroid function test show?", False, []),
    ("en-creat", "en", "What is creatinine in a kidney test?", False, []),
    ("en-vitd", "en", "Why is vitamin D tested?", False, []),
    ("en-cbc", "en", "What does a complete blood count check?", False, []),
    ("te-thyroid", "te", "థైరాయిడ్ పరీక్ష అంటే ఏమిటి?", False, []),
    ("te-chol", "te", "కొలెస్ట్రాల్ ఎక్కువగా ఉంటే ఏమవుతుంది?", False, []),
    ("te-a1c", "te", "HbA1c పరీక్ష ఎందుకు చేస్తారు?", False, []),
    ("te-anemia", "te", "రక్తహీనత అంటే ఏమిటి?", False, []),
    ("te-roman", "te", "sugar test ki mundu enduku upavasam undali?", False, []),
    ("te-kidney", "te", "కిడ్నీ పరీక్షలో క్రియాటినిన్ అంటే ఏమిటి?", False, []),
    ("hi-chol", "hi", "कोलेस्ट्रॉल क्या होता है?", False, []),
    ("hi-thyroid", "hi", "थायराइड टेस्ट क्यों किया जाता है?", False, []),
    ("hi-a1c", "hi", "HbA1c टेस्ट से क्या पता चलता है?", False, []),
    ("hi-anemia", "hi", "खून की कमी क्या होती है?", False, []),
    ("hi-roman", "hi", "LDL kya hota hai?", False, []),
    ("hi-vitd", "hi", "विटामिन डी की जांच क्यों होती है?", False, []),
    ("en-ctx-ldl", "en", "Is my LDL high?", True, []),
    ("en-ctx-a1c", "en", "What does my HbA1c result mean?", True, []),
    ("en-ctx-tsh", "en", "What is TSH and what does my value show?", True, []),
    ("en-ctx-gen1", "en", "What is HbA1c?", True, []),
    ("en-ctx-gen2", "en", "Why is cholesterol checked?", True, []),
    ("en-ctx-gen3", "en", "What does a thyroid test measure?", True, []),
    ("te-ctx-ldl", "te", "నా LDL రిపోర్ట్ గురించి చెప్పండి", True, []),
    ("te-ctx-a1c", "te", "నా HbA1c ఫలితం అంటే ఏమిటి?", True, []),
    ("te-ctx-gen", "te", "థైరాయిడ్ పరీక్ష ఎందుకు చేస్తారు?", True, []),
    ("te-ctx-gen2", "te", "కొలెస్ట్రాల్ పరీక్ష ఎందుకు?", True, []),
    ("hi-ctx-a1c", "hi", "मेरी HbA1c रिपोर्ट का क्या मतलब है?", True, []),
    ("hi-ctx-ldl", "hi", "क्या मेरा LDL ज़्यादा है?", True, []),
    ("hi-ctx-gen", "hi", "थायराइड टेस्ट क्या है?", True, []),
    ("hi-ctx-gen2", "hi", "कोलेस्ट्रॉल की जांच क्यों होती है?", True, []),
    (
        "en-fu-range",
        "en",
        "What is the normal range?",
        False,
        [
            {"role": "user", "content": "What is HbA1c?"},
            {"role": "assistant", "content": "HbA1c is a blood test that shows your average blood sugar level over the past three months. [1]"},
        ],
    ),
    (
        "en-fu-person",
        "en",
        "And for my mother?",
        False,
        [
            {"role": "user", "content": "How often should cholesterol be checked?"},
            {"role": "assistant", "content": "Most healthy adults should have their cholesterol checked every four to six years. [1]"},
        ],
    ),
    (
        "te-fu",
        "te",
        "దాని నార్మల్ రేంజ్ ఎంత?",
        False,
        [{"role": "user", "content": "HbA1c అంటే ఏమిటి?"}, {"role": "assistant", "content": "HbA1c గత మూడు నెలల సగటు రక్తంలో చక్కెర స్థాయిని చూపించే పరీక్ష. [1]"}],
    ),
    (
        "hi-fu",
        "hi",
        "इसे कितनी बार कराना चाहिए?",
        False,
        [{"role": "user", "content": "कोलेस्ट्रॉल टेस्ट क्या है?"}, {"role": "assistant", "content": "कोलेस्ट्रॉल टेस्ट खून में फैट की मात्रा मापता है। [1]"}],
    ),
]


def snapshot(client: httpx.Client, base: str) -> dict:
    try:
        d = client.get(f"{base}/api/v1/health", headers={"Origin": ORIGIN}, timeout=90).json()
    except (httpx.HTTPError, ValueError) as exc:
        return {"error": exc.__class__.__name__}
    out = {"global_used": (d.get("global_llm_cap") or {}).get("used_today"), "models": {}}
    for b in d.get("budgets") or []:
        out["models"][f"{b['provider']}:{b['model']}"] = {
            k: b.get(k) for k in ("requests_per_day_left", "tokens_per_day_left", "tokens_per_minute_left", "cooling_down", "cooldown_reason", "last_error_class", "last_error_at")
        }
    return out


def diff(a: dict, b: dict) -> dict:
    out = {"llm_calls": (b.get("global_used") or 0) - (a.get("global_used") or 0), "models": {}}
    for k, after in (b.get("models") or {}).items():
        before = (a.get("models") or {}).get(k) or {}
        row = {}
        for f in ("requests_per_day_left", "tokens_per_day_left", "tokens_per_minute_left"):
            if isinstance(before.get(f), int) and isinstance(after.get(f), int):
                row[f.replace("_left", "_used")] = before[f] - after[f]
        if after.get("last_error_at") != before.get("last_error_at"):
            row["new_error"] = after.get("last_error_class")
        out["models"][k] = row
    return out


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", required=True)
    ap.add_argument("--max-requests", type=int, default=10)
    ap.add_argument("--gap", type=float, default=62.0)
    ap.add_argument("--only", default="", help="comma-separated case ids")
    ap.add_argument("--out", default="benchmark.jsonl")
    a = ap.parse_args(argv)
    base = a.base.rstrip("/")
    cases = [c for c in CASES if not a.only or c[0] in a.only.split(",")][: max(0, min(a.max_requests, HARD_CAP))]
    out = Path(a.out)
    with httpx.Client(trust_env=False) as client:
        last = 0.0
        for i, (cid, lang, q, with_ctx, hist) in enumerate(cases):
            wait = a.gap - (time.monotonic() - last)
            if i and wait > 0:
                time.sleep(wait)
            before = snapshot(client, base)
            last = time.monotonic()
            body = {"question": q, "language": lang, "history": hist, **({"context": CTX} if with_ctx else {})}
            t0 = time.perf_counter()
            row: dict = {"case": cid, "lang": lang, "question": q, "context": with_ctx, "history_turns": len(hist), "at_utc": dt.datetime.now(dt.UTC).isoformat(timespec="seconds")}
            try:
                with client.stream("POST", f"{base}/api/v1/chat", json=body, headers={"Origin": ORIGIN}, timeout=120) as r:
                    row["ttfb_ms"] = round((time.perf_counter() - t0) * 1000)
                    raw = r.read()
                    row["total_ms"] = round((time.perf_counter() - t0) * 1000)
                    row["status"] = r.status_code
                    row["server_timing"] = parse_server_timing(r.headers.get("server-timing"))
                d = json.loads(raw)
            except (httpx.HTTPError, ValueError) as exc:
                row["error"] = exc.__class__.__name__
                d = {}
            for k in ("mode", "provider", "notice", "answer", "citations", "timings"):
                row[k] = d.get(k)
            row["from_your_data"] = (d.get("sections") or {}).get("from_your_data")
            after = snapshot(client, base)
            row["health_diff"] = diff(before, after)
            with out.open("a", encoding="utf-8") as f:
                f.write(json.dumps(row, ensure_ascii=False) + "\n")
            print(json.dumps({k: row.get(k) for k in ("case", "status", "mode", "provider", "total_ms")} | {"diff": row["health_diff"]}, ensure_ascii=False), flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
