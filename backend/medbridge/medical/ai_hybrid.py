"""ai4: hybrid emergency detection for Which Doctor. Rules first; a model may only RAISE urgency.

Status: built and tested, NOT active. ``ACTIVATION_ALLOWED`` is pinned to ``False`` in code, so
``hybrid_recommend`` returns the rules card unchanged on every real request, whatever the environment says. It
runs only from the evaluation harness on synthetic data (``evaluation=True`` and data class ``synthetic``).
Turning it on for real patients needs a code change, an approved provider (signed DPA, zero data retention),
redaction, consent, clinician sign-off and a fresh evaluation; none of that exists today.

Merge (``merge``), enforced in code and checked by ``assert_monotonic`` on every call:

* urgency = the higher of rules and model; the rules urgency floor is kept;
* red flags = rules red flags plus model red flags that are known KB ids; a rules red flag is never removed;
* emergency = rules emergency OR model emergency; a rules emergency is never cleared;
* specialist = the rules specialist, except when the rules fell back to a general physician (then a valid model
  specialty may be named first), or when only the model raised an emergency (emergency medicine first, the rules
  specialist kept as the follow-up).

Any provider error, timeout, malformed or out-of-vocabulary JSON, a missing key, a disabled flag or a
monotonicity violation gives the rules card unchanged (rules-only fallback). The model sees the person's
words only on the synthetic evaluation path; nothing here logs or stores them, and error text is redacted.
Provider-agnostic: ``TriageModel`` is the interface; OpenAI-compatible (Groq, OpenRouter, OpenAI) and Gemini
adapters share one transport seam so tests run with no network and no key.
"""

from __future__ import annotations

import json
import os
import re
import urllib.error
import urllib.request
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Protocol

from .answers import SPECIALTIES, URGENCY_ORDER
from .guidance import Context, _t, kb, recommend

ACTIVATION_ALLOWED = False  # pinned off: real requests always get the rules card (change needs owner approval)
FLAG_ENV = "SAAS_FLAG_AI_HYBRID_TRIAGE"  # documented for the future; has no effect while ACTIVATION_ALLOWED is False
TIERS = tuple(sorted(URGENCY_ORDER, key=URGENCY_ORDER.get))
DEFAULT_TIMEOUT_S = 20.0
SCHEMA = {
    "type": "object",
    "properties": {
        "emergency": {"type": "boolean"},
        "urgency": {"type": "string", "enum": list(TIERS)},
        "red_flags": {"type": "array", "items": {"type": "string"}},
        "specialty": {"type": "string"},
    },
    "required": ["emergency", "urgency", "red_flags", "specialty"],
    "additionalProperties": False,
}
_KEYISH = [re.compile(r"AIza[0-9A-Za-z_\-]{20,}"), re.compile(r"gsk_[0-9A-Za-z]{10,}"), re.compile(r"sk-[0-9A-Za-z_\-]{10,}"), re.compile(r"(?i)bearer\s+\S+")]


class ModelFailure(RuntimeError):
    """Any reason the model answer cannot be used; the caller falls back to the rules card."""


class MonotonicityViolation(AssertionError):
    pass


@dataclass(frozen=True)
class ModelAssessment:
    emergency: bool
    urgency: str
    red_flags: tuple[str, ...]
    specialty: str | None


class TriageModel(Protocol):
    name: str

    def assess(self, text: str, lang: str) -> ModelAssessment: ...


# ------------------------------------------------------------------ parsing and validation
def red_flag_ids() -> frozenset[str]:
    return frozenset(r["id"] for r in kb()["red_flags"])


