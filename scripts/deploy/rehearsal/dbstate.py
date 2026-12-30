"""dbstate.py <label> [db]: integrity snapshot of a rehearsal database, read as the local superuser (sees every row past
RLS). Writes state-<label>.json with, per table in mb and mb_auth: row count, md5 over every row (columns that existed at
0056, taken from state-pre.json, so a column added later does not change the hash of old data), RLS enabled/forced,
policy count and the table ACL; plus foreign-key orphans for every FK, constraints not validated, sequences and their
last values, roles, migrations, functions and triggers. LOCAL REHEARSAL ONLY (port REH_PORT, default 56730)."""
import json
import os
import sys
import time
from pathlib import Path

import psycopg

label = sys.argv[1]; db = sys.argv[2] if len(sys.argv) > 2 else "medbridge"
url = f"postgresql://postgres@127.0.0.1:{os.environ.get('REH_PORT', '56730')}/{db}"
H = Path(os.environ.get("REH_OUT", Path(__file__).parent / "out")); H.mkdir(parents=True, exist_ok=True)
t0 = time.time()
out = {"label": label, "db": db}
with psycopg.connect(url, autocommit=True) as c:
    tabs = [f"{s}.{t}" for s, t in c.execute(
        "SELECT schemaname, tablename FROM pg_tables WHERE schemaname IN ('mb','mb_auth') ORDER BY 1,2")]
    out["tables"] = len(tabs)
    out["migrations"] = [r[0] for r in c.execute(
        "SELECT version FROM mb_meta.schema_migrations WHERE version LIKE 'migrations/%' ORDER BY 1")]
    out["counts"] = {t: c.execute(f"SELECT count(*) FROM {t}").fetchone()[0] for t in tabs}
    if label == "pre":
        cols = {t: [r[0] for r in c.execute("SELECT column_name FROM information_schema.columns WHERE table_schema=%s AND table_name=%s ORDER BY ordinal_position", t.split("."))] for t in tabs}
    else:
        cols = json.loads((H / "state-pre.json").read_text())["cols"]
    out["cols"] = cols
    out["md5"] = {}
    for t, cl in cols.items():
        if t in tabs:
            sel = ", ".join(f'"{x}"' for x in cl)
            out["md5"][t] = c.execute(f"SELECT coalesce(md5(string_agg(r, '|' ORDER BY r)), 'empty') FROM (SELECT ROW({sel})::text AS r FROM {t}) q").fetchone()[0]
            # per-row hashes (0056 columns): lets compare.py prove every earlier row is still present, unchanged
            out.setdefault("rows", {})[t] = sorted(r[0] for r in c.execute(f"SELECT md5(ROW({sel})::text) FROM {t}"))
    out["rls"] = {f"{n}.{r}": [bool(a), bool(b)] for n, r, a, b in c.execute(
        "SELECT n.nspname, c.relname, c.relrowsecurity, c.relforcerowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('mb','mb_auth') AND c.relkind='r'")}
    out["policies"] = {f"{s}.{t}": n for s, t, n in c.execute("SELECT schemaname, tablename, count(*) FROM pg_policies WHERE schemaname IN ('mb','mb_auth') GROUP BY 1,2")}
    out["acl"] = {f"{n}.{r}": a for n, r, a in c.execute(
        "SELECT n.nspname, c.relname, coalesce((SELECT string_agg(x::text, ',' ORDER BY x::text) FROM unnest(coalesce(c.relacl, acldefault('r', c.relowner))) x), '') FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('mb','mb_auth') AND c.relkind='r'")}
    fks = c.execute("""SELECT con.conname, cn.nspname||'.'||cl.relname, pn.nspname||'.'||pl.relname,
        (SELECT array_agg(a.attname ORDER BY k.i) FROM unnest(con.conkey) WITH ORDINALITY k(n,i) JOIN pg_attribute a ON a.attrelid=con.conrelid AND a.attnum=k.n),
        (SELECT array_agg(a.attname ORDER BY k.i) FROM unnest(con.confkey) WITH ORDINALITY k(n,i) JOIN pg_attribute a ON a.attrelid=con.confrelid AND a.attnum=k.n)
        FROM pg_constraint con JOIN pg_class cl ON cl.oid=con.conrelid JOIN pg_namespace cn ON cn.oid=cl.relnamespace
        JOIN pg_class pl ON pl.oid=con.confrelid JOIN pg_namespace pn ON pn.oid=pl.relnamespace
        WHERE con.contype='f' AND cn.nspname IN ('mb','mb_auth')""").fetchall()
    orphans = {}
    for name, child, parent, cc, pc in fks:
        nn = " AND ".join(f'ch."{x}" IS NOT NULL' for x in cc)
        jn = " AND ".join(f'p."{b}" = ch."{a}"' for a, b in zip(cc, pc))
        n = c.execute(f"SELECT count(*) FROM {child} ch WHERE {nn} AND NOT EXISTS (SELECT 1 FROM {parent} p WHERE {jn})").fetchone()[0]
        if n: orphans[f"{child}.{name}"] = n
    out["fk_checked"] = len(fks); out["fk_orphans"] = orphans
    out["constraints_not_validated"] = [f"{r[0]}.{r[1]}" for r in c.execute(
        "SELECT conrelid::regclass::text, conname FROM pg_constraint con JOIN pg_namespace n ON n.oid=con.connamespace WHERE n.nspname IN ('mb','mb_auth') AND NOT convalidated")]
    out["constraints"] = c.execute("SELECT count(*) FROM pg_constraint con JOIN pg_namespace n ON n.oid=con.connamespace WHERE n.nspname IN ('mb','mb_auth')").fetchone()[0]
    out["sequences"] = {f"{s}.{q}": v for s, q, v in c.execute("SELECT schemaname, sequencename, last_value FROM pg_sequences WHERE schemaname IN ('mb','mb_auth','mb_meta')")}
    out["roles"] = sorted(r[0] for r in c.execute("SELECT rolname FROM pg_roles WHERE rolname LIKE 'mb\\_%'"))
    out["role_flags"] = {r: [s, b] for r, s, b in c.execute("SELECT rolname, rolsuper, rolbypassrls FROM pg_roles WHERE rolname LIKE 'mb\\_%'")}
    out["functions"] = c.execute("SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('mb','mb_auth')").fetchone()[0]
    out["triggers"] = c.execute("SELECT count(*) FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('mb','mb_auth') AND NOT t.tgisinternal").fetchone()[0]
    out["platform_admins"] = c.execute("SELECT count(*) FROM mb.memberships WHERE role_code='platform_admin' AND status='active'").fetchone()[0]
out["seconds"] = round(time.time() - t0, 2)
(H / f"state-{label}.json").write_text(json.dumps(out, indent=1, sort_keys=True))
print(f"{label} {db}: tables {out['tables']}, migrations {len(out['migrations'])} (last {out['migrations'][-1][11:15]}), rows {sum(out['counts'].values())}, "
      f"FKs {out['fk_checked']} orphans {sum(orphans.values())}, not validated {len(out['constraints_not_validated'])}, sequences {len(out['sequences'])}, "
      f"RLS forced {sum(1 for v in out['rls'].values() if all(v))}/{len(out['rls'])}, roles {len(out['roles'])}, functions {out['functions']}, triggers {out['triggers']}, "
      f"platform admins {out['platform_admins']} ({out['seconds']} s)")
