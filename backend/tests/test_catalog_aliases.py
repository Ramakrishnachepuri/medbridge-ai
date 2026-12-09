"""Search names for lab tests: US and UK spellings and common names find the same test (synthetic names)."""

import json

import pytest

from medbridge.config import DATA_DIR
from medbridge.reports.catalog import match_test


@pytest.mark.parametrize("name", ["HbA1c", "Hemoglobin A1c", "Hemoglobin A1c (HbA1c)", "Haemoglobin A1c (HbA1c)", "A1c", "A1C test", "glycohemoglobin", "Glycated haemoglobin"])
def test_hba1c_names(name):
    assert match_test(name).id == "hba1c"


def test_every_also_called_name_matches_its_test():
    tests = json.loads((DATA_DIR / "lab_catalog.json").read_text(encoding="utf-8"))["tests"]
    for t in tests:
        for n in t.get("also_called", []):
            assert match_test(n).id == t["id"], n
    assert match_test("Haemoglobin").id == "hemoglobin"
