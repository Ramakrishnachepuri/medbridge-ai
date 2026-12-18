"""Review upgrade guard (M10 review deploy, 2026-12-17): every migration and seed file the review database
has already applied stays byte for byte the same. medbridge.saas.migrate refuses to start the API when an
applied file changed ("changed after it was applied"), so an edit to one of them would stop the review
API on its next deploy. A change goes in a new numbered file instead.

The list (review_applied.sha256) is the set applied by the review build that is live; update it after a
review deploy. Run: python -m pytest tests_render -v   (needs only pytest)
"""

from __future__ import annotations

import hashlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
LIST = Path(__file__).with_name("review_applied.sha256")


def _applied() -> dict[str, str]:
    out = {}
    for line in LIST.read_text(encoding="utf-8").splitlines():
        if line.strip() and not line.startswith("#"):
            digest, path = line.split(None, 1)
            out[path.strip()] = digest
    return out


def test_the_list_covers_the_review_migrations_and_seeds():
    applied = _applied()
    assert any(p.startswith("db/migrations/") for p in applied) and any(p.startswith("db/seed/") for p in applied)
    assert all(len(d) == 64 for d in applied.values())


def test_no_file_the_review_database_applied_has_changed():
    changed = []
    for path, digest in _applied().items():
        f = ROOT / path
        assert f.is_file(), f"{path} was applied on review and must not be removed"
        if hashlib.sha256(f.read_text(encoding="utf-8").encode()).hexdigest() != digest:
            changed.append(path)
    assert not changed, f"applied on review, changed since (the API would refuse to start): {changed}"


def test_new_files_sort_after_the_applied_ones():
    """A new migration or seed runs after the applied ones of its folder (migrate applies in name order)."""
    applied = _applied()
    for folder in ("db/migrations", "db/seed"):
        done = sorted(Path(p).name for p in applied if p.startswith(folder + "/"))
        new = sorted(p.name for p in (ROOT / folder).glob("*.sql") if p.name[:4].isdigit() and f"{folder}/{p.name}" not in applied)
        assert not new or not done or new[0] > done[-1], f"{folder}: {new} sorts before applied {done[-1]}"
