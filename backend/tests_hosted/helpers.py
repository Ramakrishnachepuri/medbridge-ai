"""Shared test helpers: a mock LLM provider and app factories."""

import json
import re

from fastapi.testclient import TestClient

from medbridge.hosted.app import create_app
from medbridge.hosted.providers import LLMResult, ProviderError, ProviderPool
from medbridge.hosted.settings import HostedSettings


class FakeProvider:
    """Mock LLM. `reply` is a callable(system, messages) -> str, or an exception to raise."""

    def __init__(self, name="gemini", model="fake-model", private_ok=False, reply=None, error=None):
        self.name, self.model, self.private_ok = name, model, private_ok
        self.reply = reply or grounded_reply
        self.error = error
        self.calls: list[dict] = []

    def generate(self, system, messages, json_mode=True, max_tokens=900, temperature=0.2):
        self.calls.append({"system": system, "messages": messages, "json_mode": json_mode})
        if self.error:
            raise self.error
        return LLMResult(self.reply(system, messages, json_mode), self.name, self.model, 5)


def first_source_sentence(messages) -> str:
    content = messages[-1]["content"]
    m = re.search(r"\[1\][^\n]*\n(.+?)(?:\n\n\[2\]|\n\nSOURCES|\n\n<|$)", content, re.S)
    text = m.group(1).strip().split("\n")[0]
    s = re.split(r"(?<=[.!?])\s+", text)[0]
    return s


def grounded_reply(system, messages, json_mode=True):
    if not json_mode:  # query rewrite
        return "what is cholesterol"
    return json.dumps({"general": f"{first_source_sentence(messages)} [1]", "from_your_data": None, "needs_clarification": False})


def settings(**kw) -> HostedSettings:
    base = dict(
        gemini_api_key="",
        groq_api_key="",
        warmup_on_start=False,
        rate_per_min=1000,
        rate_per_day=100000,
        cache_ttl_s=0,
        memory_budget_factor=1.0,
        upstash_redis_rest_url="",
        upstash_redis_rest_token="",
    )
    base.update(kw)
    return HostedSettings(**base)


def client(pool=None, **kw) -> TestClient:
    return TestClient(create_app(settings(**kw), pool=pool if pool is not None else ProviderPool([])))


__all__ = ["FakeProvider", "ProviderError", "ProviderPool", "client", "settings", "grounded_reply", "first_source_sentence"]
