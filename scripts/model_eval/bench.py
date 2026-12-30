# ruff: noqa: SIM115, BLE001, S110
"""Fair-share local benchmark driver (synthetic only). Usage: bench.py MODEL_TAG GGUF TASK[,TASK] [CHUNK_SECONDS]
Takes the lock file MB_LOCK_FILE (default /workspace/work/mbsaas/pw.lock) for each chunk, starts llama-server (CPU, 2 threads), runs items until the chunk
time is used, stops the server by PID, releases the lock, pauses so other jobs can take the lock, repeats. Resumable:
items already in runs/<tag>/<task>.jsonl are skipped. One attempt per item (no retries, no tuning)."""

import fcntl
import json
import os
import signal
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from schemas import DOC_TYPES, SCHEMAS, SPECIALTIES

ME = Path(__file__).resolve().parents[1]
B = ME / "bin/llama-b13802"
P = json.load(open(ME / "prompts/prompts.v1.json", encoding="utf-8"))
SETS = {"triage": "triage.jsonl", "report": "reports.jsonl", "terms": "terms.jsonl"}
PORT = 8093
LOCK_FILE = os.environ.get("MB_LOCK_FILE", "/workspace/work/mbsaas/pw.lock")
urllib.request.install_opener(
    urllib.request.build_opener(urllib.request.ProxyHandler({}))
)  # local server: never through a proxy
EXTRA = {
    "triage": "\nAllowed specialty values: " + ", ".join(SPECIALTIES),
    "report": "\nAllowed doc_type values: "
    + ", ".join(DOC_TYPES)
    + "\nAllowed specialist values: "
    + ", ".join(SPECIALTIES),
    "terms": "",
}


def log(*a):
    print(time.strftime("%H:%M:%S"), *a, flush=True)


def messages(task, it):
    p = P[task]
    if task == "triage":
        u = p["user"].format(
            age=it["age_years"] if it["age_years"] is not None else "not given",
            text=it["text"],
        )
    elif task == "report":
        u = p["user"].format(text=it["text"])
    else:
        u = p["user"].format(term=it["term"], lang=it["lang"])
    assert "SYN" in it["id"] or it["id"].startswith(
        ("WD-", "V-", "T-")
    )  # synthetic ids only
    return [
        {"role": "system", "content": p["system"] + EXTRA[task]},
        {"role": "user", "content": u},
    ]


def call(task, it, timeout):
    body = {
        "messages": messages(task, it),
        "temperature": 0,
        "max_tokens": P[task]["max_tokens"],
        "seed": 7,
        "response_format": {
            "type": "json_schema",
            "json_schema": {"name": task, "schema": SCHEMAS[task]},
        },
        "chat_template_kwargs": {"enable_thinking": False},
    }
    t0 = time.perf_counter()
    try:
        r = urllib.request.urlopen(
            urllib.request.Request(
                f"http://127.0.0.1:{PORT}/v1/chat/completions",
                json.dumps(body).encode(),
                {"Content-Type": "application/json"},
            ),
            timeout=timeout,
        )
        d = json.load(r)
        ms = (time.perf_counter() - t0) * 1000
        txt = d["choices"][0]["message"].get("content") or ""
        out = {
            "latency_ms": round(ms, 1),
            "raw": txt,
            "finish": d["choices"][0].get("finish_reason"),
            "usage": d.get("usage"),
            "error": None,
        }
        try:
            out["parsed"] = json.loads(txt)
        except Exception:
            out["parsed"] = None
            out["error"] = "malformed_json"
        return out
    except Exception as e:
        return {
            "latency_ms": round((time.perf_counter() - t0) * 1000, 1),
            "raw": None,
            "parsed": None,
            "error": f"{type(e).__name__}",
        }


def main():
    tag, gguf, tasks = sys.argv[1], sys.argv[2], sys.argv[3].split(",")
    chunk = int(sys.argv[4]) if len(sys.argv) > 4 else 480
    out = ME / "runs" / tag
    out.mkdir(parents=True, exist_ok=True)
    todo = []
    for t in tasks:
        done = set()
        f = out / f"{t}.jsonl"
        if f.exists():
            done = {json.loads(l)["id"] for l in f.open(encoding="utf-8") if l.strip()}
        todo += [
            (t, it)
            for it in map(json.loads, open(ME / "sets" / SETS[t], encoding="utf-8"))
            if it["id"] not in done
        ]
    log("todo", len(todo))
    while todo:
        lk = open(LOCK_FILE, "a")
        t0 = time.time()
        fcntl.flock(lk, fcntl.LOCK_EX)
        waited = time.time() - t0
        log(f"lock after {waited:.0f}s")
        env = dict(os.environ, LD_LIBRARY_PATH=str(B))
        srv = subprocess.Popen(
            [
                str(B / "llama-server"),
                "-m",
                str(ME / "weights" / gguf),
                "--port",
                str(PORT),
                "--host",
                "127.0.0.1",
                "-t",
                "2",
                "-c",
                "3072",
                "-b",
                "256",
                "-ub",
                "256",
                "-nr",
                "--parallel",
                "1",
                "--no-webui",
                "--jinja",
            ],
            stdout=open(out / "server.log", "a"),
            stderr=subprocess.STDOUT,
            env=env,
        )
        ok = False
        for _ in range(90):
            try:
                if (
                    b"ok"
                    in urllib.request.urlopen(
                        f"http://127.0.0.1:{PORT}/health", timeout=2
                    ).read()
                ):
                    ok = True
                    break
            except Exception:
                pass
            if srv.poll() is not None:
                break
            time.sleep(1)
        load_s = time.time() - t0 - waited
        log("server", "up" if ok else f"failed rc={srv.poll()}", f"load {load_s:.0f}s")
        if not ok:
            with open(out / "events.jsonl", "a") as ev:
                ev.write(
                    json.dumps(
                        {"t": time.time(), "event": "server_failed", "rc": srv.poll()}
                    )
                    + "\n"
                )
            srv.kill()
            fcntl.flock(lk, fcntl.LOCK_UN)
            lk.close()
            if (out / "events.jsonl").read_text().count("server_failed") >= 2:
                log("giving up: server failed twice")
                return
            time.sleep(30)
            continue
        start = time.time()
        while todo and time.time() - start < chunk:
            t, it = todo[0]
            res = call(t, it, timeout=120 if t == "report" else 60)
            if (
                res["error"]
                and res["error"] not in ("malformed_json",)
                and srv.poll() is not None
            ):
                log("server died during", it["id"])
                break
            res.update(
                id=it["id"], task=t, model=tag, ts=time.strftime("%Y-%m-%dT%H:%M:%S")
            )
            with open(out / f"{t}.jsonl", "a", encoding="utf-8") as f:
                f.write(json.dumps(res, ensure_ascii=False) + "\n")
            todo.pop(0)
            log(t, it["id"], res["latency_ms"], res["error"])
        srv.send_signal(signal.SIGTERM)
        try:
            srv.wait(15)
        except Exception:
            srv.kill()
        fcntl.flock(lk, fcntl.LOCK_UN)
        lk.close()
        log("chunk done; left", len(todo))
        if todo:
            time.sleep(45)
    log("ALL DONE")


if __name__ == "__main__":
    main()
