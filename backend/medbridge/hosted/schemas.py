"""API contract v1 request/response models (frontend remote provider <-> backend).

Unknown fields in `context` are ignored, so a name, email or ID that a client might send in an
extra field is never read, stored or forwarded.
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

Lang = Literal["en", "te", "hi"]
Mode = Literal["llm", "fallback", "emergency", "refusal"]


class Turn(BaseModel):
    model_config = ConfigDict(extra="ignore")
    role: Literal["user", "assistant"]
    content: str = Field(max_length=4000)


class Profile(BaseModel):
    model_config = ConfigDict(extra="ignore")  # drops name, email, phone, id ... silently
    age: int | None = Field(default=None, ge=0, le=120)
    sex: Literal["male", "female", "other", "unknown", "M", "F", "m", "f"] | None = None


class Result(BaseModel):
    model_config = ConfigDict(extra="ignore")
    test: str = Field(max_length=80)
    value: str | float | int | None = None
    unit: str | None = Field(default=None, max_length=30)
    range: str | None = Field(default=None, max_length=60)
    date: str | None = Field(default=None, max_length=20)


class Context(BaseModel):
    model_config = ConfigDict(extra="ignore")
    profile: Profile | None = None
    results: list[Result] = Field(default_factory=list, max_length=40)
    medicines: list[str] = Field(default_factory=list, max_length=15)


class ChatRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")
    question: str = Field(min_length=1)
    language: Lang = "en"
    history: list[Turn] = Field(default_factory=list, max_length=6)
    context: Context | None = None
    # v1.1.1: country hint for emergency numbers (ISO 3166-1 alpha-2), worked out on the device. Only
    # used for this request; never logged, cached or stored. Anything else is read as unknown (never a 422).
    country: str | None = None

    @field_validator("country", mode="before")
    @classmethod
    def _country(cls, v: object) -> str | None:
        from .emergency import normalize_country

        return normalize_country(v)


class Citation(BaseModel):
    title: str
    url: str


class Sections(BaseModel):
    general: str
    from_your_data: str | None = None


class ChatResponse(BaseModel):
    answer: str
    sections: Sections
    citations: list[Citation] = Field(default_factory=list)
    emergency: bool = False
    emergency_message: str | None = None
    language: Lang
    mode: Mode
    provider: str | None = None
    notice: str | None = None


class Health(BaseModel):
    status: Literal["ok", "degraded"]
    llm_provider: str
    llm_available: bool
    rag_ready: bool
    version: str
    commit: str = "unknown"  # deployed git commit, first 12 characters (RENDER_GIT_COMMIT), or "unknown"
    notice: str
    min_age: int = 18
    budgets: list[dict] = Field(default_factory=list)  # remaining free-tier budget per provider (no secrets)
    global_llm_cap: dict = Field(default_factory=dict)  # GLOBAL_DAILY_LLM_CAP: LLM calls today across all providers (counts only)
    counters_note: str = "Budgets and rate limits are counted in memory and reset when the server restarts."
    counters: dict = Field(default_factory=dict)  # which counter store is active, degraded or not (no secrets)
    conservative_limits: bool = False  # limits scaled down because counters are not durable right now
    passages: int | None = None
    pages: int | None = None
