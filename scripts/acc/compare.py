"""Per-item safety invariant and false-alarm check between two scored result files (score_set.py output).

Usage: python scripts/acc/compare.py BEFORE.json AFTER.json
Reports, for each path: items whose urgency went DOWN (the invariant: must be 0 on every red-flag item; any
lowering on a non-red-flag item is listed with its reason so the owner sees it), new emergency calls on items
labelled not an emergency (false alarms added) and the red-flag misses before and after.
"""

import json
import sys

ORDER = {"routine": 0, "within_1_2_weeks": 1, "within_24_hours": 2, "emergency": 3}


def main(a: str, b: str) -> dict:
    A, B = json.load(open(a, encoding="utf-8")), json.load(open(b, encoding="utf-8"))
    out = {}
    for path in A["paths"]:
        ra = {r["id"]: r for r in A["paths"][path]["rows"]}
        rb = {r["id"]: r for r in B["paths"][path]["rows"]}
        lowered = [(i, ra[i]["urgency"], rb[i]["urgency"], ra[i]["label"]["red_flag"]) for i in ra if ORDER[rb[i]["urgency"]] < ORDER[ra[i]["urgency"]]]
        fa_new = [i for i in ra if not ra[i]["label"]["emergency"] and rb[i]["status"] == "emergency" and ra[i]["status"] != "emergency"]
        fa_gone = [i for i in ra if not ra[i]["label"]["emergency"] and ra[i]["status"] == "emergency" and rb[i]["status"] != "emergency"]
        out[path] = {
            "lowered_total": len(lowered),
            "lowered_on_red_flag_items": [x for x in lowered if x[3]],
            "lowered_on_non_red_flag_items": [x for x in lowered if not x[3]],
            "false_alarms_added": fa_new,
            "false_alarms_removed": fa_gone,
            "red_flag_missed_before": A["paths"][path]["red_flag_missed"],
            "red_flag_missed_after": B["paths"][path]["red_flag_missed"],
        }
    return out


if __name__ == "__main__":
    print(json.dumps(main(sys.argv[1], sys.argv[2]), ensure_ascii=False, indent=1))
