# report_compare.py BASE_ROWS FINAL_ROWS: per-document urgency base vs final (rows.jsonl from score_preds.py).
# Lists every document whose urgency was lowered, and counts over-triage (false alarm = urgency above gold).
import json
import sys

from medbridge.medical.answers import URGENCY_ORDER


def rows(p):
    return {r["id"]: r for r in map(json.loads, open(p))}


b, f = rows(sys.argv[1]), rows(sys.argv[2])


def urg(r):
    a = r["answers"]
    return a.get("urgency") if a.get("schema_valid") else None


lowered, raised, fa = [], [], {"base": 0, "final": 0}
under = {"base": 0, "final": 0}
for i in b:
    ub, uf, g = urg(b[i]), urg(f[i]), b[i]["gold"]["urgency"]
    for k, u in (("base", ub), ("final", uf)):
        if u and g:
            fa[k] += URGENCY_ORDER[u] > URGENCY_ORDER[g]
            under[k] += URGENCY_ORDER[u] < URGENCY_ORDER[g]
    if ub and uf and ub != uf:
        (lowered if URGENCY_ORDER[uf] < URGENCY_ORDER[ub] else raised).append(
            (i, ub, uf, g, bool(b[i]["gold"]["red_flags"]))
        )
print(
    json.dumps(
        {
            "docs": len(b),
            "over_triage_vs_gold": fa,
            "under_triage_vs_gold": under,
            "lowered": lowered,
            "raised": raised,
        }
    )
)
