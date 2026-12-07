"""Hosted MedBridge AI API (API contract v1), sized for Render's free plan (512 MB, 0.1 CPU).

    uvicorn --app-dir backend medbridge.hosted.app:app --host 0.0.0.0 --port $PORT --workers 1

Endpoints: GET /api/v1/health, POST /api/v1/chat. Nothing is stored; request bodies are never logged.
"""

from __future__ import annotations

import logging
import threading
import time
import uuid
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from .. import __version__
from .chat import ChatService, Trace
from .lang import notice
from .limits import RateLimiter, TTLCache
from .providers import ProviderPool, build_pool
from .rag import get_rag, rag_ready
from .schemas import ChatRequest, ChatResponse, Health
from .settings import HostedSettings, get_settings, redact

API_VERSION = f"{__version__}-v1"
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
    f = _RedactFilter()
    for h in logging.getLogger().handlers:
        h.addFilter(f)


def client_ip(request: Request, trust_proxy: bool) -> str:
    if trust_proxy:
        xff = request.headers.get("x-forwarded-for", "")
        if xff:
            return xff.split(",")[0].strip()[:64]
    return request.client.host if request.client else "unknown"


def create_app(settings: HostedSettings | None = None, pool: ProviderPool | None = None, rag_factory=get_rag) -> FastAPI:
    s = settings or get_settings()
    _setup_logging()
    pool = pool if pool is not None else build_pool(s)
    limiter = RateLimiter(s.rate_per_min, s.rate_per_day)
    cache = TTLCache(s.cache_ttl_s, s.cache_max_entries)
    service = ChatService(pool, rag_factory)

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        if s.warmup_on_start:
            threading.Thread(target=lambda: rag_ready() and rag_factory().warmup(), daemon=True).start()
        yield

    app = FastAPI(
        lifespan=lifespan,
        title="MedBridge AI API",
        version=API_VERSION,
        description="Educational health information only. Not medical advice. Synthetic data only.",
        docs_url="/api/v1/docs",
        openapi_url="/api/v1/openapi.json",
        redoc_url=None,
    )
    app.state.service, app.state.limiter, app.state.cache, app.state.pool = service, limiter, cache, pool
    app.add_middleware(
        CORSMiddleware,
        allow_origins=s.origins,
        allow_origin_regex=s.origin_regex,
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["Content-Type"],
        max_age=600,
    )

    @app.exception_handler(RequestValidationError)
    async def _invalid(request: Request, exc: RequestValidationError):
        # Never echo the submitted values back (they may contain health data).
        fields = sorted({".".join(str(p) for p in e.get("loc", [])[1:]) for e in exc.errors()})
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
            rag_ready=ready,
            version=API_VERSION,
            notice=notice("education", "en"),
            **info,
        )

    @app.post("/api/v1/chat", response_model=ChatResponse, response_model_exclude_none=False)
    def chat(req: ChatRequest, request: Request):
        t0 = time.perf_counter()
        rid = uuid.uuid4().hex[:8]
        if len(req.question) > s.max_question_chars or any(len(h.content) > s.max_history_chars for h in req.history):
            return JSONResponse(status_code=413, content={"error": "too_long", "max_chars": s.max_question_chars})
        wait = limiter.check(client_ip(request, s.trust_proxy_headers))
        if wait is not None:
            return JSONResponse(status_code=429, content={"error": "rate_limited", "retry_after": wait}, headers={"Retry-After": str(wait)})
        cacheable = req.context is None and not req.history
        key = cache.key(req.question, req.language) if cacheable else None
        if key and (hit := cache.get(key)):
            log.info("chat rid=%s mode=%s cached=1 ms=%d", rid, hit["mode"], int((time.perf_counter() - t0) * 1000))
            return hit
        if not rag_ready():
            return JSONResponse(status_code=503, content={"error": "llm_unavailable", "answer": None, "detail": "knowledge index not loaded"})
        trace = Trace()
        resp = service.answer(req, trace)
        out = resp.model_dump()
        if key and resp.mode in ("llm", "emergency", "refusal") or (key and resp.mode == "fallback" and not pool.lane(False)):
            cache.put(key, out)
        # Log only metadata: no question, no answer, no context, no keys.
        log.info(
            "chat rid=%s lang=%s mode=%s provider=%s llm_calls=%d removed=%d ctx=%d ms=%d",
            rid,
            req.language,
            trace.mode or resp.mode,
            trace.provider or resp.provider,
            trace.llm_calls,
            trace.removed,
            int(req.context is not None),
            int((time.perf_counter() - t0) * 1000),
        )
        return out

    @app.get("/", include_in_schema=False)
    def root():
        return {"service": "MedBridge AI API", "health": "/api/v1/health", "docs": "/api/v1/docs"}

    return app


app = create_app()
