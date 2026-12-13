"""AI provider configuration (M6): primary + fallback chain, chosen by environment variables and
checked at start-up (ai-eval SPEC.md section 2; the chain itself runs in clinical_ai.draft_note).

    SAAS_AI_PRIMARY                local | groq | mock        (old name SAAS_NOTE_PROVIDER still read)
    SAAS_AI_FALLBACK               comma list, tried in order (old name SAAS_NOTE_FALLBACK); "none" = no fallback
    SAAS_AI_SIMULATION_ENABLED     default true in demo and test only; true anywhere else refuses start-up
    SAAS_AI_PHI_ALLOWED_PROVIDERS  default "local"; only self-hosted ids allowed, else start-up fails

Rules enforced here and in clinical_ai.privacy_guard:
* Gemini (any google / vertex / palm id) is removed from the SaaS: refused in every key.
* Groq (external API) is for synthetic data only, and only in dev and demo: start-up refuses it in
  the chain in any other environment, and the privacy guard refuses it per call for real data.
* ``mock`` is the labelled simulation: it runs only in demo and test, and is always last.
* Every AI output stores provider id, model and model version (ai_runs, audit details).
"""

from __future__ import annotations

import os
import re
from dataclasses import dataclass

from ..adapters import AdapterConfigError

AI_IDS = ("local", "groq", "mock")
ALIASES = {"simulation": "mock", "local-ollama": "local", "ollama": "local"}
SELF_HOSTED_AI = frozenset({"local"})
SIMULATION_ENVS = ("demo", "test")
GROQ_ENVS = ("dev", "demo")
BANNED = re.compile(r"gemini|google|vertex|palm|bard", re.I)
KEYS = ("SAAS_AI_PRIMARY", "SAAS_AI_FALLBACK", "SAAS_NOTE_PROVIDER", "SAAS_NOTE_FALLBACK", "SAAS_AI_PHI_ALLOWED_PROVIDERS", "SAAS_AI_DEID_ALLOWED_PROVIDERS")


@dataclass(frozen=True)
class AIConfig:
    primary: str
    fallback: tuple[str, ...]
    simulation_enabled: bool
    phi_allowed: tuple[str, ...]

    @property
    def chain(self) -> list[str]:
        out = [self.primary]
        for f in self.fallback:
            if f not in out:
                out.append(f)
        if "mock" in out:
            out.remove("mock")
        out.append("mock")  # the simulation is always last (and skipped where it is off)
        return out


def _ids(raw: str, key: str) -> list[str]:
    out = []
    for v in (x.strip().lower() for x in raw.split(",")):
        if not v or v == "none":
            continue
        if BANNED.search(v):
            raise AdapterConfigError(f"{key}: Gemini and other Google model ids are removed from MedBridge SaaS")
        v = ALIASES.get(v, v)
        if v not in AI_IDS:
            raise AdapterConfigError(f"{key}: unknown AI provider {v!r} (allowed: {', '.join(AI_IDS)})")
        out.append(v)
    return out


def simulation_enabled(env: str) -> bool:
    raw = os.environ.get("SAAS_AI_SIMULATION_ENABLED", "").strip().lower()
    if raw in ("", "default"):
        return env in SIMULATION_ENVS
    if raw not in ("true", "false"):
        raise AdapterConfigError("SAAS_AI_SIMULATION_ENABLED must be true or false")
    if raw == "true" and env not in SIMULATION_ENVS:
        raise AdapterConfigError("SAAS_AI_SIMULATION_ENABLED=true is allowed only in demo and test")
    return raw == "true"


def ai_config(env: str) -> AIConfig:
    """Reads the chain. Raises AdapterConfigError for Gemini, an unknown id or a bad simulation flag."""
    for key in KEYS:
        if BANNED.search(os.environ.get(key, "")):
            raise AdapterConfigError(f"{key}: Gemini and other Google model ids are removed from MedBridge SaaS")
    p = _ids(os.environ.get("SAAS_AI_PRIMARY", "") or os.environ.get("SAAS_NOTE_PROVIDER", "") or "mock", "SAAS_AI_PRIMARY")
    fb = _ids(os.environ.get("SAAS_AI_FALLBACK", "") or os.environ.get("SAAS_NOTE_FALLBACK", ""), "SAAS_AI_FALLBACK")
    phi = _ids(os.environ.get("SAAS_AI_PHI_ALLOWED_PROVIDERS", "") or "local", "SAAS_AI_PHI_ALLOWED_PROVIDERS")
    if any(x not in SELF_HOSTED_AI for x in phi):
        raise AdapterConfigError("SAAS_AI_PHI_ALLOWED_PROVIDERS: only self-hosted providers may receive personal data")
    return AIConfig(primary=(p or ["mock"])[0], fallback=tuple(fb), simulation_enabled=simulation_enabled(env), phi_allowed=tuple(phi))


def validate_startup(env: str) -> AIConfig:
    """Start-up check (fail closed): the API refuses to start on a config these rules do not allow."""
    cfg = ai_config(env)
    if "groq" in cfg.chain and env not in GROQ_ENVS:
        raise AdapterConfigError(f"Groq is for synthetic data in dev and demo only; remove it from SAAS_AI_PRIMARY / SAAS_AI_FALLBACK in {env}")
    if os.environ.get("GEMINI_API_KEY", "").strip():
        raise AdapterConfigError("GEMINI_API_KEY is set: Gemini is removed from MedBridge SaaS, unset it")
    return cfg


def describe(env: str) -> dict:
    """For the status endpoint: ids only, never a key or a URL."""
    cfg = ai_config(env)
    return {
        "primary": cfg.primary,
        "fallback": list(cfg.fallback),
        "chain": [x for x in cfg.chain if x != "mock" or cfg.simulation_enabled],
        "simulation": "on (labelled, demo/test only)" if cfg.simulation_enabled else "off",
        "phi_allowed": list(cfg.phi_allowed),
        "groq": "synthetic data in dev/demo only" if env in GROQ_ENVS else "not allowed here",
        "gemini": "removed",
    }
