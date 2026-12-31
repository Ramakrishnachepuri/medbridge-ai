"""integrity_csv.py: per-table integrity file for the 0056 tables from the dbstate.py snapshots in REH_OUT:
row counts (premig, post, down, restored), md5 over each table's 0056 columns (premig, post, restored), RLS flags
(enabled/forced), ACL equality premig to post and policy counts. Writes integrity-per-table.csv. LOCAL REHEARSAL ONLY."""
import csv
import json
import os
from pathlib import Path

H = Path(os.environ.get("REH_OUT", Path(__file__).parent / "out"))
S = {k: json.loads((H / f"state-{k}.json").read_text()) for k in ("premig", "post", "down", "restored") if (H / f"state-{k}.json").exists()}
pre = S["premig"]


def get(label, field, t, default=""):
    v = S.get(label, {}).get(field, {})
    return v.get(t, default) if isinstance(v, dict) else default


def rls(label, t):
    v = get(label, "rls", t, None)
    return f"{v[0]}/{v[1]}" if v else ""


with (H / "integrity-per-table.csv").open("w", newline="") as f:
    w = csv.writer(f)
    w.writerow(["table", "rows_premig", "rows_post", "rows_down", "rows_restored", "md5_premig", "md5_post", "md5_restored",
                "rls_premig", "rls_post", "acl_same_post", "policies_premig", "policies_post"])
    for t in sorted(pre["counts"]):
        w.writerow([t, get("premig", "counts", t), get("post", "counts", t), get("down", "counts", t), get("restored", "counts", t),
                    get("premig", "md5", t) or "empty", get("post", "md5", t) or "empty", get("restored", "md5", t) or "empty",
                    rls("premig", t), rls("post", t), get("premig", "acl", t) == get("post", "acl", t),
                    get("premig", "policies", t, 0), get("post", "policies", t, 0)])
print("integrity-per-table.csv rows", len(pre["counts"]))
