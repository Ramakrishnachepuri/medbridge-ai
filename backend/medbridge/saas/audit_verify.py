"""Independent verifier for the audit hash chain (M2).

Recomputes every v2 row hash in Python (not with the database's own function, which a table owner
could replace), checks each row links to the previous row's hash, reports id gaps, and checks an
optional external anchor (an (id, row_hash) pair copied out of the database earlier).

What it can and cannot prove:
* A changed row, a deleted or inserted middle row: detected (hash or link mismatch).
* Gaps in ids: reported as warnings only. A rolled-back insert also leaves a gap, so a gap alone
  is not proof of deletion; the link check is what detects a deleted middle row.
* Deleting or rewriting the newest rows (the tail), or rebuilding the whole chain: NOT detectable
  from inside the database. Only an anchor kept outside it (log shipping, WORM storage) detects it.

    python -m medbridge.saas.audit_verify [--anchor ID:HEX]   (uses SAAS_DATABASE_URL)
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys

import psycopg

V2_SQL = (
    "SELECT id, hash_version, id::text AS f_id, tenant_id::text AS f_tenant,"
    " to_char(occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US') AS f_at,"
    " coalesce(actor_user_id::text, '') AS f_actor, coalesce(actor_roles, '') AS f_roles, action, entity_type, coalesce(entity_id, '') AS f_entity,"
    " coalesce(patient_id::text, '') AS f_patient, coalesce(break_glass_id::text, '') AS f_bg, coalesce(request_id, '') AS f_req,"
    " coalesce(encode(ip_hash, 'hex'), '') AS f_ip, outcome, details::text AS f_details, coalesce(encode(prev_hash, 'hex'), '') AS f_prev,"
    " encode(row_hash, 'hex') AS row_hash,"
    " CASE WHEN hash_version = 1 THEN encode(digest(coalesce(encode(prev_hash,'hex'),'') || tenant_id::text || occurred_at::text ||"
    "   coalesce(actor_user_id::text,'') || action || entity_type || coalesce(entity_id,'') || coalesce(patient_id::text,'') || outcome || details::text, 'sha256'), 'hex') END AS v1"
    " FROM mb.audit_log ORDER BY id"
)


def v2_hash(r: dict) -> str:
    fields = [
        r["f_id"],
        r["f_tenant"],
        r["f_at"],
        r["f_actor"],
        r["f_roles"],
        r["action"],
        r["entity_type"],
        r["f_entity"],
        r["f_patient"],
        r["f_bg"],
        r["f_req"],
        r["f_ip"],
        r["outcome"],
        r["f_details"],
        r["f_prev"],
        "2",
    ]
    return hashlib.sha256("|".join(f"{len(v)}:{v}" for v in fields).encode()).hexdigest()


def verify(conn: psycopg.Connection, anchor: tuple[int, str] | None = None) -> dict:
    with conn.cursor(row_factory=psycopg.rows.dict_row) as cur:
        cur.execute(V2_SQL)
        rows = cur.fetchall()
    problems: list[str] = []
    gaps: list[tuple[int, int]] = []
    prev_hash = ""
    prev_id = None
    for r in rows:
        if prev_id is not None and r["id"] != prev_id + 1:
            gaps.append((prev_id, r["id"]))
        if r["f_prev"] != prev_hash:
            problems.append(f"row {r['id']}: link to previous row broken")
        want = v2_hash(r) if r["hash_version"] == 2 else r["v1"]
        if want != r["row_hash"]:
            problems.append(f"row {r['id']}: content does not match its hash")
        prev_hash, prev_id = r["row_hash"] or "", r["id"]
    if anchor:
        hit = next((r for r in rows if r["id"] == anchor[0]), None)
        if not hit or hit["row_hash"] != anchor[1]:
            problems.append(f"anchor row {anchor[0]} missing or changed")
    return {"ok": not problems, "rows": len(rows), "problems": problems, "gaps": gaps, "head": (prev_id, prev_hash)}


def main() -> None:  # pragma: no cover
    from .settings import get_saas_settings

    ap = argparse.ArgumentParser()
    ap.add_argument("--anchor", help="ID:HEX from an earlier run, kept outside the database")
    a = ap.parse_args()
    anchor = None
    if a.anchor:
        i, h = a.anchor.split(":", 1)
        anchor = (int(i), h)
    with psycopg.connect(get_saas_settings().database_url) as c:
        res = verify(c, anchor)
    print(json.dumps(res, default=str, indent=1))
    sys.exit(0 if res["ok"] else 1)


if __name__ == "__main__":  # pragma: no cover
    main()
