"""The review stack image (docker/saas-api.Dockerfile) carries every data folder the SaaS API reads when it starts.

create_app imports doc_intel (wire-docs), and its medical modules read data/medical/*.json at import. CI #493 (Docker
review stack) failed with the API container exiting on FileNotFoundError data/medical/medicine_lexicon.json because the
image copied only data/synthetic and data/corpus. This check reads the Dockerfile's COPY lines, so a folder dropped from
the image fails here, in seconds, instead of in the Docker job.
"""

from __future__ import annotations

import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def _copied() -> set[str]:
    text = (ROOT / "docker" / "saas-api.Dockerfile").read_text(encoding="utf-8")
    return {m.group(1).rstrip("/") for m in re.finditer(r"^COPY\s+(\S+)\s+\S+\s*$", text, re.M)}


def test_saas_api_image_copies_the_data_folders_read_at_startup():
    copied = _copied()
    for folder in ("backend", "data/synthetic", "data/corpus", "data/medical"):
        assert folder in copied, folder
    for f in ("medicine_lexicon.json", "doc_types.json", "report_rules.json", "terms_en.json"):
        assert (ROOT / "data" / "medical" / f).is_file(), f
