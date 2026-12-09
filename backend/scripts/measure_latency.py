"""Measure chat latency on a running MedBridge AI API (live Render service or a local server).

NOT run in CI. It sends a small, fixed number of synthetic questions, spaced out, and records for
each one: time to first byte (response headers), total time, HTTP status, answer mode, provider,
and the server's own per-stage timings when the server sends them (the `Server-Timing` header and
the `timings` object added on branch fix-latency-style). Older servers send neither; then only the
client-side numbers are recorded and the report says so.

    cd backend
    python scripts/measure_latency.py --base https://medbridge-api-f8n7.onrender.com
    python scripts/measure_latency.py --base http://127.0.0.1:8000 --gap 2      # local server

Plan (default): 1 cold request (sent FIRST, before any health call, so a sleeping Render free
instance has to start for it), then a health call, then 3 warm English, 1 Telugu, 1 Hindi
question. `--skip-cold` drops the cold request. The number of chat requests is capped by
--max-requests (default 6, never more than 10) and they are at least --gap seconds apart
(default 15). Questions are synthetic; no personal data is ever sent.

Whether the first request really hit a cold start cannot be known from outside: the report shows
its numbers and marks it "cold?" when its time to first byte was over 20 s.

Output: a JSON file (--out) and a Markdown table (--md). Every number printed is measured.
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import re
import statistics
import sys
import time
from pathlib import Path

import httpx

HARD_CAP = 10
ORIGIN = "https://ramakrishnachepuri.github.io"

PLAN = [
    ("cold", "en", "What does a lipid panel measure?"),
    ("warm", "en", "What is HbA1c?"),
    ("warm", "en", "What does the TSH test check?"),
    ("warm", "en", "What is eGFR?"),
    ("warm", "te", "థైరాయిడ్ పరీక్ష అంటే ఏమిటి?"),
    ("warm", "hi", "कोलेस्ट्रॉल क्या है?"),
]

_ST = re.compile(r"\s*([A-Za-z0-9_.-]+)\s*(?:;([^,]*))?")


def parse_server_timing(header: str | None) -> dict[str, float]:
    """'total;dur=812.3, llm;dur=700' -> {'total': 812.3, 'llm': 700.0}."""
    out: dict[str, float] = {}
    for part in (header or "").split(","):
        m = _ST.match(part)
        if not m or not m.group(1):
            continue
        dur = re.search(r"dur=([0-9.]+)", m.group(2) or "")
        if dur:
            out[m.group(1)] = float(dur.group(1))
    return out


def one_chat(client: httpx.Client, base: str, lang: str, question: str, timeout: float) -> dict:
    body = {"question": question, "language": lang, "history": []}
    t0 = time.perf_counter()
    row: dict = {"lang": lang, "question": question}
    try:
        with client.stream("POST", f"{base}/api/v1/chat", json=body, headers={"Origin": ORIGIN}, timeout=timeout) as r:
            row["ttfb_ms"] = round((time.perf_counter() - t0) * 1000)
            raw = r.read()
            row["total_ms"] = round((time.perf_counter() - t0) * 1000)
            row["status"] = r.status_code
            row["server_timing"] = parse_server_timing(r.headers.get("server-timing"))
    except httpx.HTTPError as exc:
        row["total_ms"] = round((time.perf_counter() - t0) * 1000)
        row["error"] = exc.__class__.__name__
        return row
    try:
        d = json.loads(raw)
    except ValueError:
        d = {}
    row["mode"] = d.get("mode")
    row["provider"] = d.get("provider")
    row["citations"] = len(d.get("citations") or [])
    row["timings"] = d.get("timings")
    row["answer_chars"] = len(d.get("answer") or "")
    return row


def health(client: httpx.Client, base: str, timeout: float) -> dict:
    t0 = time.perf_counter()
    try:
        r = client.get(f"{base}/api/v1/health", headers={"Origin": ORIGIN}, timeout=timeout)
        ms = round((time.perf_counter() - t0) * 1000)
        d = r.json()
    except (httpx.HTTPError, ValueError) as exc:
        return {"ms": round((time.perf_counter() - t0) * 1000), "error": exc.__class__.__name__}
    budgets = [
        {k: b.get(k) for k in ("provider", "model", "cooling_down", "cooldown_reason", "last_error_class", "last_ok_at", "requests_per_day_left")} for b in d.get("budgets") or []
    ]
    counters = d.get("counters") or {}
    return {
        "ms": ms,
        "status": d.get("status"),
        "llm_available": d.get("llm_available"),
        "version": d.get("version"),
        "store": counters.get("store"),
        "store_degraded": counters.get("degraded"),
        "store_last_error": counters.get("last_error_class"),
        "global_cap": {k: (d.get("global_llm_cap") or {}).get(k) for k in ("cap_today", "used_today", "left_today")},
        "budgets": budgets,
    }


def to_md(rep: dict) -> str:
    lines = [
        f"# Latency measurement, started {rep['started_utc']}",
        "",
        f"Base: {rep['base']}  ",
        f"Chat requests sent: {len(rep['chats'])} (cap {rep['max_requests']}, gap {rep['gap_s']} s)  ",
        f"Health call after the first request: {rep.get('health', {}).get('ms')} ms, store={rep.get('health', {}).get('store')}, degraded={rep.get('health', {}).get('store_degraded')}",
        "",
        "| # | kind | lang | status | mode | provider | TTFB ms | total ms | server stages (ms) |",
        "|---|------|------|--------|------|----------|---------|----------|--------------------|",
    ]
    for i, c in enumerate(rep["chats"], 1):
        st = c.get("server_timing") or {}
        stages = ", ".join(f"{k}={v:.0f}" for k, v in st.items()) if st else "(server sent none)"
        kind = c["kind"] + ("?" if c["kind"] == "cold" and (c.get("ttfb_ms") or 0) <= 20000 else "")
        lines.append(
            f"| {i} | {kind} | {c['lang']} | {c.get('status', c.get('error'))} | {c.get('mode')} | {c.get('provider')} | {c.get('ttfb_ms')} | {c.get('total_ms')} | {stages} |"
        )
    warm = [c["total_ms"] for c in rep["chats"] if c["kind"] == "warm" and c.get("status") == 200]
    if warm:
        lines += ["", f"Warm totals: median {statistics.median(warm):.0f} ms, max {max(warm)} ms (n={len(warm)})."]
    lines += ["", "A cold row marked `cold?` had a first byte within 20 s, so the instance was probably already awake."]
    return "\n".join(lines) + "\n"


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--base", required=True)
    ap.add_argument("--max-requests", type=int, default=6)
    ap.add_argument("--gap", type=float, default=15.0, help="seconds between chat requests (>= 15 on the live service)")
    ap.add_argument("--skip-cold", action="store_true")
    ap.add_argument("--timeout", type=float, default=120.0)
    ap.add_argument("--out", default="latency.json")
    ap.add_argument("--md", default=None)
    a = ap.parse_args(argv)
    cap = max(0, min(a.max_requests, HARD_CAP))
    base = a.base.rstrip("/")
    plan = [p for p in PLAN if not (a.skip_cold and p[0] == "cold")][:cap]
    rep: dict = {"base": base, "started_utc": dt.datetime.now(dt.UTC).isoformat(timespec="seconds"), "max_requests": cap, "gap_s": a.gap, "chats": []}
    with httpx.Client(trust_env=False) as client:
        last = 0.0
        for i, (kind, lang, q) in enumerate(plan):
            wait = a.gap - (time.monotonic() - last)
            if i and wait > 0:
                time.sleep(wait)
            last = time.monotonic()
            row = one_chat(client, base, lang, q, a.timeout)
            row["kind"] = kind
            row["at_utc"] = dt.datetime.now(dt.UTC).isoformat(timespec="seconds")
            rep["chats"].append(row)
            print(json.dumps({k: row.get(k) for k in ("kind", "lang", "status", "mode", "provider", "ttfb_ms", "total_ms", "server_timing")}, ensure_ascii=False), flush=True)
            if i == 0:
                rep["health"] = health(client, base, a.timeout)
                print(json.dumps({"health": rep["health"]}, ensure_ascii=False), flush=True)
    Path(a.out).write_text(json.dumps(rep, ensure_ascii=False, indent=2), encoding="utf-8")
    if a.md:
        Path(a.md).write_text(to_md(rep), encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main())
