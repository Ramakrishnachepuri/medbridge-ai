import os

os.environ.setdefault("LLM_PROVIDER", "offline")
os.environ.setdefault("LIVE_MEDICINE_APIS", "false")

import pytest  # noqa: E402

from medbridge.config import DATA_DIR  # noqa: E402

REPORTS = DATA_DIR / "samples" / "reports"


@pytest.fixture(scope="session")
def reports_dir():
    return REPORTS


@pytest.fixture(scope="session")
def agent():
    from medbridge.agent.graph import MedBridgeAgent

    return MedBridgeAgent("offline")
