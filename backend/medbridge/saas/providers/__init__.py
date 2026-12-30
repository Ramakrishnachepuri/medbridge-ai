"""F0 adapter registry v2: one interface, one configuration variable and one contract suite per service.

Twelve services (owner section 11) plus the auxiliary interfaces of F0 v2 (CRA 8.1). Each ``Slot`` names its
interface, the variable that selects the adapter (older variable names stay valid as aliases), the default in prod
and elsewhere, and every adapter with its status (``working``, ``mock``, ``needs_paid_activation``), how it is
activated (``config``: a plan change or a setting; ``code``: a disabled stub) and its capability flags.

Fail closed, as the M6 registry (integrations/__init__.py), at start-up (``validate_startup``) and at use
(``make``): an unknown name, a mock in prod, an adapter outside the environments it may run in, and a ``code`` stub
in ANY environment are refused. In prod an unset variable must resolve to today's provider (``PROD_BASELINE``), so
a changed default in code can never silently switch a production provider. Slots marked ``legacy`` share their
variable with an earlier setting that is already validated where it is used (flags.py, ai.py, adapters.py); for
those the start-up check adds only the stub refusal, so the existing start-up behaviour is unchanged.

The M6 kinds (notify, messaging, calendar, pdf, health_info, fhir, video, maps, esign) stay in
integrations/__init__.py unchanged. Status: ``GET /api/v2/integrations`` (field ``providers``), names, modes and
capabilities only, never a secret or a URL. Handover: docs/handover/PROVIDERS.md.
"""

from __future__ import annotations

import os
import time
from collections.abc import Callable
from dataclasses import dataclass, field

from .base import AdapterConfigError, Caps

__all__ = ["SLOTS", "PROD_BASELINE", "Adapter", "Slot", "make", "phi_register", "resolve", "status", "validate_startup"]

W, M, P = "working", "mock", "needs_paid_activation"
ALL_ENVS = ("dev", "test", "demo", "review", "prod")


@dataclass(frozen=True)
class Adapter:
    status: str
    caps: Caps = field(default_factory=Caps)
    activation: str = ""  # "" for working and mock; "config" or "code" for needs_paid_activation
    envs: tuple[str, ...] = ALL_ENVS
    note: str = ""


@dataclass(frozen=True)
class Slot:
    key: str
    service: int  # 1..12 (owner section 11); 0 = auxiliary interface of F0 v2
    service_name: str
    interface: str
    env: str
    default: str
    default_prod: str
    adapters: dict[str, Adapter]
    purpose: str
    aliases: tuple[str, ...] = ()
    legacy: bool = False


def _paid(caps: Caps, activation: str = "code", note: str = "") -> Adapter:
    return Adapter(P, caps, activation, note=note)


EXT_IN = Caps(runs_on="external", region="in", cost="paid", phi_approvable=True, budget=(0, 0))
EXT_US = Caps(runs_on="external", region="us", cost="paid", phi_approvable=True, budget=(0, 0))
EXT_GL = Caps(runs_on="external", region="global", cost="paid", phi_approvable=True, budget=(0, 0))
SERVER = Caps(runs_on="server", region="sg")
DEVICE = Caps(runs_on="device", region="device", langs=("en", "te", "hi"))
MOCK = Caps(runs_on="server", region="device")