def parse_assessment(raw: str | dict) -> ModelAssessment:
    """Strict: valid JSON object, a known urgency tier, a boolean emergency; unknown red-flag ids and specialties
    are dropped (they can only add, so dropping is the safe direction for the merge to stay rules-defined)."""
    try:
        d = json.loads(raw) if isinstance(raw, str) else raw
    except (TypeError, ValueError) as e:
        raise ModelFailure("malformed_json") from e
    if not isinstance(d, dict):
        raise ModelFailure("not_an_object")
    if d.get("urgency") not in URGENCY_ORDER or not isinstance(d.get("emergency"), bool):
        raise ModelFailure("schema")
    flags = d.get("red_flags") or []
    if not isinstance(flags, list):
        raise ModelFailure("schema")
    known = red_flag_ids()
    spec = d.get("specialty")
    return ModelAssessment(
        emergency=d["emergency"],
        urgency=d["urgency"],
        red_flags=tuple(sorted({f for f in flags if isinstance(f, str) and f in known})),
        specialty=spec if isinstance(spec, str) and spec in SPECIALTIES else None,
    )


# ------------------------------------------------------------------ the merge (raise only)
def _higher(a: str, b: str) -> str:
    return a if URGENCY_ORDER[a] >= URGENCY_ORDER[b] else b


def merge(rules_card: dict, m: ModelAssessment) -> dict:
    """The hybrid card: rules card with the model allowed to add caution only."""
    card = json.loads(json.dumps(rules_card))  # deep copy; the rules card is never mutated
    rules_tier = rules_card["urgency"]["tier"]
    tier = _higher(rules_tier, m.urgency)
    if m.emergency:
        tier = "emergency"
    floor = rules_card.get("urgency_floor")
    if floor:
        tier = _higher(tier, floor)
    model_raised_emergency = (tier == "emergency" or m.emergency) and rules_card["status"] != "emergency"
    added = [f for f in m.red_flags if f not in rules_card["red_flags"]]
    card["red_flags"] = sorted(set(rules_card["red_flags"]) | set(m.red_flags))
    if tier != rules_tier:
        lang = rules_card.get("language") or "en"
        card["urgency"] = {"tier": tier, "text": _t(kb()["urgency_text"][tier], lang)}
        card["next_steps"] = [_t(x, lang) for x in kb()["next_steps"]["emergency" if tier == "emergency" else tier]]
    if model_raised_emergency:
        card["status"] = "emergency"
        card["emergency"] = {"show_first": True, "warning_signs": list((rules_card.get("emergency") or {}).get("warning_signs") or [])}
        follow = rules_card["specialty"]["code"] if rules_card["specialty"]["code"] != "emergency_medicine" else (m.specialty or None)
        card["specialty"] = {"code": "emergency_medicine", "label": _label("emergency_medicine", rules_card)}
        card["alternative"] = {"code": follow, "label": _label(follow, rules_card)} if follow and follow != "emergency_medicine" else rules_card.get("alternative")
    elif rules_card["status"] != "emergency" and rules_card.get("gp_first") and m.specialty and m.specialty not in ("general_physician", "emergency_medicine"):
        card["alternative"] = {"code": "general_physician", "label": _label("general_physician", rules_card)}
        card["specialty"] = {"code": m.specialty, "label": _label(m.specialty, rules_card)}
        card["gp_first"] = False
    card["model"] = "hybrid_raise_only"
    card["hybrid"] = {"model_red_flags_added": added, "rules_tier": rules_tier, "rules_status": rules_card["status"]}
    assert_monotonic(rules_card, card)
    return card


def _label(code: str | None, card: dict) -> str:
    from .guidance import label

    return label(code, card.get("language") or "en") if code else ""


def assert_monotonic(rules_card: dict, card: dict) -> None:
    """The invariant, checked on every merge: never lower urgency, never clear an emergency, never drop a red flag,
    never go under the rules floor."""
    r, h = rules_card["urgency"]["tier"], card["urgency"]["tier"]
    if URGENCY_ORDER[h] < URGENCY_ORDER[r]:
        raise MonotonicityViolation(f"urgency lowered {r} -> {h}")
    if rules_card["status"] == "emergency" and card["status"] != "emergency":
        raise MonotonicityViolation("emergency cleared")
    if not set(rules_card["red_flags"]) <= set(card["red_flags"]):
        raise MonotonicityViolation("red flag removed")
    fl = rules_card.get("urgency_floor")
    if fl and URGENCY_ORDER[h] < URGENCY_ORDER[fl]:
        raise MonotonicityViolation("below the rules floor")
    if rules_card["status"] == "emergency" and card["specialty"]["code"] != rules_card["specialty"]["code"]:
        raise MonotonicityViolation("emergency specialist changed")


