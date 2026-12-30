# MedBridge SaaS API (review stack). Host-neutral: any container host or a plain VM (docker compose).
# Same start sequence as render.review.yaml (migrations + synthetic seed + review bootstrap + uvicorn),
# so a host switch changes nothing in the app. Build from the repo root:
#   docker build -f docker/saas-api.Dockerfile -t medbridge-saas-api .
# (docker/api.Dockerfile is the separate v1.1 single-user API image; it has no /api/v2.)
FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1 PORT=8000 SAAS_ASSISTANT_RETRIEVER=keyword
WORKDIR /app
COPY requirements-saas.txt ./
RUN pip install -r requirements-saas.txt
COPY backend/ backend/
COPY db/ db/
COPY data/synthetic/ data/synthetic/
COPY data/corpus/ data/corpus/
# wire-docs: create_app imports doc_intel, whose medical modules read data/medical/*.json at import
# (medicine_lexicon, doc_types, report_rules, terms_en); without them the API exits before /api/v2/health.
COPY data/medical/ data/medical/
RUN useradd --uid 10001 --no-create-home app && chown -R app /app
USER app
WORKDIR /app/backend
EXPOSE 8000
HEALTHCHECK --interval=10s --timeout=5s --start-period=60s --retries=10 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/api/v2/health')"
CMD ["sh", "-c", "python -m medbridge.saas.migrate --seed && python -m medbridge.saas.review bootstrap && exec uvicorn medbridge.saas.app:create_app --factory --host 0.0.0.0 --port ${PORT} --workers 1 --no-proxy-headers --no-access-log --no-server-header"]