SLOTS: dict[str, Slot] = {
    s.key: s
    for s in (
        Slot(
            "ai_models",
            1,
            "AI and multimodal models",
            "ModelProvider.complete_json",
            "SAAS_AI_PRIMARY",
            "mock",
            "mock",
            {
                "local": Adapter(W, Caps(runs_on="server", region="sg", langs=("en",), phi_approvable=True, limits="self-hosted Ollama; licence guard")),
                "groq": Adapter(
                    W,
                    Caps(runs_on="external", region="us", langs=("en",), budget=(100, 3000), limits="Groq free: 10 requests a minute, 100 a day per model; synthetic data only"),
                    envs=("dev", "demo"),
                ),
                "mock": Adapter(M, MOCK, envs=("demo", "test", "dev", "review", "prod"), note="labelled simulation, demo and test only (ai.py)"),
                "openai": _paid(
                    Caps(
                        runs_on="external",
                        region="us",
                        cost="paid",
                        langs=("en", "te", "hi"),
                        phi_approvable=False,  # no signed data terms yet; the register refuses it
                        budget=(0, 0),
                        limits="OpenAI API, pay as you go (no free tier); synthetic data only; off until flag, key and budget are set",
                    ),
                    activation="flag",
                    note="code complete, mock-transport tested; SAAS_FLAG_AI_OPENAI=on plus SAAS_OPENAI_API_KEY plus a budget activate it",
                ),
                "groq_paid": _paid(EXT_US),
                "azure_openai": _paid(EXT_IN),
                "bedrock": _paid(EXT_IN),
                "sarvam": _paid(EXT_IN),
            },
            "report reading and explanations (P5); clinical notes keep the ai.py chain",
            aliases=("SAAS_NOTE_PROVIDER",),
            legacy=True,
        ),
        Slot(
            "ocr",
            2,
            "OCR and handwriting",
            "OcrEngine.read",
            "SAAS_OCR_ADAPTER",
            "tesseract_device",
            "tesseract_device",
            {
                "tesseract_device": Adapter(W, Caps(runs_on="device", region="device", langs=("en", "te", "hi"), limits="printed text on the phone; handwriting poor")),
                "pdf_text": Adapter(W, Caps(runs_on="server", region="sg", layout=True, langs=("en", "te", "hi"), limits="PDF text layer only")),
                "mock": Adapter(M, MOCK),
                "azure_di": _paid(Caps(runs_on="external", region="in", cost="paid", phi_approvable=True, handwriting=True, layout=True, budget=(0, 0))),
                "google_docai": _paid(Caps(runs_on="external", region="in", cost="paid", phi_approvable=True, handwriting=True, layout=True, budget=(0, 0))),
                "sarvam_parse": _paid(Caps(runs_on="external", region="in", cost="paid", phi_approvable=True, layout=True, langs=("en", "te", "hi"), budget=(0, 0))),
            },
            "reading printed and handwritten documents",
        ),
        Slot(
            "speech_to_text",
            3,
            "Speech to text and text to speech",
            "SpeechToText.open_stream",
            "SAAS_STT_ADAPTER",
            "browser",
            "browser",
            {
                "browser": Adapter(
                    W, Caps(runs_on="device", region="device", langs=("en", "te", "hi"), limits="Web Speech; Chrome sends audio to Google; quality varies by device")
                ),
                "mock": Adapter(M, MOCK),
                "sarvam": _paid(EXT_IN),
                "deepgram": _paid(EXT_US),
                "google": _paid(EXT_IN),
                "azure": _paid(EXT_IN),
            },
            "voice input (streaming)",
        ),
        Slot(
            "text_to_speech",
            3,
            "Speech to text and text to speech",
            "TextToSpeech.speak",
            "SAAS_TTS_ADAPTER",
            "browser",
            "browser",
            {
                "browser": Adapter(W, Caps(runs_on="device", region="device", langs=("en", "te", "hi"), limits="device voices; Telugu and Hindi vary by device")),
                "mock": Adapter(M, MOCK),
                "sarvam": _paid(EXT_IN),
                "google": _paid(EXT_IN),
                "azure": _paid(EXT_IN),
            },
            "read aloud and spoken answers",
        ),
        Slot(
            "database",
            4,
            "Database",
            "DatabaseProfile",
            "SAAS_DATABASE_PROFILE",
            "local_postgres",
            "neon_free",
            {
                "neon_free": Adapter(W, Caps(runs_on="server", region="sg", limits="1 GB, 100 CU-hours a month, 6 hours restore, 1 snapshot")),
                "local_postgres": Adapter(W, SERVER),
                "neon_launch": _paid(Caps(runs_on="server", region="sg", cost="paid"), "config"),
                "neon_scale": _paid(Caps(runs_on="server", region="sg", cost="paid"), "config"),
                "render_postgres": _paid(Caps(runs_on="server", region="sg", cost="paid"), "config"),
                "rds_mumbai": _paid(Caps(runs_on="server", region="in", cost="paid"), "config"),
                "cloudsql_mumbai": _paid(Caps(runs_on="server", region="in", cost="paid"), "config"),
            },
            "PostgreSQL 16 with row-level security (SAAS_DATABASE_URL)",
        ),
        Slot(
            "document_storage",
            5,
            "Medical document storage",
            "BlobStore",
            "SAAS_BLOB_ADAPTER",
            "postgres_sealed",
            "device_only",
            {
                "postgres_sealed": Adapter(
                    W, Caps(runs_on="server", region="sg", phi_approvable=True, limits="5 MB a file, 25 MB a person, 400 MB platform (alert 300 MB); table from P5.L")
                ),
                "device_only": Adapter(W, Caps(runs_on="device", region="device", limits="originals stay on the phone")),
                "memory": Adapter(M, MOCK),
                "s3": _paid(EXT_IN),
                "r2": _paid(EXT_GL),
                "neon_object": _paid(Caps(runs_on="external", region="sg", cost="paid", phi_approvable=True, budget=(0, 0))),
                "azure_blob": _paid(EXT_IN),
            },
            "originals of reports, prescriptions and medicine photos (encrypted)",
        ),
        Slot(
            "email_otp",
            6,
            "Email and OTP",
            "MessageSender",
            "SAAS_EMAIL_SENDER",
            "none",
            "none",
            {
                "resend": Adapter(W, Caps(runs_on="external", region="us", phi_approvable=True, limits="Resend Free: 100 a day, 3,000 a month (budgets in mb_auth.email_quota)")),
                "capture": Adapter(M, MOCK, envs=("dev", "test")),
                "ses": _paid(EXT_IN),
                "msg91_sms": _paid(EXT_IN),
            },
            "account email: codes, links, notices",
            legacy=True,
        ),
        Slot(
            "staff_email",
            6,
            "Email and OTP",
            "EmailAdapter (M4/M6)",
            "SAAS_EMAIL_ADAPTER",
            "mock",
            "",
            {"mock": Adapter(M, MOCK, envs=("dev", "test", "demo", "review")), "outbox": Adapter(W, SERVER), "smtp": Adapter(W, Caps(runs_on="external", region="global"))},
            "staff invitation email (M4/M6 path, unchanged)",
            legacy=True,
        ),
        Slot(
            "identity_provider",
            7,
            "Authentication",
            "IdentityProvider",
            "SAAS_IDP_ADAPTER",
            "google",
            "google",
            {
                "google": Adapter(W, Caps(runs_on="external", region="global", phi_approvable=True, limits="100 new users until Google verifies the app")),
                "microsoft": _paid(EXT_GL),
                "apple": _paid(EXT_GL),
                "saml": _paid(EXT_GL),
            },
            "federated sign-in (own core keeps sessions, codes, TOTP, passkeys, step-up)",
        ),
        Slot(
            "human_check",
            7,
            "Authentication",
            "HumanCheck.verify",
            "SAAS_HUMAN_CHECK_ADAPTER",
            "turnstile",
            "turnstile",
            {
                "turnstile": Adapter(W, Caps(runs_on="external", region="global", phi_approvable=True, limits="free; used only when SAAS_TURNSTILE_SECRET is set")),
                "mock": Adapter(M, MOCK),
                "hcaptcha": _paid(EXT_GL),
                "recaptcha_enterprise": _paid(EXT_GL),
            },
            "person check on open pilot sign-up",
        ),
        Slot(
            "key_manager",
            7,
            "Authentication",
            "KeyManager",
            "SAAS_KEY_MANAGER",
            "env_key",
            "env_key",
            {"env_key": Adapter(W, Caps(runs_on="server", region="sg", limits="HKDF from SAAS_FIELD_KEY")), "aws_kms": _paid(EXT_IN), "gcp_kms": _paid(EXT_IN)},
            "envelope encryption keys",
        ),
        Slot(
            "hosting",
            8,
            "Cloud hosting",
            "HostingProfile",
            "SAAS_HOSTING_PROFILE",
            "local_docker",
            "render_free",
            {
                "render_free": Adapter(W, Caps(runs_on="server", region="sg", limits="sleeps after 15 minutes idle, 512 MB")),
                "local_docker": Adapter(W, SERVER),
                "render_paid": _paid(Caps(runs_on="server", region="sg", cost="paid"), "config"),
                "cloud_run_mumbai": _paid(Caps(runs_on="server", region="in", cost="paid"), "config"),
                "aws_mumbai": _paid(Caps(runs_on="server", region="in", cost="paid"), "config"),
            },
            "container image and environment contract",
        ),
        Slot(
            "cache_rate_limit",
            9,
            "Caching and rate limiting",
            "RateLimiter",
            "SAAS_RATE_LIMIT_ADAPTER",
            "postgres",
            "postgres",
            {"postgres": Adapter(W, SERVER), "memory": Adapter(M, MOCK), "redis": _paid(Caps(runs_on="external", region="in", cost="paid", budget=(0, 0)))},
            "per-feature limits and provider budgets",
        ),
        Slot(
            "monitoring",
            10,
            "Security monitoring and audit logs",
            "ErrorReporter.capture",
            "SAAS_MONITORING_ADAPTER",
            "noop",
            "noop",
            {
                "noop": Adapter(W, SERVER),
                "log": Adapter(W, Caps(runs_on="server", region="sg", limits="host logs kept 7 days")),
                "sentry": _paid(Caps(runs_on="external", region="us", cost="paid", budget=(0, 0))),
            },
            "error reports (scrubbed); the audit hash chain stays in Postgres",
        ),
        Slot(
            "backup",
            11,
            "Backup and disaster recovery",
            "BackupTarget",
            "SAAS_BACKUP_TARGET",
            "owner_local",
            "owner_local",
            {"owner_local": Adapter(W, Caps(runs_on="device", region="device", limits="owner-run encrypted dumps")), "s3_object_lock": _paid(EXT_IN), "r2": _paid(EXT_GL)},
            "encrypted database dumps",
        ),
        Slot(
            "payments",
            12,
            "Payment gateways",
            "PaymentGateway",
            "SAAS_PAYMENT_ADAPTER",
            "mock",
            "",
            {
                "mock": Adapter(M, MOCK, envs=("dev", "test", "demo", "review")),
                "razorpay_test": _paid(EXT_IN, note="test mode only, owner approval"),
                "stripe_test": _paid(EXT_IN, note="test mode only, owner approval"),
            },
            "top-ups and subscriptions (prices 0 in the pilot; real payments off)",
            legacy=True,
        ),
        Slot(
            "malware_scan",
            0,
            "Security: file validation",
            "MalwareScanner.scan",
            "SAAS_SCAN_ADAPTER",
            "static",
            "static",
            {
                "static": Adapter(W, SERVER),
                "mock": Adapter(M, MOCK),
                "clamav": _paid(Caps(runs_on="server", region="sg", cost="paid", limits="needs about 3 GiB memory")),
                "scan_api": _paid(EXT_GL),
            },
            "upload checks and quarantine",
        ),
        Slot(
            "drug_knowledge",
            0,
            "Medicines information",
            "DrugKnowledge.lookup",
            "SAAS_DRUG_KNOWLEDGE_ADAPTER",
            "openfda_rxnorm",
            "openfda_rxnorm",
            {
                "openfda_rxnorm": Adapter(W, Caps(runs_on="external", region="us", limits="public keyless APIs, cached; a medicine name only")),
                "india_curated": Adapter(W, SERVER),
                "mock": Adapter(M, MOCK),
                "nlem_janaushadhi": _paid(Caps(runs_on="server", region="in"), note="needs written confirmation of reuse terms, not money"),
                "licensed_india": _paid(EXT_IN),
            },
            "medicine names, uses, warnings and interactions, with the source",
        ),
    )
}

