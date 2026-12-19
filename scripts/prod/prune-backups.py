"""Retention for PRODUCTION backups on the owner's computer (or their private cloud folder).

    python3 scripts/prod/prune-backups.py DIR            # dry run: prints KEEP / DELETE per backup set
    python3 scripts/prod/prune-backups.py DIR --apply    # deletes the DELETE sets (all files of each set)

A backup set is every file of one export: medbridge-prod-<YYYYMMDDTHHMMZ>.dump.enc, .dump.enc.sha256,
.dump.enc.hmac, .dump.enc.counts, .ledger.enc, .ledger.enc.sha256, .ledger.enc.hmac, .manifest.json.

Policy (docs/handover/PRODUCTION-BACKUPS.md section 5), all in UTC:
  * every set from the last 14 days
  * the newest set of each ISO week for the last 8 weeks
  * the newest set of each calendar month for the last 12 months
  * the 3 newest sets, whatever their age (so a long pause never deletes the last good backups)
  * the NEWEST LEDGER is never deleted (a restore of any older backup needs it)
Only files with exactly this name pattern are touched; anything else in DIR is left alone and listed.
"""

from __future__ import annotations

import datetime as dt
import re
import sys
from pathlib import Path

SET = re.compile(r"^medbridge-prod-(\d{8}T\d{4}Z)\.(dump\.enc(\.sha256|\.hmac|\.counts)?|ledger\.enc(\.sha256|\.hmac)?|manifest\.json)$")
DAILY_DAYS, WEEKS, MONTHS, NEWEST = 14, 8, 12, 3


def plan(names: list[str], now: dt.datetime) -> tuple[list[str], list[str], list[str]]:
    """Returns (keep stamps, delete stamps, other names), stamps newest first."""
    stamps, other = set(), []
    for n in names:
        m = SET.match(n)
        if m:
            stamps.add(m.group(1))
        else:
            other.append(n)
    order = sorted(stamps, reverse=True)
    when = {s: dt.datetime.strptime(s, "%Y%m%dT%H%MZ").replace(tzinfo=dt.timezone.utc) for s in order}  # noqa: UP017 (owner machines may run Python 3.10)
    keep = set(order[:NEWEST])
    weeks, months = {}, {}
    for s in order:  # newest first: the first seen per bucket is the newest in it
        t = when[s]
        age = now - t
        if age <= dt.timedelta(days=DAILY_DAYS):
            keep.add(s)
        wk = t.isocalendar()[:2]
        if age <= dt.timedelta(weeks=WEEKS) and wk not in weeks:
            weeks[wk] = s
        mo = (t.year, t.month)
        months.setdefault(mo, s)
    keep.update(weeks.values())
    cutoff = (now.year * 12 + now.month - 1) - (MONTHS - 1)
    keep.update(s for (y, mth), s in months.items() if y * 12 + mth - 1 >= cutoff)
    return [s for s in order if s in keep], [s for s in order if s not in keep], sorted(other)


def main(argv: list[str]) -> int:
    if not argv or argv[0].startswith("-"):
        print(__doc__, file=sys.stderr)
        return 2
    d = Path(argv[0])
    apply = "--apply" in argv[1:]
    now = dt.datetime.now(dt.timezone.utc)  # noqa: UP017 (Python 3.10 on the owner machine)
    names = [p.name for p in d.iterdir() if p.is_file()]
    keep, delete, other = plan(names, now)
    if not keep:
        print("no production backup sets found; nothing deleted")
        return 0
    newest_ledger = f"medbridge-prod-{keep[0]}.ledger.enc"
    for s in keep:
        print(f"KEEP   {s}")
    for s in delete:
        print(f"DELETE {s}" + ("" if apply else "   (dry run)"))
        if apply:
            for p in d.glob(f"medbridge-prod-{s}.*"):
                if SET.match(p.name) and p.name != newest_ledger:
                    p.unlink()
    for n in other:
        print(f"LEAVE  {n}   (not a production backup file)")
    print(f"{len(keep)} kept, {len(delete)} {'deleted' if apply else 'would be deleted'}; newest ledger {newest_ledger}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