# ------------------------------------------------------------------ entry point
@dataclass
class HybridResult:
    card: dict
    used_model: bool
    fallback_reason: str | None = None
    model_name: str | None = None
    notes: list[str] = field(default_factory=list)


def hybrid_enabled(env: dict | None = None) -> bool:
    """Pinned off. The flag value is read only so tests can show it has no effect."""
    _ = (env if env is not None else os.environ).get(FLAG_ENV, "off")
    return ACTIVATION_ALLOWED


def hybrid_recommend(text: str | None, ctx: Context | None, lang: str, model: TriageModel | None, *, evaluation: bool = False, env: dict | None = None) -> HybridResult:
    """Rules card first; then, only on the synthetic evaluation path (or if activation were ever allowed), one model
    call merged raise-only. Every failure returns the rules card unchanged."""
    ctx = ctx or Context()
    rules = recommend(text, ctx, lang)
    if model is None:
        return HybridResult(rules, False, "no_model")
    if not (evaluation or hybrid_enabled(env)):
        return HybridResult(rules, False, "flag_off")
    if ctx.data_class != "synthetic":
        return HybridResult(rules, False, "personal_data_refused")
    try:
        m = model.assess(text or "", lang)
        if not isinstance(m, ModelAssessment):
            m = parse_assessment(m)  # type: ignore[arg-type]
        card = merge(rules, m)
    except MonotonicityViolation as e:  # cannot happen by construction; tested; still falls back
        return HybridResult(rules, False, f"monotonicity:{e}", getattr(model, "name", None))
    except ModelFailure as e:
        return HybridResult(rules, False, f"model:{e}", getattr(model, "name", None))
    except Exception as e:  # noqa: BLE001 - any provider problem means rules only
        return HybridResult(rules, False, f"error:{type(e).__name__}", getattr(model, "name", None))
    return HybridResult(card, True, None, getattr(model, "name", None))


# ------------------------------------------------------------------ provider adapters (synthetic evaluation only)
Transport = Callable[[str, dict, dict, float], dict]  # (url, json body, headers, timeout_s) -> parsed JSON reply

SYSTEM_PROMPT = (
    "You check a short health description for emergency warning signs. Synthetic test data only. "
    "Reply with JSON only: emergency (true if any sign needs emergency care now), urgency (one of "
    + ", ".join(TIERS)
    + "), red_flags (ids from the list given that clearly apply; [] if none), specialty (one code from the list). "
    "A sign the person says they do NOT have does not count. Do not diagnose."
)


def build_messages(text: str, lang: str) -> list[dict]:
    ids = sorted(red_flag_ids())
    user = json.dumps({"language": lang, "description": text, "red_flag_ids": ids, "specialties": list(SPECIALTIES)}, ensure_ascii=False)
    return [{"role": "system", "content": SYSTEM_PROMPT}, {"role": "user", "content": user}]


def redact(msg: str, key: str | None = None) -> str:
    if key:
        msg = msg.replace(key, "[redacted]")
    for rx in _KEYISH:
        msg = rx.sub("[redacted]", msg)
    return msg[:200]


def urllib_transport(url: str, body: dict, headers: dict, timeout: float) -> dict:  # pragma: no cover - network
    req = urllib.request.Request(url, data=json.dumps(body).encode(), headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read().decode())
    except urllib.error.HTTPError as e:
        raise ModelFailure(f"http_{e.code}") from None
    except (urllib.error.URLError, TimeoutError, OSError) as e:
        raise ModelFailure(f"transport:{type(e).__name__}") from None