# What every slot resolves to in prod with no variable set: today's providers (start-up equivalence check).
PROD_BASELINE = {
    "ai_models": "mock",  # AI chain default; the simulation is off in prod, so AI stays unavailable (ai.py)
    "ocr": "tesseract_device",
    "speech_to_text": "browser",
    "text_to_speech": "browser",
    "database": "neon_free",
    "document_storage": "device_only",
    "email_otp": "",  # SAAS_EMAIL_SENDER unset means none (production sets resend explicitly)
    "staff_email": "",
    "identity_provider": "google",
    "human_check": "turnstile",
    "key_manager": "env_key",
    "hosting": "render_free",
    "cache_rate_limit": "postgres",
    "monitoring": "noop",
    "backup": "owner_local",
    "payments": "",
    "malware_scan": "static",
    "drug_knowledge": "openfda_rxnorm",
}

# Providers already used in production with personal data under the owner's earlier approvals (an email address,
# an IP address, a Google identity). Self-hosted and device adapters never need an entry. Add more only through
# SAAS_PROVIDER_PHI_REGISTER after the five conditions (terms read, retention, region, evaluation, written approval).
PHI_REGISTER_DEFAULT = ("email_otp:resend", "human_check:turnstile", "identity_provider:google")


def _explicit(slot: Slot) -> str | None:
    for var in (slot.env, *slot.aliases):
        raw = os.environ.get(var)
        if raw is not None and raw.strip() != "":
            return raw.strip().lower()
    return "" if os.environ.get(slot.env) is not None else None


