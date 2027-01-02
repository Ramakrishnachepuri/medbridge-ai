"""CA-1 clinical approval gate (WS5 CLINICAL-ACTIVATION.md section 3; WS6).

Clinical content (explanations, specialist and urgency suggestions, medicine information) reaches a real (non-synthetic)
account only when its area is approved. An area is approved when SAAS_CLINICAL_APPROVAL_<AREA> holds

    <bundle version>:<sha256>:<sign-off ref>

and the SHA-256 is the fingerprint of the exact rule and content files of that area as they are in this build (the files
the reviewer signed). A value that does not match refuses start-up (like SAAS_PUBLIC_REGISTRATION_APPROVAL), so an
approval can never silently cover changed rules: any correction changes the fingerprint and needs a new sign-off.
Unset: not approved; real accounts keep today's behaviour (facts, emergency guidance, never the interpretive layer).
Synthetic accounts are unaffected (they always see the drafts, for review and tests).

Print the value to paste after a sign-off (CA-3):  python -m medbridge.saas.clinical_gate print SPIROMETRY <sign-off ref>
Fingerprints of every area:                       python -m medbridge.saas.clinical_gate list
"""

from __future__ import annotations

import hashlib
import json
import os
import sys
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path

from fastapi import Depends, FastAPI

REPO = Path(__file__).resolve().parents[3]

_WD = ["data/medical/symptom_rules.json", "data/medical/redflag_lexicon.json", "backend/medbridge/medical/guidance.py"]
AREAS: dict[str, dict] = {
    # existing packs (WS5): C1 report reading, C2 Which Doctor, C3 voice, P1 medicines
    "REPORTS": {
        "version": "p5.rules.v1",
        "files": ["data/medical/report_rules.json", "data/medical/answer_templates.json", "data/medical/doc_types.json", "data/medical/terms_en.json"],
    },
    "WHICH_DOCTOR": {"version": "p5.guidance.v1", "files": _WD},
    "VOICE": {"version": "p5.voice.v1", "files": [*_WD, "backend/medbridge/medical/voice_dialogue.py"]},
    "MEDICINES": {
        "version": "p5.medicines.v1",
        "files": [
            "backend/medbridge/medical/medicines.py",
            "backend/medbridge/medical/medicine_info.py",
            "data/medical/medicine_reference_synthetic.json",
            "data/medical/medicine_lexicon.json",
        ],
    },
    # WS6 document intelligence interpretive layers (pack C1, sections C1-PFT, C1-ECG, C1-RADIOLOGY, C1-NARRATIVE)
    "SPIROMETRY": {
        "json": "data/medical/docintel/interp_spirometry.json",
        "files": [
            "data/medical/docintel/interp_spirometry.json",
            "frontend/src/saas/docintel/medical/interpSpirometry.ts",
            "backend/medbridge/medical/docintel/interp_spirometry.py",
        ],
    },
    "ECG": {
        "json": "data/medical/docintel/interp_ecg.json",
        "files": ["data/medical/docintel/interp_ecg.json", "frontend/src/saas/docintel/medical/interpEcg.ts", "backend/medbridge/medical/docintel/interp_ecg.py"],
    },
    "RADIOLOGY": {
        "json": "data/medical/docintel/interp_radiology.json",
        "files": ["data/medical/docintel/interp_radiology.json", "frontend/src/saas/docintel/medical/interpRadiology.ts", "backend/medbridge/medical/docintel/interp_radiology.py"],
    },
    "NARRATIVE": {
        "json": "data/medical/docintel/interp_narrative.json",
        "files": ["data/medical/docintel/interp_narrative.json", "frontend/src/saas/docintel/medical/interpNarrative.ts", "backend/medbridge/medical/docintel/interp_narrative.py"],
    },
}
# The factual layer and the red-flag words are shown to everyone; they are reviewed in pack C1 but never gated.
UNGATED = ["data/medical/docintel/facts.json", "data/medical/docintel/redflags.json", "data/medical/docintel/classifier.json"]
ENV = "SAAS_CLINICAL_APPROVAL_{}"


class ClinicalApprovalError(RuntimeError):
    """A SAAS_CLINICAL_APPROVAL_<AREA> value that does not match this build (start-up refused)."""


def version_of(area: str) -> str:
    a = AREAS[area]
    if "json" in a:
        return str(json.loads((REPO / a["json"]).read_text(encoding="utf-8"))["version"])
    return a["version"]


