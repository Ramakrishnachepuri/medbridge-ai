"""CA-1 clinical approval gate (WS6): an approval is bound to the fingerprint of the exact reviewed files; a mismatch
refuses start-up; synthetic accounts are unaffected; one area's approval never opens another."""

from __future__ import annotations

from pathlib import Path

import pytest

from medbridge.saas import clinical_gate as G

ROOT = Path(__file__).resolve().parents[2]


def test_every_area_bundle_exists_and_has_a_stable_fingerprint():
    for area in G.AREAS:
        fp = G.fingerprint(area)
        assert len(fp) == 64 and fp == G.fingerprint(area)
        assert G.version_of(area)


def test_unset_means_not_approved_and_synthetic_sees_everything():
    a = G.load({})
    assert not any(a.areas.values())
    assert all(a.for_account(True).values())
    assert not any(a.for_account(False).values())
    assert a.public() == {k.lower(): False for k in G.AREAS}


def test_matching_value_approves_only_that_area():
    env = {"SAAS_CLINICAL_APPROVAL_SPIROMETRY": G.expected_value("SPIROMETRY", "SIGNOFF-C1-PFT-001")}
    a = G.load(env)
    assert a.approved("SPIROMETRY") and a.refs["SPIROMETRY"] == "SIGNOFF-C1-PFT-001"
    mine = a.for_account(False)
    assert mine["SPIROMETRY"] and not mine["ECG"] and not mine["MEDICINES"] and not mine["REPORTS"]


@pytest.mark.parametrize(
    "value",
    [
        "ws6.interp.spirometry.v1-draft:" + "0" * 64 + ":REF-1",  # wrong hash (files changed after sign-off)
        "ws6.interp.spirometry.v0:{sha}:REF-1",  # wrong bundle version
        "only-two:parts",
        "ws6.interp.spirometry.v1-draft:{sha}:",  # no sign-off reference
    ],
)
def test_mismatch_or_malformed_refuses_start(value):
    v = value.replace("{sha}", G.fingerprint("SPIROMETRY"))
    with pytest.raises(G.ClinicalApprovalError):
        G.load({"SAAS_CLINICAL_APPROVAL_SPIROMETRY": v})


def test_unknown_area_refuses_start():
    with pytest.raises(G.ClinicalApprovalError, match="unknown clinical approval area"):
        G.load({"SAAS_CLINICAL_APPROVAL_DENTAL": "x:y:z"})


def test_any_change_to_a_reviewed_file_changes_the_fingerprint(tmp_path):
    for rel in G.AREAS["ECG"]["files"]:
        dst = tmp_path / rel
        dst.parent.mkdir(parents=True, exist_ok=True)
        dst.write_bytes((ROOT / rel).read_bytes())
    assert G.fingerprint("ECG", tmp_path) == G.fingerprint("ECG")
    p = tmp_path / "data/medical/docintel/interp_ecg.json"
    p.write_text(p.read_text(encoding="utf-8").replace('"long_male": 450', '"long_male": 470'), encoding="utf-8")
    assert G.fingerprint("ECG", tmp_path) != G.fingerprint("ECG")


def test_wired_into_start_up_and_the_three_real_account_checks():
    app = (ROOT / "backend/medbridge/saas/app.py").read_text(encoding="utf-8")
    assert "clinical_approvals = clinical_gate.load()" in app
    assert app.index("clinical_gate.load()") < app.index("make_provider(s, mailbox, clearance)")
    di = (ROOT / "backend/medbridge/saas/doc_intel.py").read_text(encoding="utf-8")
    assert 'approved_on(app, "MEDICINES")' in di and 'approved_on(app, "REPORTS")' in di
    assert 'approved_on(app, "WHICH_DOCTOR")' in (ROOT / "backend/medbridge/saas/guidance_api.py").read_text(encoding="utf-8")
    assert 'approved_on(app, "VOICE")' in (ROOT / "backend/medbridge/saas/voice_api.py").read_text(encoding="utf-8")


def test_production_yaml_leaves_every_approval_unset():
    y = (ROOT / "render.production.yaml").read_text(encoding="utf-8")
    assert "SAAS_CLINICAL_APPROVAL_" not in y or all("value:" not in seg.split("\n", 2)[1] for seg in y.split("- key: SAAS_CLINICAL_APPROVAL_")[1:])