def resolve(key: str, env: str) -> str:
    slot = SLOTS[key]
    if key == "ai_models":
        from ..integrations import ai as ai_cfg

        try:
            return ai_cfg.ai_config(env).primary
        except AdapterConfigError:
            return (_explicit(slot) or slot.default).split(",")[0].strip()
    raw = _explicit(slot)
    name = raw if raw is not None else (slot.default_prod if env == "prod" else slot.default)
    return "" if name in ("", "none") and key in ("email_otp",) else name


def flag_activation_problem(key: str, name: str, env: str) -> str | None:
    """For an adapter with activation "flag": None when its flag, key and settings allow it here, else why not."""
    if (key, name) == ("ai_models", "openai"):
        from . import openai_model

        return openai_model.activation_problem(env)
    return f"{name}: no activation rule"


def check(key: str, name: str, env: str, *, startup: bool = False) -> Adapter | None:
    """Fail-closed rules. Returns the adapter spec, or None for "none" (the feature is off)."""
    slot = SLOTS[key]
    if not name:
        return None
    a = slot.adapters.get(name)
    if a is None:
        if slot.legacy and startup:
            return None  # validated where it is used, as before F0
        raise AdapterConfigError(f"{slot.env}: unknown adapter {name!r}")
    if a.activation == "code":
        raise AdapterConfigError(f"{slot.env}: {name} is a disabled stub (needs paid activation and owner approval)")
    if a.activation == "flag":
        problem = flag_activation_problem(key, name, env)
        if problem:
            raise AdapterConfigError(f"{slot.env}: {problem}")
    if slot.legacy and startup:
        return a
    if a.status == M and env == "prod":
        raise AdapterConfigError(f"{slot.env}: the mock adapter cannot run in prod")
    if env not in a.envs:
        raise AdapterConfigError(f"{slot.env}: {name} may not run in {env}")
    return a


