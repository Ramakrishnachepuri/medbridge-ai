"""External integrations behind env-selected provider adapters (M6).

Every integration has a small interface, a ``mock`` implementation for demo and test only, and, where
it can be done privately at $0 with no sign-up, a functional free implementation. The adapter is
chosen by one environment variable per kind (``SAAS_<KIND>_ADAPTER``). The rules are the same for
every kind (acceptance L5, M4 adapters.py):

* an unknown name fails closed (``AdapterConfigError`` -> the API answers 503 ``adapter_unavailable``);
* ``mock`` never runs in prod;
* an empty name means "none": the feature is switched off and its calls fail closed;
* outside prod nothing leaves the server with a non-synthetic address.

Contract tests: backend/tests_saas/test_integrations.py runs the same contract against every
implementation of a kind. Handover: docs/handover/PROVIDERS.md.

The M4 email and payment adapters stay in ``medbridge.saas.adapters`` (their names and settings are
unchanged); the email kinds added here (``smtp``, ``outbox``) are registered there too.
"""

from __future__ import annotations

import os
from dataclasses import dataclass

from ..adapters import AdapterConfigError, AdapterRefused  # one error type for every adapter

__all__ = ["AdapterConfigError", "AdapterRefused", "KINDS", "Kind", "make", "selected", "status"]


@dataclass(frozen=True)
class Kind:
    key: str  # short name used in the API status and the docs
    env: str  # environment variable that selects the adapter
    default: str  # default outside prod
    default_prod: str  # default in prod ("" = none, fails closed)
    impls: dict[str, str]  # adapter name -> "mock" | "functional"
    purpose: str


# Kinds whose adapters live in this package. Email and payments are M4 (adapters.py); they are listed
# here too so the status endpoint and the docs describe every integration in one place.
KINDS: dict[str, Kind] = {
    k.key: k
    for k in (
        Kind("email", "SAAS_EMAIL_ADAPTER", "mock", "", {"mock": "mock", "outbox": "functional", "smtp": "functional"}, "staff invitation emails"),
        Kind("payments", "SAAS_PAYMENT_ADAPTER", "mock", "", {"mock": "mock"}, "refunds of test-mode payments (no live payment provider)"),
        Kind("notify", "SAAS_NOTIFY_ADAPTER", "outbox", "outbox", {"mock": "mock", "outbox": "functional"}, "in-app notices to patients"),
        Kind("messaging", "SAAS_MESSAGING_ADAPTER", "mock", "", {"mock": "mock"}, "SMS / WhatsApp (no free provider without sign-up)"),
        Kind("calendar", "SAAS_CALENDAR_ADAPTER", "ics", "ics", {"mock": "mock", "ics": "functional"}, "appointment calendar files (.ics)"),
        Kind("pdf", "SAAS_PDF_ADAPTER", "builtin", "builtin", {"mock": "mock", "builtin": "functional"}, "prescription PDF"),
        Kind(
            "health_info",
            "SAAS_HEALTH_INFO_ADAPTER",
            "medlineplus_local",
            "medlineplus_local",
            {"mock": "mock", "medlineplus_local": "functional", "medlineplus_ws": "functional"},
            "health topic information from MedlinePlus",
        ),
        Kind("fhir", "SAAS_FHIR_ADAPTER", "r4_json", "r4_json", {"mock": "mock", "r4_json": "functional"}, "FHIR R4 JSON export and import check"),
        Kind("video", "SAAS_VIDEO_ADAPTER", "mock", "", {"mock": "mock", "jitsi_self_hosted": "functional"}, "video consultation room links"),
        Kind("maps", "SAAS_MAPS_ADAPTER", "osm_link", "osm_link", {"mock": "mock", "osm_link": "functional"}, "clinic map links (no geocoding)"),
        Kind("esign", "SAAS_ESIGN_ADAPTER", "mock", "", {"mock": "mock", "hmac_seal": "functional"}, "tamper-evident seal on issued documents (not a legal e-signature)"),
    )
}


def selected(kind: str, env: str) -> str:
    k = KINDS[kind]
    raw = os.environ.get(k.env)
    return (raw if raw is not None else (k.default_prod if env == "prod" else k.default)).strip().lower()


def check(kind: str, name: str, env: str) -> str:
    """Fail-closed rules shared by every kind. Returns the mode ("mock" or "functional")."""
    k = KINDS[kind]
    if not name:
        raise AdapterConfigError(f"{k.env}: no adapter is set up here")
    mode = k.impls.get(name)
    if mode is None:
        raise AdapterConfigError(f"{k.env}: unknown adapter {name!r}")
    if mode == "mock" and env == "prod":
        raise AdapterConfigError(f"{k.env}: the mock adapter cannot run in prod")
    return mode


def make(kind: str, env: str, name: str | None = None):
    """Build the adapter for ``kind`` (name from the environment unless given)."""
    from . import calendar, esign, fhir, health_info, maps, messaging, notify, pdf, video

    name = selected(kind, env) if name is None else name.strip().lower()
    check(kind, name, env)
    factories = {
        "notify": notify.make,
        "messaging": messaging.make,
        "calendar": calendar.make,
        "pdf": pdf.make,
        "health_info": health_info.make,
        "fhir": fhir.make,
        "video": video.make,
        "maps": maps.make,
        "esign": esign.make,
    }
    if kind == "email":
        from .. import adapters

        return adapters.make_email(name, env)
    if kind == "payments":
        from .. import adapters

        return adapters.make_payments(name, env)
    return factories[kind](name, env)


def status(env: str) -> list[dict]:
    """What each integration runs on here (names and modes only, never a secret or a URL)."""
    out = []
    for k in KINDS.values():
        name = selected(k.key, env)
        try:
            mode = check(k.key, name, env)
            make(k.key, env, name)
            ok, reason = True, ""
        except AdapterConfigError as e:
            mode, ok, reason = k.impls.get(name, "none") if name else "none", False, str(e).split(": ", 1)[-1]
        out.append({"kind": k.key, "adapter": name or "none", "mode": mode, "available": ok, "reason": reason, "purpose": k.purpose})
    return out
