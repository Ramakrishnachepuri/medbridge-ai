"""Memory budget: start the real server (uvicorn, one worker), exercise it, and measure peak RSS.

Render's free plan has 512 MB. The test fails above 450 MB to leave headroom.
"""

import json
import os
import socket
import subprocess
import sys
import time
from pathlib import Path

import httpx
import psutil

BACKEND = Path(__file__).resolve().parents[1]
LIMIT_MB = 450


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def test_peak_rss_under_budget(tmp_path):
    port = _free_port()
    env = {**os.environ, "GEMINI_API_KEY": "", "GROQ_API_KEY": "", "WARMUP_ON_START": "true"}
    proc = subprocess.Popen(
        [sys.executable, "-m", "uvicorn", "medbridge.hosted.app:app", "--host", "127.0.0.1", "--port", str(port), "--workers", "1"],
        cwd=BACKEND,
        env=env,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    peak = 0.0
    try:
        p = psutil.Process(proc.pid)
        http = httpx.Client(trust_env=False)  # never route localhost through a proxy
        base = f"http://127.0.0.1:{port}"
        for _ in range(120):
            try:
                if http.get(f"{base}/api/v1/health", timeout=2).status_code == 200:
                    break
            except httpx.HTTPError:
                time.sleep(0.5)
        qs = [("What is HbA1c?", "en"), ("థైరాయిడ్ పరీక్ష అంటే ఏమిటి?", "te"), ("कोलेस्ट्रॉल क्या है?", "hi"), ("naaku chest lo noppi", "te"), ("What does a high LDL mean?", "en")] * 4
        for i, (q, lang) in enumerate(qs):
            r = http.post(f"{base}/api/v1/chat", json={"question": f"{q} {i}", "language": lang}, headers={"X-Forwarded-For": f"10.0.0.{i}"}, timeout=60)
            assert r.status_code == 200
            peak = max(peak, p.memory_info().rss / 2**20)
        peak = max(peak, p.memory_info().rss / 2**20)
    finally:
        proc.terminate()
        proc.wait(10)
    (tmp_path / "rss.json").write_text(json.dumps({"peak_rss_mb": peak}))
    print(f"\nPEAK_RSS_MB={peak:.1f}")
    assert 0 < peak < LIMIT_MB