def phi_register(env: str) -> frozenset[str]:
    """Approved-for-personal-data register ("slot:adapter"). Start-up refuses an entry that is unknown, a stub, or
    an adapter whose capability says it may not be approved (for example a free plan)."""
    from ..integrations import ai as ai_cfg

    entries = set(PHI_REGISTER_DEFAULT)
    for e in os.environ.get("SAAS_PROVIDER_PHI_REGISTER", "").split(","):
        e = e.strip().lower()
        if e:
            entries.add(e)
    try:
        entries |= {f"ai_models:{x}" for x in ai_cfg.ai_config(env).phi_allowed}
    except AdapterConfigError:
        pass
    for e in entries:
        key, _, name = e.partition(":")
        slot = SLOTS.get(key)
        a = slot.adapters.get(name) if slot else None
        if a is None:
            raise AdapterConfigError(f"SAAS_PROVIDER_PHI_REGISTER: unknown entry {e!r}")
        if a.activation == "code":
            raise AdapterConfigError(f"SAAS_PROVIDER_PHI_REGISTER: {e} is a disabled stub")
        if not a.caps.phi_approvable:
            raise AdapterConfigError(f"SAAS_PROVIDER_PHI_REGISTER: {e} may not receive personal data")
    return frozenset(entries)


def validate_startup(env: str) -> dict[str, str]:
    """Start-up check (fail closed). Returns slot -> resolved adapter name."""
    out = {}
    for key, slot in SLOTS.items():
        name = resolve(key, env)
        check(key, name, env, startup=True)
        if env == "prod" and _explicit(slot) is None and name != PROD_BASELINE[key]:
            raise AdapterConfigError(f"{slot.env}: the default here resolved to {name!r}, not today's {PROD_BASELINE[key]!r}; set it explicitly")
        out[key] = name
    phi_register(env)
    from . import openai_model

    openai_model.validate_startup(env)  # a half-done OpenAI activation refuses start-up (flag without key; key without flag in prod)
    return out


