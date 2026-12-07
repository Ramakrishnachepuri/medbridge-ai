"""Refresh the cached medicine data used offline, in CI and by the browser demo fallback.

Usage:  python scripts/fetch_medicines.py [name ...]
Output: data/cache/medicines/<name>.json
"""

from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from medbridge.medicines.sources import get_medicine  # noqa: E402

DEFAULT = ["metformin", "atorvastatin", "amlodipine", "losartan", "aspirin", "levothyroxine", "cholecalciferol", "omeprazole", "lisinopril"]


def main() -> int:
    names = sys.argv[1:] or DEFAULT
    for n in names:
        data, origin = get_medicine(n, live=True)
        fda = data["openfda"]
        print(f"{n:16s} {origin:5s} rxcui={data['rxnav'].get('rxcui')} label={fda.get('generic_name') or 'none'} ({fda.get('effective_time')}) mp_links={len(data['medlineplus']['links'])}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
