"""WP-X guard: the SaaS lineage carries the live v1.1.1 privacy patch (tag v1.1.1, main 8dfa2d1), so a
later saas -> main merge, or a deploy of render.yaml / pages.yml from a saas branch, can never undo it.

Checked from the files only (this job installs just pyyaml and pytest):
  * render.yaml (the live v1 API on Render) keeps Gemini off, report values and private questions away
    from every AI model, and the v1.1.1 Groq budgets;
  * the hosted settings keep the same safe defaults when an env var is missing;
  * pages.yml (the live web app) still deploys only from main and only the v1 API address;
  * data/emergency.json (country emergency numbers, also read by the SaaS Ask) is present and complete.
"""

from __future__ import annotations

import json
import re
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[2]


def _render_env() -> dict[str, str]:
    data = yaml.safe_load((ROOT / "render.yaml").read_text(encoding="utf-8"))
    (api,) = [s for s in data["services"] if s.get("name") == "medbridge-api"]
    return {e["key"]: e.get("value") for e in api["envVars"] if "value" in e}


def test_render_yaml_keeps_the_v111_privacy_flags():
    env = _render_env()
    assert env["MB_DISABLE_GEMINI"] == "true"
    assert env["MB_REPORT_VALUES_NO_LLM"] == "true"
    assert env["MB_PRIVATE_NO_LLM"] == "true"
    assert env["GROQ_RPM_BUDGET"] == "8"
    assert env["GROQ_RPD_BUDGET"] == "90"


def test_render_yaml_never_ships_a_key_value():
    data = yaml.safe_load((ROOT / "render.yaml").read_text(encoding="utf-8"))
    for svc in data["services"]:
        for e in svc.get("envVars", []):
            if e["key"].endswith("_API_KEY"):
                assert "value" not in e, e["key"]


def test_hosted_settings_default_to_the_safe_side():
    text = (ROOT / "backend" / "medbridge" / "hosted" / "settings.py").read_text(encoding="utf-8")
    for field in ("mb_disable_gemini", "mb_report_values_no_llm", "mb_private_no_llm"):
        assert re.search(rf"^\s*{field}: bool = True\s*$", text, re.M), field


def test_pages_deploys_only_from_main_to_the_v1_api():
    data = yaml.safe_load((ROOT / ".github" / "workflows" / "pages.yml").read_text(encoding="utf-8"))
    on = data.pop(True, data.get("on"))  # YAML 1.1 reads the key `on` as True
    assert on["push"]["branches"] == ["main"]
    steps = data["jobs"]["build"]["steps"]
    (build,) = [s for s in steps if s.get("run") == "npm run build:demo"]
    assert build["env"]["VITE_API_BASE"] == "https://medbridge-api-f8n7.onrender.com"
    assert "GEMINI" not in json.dumps(data)


def test_emergency_table_is_present_for_every_country():
    table = json.loads((ROOT / "data" / "emergency.json").read_text(encoding="utf-8"))
    assert set(table["countries"]) == {"IN", "US", "CA", "GB", "AU", "AE", "SG"}
    for code, c in table["countries"].items():
        assert c["numbers"], code
        for lang in ("en", "te", "hi"):
            assert c["name"][lang] and c["call"][lang] and c["topic_numbers"][lang], (code, lang)
    assert "911" not in table["countries"]["IN"]["numbers"]
    for lang in ("en", "te", "hi"):
        assert not re.search(r"[0-9\u0966-\u096F\u0C66-\u0C6F]", table["common"]["unknown_body"][lang]), lang
        assert not re.search(r"[0-9\u0966-\u096F\u0C66-\u0C6F]", table["common"]["unknown_edu"][lang]), lang
