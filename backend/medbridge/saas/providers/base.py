"""F0 shared types for every provider interface (registry v2, gateway, adapters).

Statuses an adapter can have (owner section 11: working, mock and needs-paid-activation kept apart):

* ``working``: runs today at $0 with no sign-up;
* ``mock``: a fake for tests and demo only; never in prod;
* ``needs_paid_activation``: a paid or later provider. ``activation="config"`` means the code path is the
  same as a working adapter and only a plan change or a setting is needed (for example a Neon or Render plan);
  ``activation="code"`` means the adapter is a disabled stub: selecting it refuses start-up in every
  environment until a code change passes its contract tests (and, for medical services, the P5 evaluation).
  ``activation="flag"`` means the adapter code is complete and contract-tested with a mock transport but stays off
  until the owner sets its feature flag, its key in the host secret store and a budget (``ai_models:openai``).

``runs_on`` says where data goes: ``device`` (the person's phone, nothing reaches MedBridge's servers),
``server`` (MedBridge's own server or database, self-hosted) or ``external`` (a third party). Only
``external`` adapters are subject to the approved-for-personal-data register in the gateway.
"""

from __future__ import annotations

from dataclasses import dataclass, field

from ..adapters import AdapterConfigError, AdapterRefused

__all__ = [
    "AdapterConfigError",
    "AdapterRefused",
    "Caps",
    "NotActivated",
    "ProviderError",
    "ProviderTransient",
    "RunsOnDevice",
    "STATUSES",
]

STATUSES = ("working", "mock", "needs_paid_activation")
RUNS_ON = ("device", "server", "external")
COST = ("free", "paid")


class ProviderError(RuntimeError):
    """A provider call failed (the gateway moves on to the next adapter in the chain)."""

    def __init__(self, code: str, detail: str = ""):
        super().__init__(code)
        self.code = code
        self.detail = detail or code


class ProviderTransient(ProviderError):
    """A failure worth one more try on an idempotent call (timeout, 429, 5xx)."""


class NotActivated(ProviderError):
    """A disabled stub (needs paid activation or owner approval). It never talks to a network."""

    def __init__(self, name: str):
        super().__init__("not_activated", f"{name} needs paid activation and owner approval")


class RunsOnDevice(ProviderError):
    """The adapter runs on the person's device; the server answers with a directive instead of a result."""

    def __init__(self, engine: str, directive: dict):
        super().__init__("runs_on_device", engine)
        self.directive = directive


@dataclass(frozen=True)
class Caps:
    """Capability flags (CRA 3.2). ``phi_approvable`` is False for an adapter whose terms forbid or have not
    been read for personal data (for example a free plan); the register refuses such an entry at start-up."""

    runs_on: str = "server"
    region: str = "global"  # in | sg | us | global | device
    cost: str = "free"
    langs: tuple[str, ...] = ()
    phi_approvable: bool = False
    handwriting: bool = False
    layout: bool = False
    budget: tuple[int, int] | None = None  # (per UTC day, per UTC month) calls; None = not counted
    limits: str = ""  # the free tier's own limits, in words (docs and status)
    extra: dict = field(default_factory=dict)

    def as_dict(self) -> dict:
        d = {
            "runs_on": self.runs_on,
            "region": self.region,
            "cost": self.cost,
            "langs": list(self.langs),
            "phi_approvable": self.phi_approvable,
            "handwriting": self.handwriting,
            "layout": self.layout,
            "limits": self.limits,
        }
        if self.budget is not None:
            d["budget"] = {"daily": self.budget[0], "monthly": self.budget[1]}
        return d