def fingerprint(area: str, root: Path = REPO) -> str:
    """SHA-256 over each file of the area in a fixed order: its path, a NUL, its bytes (line ends as stored), a NUL."""
    h = hashlib.sha256()
    for rel in sorted(AREAS[area]["files"]):
        p = root / rel
        if not p.is_file():
            raise ClinicalApprovalError(f"{area}: bundle file missing: {rel}")
        h.update(rel.encode() + b"\0" + p.read_bytes().replace(b"\r\n", b"\n") + b"\0")
    return h.hexdigest()


def expected_value(area: str, ref: str) -> str:
    return f"{version_of(area)}:{fingerprint(area)}:{ref}"


@dataclass(frozen=True)
class Approvals:
    areas: dict[str, bool] = field(default_factory=dict)
    refs: dict[str, str] = field(default_factory=dict)

    def approved(self, area: str) -> bool:
        return bool(self.areas.get(area))

    def for_account(self, synthetic: bool) -> dict[str, bool]:
        """What one account may see: every area for a synthetic account, the approved ones for a real account."""
        return {a: synthetic or self.approved(a) for a in AREAS}

    def public(self) -> dict[str, bool]:
        return {a.lower(): self.approved(a) for a in AREAS}


def load(environ: dict | None = None) -> Approvals:
    """Read every SAAS_CLINICAL_APPROVAL_<AREA>; a set value that does not match this build refuses start-up."""
    env = os.environ if environ is None else environ
    unknown = [k for k in env if k.startswith("SAAS_CLINICAL_APPROVAL_") and k[len("SAAS_CLINICAL_APPROVAL_") :] not in AREAS]
    if unknown:
        raise ClinicalApprovalError(f"unknown clinical approval area: {', '.join(sorted(unknown))} (areas: {', '.join(AREAS)})")
    areas: dict[str, bool] = {}
    refs: dict[str, str] = {}
    for area in AREAS:
        raw = (env.get(ENV.format(area)) or "").strip()
        if not raw:
            areas[area] = False
            continue
        parts = raw.split(":")
        if len(parts) != 3 or not all(p.strip() for p in parts) or len(parts[2].strip()) < 3:
            raise ClinicalApprovalError(f"{ENV.format(area)} must be <bundle version>:<sha256>:<sign-off ref>")
        ver, sha, ref = (p.strip() for p in parts)
        now_ver, now_sha = version_of(area), fingerprint(area)
        if ver != now_ver or sha.lower() != now_sha:
            raise ClinicalApprovalError(
                f"{ENV.format(area)} was signed for {ver}:{sha[:12]} but this build is {now_ver}:{now_sha[:12]}; "
                "the reviewed files changed, so a new sign-off is needed (or unset the value)"
            )
        areas[area] = True
        refs[area] = ref
    return Approvals(areas, refs)


@dataclass
class Helpers:
    context: Callable
    audit: Callable


def register(app: FastAPI, approvals: Approvals, h: Helpers) -> None:
    """GET /api/v2/clinical/approvals: what the signed-in account may see, per area (always on; no clinical content)."""
    from .db import tx

    @app.get("/api/v2/clinical/approvals")
    def approvals_for_me(c=Depends(h.context)):
        with tx("mb_app", c.db()) as cur:
            cur.execute("SELECT is_synthetic FROM users WHERE id = %s", (c.p.user_id,))
            r = cur.fetchone()
            synth = bool(r and r["is_synthetic"])
            mine = approvals.for_account(synth)
            if not synth and any(mine.values()):
                h.audit(cur, c, "clinical_gate.served", "user", str(c.p.user_id), outcome="success", details={"areas": sorted(a for a, v in mine.items() if v)})
        return {"areas": {a.lower(): v for a, v in mine.items()}, "synthetic": synth, "review_status": "draft_awaiting_clinician_review"}


def main(argv: list[str]) -> int:
    if len(argv) >= 1 and argv[0] == "list":
        for a in AREAS:
            print(f"{ENV.format(a)}  {version_of(a)}:{fingerprint(a)}")
        return 0
    if len(argv) == 3 and argv[0] == "print" and argv[1] in AREAS:
        print(f"{ENV.format(argv[1])}={expected_value(argv[1], argv[2])}")
        return 0
    print(__doc__)
    return 2


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))


def approved_on(app: FastAPI, area: str) -> bool:
    """The area's approval as loaded at start-up (False when the app was built without the gate, as in old tests)."""
    a = getattr(app.state, "clinical_approvals", None)
    return bool(a and a.approved(area))
