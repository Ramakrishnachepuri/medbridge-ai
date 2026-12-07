"""Settings for the hosted API (Render free tier). Read from environment variables only.

API keys are never written to code, logs, responses or the frontend. `.env.example` holds
placeholders only.
"""

from __future__ import annotations

import re
from functools import lru_cache
from pathlib import Path

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

HOSTED_DIR = Path(__file__).resolve().parent
INDEX_DIR = HOSTED_DIR / "index"
DEFAULT_ORIGINS = "https://ramakrishnachepuri.github.io"
# Any localhost / 127.0.0.1 port, for local development of the frontend.
LOCAL_ORIGIN_REGEX = r"^http://(localhost|127\.0\.0\.1)(:\d{1,5})?$"


class HostedSettings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_prefix="", extra="ignore")

    # LLM providers. A provider with an empty key is simply not used.
    gemini_api_key: SecretStr = SecretStr("")
    gemini_model: str = "gemini-3.5-flash-lite"
    gemini_fallback_model: str = "gemini-3.1-flash-lite"
    # "", "low", "minimal" ... passed to Gemini's thinking_level only when set.
    gemini_thinking_level: str = ""
    groq_api_key: SecretStr = SecretStr("")
    groq_model: str = "openai/gpt-oss-120b"
    groq_base_url: str = "https://api.groq.com/openai/v1"
    groq_reasoning_effort: str = "low"
    llm_timeout_s: float = 25.0
    llm_max_output_tokens: int = 900
    # Seconds a provider is skipped after it answered 429 / quota exhausted.
    provider_cooldown_s: int = 90

    # Retrieval
    embedder: str = "fastembed"  # fastembed | keyword (no model, keyword ranking only)
    embed_model: str = "sentence-transformers/all-MiniLM-L6-v2"
    fastembed_cache_path: str = str(HOSTED_DIR.parents[1] / ".fastembed_cache")
    retrieval_k: int = 4
    warmup_on_start: bool = True

    # Abuse and quota protection
    rate_per_min: int = 10
    rate_per_day: int = 100
    # Free-tier budgets, set below the real limits for headroom (0 = no limit).
    # Gemini gemini-3.5-flash-lite free tier for this project: 15 RPM, 250,000 TPM, 500 RPD.
    # Each Gemini model has its own counters with these budgets; every call counts, including the
    # Telugu/Hindi query-to-English rewrite. Daily counters reset at midnight America/Los_Angeles.
    gemini_rpm_budget: int = 12
    gemini_rpd_budget: int = 450
    gemini_tpm_budget: int = 200000
    gemini_tpd_budget: int = 0  # Gemini publishes no daily token limit for this tier
    # Groq free plan, openai/gpt-oss-120b: 30 RPM, 1,000 RPD, 8,000 TPM, 200,000 TPD.
    groq_rpm_budget: int = 25
    groq_rpd_budget: int = 900
    groq_tpm_budget: int = 7000
    groq_tpd_budget: int = 180000
    trust_proxy_headers: bool = True  # Render sits behind a proxy that sets X-Forwarded-For
    cache_ttl_s: int = 600
    cache_max_entries: int = 256
    max_question_chars: int = 1000
    max_history_chars: int = 1000

    allowed_origins: str = Field(default=DEFAULT_ORIGINS)

    @property
    def origins(self) -> list[str]:
        return [o.strip().rstrip("/") for o in self.allowed_origins.split(",") if o.strip()]

    @property
    def origin_regex(self) -> str:
        return LOCAL_ORIGIN_REGEX


@lru_cache
def get_settings() -> HostedSettings:
    return HostedSettings()


# Patterns that look like real provider keys. Used by the redaction filter and the secret scan test.
KEY_PATTERNS = [
    re.compile(r"AIza[0-9A-Za-z_\-]{35}"),  # Google API key
    re.compile(r"gsk_[0-9A-Za-z]{20,}"),  # Groq
    re.compile(r"sk-[0-9A-Za-z_\-]{20,}"),  # OpenAI style
]


def redact(text: str) -> str:
    for p in KEY_PATTERNS:
        text = p.sub("[redacted-key]", text)
    return text
