"""FastAPI app. Uploaded files are processed in memory and never stored or logged."""

from __future__ import annotations

import logging
import re
from functools import lru_cache

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from . import __version__
from .agent.graph import MedBridgeAgent
from .config import DATA_DIR, get_settings
from .family import dashboard, doctor_questions, family_source, timeline
from .i18n import _data as i18n_data
from .knowledge.store import get_kb
from .medicines.assistant import interactions, medicine_view
from .models import AskRequest, AssistantAnswer, LabValue, Lang, MedicineQuery, ReportAnalysis
from .reports.analyze import analyze_bytes, analyze_text
from .reports.extract import ExtractionError

log = logging.getLogger("medbridge")
settings = get_settings()
app = FastAPI(title="MedBridge AI", version=__version__, description="Educational only. Not medical advice.")
app.add_middleware(
    CORSMiddleware,
    allow_origins=[o.strip() for o in settings.cors_origins.split(",") if o.strip()],
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type"],
)


@lru_cache
def agent() -> MedBridgeAgent:
    return MedBridgeAgent()


@app.get("/api/health")
def health() -> dict:
    a = agent()
    return {
        "status": "ok",
        "version": __version__,
        "provider": a.provider_name,
        "model": a.provider.model if a.provider else "extractive (no LLM)",
        "knowledge_chunks": len(get_kb().chunks),
        "live_medicine_apis": settings.live_medicine_apis,
    }


@app.get("/api/i18n")
def i18n() -> dict:
    return i18n_data()


@app.post("/api/ask", response_model=AssistantAnswer)
def ask(req: AskRequest) -> AssistantAnswer:
    return agent().ask(req.question, req.lang, req.report_context)


@app.post("/api/reports/analyze", response_model=ReportAnalysis)
async def analyze_report(file: UploadFile = File(...), lang: Lang = Form("en")) -> ReportAnalysis:
    data = await file.read(settings.max_upload_mb * 1024 * 1024 + 1)
    try:
        return analyze_bytes(data, lang=lang, max_mb=settings.max_upload_mb)
    except ExtractionError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    finally:
        del data  # nothing is kept


class TextReport(BaseModel):
    text: str = Field(min_length=5, max_length=20000)
    lang: Lang = "en"


@app.post("/api/reports/analyze-text", response_model=ReportAnalysis)
def analyze_report_text(req: TextReport) -> ReportAnalysis:
    return analyze_text(req.text, req.lang)


@app.get("/api/samples")
def samples() -> list[dict]:
    folder = DATA_DIR / "samples" / "reports"
    return [{"name": p.name, "kb": p.stat().st_size // 1024} for p in sorted(folder.iterdir()) if p.suffix in (".pdf", ".png")]


@app.get("/api/samples/{name}")
def sample_file(name: str):
    if not re.fullmatch(r"[a-z0-9-]+\.(pdf|png)", name):
        raise HTTPException(404)
    path = DATA_DIR / "samples" / "reports" / name
    if not path.exists():
        raise HTTPException(404)
    return FileResponse(path)


@app.post("/api/medicines")
def medicines(q: MedicineQuery) -> dict:
    return {"medicines": [medicine_view(n) for n in q.names], "interactions": interactions(q.names) if len(q.names) > 1 else []}


@app.get("/api/family")
def family() -> dict:
    return dashboard()


@app.get("/api/family/{member_id}/timeline")
def family_timeline(member_id: str) -> dict:
    if member_id not in {m["id"] for m in family_source()["members"]}:
        raise HTTPException(404, "Unknown family member")
    return timeline(member_id)


class DoctorRequest(BaseModel):
    values: list[LabValue] = Field(default_factory=list)
    medicines: list[str] = Field(default_factory=list, max_length=8)
    member_id: str | None = None
    lang: Lang = "en"


@app.post("/api/doctor-questions")
def doctor(req: DoctorRequest) -> dict:
    series = None
    meds = req.medicines
    values = req.values
    if req.member_id:
        fam = {m["id"]: m for m in family_source()["members"]}
        if req.member_id not in fam:
            raise HTTPException(404, "Unknown family member")
        series = timeline(req.member_id)["series"]
        meds = meds or [m["name"] for m in fam[req.member_id]["medicines"]]
        if not values:
            from .family import member_reports

            values = member_reports(req.member_id)[-1]["values"]
    return doctor_questions(values, meds, req.lang, series)


# Serve the built UI (frontend/dist) when present, so one process runs the whole app.
_dist = DATA_DIR.parent / "frontend" / "dist"
if _dist.exists():
    from fastapi.staticfiles import StaticFiles

    app.mount("/assets", StaticFiles(directory=_dist / "assets"), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    def spa(path: str):
        if path.startswith("api/"):
            raise HTTPException(404)
        f = (_dist / path).resolve()
        if path and f.is_file() and _dist.resolve() in f.parents:
            return FileResponse(f)
        return FileResponse(_dist / "index.html")
