"""Security assessment SEC-02 (2026-12-30): GitHub Actions supply chain.

Every third-party action is pinned to a full 40-character commit SHA (a moved or compromised tag cannot change what
CI runs; Dependabot's github-actions ecosystem keeps the pins current), every workflow declares least-privilege
token permissions at the top, and no workflow runs untrusted pull request code with secrets (pull_request_target).
"""

from __future__ import annotations

import re
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[2]
GH = ROOT / ".github"
FILES = sorted((GH / "workflows").glob("*.yml")) + sorted((GH / "actions").glob("*/action.yml"))
PINNED = re.compile(r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+(/[A-Za-z0-9_./-]+)?@[0-9a-f]{40}$")


def _uses(node):
    if isinstance(node, dict):
        for k, v in node.items():
            if k == "uses" and isinstance(v, str):
                yield v
            else:
                yield from _uses(v)
    elif isinstance(node, list):
        for v in node:
            yield from _uses(v)


def test_the_workflow_files_are_found():
    names = {f.name for f in FILES}
    assert {"ci.yml", "pages.yml", "review-export.yml", "review-restore.yml", "action.yml"} <= names


def test_every_remote_action_is_pinned_to_a_commit_sha():
    bad = []
    seen = 0
    for f in FILES:
        for u in _uses(yaml.safe_load(f.read_text())):
            if u.startswith("./"):
                continue  # this repository's own composite action
            seen += 1
            if not PINNED.match(u):
                bad.append(f"{f.relative_to(ROOT)}: {u}")
    assert seen >= 80
    assert bad == []


def test_every_pin_names_its_release_in_a_comment():
    for f in FILES:
        for line in f.read_text().splitlines():
            m = re.search(r"uses:\s*([^\s#]+)", line)
            if m and not m.group(1).startswith("./"):
                assert re.search(r"#\s*v\d+\.\d+\.\d+\s*$", line), f"{f.name}: {line.strip()}"


def test_every_workflow_declares_top_level_permissions_without_write_all():
    for f in sorted((GH / "workflows").glob("*.yml")):
        doc = yaml.safe_load(f.read_text())
        perms = doc.get("permissions")
        assert isinstance(perms, dict) and perms, f"{f.name}: no top-level permissions"
        assert perms.get("contents") == "read", f.name
        assert "write-all" not in str(perms)


def test_no_workflow_uses_pull_request_target():
    for f in sorted((GH / "workflows").glob("*.yml")):
        doc = yaml.safe_load(f.read_text())
        triggers = doc.get("on", doc.get(True, {}))  # PyYAML reads the bare key `on` as True
        keys = set(triggers) if isinstance(triggers, dict) else set(triggers if isinstance(triggers, list) else [triggers])
        assert "pull_request_target" not in keys, f.name


def test_dependabot_keeps_the_action_pins_current():
    doc = yaml.safe_load((GH / "dependabot.yml").read_text())
    assert {u["package-ecosystem"] for u in doc["updates"]} >= {"github-actions", "pip", "npm"}


# ---------------------------------------------------------------- SEC-05: hash-pinned Python runtime lock
REQ = re.compile(r"^([A-Za-z0-9_.-]+)(?:\[[^\]]*\])?==([^\s;\\]+)", re.M)


def _pins(text: str) -> dict[str, str]:
    return {m.group(1).lower().replace("_", "-"): m.group(2) for m in REQ.finditer(text)}


def test_runtime_lock_pins_every_direct_requirement_at_the_same_version():
    direct = _pins((ROOT / "requirements-saas.txt").read_text())
    locked = _pins((ROOT / "requirements-saas.lock").read_text())
    assert len(direct) >= 20 and len(locked) > len(direct)
    assert {k: v for k, v in direct.items() if locked.get(k) != v} == {}


def test_every_locked_package_carries_sha256_hashes():
    text = (ROOT / "requirements-saas.lock").read_text()
    blocks = re.split(r"\n(?=[A-Za-z0-9_.-]+(?:\[[^\]]*\])?==)", text.split("\n", 6)[-1])
    reqs = [b for b in blocks if REQ.match(b)]
    assert len(reqs) == len(_pins(text))
    for b in reqs:
        assert re.search(r"--hash=sha256:[0-9a-f]{64}", b), b.splitlines()[0]


def test_ci_installs_the_runtime_lock_with_require_hashes():
    text = (GH / "workflows" / "ci.yml").read_text()
    assert "pip install --require-hashes -r requirements-saas.lock" in text