PROVIDER_BASES = {
    "groq": "https://api.groq.com/openai/v1",
    "openrouter": "https://openrouter.ai/api/v1",
    "openai": "https://api.openai.com/v1",
}
KEY_ENVS = {"groq": "GROQ_API_KEY", "openrouter": "OPENROUTER_API_KEY", "openai": "OPENAI_API_KEY", "gemini": "GEMINI_API_KEY"}


@dataclass
class OpenAICompatibleTriage:
    """Groq, OpenRouter and OpenAI chat completions with JSON output."""

    provider: str
    model: str
    transport: Transport = urllib_transport
    timeout_s: float = DEFAULT_TIMEOUT_S
    env: dict | None = None

    @property
    def name(self) -> str:
        return f"{self.provider}:{self.model}"

    def request(self, text: str, lang: str) -> tuple[str, dict, dict]:
        if self.provider not in PROVIDER_BASES:
            raise ModelFailure("unknown_provider")
        key = (self.env if self.env is not None else os.environ).get(KEY_ENVS[self.provider], "")
        if not key:
            raise ModelFailure("no_key")
        body = {"model": self.model, "messages": build_messages(text, lang), "temperature": 0, "max_tokens": 200, "response_format": {"type": "json_object"}}
        if self.provider == "openrouter":
            body["provider"] = {"zdr": True}  # ask OpenRouter for zero-data-retention endpoints only
        headers = {"Content-Type": "application/json", "Authorization": f"Bearer {key}", "User-Agent": "medbridge-ai4/1.0"}
        return f"{PROVIDER_BASES[self.provider]}/chat/completions", body, headers

    def assess(self, text: str, lang: str) -> ModelAssessment:
        url, body, headers = self.request(text, lang)
        try:
            d = self.transport(url, body, headers, self.timeout_s)
            content = d["choices"][0]["message"]["content"]
        except ModelFailure:
            raise
        except Exception as e:  # noqa: BLE001
            raise ModelFailure(redact(f"bad_reply:{type(e).__name__}")) from None
        return parse_assessment(content)


@dataclass
class GeminiTriage:
    model: str
    transport: Transport = urllib_transport
    timeout_s: float = DEFAULT_TIMEOUT_S
    env: dict | None = None

    @property
    def name(self) -> str:
        return f"gemini:{self.model}"

    def request(self, text: str, lang: str) -> tuple[str, dict, dict]:
        key = (self.env if self.env is not None else os.environ).get(KEY_ENVS["gemini"], "")
        if not key:
            raise ModelFailure("no_key")
        msgs = build_messages(text, lang)
        body = {
            "systemInstruction": {"parts": [{"text": msgs[0]["content"]}]},
            "contents": [{"role": "user", "parts": [{"text": msgs[1]["content"]}]}],
            "generationConfig": {"temperature": 0, "maxOutputTokens": 200, "responseMimeType": "application/json"},
        }
        headers = {"Content-Type": "application/json", "x-goog-api-key": key, "User-Agent": "medbridge-ai4/1.0"}
        return f"https://generativelanguage.googleapis.com/v1beta/models/{self.model}:generateContent", body, headers

    def assess(self, text: str, lang: str) -> ModelAssessment:
        url, body, headers = self.request(text, lang)
        try:
            d = self.transport(url, body, headers, self.timeout_s)
            parts = d["candidates"][0]["content"]["parts"]
            content = "".join(p.get("text", "") for p in parts if not p.get("thought"))
        except ModelFailure:
            raise
        except Exception as e:  # noqa: BLE001
            raise ModelFailure(redact(f"bad_reply:{type(e).__name__}")) from None
        return parse_assessment(content)


def make_model(provider: str, model: str, **kw) -> TriageModel:
    if provider == "gemini":
        return GeminiTriage(model, **kw)
    return OpenAICompatibleTriage(provider, model, **kw)
