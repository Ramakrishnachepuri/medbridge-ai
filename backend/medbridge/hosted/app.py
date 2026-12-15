"""Hosted MedBridge AI API (API contract v1), sized for Render's free plan (512 MB, 0.1 CPU).

    uvicorn --app-dir backend medbridge.hosted.app:app --host 0.0.0.0 --port $PORT --workers 1 \
        --no-access-log --no-server-header

Endpoints: GET /api/v1/health, POST /api/v1/chat. Nothing is stored; request bodies are never logged.

Every chat answer carries its own stage timings (timing.py) in a `Server-Timing` header: milliseconds
per stage and each provider attempt with model, outcome and tokens; no content. (Only a header: the
v1 JSON body keeps exactly its contract fields.)
"""

from __future__ import annotations

import hashlib
import hmac
import logging
import os
import re
import threading
import time
import uuid
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse as _JSONResponse

from .. import __version__
from . import emergency, pregnancy, timing
from .chat import ChatService, Trace, is_private, warm_caches
from .lang import notice
from .limits import Conservative, IpHasher, RateLimiter, TTLCache
from .providers import ProviderPool, build_pool
from .rag import get_rag, rag_ready
from .schemas import ChatRequest, ChatResponse, Health
from .settings import HostedSettings, get_settings, redact
from .store import build_store

API_VERSION = f"{__version__}-v1"


def deployed_commit() -> str:
    """The deployed git commit (first 12 hex characters) for verifying a deploy. Render sets
    RENDER_GIT_COMMIT; anything else, or a value that is not a hex SHA, gives "unknown"."""
    sha = os.environ.get("RENDER_GIT_COMMIT", "").strip().lower()
    return sha[:12] if re.fullmatch(r"[0-9a-f]{7,40}", sha) else "unknown"


class JSONResponse(_JSONResponse):
    """JSON with an explicit charset. JSON is UTF-8 by definition (RFC 8259), but some clients
    (Windows PowerShell 5.1 Invoke-RestMethod/Invoke-WebRequest) fall back to ISO-8859-1 when the
    Content-Type has no charset and garble em dashes, Telugu and Hindi."""

    media_type = "application/json; charset=utf-8"


log = logging.getLogger("medbridge.hosted")


