"""compare.py: verdicts from the state-*.json snapshots and the api-*.json smoke results. Writes results.json and
results.md (per-table row counts before/after, integrity verdicts). Pairs:
  premig -> post          migrations 0057-0070 must leave every row of every 0056 table unchanged
  predown -> down         down scripts 0070-0057 must leave every row of every 0056 table unchanged
  premig -> restored      encrypted dump -> new database: identical rows
  restored -> restored-up RC migrations on a restored copy leave its 0056 rows unchanged"""
import json
import os
from pathlib import Path

H = Path(os.environ.get("REH_OUT", Path(__file__).parent / "out")); H.mkdir(parents=True, exist_ok=True)
S = {p.stem[6:]: json.loads(p.read_text()) for p in sorted(H.glob("state-*.json"))}
A = {p.stem[4:]: json.loads(p.read_text()) for p in sorted(H.glob("api-*.json"))}
pre_tables = list(S["pre"]["counts"]) if "pre" in S else []
out, lines = {}, []
def pair(a, b):
    if a not in S or b not in S: return
    x, y = S[a], S[b]
    md5_diff = [t for t in pre_tables if t in x["md5"] and x["md5"].get(t) != y["md5"].get(t)]
    cnt_diff = [t for t in pre_tables if t in x["counts"] and x["counts"].get(t) != y["counts"].get(t)]
    missing = [t for t in pre_tables if t in x["counts"] and t not in y["counts"]]
    seq_diff = [k for k in x["sequences"] if x["sequences"].get(k) != y["sequences"].get(k)]
    rls_diff = [t for t in x["rls"] if t in y["rls"] and x["rls"][t] != y["rls"][t]]
    rls_weak = [t for t, v in y["rls"].items() if not all(v)]
    acl_diff = [t for t in x["acl"] if t in y["acl"] and x["acl"][t] != y["acl"][t]]
    pol_diff = [t for t in x["policies"] if t in pre_tables and x["policies"].get(t) != y["policies"].get(t)]
    # row containment on 0056 tables: rows present before that are missing or altered after (multiset difference)
    from collections import Counter
    lost = {t: sum((Counter(x["rows"][t]) - Counter(y["rows"].get(t, []))).values()) for t in pre_tables if t in x.get("rows", {})}
    lost = {t: n for t, n in lost.items() if n}
    added = {t: sum((Counter(y["rows"].get(t, [])) - Counter(x["rows"][t])).values()) for t in pre_tables if t in x.get("rows", {})}
    added = {t: n for t, n in added.items() if n}
    roles_diff = sorted(set(x["roles"]) ^ set(y["roles"]))
    flags_diff = [r for r in y["role_flags"] if x["role_flags"].get(r) != y["role_flags"][r]]
    r = {"tables": [x["tables"], y["tables"]], "migrations": [len(x["migrations"]), len(y["migrations"])],
         "rows_total": [sum(x["counts"].values()), sum(y["counts"].values())],
         "rows_lost_or_altered_0056": lost, "rows_added_0056": added, "md5_changed_0056_tables": md5_diff, "count_changed_0056_tables": cnt_diff, "missing_0056_tables": missing,
         "fk_checked": y["fk_checked"], "fk_orphans_after": y["fk_orphans"], "not_validated_after": y["constraints_not_validated"],
         "sequences_changed": seq_diff, "rls_changed_existing": rls_diff, "tables_without_forced_rls_after": rls_weak,
         "acl_changed_existing": acl_diff, "policies_changed_existing": pol_diff, "roles_added_or_removed": roles_diff,
         "role_flag_changes": flags_diff, "functions": [x["functions"], y["functions"]], "triggers": [x["triggers"], y["triggers"]],
         "platform_admins": [x["platform_admins"], y["platform_admins"]]}
    out[f"{a}->{b}"] = r
    lines.append(f"{a} -> {b}: 0056 rows lost or altered {sum(lost.values())} {lost or ''}, 0056 rows added {sum(added.values())} {added or ''}; "
                 f"tables {r['tables'][0]} -> {r['tables'][1]}, migrations {r['migrations'][0]} -> {r['migrations'][1]}, "
                 f"0056 tables with changed rows (md5) {len(md5_diff)}/{len(pre_tables)} {md5_diff or ''}, changed counts {cnt_diff or 'none'}, "
                 f"missing {missing or 'none'}, FK orphans {sum(y['fk_orphans'].values())} of {y['fk_checked']} FKs, not validated {len(y['constraints_not_validated'])}, "
                 f"sequences changed {seq_diff or 'none'}, RLS changed {rls_diff or 'none'}, tables without forced RLS {len(rls_weak)}, "
                 f"ACL changed on 0056 tables {len(acl_diff)} {acl_diff[:6] or ''}, policies changed {len(pol_diff)}, roles +/- {roles_diff or 'none'}, "
                 f"role flags changed {flags_diff or 'none'}, platform admins {r['platform_admins']}")
for a, b in (("pre", "premig"), ("premig", "post"), ("predown", "down"), ("premig", "down"), ("premig", "restored"), ("restored", "restored-up"),
             ("premig", "failpartial"), ("failpartial", "failresumed")):
    pair(a, b)
for k, v in A.items():
    lines.append(f"API smoke {k}: passed {v['passed']}, failed {v['failed']}" + ("" if not v["failed"] else " FAILED: " + "; ".join(c["check"] for c in v["checks"] if not c["pass"])))
md = ["| Table (0056) | before migrate | after migrate | after down | restored |", "|---|---|---|---|---|"]
for t in pre_tables:
    g = lambda k, t=t: S[k]["counts"].get(t, "absent") if k in S else ""
    md.append(f"| {t} | {g('premig')} | {g('post')} | {g('down')} | {g('restored')} |")
new = sorted(set(S.get("post", {}).get("counts", {})) - set(pre_tables))
md += ["", "| Table new since 0056 | after migrate | after down | re-up |", "|---|---|---|---|"]
for t in new:
    g = lambda k, t=t: S[k]["counts"].get(t, "absent") if k in S else ""
    md.append(f"| {t} | {g('post')} | {g('down')} | {g('reup')} |")
(H / "results.md").write_text("\n".join(md) + "\n")
(H / "results.json").write_text(json.dumps({"pairs": out, "api": {k: {"passed": v["passed"], "failed": v["failed"]} for k, v in A.items()}}, indent=1))
print("\n".join(lines))
