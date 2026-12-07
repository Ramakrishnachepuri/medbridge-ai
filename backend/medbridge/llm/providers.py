"""LLM providers. Ollama runs locally for free; any OpenAI-compatible endpoint also works.

The "offline" provider is not a language model. The agent uses a deterministic extractive
writer instead (see agent/writer.py), so tests and CI never need a model or a key.
"""

from __future__ import annotations

import time
from dataclasses import dataclass

import httpx

from ..config import Settings, get_settings


class LLMError(RuntimeError):
    pass


@dataclass
class LLMReply:
    text: str
    model: str
    ms: int
    prompt_tokens: int | None = None
    completion_tokens: int | None = None


class OllamaProvider:
    name = "ollama"

    def __init__(self, s: Settings):
        self.s = s
        self.model = s.ollama_model

    def chat(self, messages: list[dict], temperature: float = 0.1, max_tokens: int = 400) -> LLMReply:
        t0 = time.perf_counter()
        try:
            # Ollama is local: never route it through an HTTP(S)_PROXY from the environment.
            with httpx.Client(trust_env=False, timeout=self.s.llm_timeout_s) as client:
                r = client.post(
                    f"{self.s.ollama_base_url.rstrip('/')}/api/chat",
                    json={
                        "model": self.model,
                        "messages": messages,
                        "stream": False,
                        "options": {"temperature": temperature, "num_predict": max_tokens, "num_ctx": 4096, "seed": 7},
                    },
                )
            r.raise_for_status()
        except httpx.HTTPError as exc:
            raise LLMError(f"Ollama request failed: {exc}") from exc
        d = r.json()
        return LLMReply(
            text=d["message"]["content"],
            model=self.model,
            ms=int((time.perf_counter() - t0) * 1000),
            prompt_tokens=d.get("prompt_eval_count"),
            completion_tokens=d.get("eval_count"),
        )


class OpenAICompatProvider:
    name = "openai"

    def __init__(self, s: Settings):
        if not s.openai_api_key:
            raise LLMError("OPENAI_API_KEY is not set")
        self.s = s
        self.model = s.openai_model

    def chat(self, messages: list[dict], temperature: float = 0.1, max_tokens: int = 400) -> LLMReply:
        t0 = time.perf_counter()
        try:
            r = httpx.post(
                f"{self.s.openai_base_url.rstrip('/')}/chat/completions",
                headers={"Authorization": f"Bearer {self.s.openai_api_key}"},
                json={"model": self.model, "messages": messages, "temperature": temperature, "max_tokens": max_tokens},
                timeout=self.s.llm_timeout_s,
            )
            r.raise_for_status()
        except httpx.HTTPError as exc:
            raise LLMError(f"LLM request failed: {exc}") from exc
        d = r.json()
        u = d.get("usage") or {}
        return LLMReply(
            text=d["choices"][0]["message"]["content"],
            model=self.model,
            ms=int((time.perf_counter() - t0) * 1000),
            prompt_tokens=u.get("prompt_tokens"),
            completion_tokens=u.get("completion_tokens"),
        )


def get_provider(name: str | None = None, s: Settings | None = None):
    s = s or get_settings()
    name = (name or s.llm_provider).lower()
    if name == "offline":
        return None
    if name == "ollama":
        return OllamaProvider(s)
    if name in ("openai", "openai-compatible"):
        return OpenAICompatProvider(s)
    raise LLMError(f"Unknown LLM_PROVIDER {name!r}. Use offline, ollama or openai.")
