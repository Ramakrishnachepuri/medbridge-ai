"""HMAC-SHA256 tag of an encrypted MedBridge backup file, keyed by DUMP_PASSPHRASE (read from the environment,
never from the command line, so it never shows in a process list).

    python3 scripts/prod/hmac_tag.py write FILE    # writes FILE.hmac (hex)
    python3 scripts/prod/hmac_tag.py check FILE    # exit 0 when FILE.hmac matches, 3 when not or missing

Why: the .sha256 beside a backup detects accidental damage but not a swap (whoever replaces the file can
replace its .sha256 too). Only someone with the passphrase can make a matching .hmac. The key is derived
from the passphrase with its own label, so the tag never reveals anything usable to open the backup.
"""

from __future__ import annotations

import hashlib
import hmac
import os
import sys

LABEL = b"medbridge-prod-backup-hmac-v1"


def _key() -> bytes:
    p = os.environ.get("DUMP_PASSPHRASE", "")
    if len(p) < 20:
        raise SystemExit("refusing: DUMP_PASSPHRASE is missing or too short")
    return hashlib.pbkdf2_hmac("sha256", p.encode(), LABEL, 200_000)


def tag(path: str) -> str:
    m = hmac.new(_key(), digestmod=hashlib.sha256)
    with open(path, "rb") as f:
        for b in iter(lambda: f.read(1 << 20), b""):
            m.update(b)
    return m.hexdigest()


def main(argv: list[str]) -> int:
    if len(argv) != 2 or argv[0] not in ("write", "check"):
        print(__doc__, file=sys.stderr)
        return 2
    mode, path = argv
    if mode == "write":
        old = os.umask(0o077)
        try:
            with open(path + ".hmac", "w") as f:
                f.write(tag(path) + "\n")
        finally:
            os.umask(old)
        return 0
    try:
        with open(path + ".hmac") as f:
            want = f.read().strip()
    except FileNotFoundError:
        print(f"refusing: {path}.hmac is missing", file=sys.stderr)
        return 3
    if not hmac.compare_digest(want, tag(path)):
        print(f"refusing: {os.path.basename(path)} does not match its HMAC tag (changed, swapped, or another passphrase)", file=sys.stderr)
        return 3
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