class _RedactFilter(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        record.msg = redact(str(record.msg))
        if record.args:
            record.args = tuple(redact(a) if isinstance(a, str) else a for a in record.args) if isinstance(record.args, tuple) else record.args
        return True


def _setup_logging() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    for name in ("httpx", "httpcore", "google_genai", "google", "urllib3"):
        logging.getLogger(name).setLevel(logging.WARNING)
    # uvicorn's access log writes the client IP (taken from a forgeable X-Forwarded-For behind
    # --proxy-headers). render.yaml starts uvicorn with --no-access-log; this also silences it when the
    # server is started another way (a start command edited in the Render dashboard, local runs).
    logging.getLogger("uvicorn.access").setLevel(logging.WARNING)
    f = _RedactFilter()
    for h in logging.getLogger().handlers:
        h.addFilter(f)


def ip_hash_secret(s: HostedSettings) -> tuple[str, str]:
    """IP_HASH_SECRET if set; else a key derived from the Upstash token (stable across restarts, still
    secret); else "" (IpHasher then makes a random per-process secret and logs a warning)."""
    own = s.ip_hash_secret.get_secret_value().strip()
    if own:
        return own, "env"
    tok = s.upstash_redis_rest_token.get_secret_value().strip()
    if tok:
        log.warning("IP_HASH_SECRET is not set; deriving the IP hash key from the Upstash token")
        return hmac.new(tok.encode(), b"medbridge-ip-hash-v1", hashlib.sha256).hexdigest(), "derived"
    return "", "ephemeral"


def _counters_note(st: dict, conservative: bool, factor: float) -> str:
    if st.get("store") == "upstash" and not st.get("degraded"):
        return "Rate limits, budgets and cooldowns are stored in Upstash Redis (counters only) and survive restarts."
    base = (
        "Upstash is unreachable, so counters are kept in memory for now."
        if st.get("store") == "upstash"
        else "Budgets and rate limits are counted in memory and reset when the server restarts."
    )
    return f"{base} Limits are reduced to {int(factor * 100)}% while counters are not durable." if conservative else base


API_CSP = "default-src 'none'; frame-ancestors 'none'"
_BASE_SECURITY_HEADERS = (
    (b"x-content-type-options", b"nosniff"),
    (b"referrer-policy", b"no-referrer"),
    (b"x-frame-options", b"DENY"),
)
# The interactive docs page loads Swagger UI from a CDN, so the strict API CSP is not sent there.
_NO_CSP_PATHS = ("/api/v1/docs",)
_NO_STORE_PATHS = ("/api/v1/chat",)


class SecurityHeadersMiddleware:
    """Pure ASGI middleware: adds security headers to every HTTP response, including CORS preflight
    answers and 413/422/429 errors (the server name header is removed by uvicorn --no-server-header). JSON API responses get a CSP that allows nothing;
    chat answers are never stored by browsers or proxies (Cache-Control: no-store)."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        path = scope.get("path", "")

        async def send_with_headers(message):
            if message["type"] == "http.response.start":
                headers = list(message.get("headers", []))
                present = {k.lower() for k, _ in headers}
                extra = list(_BASE_SECURITY_HEADERS)
                if not path.startswith(_NO_CSP_PATHS):
                    extra.append((b"content-security-policy", API_CSP.encode()))
                if path.startswith(_NO_STORE_PATHS):
                    headers = [(k, v) for k, v in headers if k.lower() != b"cache-control"]
                    present.discard(b"cache-control")
                    extra.append((b"cache-control", b"no-store"))
                headers += [(k, v) for k, v in extra if k not in present]
                message = {**message, "headers": headers}
            await send(message)

        await self.app(scope, receive, send_with_headers)


def _cacheable(resp: ChatResponse, pool: ProviderPool) -> bool:
    """Only answers worth repeating are cached: never a blank answer, and never an AI or fallback
    answer without a citation (a "not found" or "could not answer" reply must not be served to
    everyone who asks the same question for the next 10 minutes)."""
    if not resp.answer.strip():
        return False
    if resp.mode in ("emergency", "refusal"):
        return True
    if resp.mode == "llm":
        return bool(resp.citations)
    return resp.mode == "fallback" and bool(resp.citations) and not pool.lane(False)


def client_ip(request: Request, trust_proxy: bool) -> str:
    """The caller's IP, used only as input to the per-IP HMAC.

    Render's edge is Cloudflare, which sets CF-Connecting-IP / True-Client-IP itself (a client that
    sends CF-Connecting-IP is rejected by Cloudflare). X-Forwarded-For is NOT trusted first: Render
    appends to whatever the client sent, so its leftmost entry can be forged to dodge rate limits.
    The leftmost X-Forwarded-For is only a last resort for local development and tests.
    """
    if trust_proxy:
        for h in ("cf-connecting-ip", "true-client-ip"):
            v = request.headers.get(h, "").strip()
            if v:
                return v[:64]
        xff = request.headers.get("x-forwarded-for", "")
        if xff:
            return xff.split(",")[0].strip()[:64]
    return request.client.host if request.client else "unknown"


def create_app(settings: HostedSettings | None = None, pool: ProviderPool | None = None, rag_factory=get_rag, store=None) -> FastAPI:
    s = settings or get_settings()
    _setup_logging()
    store = store if store is not None else build_store(s)
    conservative = Conservative(store, s.memory_budget_factor)
    pool = pool if pool is not None else build_pool(s, store=store, conservative=conservative)
    ip_secret, ip_secret_source = ip_hash_secret(s)
    limiter = RateLimiter(s.rate_per_min, s.rate_per_day, store=store, hasher=IpHasher(ip_secret), conservative=conservative)
    cache = TTLCache(s.cache_ttl_s, s.cache_max_entries)
    service = ChatService(pool, rag_factory, max_tokens=s.llm_max_output_tokens, report_values_no_llm=s.mb_report_values_no_llm, private_no_llm=s.mb_private_no_llm)

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        def _warm():
            t0 = time.perf_counter()
            steps = {}
            for name, fn in (
                ("rag", lambda: rag_factory().warmup() if rag_ready() else None),  # index + query embedder
                ("caches", warm_caches),  # topics, word lists, glossary, safety patterns
                ("providers", pool.warm),  # import the Gemini SDK and build its client
                ("counters", lambda: [b.hydrate() for b in pool.budgets.values()] and None),  # persisted counters/cooldowns
                ("global_cap", lambda: pool.global_cap.hydrate() if pool.global_cap is not None else None),
            ):
                t = time.perf_counter()
                try:
                    fn()
                except Exception as exc:  # warming is best effort
                    log.warning("warmup step %s failed: %s", name, exc.__class__.__name__)
                steps[name] = int((time.perf_counter() - t) * 1000)
            app.state.warm = {"done": True, "ms": int((time.perf_counter() - t0) * 1000), "steps_ms": steps}
            log.info("warmup done ms=%d %s", app.state.warm["ms"], " ".join(f"{k}={v}" for k, v in steps.items()))

        if s.warmup_on_start:
            threading.Thread(target=_warm, daemon=True, name="warmup").start()
        yield
        flush = getattr(store, "flush", None)
        if flush:
            flush(2.0)

    app = FastAPI(
        lifespan=lifespan,
        default_response_class=JSONResponse,
        title="MedBridge AI API",
        version=API_VERSION,
        description="Educational health information only. Not medical advice. Synthetic data only.",
        docs_url="/api/v1/docs",
        openapi_url="/api/v1/openapi.json",
        redoc_url=None,
    )
    app.state.service, app.state.limiter, app.state.cache, app.state.pool, app.state.store = service, limiter, cache, pool, store
    app.state.warm = {"done": False}
    app.add_middleware(
        CORSMiddleware,
        allow_origins=s.origins,
        allow_origin_regex=s.origin_regex,
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["Content-Type"],
        expose_headers=["Server-Timing"],
        max_age=600,
    )
    # Added last, so it is the outermost layer and also covers CORS preflight answers.
    app.add_middleware(SecurityHeadersMiddleware)

    @app.exception_handler(RequestValidationError)
    async def _invalid(request: Request, exc: RequestValidationError):
        # Never echo the submitted values back (they may contain health data).
        errors = exc.errors()
        # A body that is not JSON at all: pydantic puts the parse error's byte offset where the field
        # name goes, so say it plainly and name no field.
        if any(e.get("type") == "json_invalid" for e in errors):
            return JSONResponse(status_code=422, content={"error": "invalid_json", "message": "The request body is not valid JSON.", "fields": []})
        fields = sorted({".".join(str(p) for p in e.get("loc", [])[1:]) for e in errors} - {""})
        if not fields:  # the body itself has the wrong shape (a list, a string, no JSON object)
            return JSONResponse(status_code=422, content={"error": "invalid_request", "message": "The request body must be a JSON object.", "fields": []})
        return JSONResponse(status_code=422, content={"error": "invalid_request", "fields": fields})

    @app.get("/api/v1/health", response_model=Health)
    def health() -> Health:
        ready = rag_ready()
        info = {}
        if ready:
            idx = rag_factory().index
            info = {"passages": len(idx.chunks), "pages": idx.pages}
        return Health(
            status="ok" if ready else "degraded",
            llm_provider=pool.primary_name(),
            llm_available=pool.has_budget(False),
            budgets=pool.status(),
            global_llm_cap=pool.global_cap.status() if pool.global_cap is not None else {"configured_cap": None, "enforced": False},
            counters={**store.status(), "ip_hash_secret": ip_secret_source},
            conservative_limits=conservative.active(),
            counters_note=_counters_note(store.status(), conservative.active(), s.memory_budget_factor),
            rag_ready=ready,
            version=API_VERSION,
            commit=deployed_commit(),
            notice=notice("education", "en"),
            **info,
        )

    @app.post("/api/v1/chat", response_model=ChatResponse, response_model_exclude_none=False)
    def chat(req: ChatRequest, request: Request):
        tm = timing.Timings(deadline_s=s.chat_llm_deadline_s)
        token = timing.activate(tm)
        try:
            return _chat(req, request, tm)
        finally:
            timing.reset(token)

    def _with_timings(out: dict | JSONResponse, tm: timing.Timings, trace: Trace | None = None):
        if trace is not None:
            tm.meta = {"removed": trace.removed, "private": int(trace.private), "llm_calls": trace.llm_calls}
        if isinstance(out, JSONResponse):
            out.headers["Server-Timing"] = tm.header()
            return out
        return JSONResponse(content=out, headers={"Server-Timing": tm.header()})

    def _chat(req: ChatRequest, request: Request, tm: timing.Timings):
        rid = uuid.uuid4().hex[:8]
        if len(req.question) > s.max_question_chars or any(len(h.content) > s.max_history_chars for h in req.history):
            return _with_timings(JSONResponse(status_code=413, content={"error": "too_long", "max_chars": s.max_question_chars}), tm)
        with tm.stage("rate_limit"):
            wait = limiter.check(client_ip(request, s.trust_proxy_headers))
        if wait is not None:
            return _with_timings(JSONResponse(status_code=429, content={"error": "rate_limited", "retry_after": wait}, headers={"Retry-After": str(wait)}), tm)
        # Never cached: report context, history, or a question that states the user's own values.
        cacheable = req.context is None and not req.history and not is_private(req)
        key = cache.key(req.question, req.language) if cacheable else None
        with tm.stage("cache"):
            hit = cache.get(key) if key else None
        if hit:
            tm.cached = True
            log.info("chat rid=%s mode=%s cached=1 ms=%d", rid, hit["mode"], int(tm.total_ms()))
            return _with_timings(hit, tm)
        if not rag_ready():
            return _with_timings(JSONResponse(status_code=503, content={"error": "llm_unavailable", "answer": None, "detail": "knowledge index not loaded"}), tm)
        trace = Trace()
        resp = service.answer_safe(req, trace)
        out = resp.model_dump()
        # Answers with emergency text depend on the request's country hint: never cached, so the hint
        # is not kept after the request. The same holds for an answer quoting a US number (911): it
        # carries a country-specific note under it, or none for the US.
        if (
            key
            and _cacheable(resp, pool)
            and not trace.emergency_text
            and resp.mode != "emergency"
            and not emergency.mentions_us_number(resp.answer)
            and not pregnancy.mentions_pregnancy(req.question)  # fixed pregnancy text carries the local emergency line
        ):
            cache.put(key, out)
        # Log only metadata: no question, no answer, no context, no keys.
        log.info(
            "chat rid=%s lang=%s mode=%s provider=%s llm_calls=%d removed=%d ctx=%d private=%d reason=%s ms=%d %s",
            rid,
            req.language,
            trace.mode or resp.mode,
            trace.provider or resp.provider,
            trace.llm_calls,
            trace.removed,
            int(req.context is not None),
            int(trace.private),
            trace.reason or "-",
            int(tm.total_ms()),
            tm.log_line(),
        )
        return _with_timings(out, tm, trace)

    @app.get("/", include_in_schema=False)
    def root():
        return {"service": "MedBridge AI API", "health": "/api/v1/health", "docs": "/api/v1/docs"}

    return app


app = create_app()
