"""Command line helpers.

python -m medbridge.cli build-index      build the local vector index
python -m medbridge.cli ask "question"   ask the agent (LLM_PROVIDER decides the model)
python -m medbridge.cli report FILE      analyze a lab report PDF or image
"""

from __future__ import annotations

import json
import sys


def main(argv: list[str]) -> int:
    if not argv or argv[0] in ("-h", "--help"):
        print(__doc__)
        return 0
    cmd, rest = argv[0], argv[1:]
    if cmd == "build-index":
        from .knowledge.store import get_kb

        kb = get_kb()
        print(f"index ready: {len(kb.chunks)} chunks ({kb.kind} embeddings)")
    elif cmd == "ask":
        from .agent.graph import MedBridgeAgent

        lang = "en"
        if rest and rest[0] in ("--lang=te", "--lang=hi", "--lang=en"):
            lang, rest = rest[0].split("=")[1], rest[1:]
        ans = MedBridgeAgent().ask(" ".join(rest), lang)
        print(json.dumps(ans.model_dump(), indent=2, ensure_ascii=False))
    elif cmd == "report":
        from .reports.analyze import analyze_bytes

        with open(rest[0], "rb") as f:
            print(analyze_bytes(f.read()).model_dump_json(indent=2))
    else:
        print(f"unknown command {cmd}\n{__doc__}")
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