def _factories() -> dict[str, Callable]:
    from . import blob_store, drug_knowledge, email_sender, human_check, key_manager, malware, models, ocr, ops, payments, rate_limit, speech

    def staff_email(name, env, **kw):
        from .. import integrations

        return integrations.make("email", env, name)

    return {
        "ai_models": models.make,
        "ocr": ocr.make,
        "speech_to_text": speech.make,
        "text_to_speech": speech.make,
        "database": lambda n, e, **kw: ops.make_profile("database", n, e),
        "document_storage": blob_store.make,
        "email_otp": email_sender.make,
        "staff_email": staff_email,
        "identity_provider": lambda n, e, **kw: ops.make_profile("identity_provider", n, e),
        "human_check": human_check.make,
        "key_manager": key_manager.make,
        "hosting": lambda n, e, **kw: ops.make_profile("hosting", n, e),
        "cache_rate_limit": rate_limit.make,
        "monitoring": lambda n, e, **kw: ops.make_reporter(n, e),
        "backup": lambda n, e, **kw: ops.make_backup(n, e),
        "payments": payments.make,
        "malware_scan": malware.make,
        "drug_knowledge": drug_knowledge.make,
    }


def make(key: str, env: str, name: str | None = None, **kw):
    """The adapter for ``key`` (name from the environment unless given), after the fail-closed checks."""
    name = resolve(key, env) if name is None else name.strip().lower()
    if check(key, name, env) is None:
        raise AdapterConfigError(f"{SLOTS[key].env}: no adapter is set up here")
    return _factories()[key](name, env, **kw)


def make_unchecked(key: str, name: str, env: str = "test", **kw):
    """Contract tests only: build any adapter, stubs included (a stub refuses every call)."""
    return _factories()[key](name, env, **kw)


_HEALTH: dict[tuple[str, str, str], tuple[float, bool, str]] = {}
HEALTH_TTL_S = 60.0


def _health(key: str, name: str, env: str) -> tuple[bool, str]:
    hit = _HEALTH.get((key, name, env))
    if hit and time.monotonic() - hit[0] < HEALTH_TTL_S:
        return hit[1], hit[2]
    try:
        obj = make(key, env, name)
        h = getattr(obj, "health", None)
        ok, reason = h() if callable(h) else (True, "")
    except AdapterConfigError as e:
        ok, reason = False, str(e).split(": ", 1)[-1]
    except Exception as e:  # noqa: BLE001 - a broken adapter is reported, never raised from the status page
        ok, reason = False, e.__class__.__name__
    _HEALTH[(key, name, env)] = (time.monotonic(), ok, reason)
    return ok, reason


def status(env: str) -> list[dict]:
    """Every slot: adapter, status, activation, availability, capabilities and the alternatives (no secrets, no URLs).
    Health is cached for 60 seconds and builds adapters only (no network call)."""
    out = []
    for key, slot in SLOTS.items():
        name = resolve(key, env)
        a = slot.adapters.get(name)
        ok, reason = _health(key, name, env) if name else (False, "no adapter is set up here")
        out.append(
            {
                "slot": key,
                "service": slot.service,
                "service_name": slot.service_name,
                "interface": slot.interface,
                "variable": slot.env,
                "adapter": name or "none",
                "status": a.status if a else "none",
                "activation": a.activation if a else "",
                "available": ok,
                "reason": reason,
                "capabilities": a.caps.as_dict() if a else {},
                "alternatives": {n: (x.status + (f" ({x.activation})" if x.activation else "")) for n, x in slot.adapters.items() if n != name},
                "purpose": slot.purpose,
            }
        )
    return out
