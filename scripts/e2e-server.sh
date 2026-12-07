#!/usr/bin/env bash
# Starts the backend (offline provider, cached medicine data) serving the built UI, for Playwright.
set -euo pipefail
PORT="${1:-8765}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
export LLM_PROVIDER=offline
export LIVE_MEDICINE_APIS=false
cd "$ROOT/backend"
exec "${PYTHON:-python}" -m uvicorn medbridge.main:app --host 127.0.0.1 --port "$PORT" --log-level warning
