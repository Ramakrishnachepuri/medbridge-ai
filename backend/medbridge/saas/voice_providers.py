"""P5.V speech provider slots (``speech_to_text``, ``text_to_speech``), matching the F0 registry names.

Variables ``SAAS_STT_ADAPTER`` and ``SAAS_TTS_ADAPTER`` (default ``browser``), the same names F0 gives the slots
(``docs/handover/PROVIDERS-F0.md`` 3.3), so the F0 registry and this module line up when the branches merge.

* ``browser``: working, $0. Speech is recognised and spoken on the person's device by the browser (Web Speech API,
  device voices). MedBridge receives only the words the person confirms, never audio. For a REAL account the web app
  uses on-device recognition only (``processLocally``) and on-device voices only (``localService``), so no audio or
  transcript reaches a third party; where the browser cannot do that, the assistant falls back to typing.
* ``mock``: recorded EN, TE, HI transcripts for tests; never in production.
* ``sarvam``, ``deepgram``, ``google``, ``azure``: need paid activation. Disabled stubs: selecting one refuses
  start-up (while the voice flag is on); they hold no key and open no socket. Activation needs the owner's approval,
  a DPA, a budget and an evaluation on the same recorded voice set (D31), and stays synthetic-only until approved for
  personal data.

No route accepts audio. There is no audio column in the database.
"""

from __future__ import annotations

import os
from dataclasses import asdict, dataclass

ENV_STT = "SAAS_STT_ADAPTER"
ENV_TTS = "SAAS_TTS_ADAPTER"


@dataclass(frozen=True)
class Adapter:
    name: str
    status: str  # working | mock | needs_paid_activation
    runs_on: str  # device | test | vendor
    personal_data: bool  # may ever receive personal data as configured today
    enabled: bool
    languages: tuple[str, ...] = ("en", "te", "hi")
    note: str = ""


ADAPTERS: dict[str, Adapter] = {
    "browser": Adapter("browser", "working", "device", True, True, note="on-device only for real accounts; typing fallback"),
    "mock": Adapter("mock", "mock", "test", False, True, note="recorded EN, TE, HI transcripts; dev and test only"),
    "sarvam": Adapter("sarvam", "needs_paid_activation", "vendor", False, False, note="first choice for Telugu and Hindi (D31)"),
    "deepgram": Adapter("deepgram", "needs_paid_activation", "vendor", False, False),
    "google": Adapter("google", "needs_paid_activation", "vendor", False, False),
    "azure": Adapter("azure", "needs_paid_activation", "vendor", False, False),
}


class SpeechConfigRefused(RuntimeError):
    pass


@dataclass(frozen=True)
class SpeechConfig:
    stt: Adapter
    tts: Adapter

    def public(self) -> dict:
        return {
            "stt": self.stt.name,
            "tts": self.tts.name,
            "audio_to_server": False,
            "audio_stored": False,
            "adapters": [{k: v for k, v in asdict(a).items() if k != "languages"} | {"languages": list(a.languages)} for a in ADAPTERS.values()],
        }


def _pick(var: str, env: str) -> Adapter:
    name = (os.environ.get(var) or "browser").strip().lower()
    a = ADAPTERS.get(name)
    if a is None:
        raise SpeechConfigRefused(f"{var}={name!r} is not a known speech adapter")
    if not a.enabled:
        raise SpeechConfigRefused(f"{var}={name!r} needs paid activation and is disabled (no key, no socket); use 'browser'")
    if a.status == "mock" and env == "prod":
        raise SpeechConfigRefused(f"{var}=mock is for development and tests only")
    return a


def load(env: str) -> SpeechConfig:
    return SpeechConfig(stt=_pick(ENV_STT, env), tts=_pick(ENV_TTS, env))
