# FastAPI backend with the LangGraph agent. Build from the repo root:
#   docker build -f docker/api.Dockerfile -t medbridge-api .
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1
RUN apt-get update && apt-get install -y --no-install-recommends tesseract-ocr && rm -rf /var/lib/apt/lists/*
WORKDIR /app

COPY requirements.txt .
RUN pip install -r requirements.txt

COPY backend/ backend/
COPY data/ data/

RUN useradd --create-home appuser && mkdir -p data/index && chown -R appuser /app
USER appuser
# build the vector index (downloads the small ONNX embedding model once)
RUN cd backend && python -m medbridge.cli build-index

WORKDIR /app/backend
EXPOSE 8000
HEALTHCHECK --interval=15s --timeout=5s --start-period=60s --retries=5 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/api/health')"
CMD ["uvicorn", "medbridge.main:app", "--host", "0.0.0.0", "--port", "8000"]
