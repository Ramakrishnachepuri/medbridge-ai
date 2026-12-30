"""P5.S rows 10.13 and 10.10: the $0 vulnerability and secret scans stay in CI, pinned, and their waivers stay
reviewed. The scans themselves run in the CI job security-scan; these tests keep the job from being weakened
quietly and check the npm gate's rules (a shipped dependency can never be waived)."""

from __future__ import annotations

import importlib.util
import re
from pathlib import Path

import pytest
import yaml

ROOT = Path(__file__).resolve().parents[2]
CI = yaml.safe_load((ROOT / ".github/workflows/ci.yml").read_text())


def _gate():
    spec = importlib.util.spec_from_file_location("npm_audit_gate", ROOT / "scripts/security/npm_audit_gate.py")
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


def test_security_scan_job_runs_all_four_pinned_scanners():
    job = CI["jobs"]["security-scan"]
    text = "\n".join(str(s.get("run", "")) for s in job["steps"])
    assert "pip install pip-audit==2.9.0 bandit==1.8.6" in text
    for f in ("requirements-saas.txt", "requirements-saas-dev.txt", "backend/requirements-hosted.txt"):
        assert f in text
    assert "pip-audit -r" in text and "--ignore-vuln" in text and "|| true\n          done" not in text
    assert "npm audit --omit=dev --json" in text and "npm_audit_gate.py --prod-json" in text
    assert re.search(r"gitleaks_8\.30\.1_linux_x64\.tar\.gz", text) and "sha256sum -c -" in text and "--exit-code 1" in text and "--config .gitleaks.toml" in text
    assert "bandit -q -r backend/medbridge/saas -lll" in text
    assert "continue-on-error" not in str(job)


def test_gitleaks_allow_list_covers_only_test_paths_and_the_probe_token():
    cfg = (ROOT / ".gitleaks.toml").read_text()
    assert "useDefault = true" in cfg
    paths = re.findall(r"'''(.*?)'''", cfg.split("paths = [")[1].split("]")[0])
    for p in paths:
        assert re.search(r"tests|e2e|\\.test|__pycache__|node_modules", p), p
    assert "medbridge" not in cfg.split("[allowlist]")[1].replace("MedBridge", "")


def test_dependabot_config_covers_pip_npm_and_actions():
    d = yaml.safe_load((ROOT / ".github/dependabot.yml").read_text())
    assert {(u["package-ecosystem"], u["directory"]) for u in d["updates"]} == {("pip", "/"), ("npm", "/frontend"), ("github-actions", "/")}


def test_reviewed_npm_advisories_are_dev_only_with_a_reason_and_a_date():
    g = _gate()
    waived = g.reviewed()
    assert set(waived) == {"GHSA-wp8c-jm64-5g84"}


def _audit(*items):
    return {"vulnerabilities": {pkg: {"severity": sev, "via": [{"severity": sev, "url": f"https://github.com/advisories/{ghsa}"}]} for sev, pkg, ghsa in items}}


def test_npm_gate_rules():
    g = _gate()
    waived = {"GHSA-aaaa-bbbb-cccc": "x"}
    assert g.gate(_audit(("high", "x", "GHSA-aaaa-bbbb-cccc")), _audit(), waived)[0] == 0  # reviewed, dev-only
    assert g.gate(_audit(("high", "x", "GHSA-aaaa-bbbb-cccc")), _audit(("high", "x", "GHSA-aaaa-bbbb-cccc")), waived)[0] == 1  # shipped: never waived
    assert g.gate(_audit(("critical", "y", "GHSA-dddd-eeee-ffff")), _audit(), waived)[0] == 1  # not reviewed
    assert g.gate(_audit(("moderate", "z", "GHSA-dddd-eeee-ffff")), _audit(), waived)[0] == 0  # below the bar, still printed
    assert g.gate(_audit(), _audit(), waived) == (0, [])


def test_npm_reviewed_file_refuses_a_shipped_or_reasonless_line(tmp_path):
    g = _gate()
    for bad in (
        "GHSA-aaaa-bbbb-cccc | x | shipped | a long enough reason here ok | 2026-12-29",
        "GHSA-aaaa-bbbb-cccc | x | dev-only | short | 2026-12-29",
        "not-an-id | x | dev-only | a long enough reason here ok | 2026-12-29",
    ):
        p = tmp_path / "r.txt"
        p.write_text(bad + "\n")
        with pytest.raises(SystemExit):
            g.reviewed(p)
