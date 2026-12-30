"""P5.S row 10.11: external anchors for the audit hash chain.

An anchor is the chain head at one moment: ``(head_id, head_hash, rows)``. ``audit_anchor_take()`` (0068, job role)
records it in ``mb.audit_anchors`` and in the chain itself (``audit.anchor`` row); this module keeps the copy that
matters, OUTSIDE the database: one JSON line per anchor in a file the owner keeps elsewhere (their computer, a
backup target), signed with HMAC-SHA256 under ``SAAS_AUDIT_ANCHOR_KEY``, a key the database and the API never hold.

Someone with full control of the database can rewrite or cut the chain and even the ``audit_anchors`` rows, but
cannot change the anchor file or forge a signed line, so ``audit_verify --anchors FILE`` shows the change: a
missing or changed head row, or fewer rows up to the head than the anchor counted.

No key is ever created here or written to the file. Without the key nothing is signed (``AnchorKeyMissing``).
"""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import re
from pathlib import Path

KEY_ENV = "SAAS_AUDIT_ANCHOR_KEY"
FIELDS = ("id", "taken_at", "head_id", "head_hash", "rows")
_HEX64 = re.compile(r"^[0-9a-f]{64}$")


class AnchorKeyMissing(RuntimeError):
    pass


class AnchorFileError(ValueError):
    pass


def key_from_env(env: dict | None = None) -> bytes:
    k = (env if env is not None else os.environ).get(KEY_ENV, "")
    if len(k) < 32:
        raise AnchorKeyMissing(f"{KEY_ENV} must be set (at least 32 characters) by the owner; it is never stored in the database")
    return k.encode()


def _canon(a: dict) -> bytes:
    return json.dumps({k: a[k] for k in FIELDS}, sort_keys=True, separators=(",", ":")).encode()


def sign(anchor: dict, key: bytes) -> dict:
    if not _HEX64.match(str(anchor.get("head_hash", ""))):
        raise AnchorFileError("bad head hash")
    out = {k: anchor[k] for k in FIELDS}
    out["sig"] = hmac.new(key, _canon(out), hashlib.sha256).hexdigest()
    return out


def append(path: str | os.PathLike, anchor: dict, key: bytes) -> dict:
    line = sign(anchor, key)
    p = Path(path)
    p.parent.mkdir(parents=True, exist_ok=True)
    with p.open("a", encoding="utf-8") as f:
        f.write(json.dumps(line, sort_keys=True) + "\n")
    return line


def load(path: str | os.PathLike, key: bytes) -> tuple[list[dict], list[str]]:
    """(anchors whose signature holds, problems). A line that fails its signature is a problem, never used."""
    good: list[dict] = []
    problems: list[str] = []
    for n, raw in enumerate(Path(path).read_text(encoding="utf-8").splitlines(), 1):
        if not raw.strip():
            continue
        try:
            a = json.loads(raw)
            ok = hmac.compare_digest(str(a.get("sig", "")), hmac.new(key, _canon(a), hashlib.sha256).hexdigest())
        except (ValueError, KeyError, TypeError):
            ok = False
        if not ok:
            problems.append(f"anchor file line {n}: signature does not match")
            continue
        good.append(a)
    return good, problems
