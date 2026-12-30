"""miglocks.py <db> [--inject-fail NNNN]: apply the pending RC migrations exactly as medbridge.saas.migrate.apply does
(one transaction per file, ledger row version 'migrations/<file>' with the sha256 of the file text), as the
production-shaped owner mb_owner, and record per migration: wall time (statement + commit = how long its locks are
held) and every relation lock it holds just before commit on a table that existed at 0056.
--inject-fail NNNN appends `SELECT 1/0;` to that migration (in memory only) to rehearse a failure mid-way.
Writes miglocks-<db>.json. LOCAL REHEARSAL ONLY."""
import hashlib
import json
import os
import sys
import time
from pathlib import Path

import psycopg

db = sys.argv[1]; inject = sys.argv[sys.argv.index("--inject-fail") + 1] if "--inject-fail" in sys.argv else None
H = Path(os.environ.get("REH_OUT", Path(__file__).parent / "out")); H.mkdir(parents=True, exist_ok=True); MIG = Path(os.environ["RC_DIR"]) / "db/migrations"
pw = (Path(os.environ.get("REH_WORK", "/tmp/mb-rehearsal")) / "ownpw").read_text().strip()
url = f"postgresql://mb_owner:{pw}@127.0.0.1:{os.environ.get('REH_PORT', '56730')}/{db}"
existing = set(json.loads((H / "state-pre.json").read_text())["counts"])
res = {"db": db, "inject": inject, "migrations": []}
T0 = time.time()
with psycopg.connect(url, autocommit=True, options="-c TimeZone=UTC") as conn:
    done = {r[0] for r in conn.execute("SELECT version FROM mb_meta.schema_migrations")}
    for f in sorted(p for p in MIG.glob("*.sql") if p.name[:4].isdigit()):
        v = f"migrations/{f.name}"
        if v in done: continue
        body = f.read_text(encoding="utf-8"); digest = hashlib.sha256(body.encode()).hexdigest()
        run = body + ("\nSELECT 1/0; -- rehearsal: injected failure\n" if inject and f.name.startswith(inject) else "")
        t = time.time(); rec = {"file": f.name}
        try:
            with conn.transaction():
                conn.execute(run)
                locks = conn.execute("""SELECT n.nspname||'.'||c.relname, l.mode FROM pg_locks l JOIN pg_class c ON c.oid=l.relation
                    JOIN pg_namespace n ON n.oid=c.relnamespace WHERE l.pid=pg_backend_pid() AND l.locktype='relation'
                    AND n.nspname IN ('mb','mb_auth') AND c.relkind IN ('r','p')""").fetchall()
                conn.execute("INSERT INTO mb_meta.schema_migrations (version, checksum) VALUES (%s, %s)", (v, digest))
            rec["ok"] = True
        except Exception as e:  # noqa: BLE001
            rec["ok"] = False; rec["error"] = str(e).splitlines()[0][:160]; locks = []
        rec["seconds"] = round(time.time() - t, 3)
        strong = {}
        order = ["AccessShareLock", "RowShareLock", "RowExclusiveLock", "ShareUpdateExclusiveLock", "ShareLock", "ShareRowExclusiveLock", "ExclusiveLock", "AccessExclusiveLock"]
        for rel, mode in locks:
            if rel in existing and (rel not in strong or order.index(mode) > order.index(strong[rel])):
                strong[rel] = mode
        rec["locks_on_existing_tables"] = strong
        res["migrations"].append(rec)
        print(f"{f.name}: {'OK' if rec['ok'] else 'FAILED ' + rec['error']} {rec['seconds']} s; locks on 0056 tables: "
              + (", ".join(f"{k.split('.')[-1]}={m.replace('Lock', '')}" for k, m in sorted(strong.items())) or "none"))
        if not rec["ok"]: break
res["total_seconds"] = round(time.time() - T0, 3)
(H / f"miglocks-{db}.json").write_text(json.dumps(res, indent=1))
print(f"TOTAL {res['total_seconds']} s, applied {sum(m['ok'] for m in res['migrations'])}")
sys.exit(0 if all(m["ok"] for m in res["migrations"]) else 3)
