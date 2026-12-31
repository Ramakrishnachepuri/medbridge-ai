"""migscan.py: statement-level scan of migrations 0057-0070 (RC) against the 0056 schema (4a35085).
Dollar-quoted bodies ($$ ... $$, $f$ ... $f$) are blanked first so only top-level statements count.
Prints a JSON summary per migration: new tables, existing tables altered, indexes/triggers on existing tables,
constraint drops, top-level data changes (INSERT/UPDATE/DELETE), functions created vs replaced, grants."""
import json
import os
import re
import sys
from pathlib import Path

RC = Path(os.environ["RC_DIR"]) / "db/migrations"; OLD = Path(os.environ["OLD_DIR"]) / "db/migrations"
def blank(sql):
    sql = re.sub(r"--[^\n]*", "", sql)
    # remove dollar-quoted blocks
    pat = re.compile(r"\$([A-Za-z_]*)\$.*?\$\1\$", re.DOTALL)
    return pat.sub("$$ BODY $$", sql)
def names(sql, rx):
    return sorted({m.group(1).split(".")[-1].strip('"') for m in re.finditer(rx, sql, re.IGNORECASE)})
old_sql = "\n".join(blank(p.read_text()) for p in sorted(OLD.glob("0*.sql")))
old_tables = set(names(old_sql, r"CREATE TABLE (?:IF NOT EXISTS )?([\w.\"]+)"))
old_funcs = set(names(old_sql, r"CREATE (?:OR REPLACE )?FUNCTION ([\w.\"]+)\s*\("))
res = {}
seen_new_tables, seen_new_funcs = set(), set()
for p in sorted(RC.glob("00*.sql")):
    if p.name[:4] < "0057": continue
    s = blank(p.read_text())
    new_t = names(s, r"CREATE TABLE (?:IF NOT EXISTS )?([\w.\"]+)")
    alt = names(s, r"ALTER TABLE (?:IF EXISTS )?(?:ONLY )?([\w.\"]+)")
    alt_existing = [t for t in alt if t in old_tables]
    addcol = re.findall(r"ALTER TABLE (?:IF EXISTS )?(?:ONLY )?([\w.\"]+)\s+ADD COLUMN (?:IF NOT EXISTS )?(\w+)\s+([^,;]+)", s, re.IGNORECASE)
    idx = re.findall(r"CREATE (UNIQUE )?INDEX (?:CONCURRENTLY )?(?:IF NOT EXISTS )?\w+ ON (?:ONLY )?([\w.\"]+)", s, re.IGNORECASE)
    trg = re.findall(r"CREATE (?:OR REPLACE )?(?:CONSTRAINT )?TRIGGER \w+ (?:BEFORE|AFTER|INSTEAD OF) [\w ,]+? ON ([\w.\"]+)", s, re.IGNORECASE)
    drops = re.findall(r"(DROP (?:TABLE|COLUMN|CONSTRAINT|FUNCTION|TRIGGER|POLICY|INDEX|VIEW|TYPE)[^;]{0,80})", s, re.IGNORECASE)
    dml = re.findall(r"(?:^|;)\s*((?:INSERT INTO|UPDATE|DELETE FROM)\s+[\w.\"]+)", s, re.IGNORECASE | re.MULTILINE)
    funcs = names(s, r"CREATE (?:OR REPLACE )?FUNCTION ([\w.\"]+)\s*\(")
    replaced = [f for f in funcs if f in old_funcs]
    pol = names(s, r"CREATE POLICY \w+ ON ([\w.\"]+)")
    pol_existing = sorted({t for t in pol if t in old_tables})
    roles = re.findall(r"CREATE ROLE (\w+)", s, re.IGNORECASE)
    res[p.name] = {
        "new_tables": new_t, "altered_existing_tables": alt_existing,
        "added_columns_on_existing": [f"{t.split('.')[-1]}.{c} {d.strip()[:60]}" for t, c, d in addcol if t.split('.')[-1] in old_tables],
        "indexes_on_existing": sorted({t.split('.')[-1] for u, t in idx if t.split('.')[-1] in old_tables}),
        "triggers_on_existing": sorted({t.split('.')[-1] for t in trg if t.split('.')[-1] in old_tables}),
        "policies_on_existing": pol_existing,
        "drops": [d.strip()[:90] for d in drops], "top_level_dml": [d.strip() for d in dml],
        "functions_new": len([f for f in funcs if f not in old_funcs]), "functions_replaced_from_0056": replaced,
        "create_role": roles,
    }
json.dump(res, sys.stdout, indent=1)
