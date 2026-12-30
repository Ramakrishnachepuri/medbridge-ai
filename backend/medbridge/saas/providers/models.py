"""Service 1, AI and multimodal models: the ``ModelProvider`` interface for P5 (report reading, answers).

``complete_json(messages, schema, max_tokens)`` returns an object that holds every key in ``schema["required"]``
(anything else is a provider failure, so the gateway moves to the next adapter) plus the provider, model and
version that made it. Personal data reaches a model only through the gateway's register (local and self-hosted
models; an external model only after its data terms, region, evaluation and the owner's written approval).

The clinical note chain (SAAS_AI_PRIMARY, SAAS_AI_FALLBACK, clinical_ai.draft_note) is unchanged; this registry
describes the same ids and adds the P5 call shape.

Adapters:
* ``local``  working (self-hosted Ollama; licence guard of clinical_ai.local_model)
* ``groq``   working for synthetic data in dev and demo only (Groq free plan: 10 requests a minute and 100 a day
  per model; external; never personal data, never prod)
* ``mock``   mock: the labelled simulation (demo and test)
* ``openai``   needs paid activation (flag): code complete and tested with a mock transport, off until the owner sets
  SAAS_FLAG_AI_OPENAI=on, SAAS_OPENAI_API_KEY and a budget; synthetic data only (openai_model.py)
* ``groq_paid``, ``azure_openai``, ``bedrock``, ``sarvam``: needs paid activation (code), disabled stubs
"""

from __future__ import annotations

import json
import re
from collections.abc import Callable
from dataclasses import dataclass

from .base import NotActivated, ProviderError, ProviderTransient


@dataclass(frozen=True)
class ModelResult:
    output: dict
    provider: str
    model: str
    version: str
    simulated: bool = False


def parse_json_reply(text: str, schema: dict) -> dict:
    m = re.search(r"\{.*\}", text or "", re.S)
    if not m:
        raise ProviderError("reply_not_json")
    try:
        obj = json.loads(m.group(0))
    except json.JSONDecodeError:
        raise ProviderError("reply_not_json") from None
    if not isinstance(obj, dict) or any(k not in obj for k in schema.get("required", ())):
        raise ProviderError("reply_schema_mismatch")
    return obj


class ChatModel:
    """local and groq through the existing medbridge.llm providers (``chat`` injectable for tests)."""

    def __init__(self, name: str, chat: Callable[..., object] | None = None):
        self.name = name
        self._chat = chat

    def _model(self) -> tuple[str, Callable[..., object]]:
        from ...config import get_settings
        from ...llm import providers

        s = get_settings()
        if self.name == "local":
            from ..clinical_ai import AdapterError, local_model

            try:
                model = local_model()  # licence guard before any call
            except AdapterError as e:
                raise ProviderError("model_licence_not_allowed") from e
            return model, self._chat or providers.OllamaProvider(s).chat
        if "groq" not in (s.openai_base_url or "") and self._chat is None:
            raise ProviderError("only_groq_allowed")
        return "groq-openai-compatible", self._chat or providers.OpenAICompatProvider(s).chat

    def complete_json(self, messages: list[dict], schema: dict, max_tokens: int = 700) -> ModelResult:
        model, chat = self._model()
        try:
            reply = chat(messages, temperature=0.0, max_tokens=max_tokens)
        except Exception as e:  # noqa: BLE001 - every provider error is a failure the gateway handles
            raise ProviderTransient("model_call_failed", e.__class__.__name__) from None
        text = getattr(reply, "text", reply)
        return ModelResult(parse_json_reply(str(text), schema), self.name, model, "configured")


class MockModel:
    name = "mock"
    LABEL = "Simulated response, demo only"

    def complete_json(self, messages: list[dict], schema: dict, max_tokens: int = 700) -> ModelResult:
        if not messages:
            raise ProviderError("no_messages")
        out = {k: "cannot be determined (simulation)" for k in schema.get("required", ())}
        out["label"] = self.LABEL
        return ModelResult(out, "mock", "simulation", "1", simulated=True)


class StubModel:
    def __init__(self, name: str):
        self.name = name

    def complete_json(self, messages: list[dict], schema: dict, max_tokens: int = 700) -> ModelResult:
        raise NotActivated(self.name)


def make(name: str, env: str, **kw):
    if name == "openai":  # ready but disabled: flag + key + budget (openai_model.py)
        from .openai_model import make as make_openai

        return make_openai(name, env, **kw)
    if name in ("local", "groq"):
        return ChatModel(name)
    if name == "mock":
        return MockModel()
    return StubModel(name)
