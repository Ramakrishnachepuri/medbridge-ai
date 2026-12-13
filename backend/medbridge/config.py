"""Settings, read from environment variables only. No key ever lives in code or in the frontend."""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

REPO_ROOT = Path(__file__).resolve().parents[2]
DATA_DIR = REPO_ROOT / "data"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_prefix="", extra="ignore")

    # offline | ollama | openai
    llm_provider: str = "offline"
    ollama_base_url: str = "http://127.0.0.1:11434"
    ollama_model: str = "qwen3:4b"  # Apache-2.0. Do not use Qwen2.5-3B / Qwen2.5-VL-3B, Ministral 8B 2410 or sarvam-1 (non-commercial licences)
    # Any OpenAI-compatible endpoint (OpenAI, Groq, vLLM, LM Studio ...)
    openai_base_url: str = "https://api.openai.com/v1"
    openai_api_key: str = ""
    openai_model: str = "gpt-4o-mini"
    llm_timeout_s: float = 240.0

    # minilm (ONNX all-MiniLM-L6-v2, runs locally) | hash (dependency free, for quick tests)
    embeddings: str = "minilm"
    index_dir: Path = DATA_DIR / "index"
    corpus_path: Path = DATA_DIR / "corpus" / "medlineplus.jsonl"
    medicine_cache_dir: Path = DATA_DIR / "cache" / "medicines"
    # When false, medicine lookups use the cached JSON only (CI and offline demos).
    live_medicine_apis: bool = False
    retrieval_k: int = 4
    max_upload_mb: int = 8
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173,http://localhost:8080"


@lru_cache
def get_settings() -> Settings:
    return Settings()
