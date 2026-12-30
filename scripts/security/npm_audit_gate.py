"""P5.S CI gate for npm audit (GitHub advisory database, $0).

Reads `npm audit --json` on stdin. Fails (exit 1) on any high or critical advisory, shipped or dev, unless its GHSA
id is listed as dev-only in .github/security/npm-audit-reviewed.txt; a shipped dependency (`--omit=dev` tree) can
never be waived. Prints one line per advisory: severity, package, GHSA id, and whether it was waived.

    npm audit --json | python scripts/security/npm_audit_gate.py [--prod-json FILE]
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

REVIEWED = Path(__file__).resolve().parents[2] / ".github/security/npm-audit-reviewed.txt"
BLOCKING = {"high", "critical"}


def reviewed(path: Path = REVIEWED) -> dict[str, str]:
    out = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        if not line.strip() or line.startswith("#"):
            continue
        parts = [p.strip() for p in line.split("|")]
        if (
            len(parts) != 5
            or not re.fullmatch(r"GHSA(-[0-9a-z]{4}){3}", parts[0])
            or parts[2] != "dev-only"
            or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", parts[4])
            or len(parts[3]) < 20
        ):
            raise SystemExit(f"bad reviewed line: {line}")
        out[parts[0]] = parts[1]
    return out


def advisories(audit: dict) -> list[tuple[str, str, str]]:
    """(severity, package, GHSA id) for every advisory object in the npm audit v2 report."""
    seen = set()
    for name, v in (audit.get("vulnerabilities") or {}).items():
        for via in v.get("via", []):
            if isinstance(via, dict):
                m = re.search(r"GHSA(-[0-9a-z]{4}){3}", via.get("url", ""))
                seen.add((via.get("severity", v.get("severity", "")), name, m.group(0) if m else via.get("url", "?")))
    return sorted(seen)


def gate(full: dict, prod: dict | None, waived: dict[str, str]) -> tuple[int, list[str]]:
    shipped = {g for _, _, g in advisories(prod)} if prod is not None else set()
    lines, bad = [], 0
    for sev, pkg, ghsa in advisories(full):
        ok = sev not in BLOCKING or (ghsa in waived and ghsa not in shipped)
        bad += 0 if ok else 1
        lines.append(f"{sev} {pkg} {ghsa} {'ok' if sev not in BLOCKING else ('reviewed dev-only' if ok else 'BLOCKING')}")
    return (1 if bad else 0), lines


def main(argv: list[str]) -> int:
    full = json.load(sys.stdin)
    prod = json.loads(Path(argv[argv.index("--prod-json") + 1]).read_text()) if "--prod-json" in argv else None
    code, lines = gate(full, prod, reviewed())
    print("\n".join(lines) or "no advisories")
    return code


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
