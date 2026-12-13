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
# The app at https://medbridge.rsprsai.com (since v1.1.0) and its old GitHub Pages origin, kept for the
# portfolio link and anyone still on the old address.
DEFAULT_ORIGINS = "https://medbridge.rsprsai.com,https://ramakrishnachepuri.github.io"
# Any localhost / 127.0.0.1 port, for local development of the frontend.
LOCAL_ORIGIN_REGEX = r"^http://(localhost|127\.0\.0\.1)(:\d{1,5})?$"


class HostedSettings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_prefix="", extra="ignore")

    # LLM providers. A provider with an empty key is simply not used.
    # MB_DISABLE_GEMINI (default true since v1.1.1): Gemini is never used, even when GEMINI_API_KEY is
    # set. Its free-tier terms do not fit health questions from the public. Set to false only on purpose.
    mb_disable_gemini: bool = True
    # MB_REPORT_VALUES_NO_LLM (default true since v1.1.1): questions that carry report values (context,
    # or the user's own values in the question/history) are answered from MedlinePlus retrieval and the
    # user's own values, without any AI model.
    mb_report_values_no_llm: bool = True
    # MB_PRIVATE_NO_LLM (default true since v1.1.1): any question the privacy classifier marks private
    # (first-person health statement, report values, personal identifiers, report context) is answered
    # from MedlinePlus retrieval without any AI model (no Groq, no Gemini) until the Groq privacy and
    # commercial terms are verified. General questions without personal details may still use Groq.
    mb_private_no_llm: bool = True
    gemini_api_key: SecretStr = SecretStr("")
    gemini_model: str = "gemini-3.5-flash-lite"
    gemini_fallback_model: str = "gemini-3.1-flash-lite"
    # Passed to Gemini's thinking_level when set ("" = the model's own default). Both default
    # models (gemini-3.5-flash-lite, gemini-3.1-flash-lite) support "minimal" and already default
    # to it (https://ai.google.dev/gemini-api/docs/thinking); it is set explicitly so a change of the
    # model's default can never slow answers down. Models without "minimal" need "low" here.
    gemini_thinking_level: str = "minimal"
    groq_api_key: SecretStr = SecretStr("")
    groq_model: str = "openai/gpt-oss-120b"
    groq_base_url: str = "https://api.groq.com/openai/v1"
    groq_reasoning_effort: str = "low"
    llm_timeout_s: float = 25.0
    # Per-call timeout for Gemini. Flash-Lite normally answers in 1 to 3 s; a call still running
    # after this is cut off (the model then cools down) and the next provider gets the time instead.
    gemini_timeout_s: float = 12.0
    # All LLM work for one chat request (query rewrite + answer, across fallbacks) must finish within
    # this many seconds; each call's timeout is shortened to what is left, and no new call is started
    # with less than LLM_MIN_ATTEMPT_S left. Then the answer comes from MedlinePlus retrieval only.
    chat_llm_deadline_s: float = 35.0
    llm_min_attempt_s: float = 3.0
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
    # Groq free plan, openai/gpt-oss-120b: 30 RPM, 1,000 RPD, 8,000 TPM, 200,000 TPD until 2026-12-13;
    # reported to drop to 10 RPM / 100 RPD from 2026-12-14, so v1.1.1 budgets sit below that.
    groq_rpm_budget: int = 8
    groq_rpd_budget: int = 90
    groq_tpm_budget: int = 7000
    groq_tpd_budget: int = 180000
    # All LLM calls per Pacific-time day, across every provider and model (0 = no cap). Halved
    # with the other daily limits while counters are not durable (MEMORY_BUDGET_FACTOR).
    global_daily_llm_cap: int = 250
    # Durable counters (optional): Upstash Redis REST. Empty = memory only (conservative limits).
    upstash_redis_rest_url: str = ""
    upstash_redis_rest_token: SecretStr = SecretStr("")
    upstash_timeout_s: float = 0.3
    upstash_retry_s: float = 30.0  # after an Upstash failure, use memory for this long, then retry
    upstash_daily_command_budget: int = 15000  # stay inside the 500K commands/month free tier
    # Counter writes go to Upstash from a background thread (batched), so a chat request never waits
    # for Upstash round trips; the in-process counters stay authoritative. Reads (once per process
    # after a restart) are still synchronous.
    upstash_write_behind: bool = True
    # Limits are multiplied by this while counters are not durable (no Upstash, or Upstash down).
    memory_budget_factor: float = 0.5
    # HMAC key for hashing client IPs. Render generates it (render.yaml generateValue: true).
    ip_hash_secret: SecretStr = SecretStr("")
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
