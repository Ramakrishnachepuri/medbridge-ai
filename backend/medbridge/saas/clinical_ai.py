"""Clinical AI adapters for the doctor workspace (M2). Synthetic data only.

* Transcriber: ``mock`` (default; scripted synthetic consultations in EN / TE / HI from
  data/synthetic/consultations.json) or ``whisper_self`` (faster-whisper, MIT, self-hosted, behind
  SCRIBE_TRANSCRIBER=whisper_self; optional, never used in CI). Raw audio is never stored.
* Note generator: ``mock`` (deterministic: groups the script's tagged lines into SOAP) or
  ``groq`` (dev only, synthetic data only, through the existing OpenAI-compatible adapter; the
  reply must pass ``validate_soap``). Gemini is never used for any clinical data.
* Assistant: answers only from the local MedlinePlus corpus (data/corpus/medlineplus.jsonl) with
  citations to those pages; when nothing matches well enough it says so.
"""

from __future__ import annotations

import json
import math
import os
import re
from dataclasses import dataclass
from functools import lru_cache

from .settings import REPO_ROOT

SCRIPTS_PATH = REPO_ROOT / "data" / "synthetic" / "consultations.json"
CORPUS_PATH = REPO_ROOT / "data" / "corpus" / "medlineplus.jsonl"
SOAP_KEYS = ("subjective", "objective", "assessment", "plan")
AI_LABEL = "AI draft"
DISCLAIMER = "AI draft from the reference library. Not a substitute for clinical judgement."


class AdapterError(RuntimeError):
    pass


@lru_cache
def scripts() -> dict[str, dict]:
    return {s["id"]: s for s in json.loads(SCRIPTS_PATH.read_text(encoding="utf-8"))["scripts"]}


# ---------------- transcription ----------------
def transcribe_mock(script_id: str) -> dict:
    s = scripts().get(script_id)
    if not s:
        raise AdapterError("unknown_script")
    segs = [{"speaker": x["speaker"], "text": x["text"], "en": x.get("en", x["text"]), "tag": x["tag"]} for x in s["segments"]]
    return {"language": s["language"], "segments": segs, "script_id": script_id, "provider": "mock", "model": "scripted-v1"}


def transcribe_whisper_self(audio: bytes, language: str) -> dict:  # pragma: no cover - optional, not in CI
    """Self-hosted faster-whisper (MIT). Audio is processed in memory and dropped."""
    if os.environ.get("SCRIBE_TRANSCRIBER") != "whisper_self":
        raise AdapterError("whisper_self_disabled")
    try:
        import io

        from faster_whisper import WhisperModel  # type: ignore[import-not-found]
    except ImportError as e:
        raise AdapterError("faster_whisper_not_installed") from e
    model = WhisperModel(os.environ.get("WHISPER_MODEL", "small"), device="cpu", compute_type="int8")
    parts, _ = model.transcribe(io.BytesIO(audio), language=language)
    return {
        "language": language,
        "segments": [{"speaker": "unknown", "text": p.text.strip(), "en": p.text.strip(), "tag": None} for p in parts],
        "provider": "whisper_self",
        "model": "faster-whisper",
    }


# ---------------- notes ----------------
def validate_soap(obj: object) -> dict:
    """Schema check for any generator (mock or LLM): four string sections, nothing else that matters."""
    if not isinstance(obj, dict):
        raise AdapterError("note_not_an_object")
    out: dict = {}
    for k in SOAP_KEYS:
        v = obj.get(k)
        if not isinstance(v, str) or len(v) > 4000:
            raise AdapterError(f"note_field_invalid:{k}")
        out[k] = v.strip()
    if not any(out.values()):
        raise AdapterError("note_empty")
    return out


def draft_note_mock(transcript: dict) -> dict:
    by = {"S": [], "O": [], "A": [], "P": []}
    for seg in transcript["segments"]:
        if seg.get("tag") in by:
            by[seg["tag"]].append(seg.get("en") or seg["text"])
    note = validate_soap({"subjective": " ".join(by["S"]), "objective": " ".join(by["O"]), "assessment": " ".join(by["A"]), "plan": " ".join(by["P"])})
    note.update({"language": "en", "transcript_language": transcript["language"], "label": AI_LABEL})
    return note


NOTE_PROMPT = (
    "You draft a SOAP note for a doctor from a consultation transcript. Use only what the transcript says. "
    "Do not add diagnoses, doses or tests that were not said. Reply with JSON only: "
    '{"subjective": str, "objective": str, "assessment": str, "plan": str}. Write in plain English.'
)


def build_note_messages(transcript: dict) -> list[dict]:
    lines = "\n".join(f"{s['speaker']}: {s.get('en') or s['text']}" for s in transcript["segments"])
    return [{"role": "system", "content": NOTE_PROMPT}, {"role": "user", "content": lines}]


def parse_note_reply(text: str) -> dict:
    m = re.search(r"\{.*\}", text, re.S)
    if not m:
        raise AdapterError("note_reply_not_json")
    try:
        obj = json.loads(m.group(0))
    except json.JSONDecodeError as e:
        raise AdapterError("note_reply_not_json") from e
    note = validate_soap(obj)
    note.update({"language": "en", "label": AI_LABEL})
    return note


def draft_note_groq(transcript: dict, env: str) -> dict:  # pragma: no cover - needs a key; dev only
    """Dev only, synthetic transcripts only. Uses the existing OpenAI-compatible adapter (Groq base URL)."""
    if env != "dev" or os.environ.get("SCRIBE_NOTE_LLM") != "groq":
        raise AdapterError("groq_notes_disabled")
    from ..config import get_settings
    from ..llm.providers import OpenAICompatProvider

    s = get_settings()
    if "groq" not in (s.openai_base_url or ""):
        raise AdapterError("only_groq_allowed")  # never Gemini or any other provider for clinical text
    reply = OpenAICompatProvider(s).chat(build_note_messages(transcript), temperature=0.0, max_tokens=700)
    note = parse_note_reply(reply.text)
    note["transcript_language"] = transcript["language"]
    return note


def suggest_rx_mock(script_id: str | None) -> list[dict]:
    s = scripts().get(script_id or "")
    return list(s["suggested"]) if s else []


def care_plan_mock(script_id: str | None) -> list[dict]:
    s = scripts().get(script_id or "")
    return list(s["care_plan"]) if s else []


# ---------------- reference assistant (local corpus only) ----------------
_STOP = set(
    "a an and are as at be been but by can could do does for from had has have how i if in into is it its me my of on or our should so than that the their "
    "them then there these they this to was we were what when which who why will with would you your about after before more most much many any some other "
    "such also may might very patient doctor".split()
)


def _tok(t: str) -> list[str]:
    out = []
    for w in re.findall(r"[a-z0-9]+", t.lower()):
        if w in _STOP or len(w) < 2:
            continue
        for suf in ("ing", "es", "s"):
            if w.endswith(suf) and len(w) - len(suf) >= 3:
                w = w[: -len(suf)]
                break
        out.append(w)
    return out


@dataclass
class Passage:
    url: str
    title: str
    section: str
    text: str
    toks: list[str]


@lru_cache
def corpus() -> list[Passage]:
    out = []
    for line in CORPUS_PATH.read_text(encoding="utf-8").splitlines():
        r = json.loads(line)
        if r["section"].lower().startswith(("other names", "references")):
            continue
        out.append(Passage(r["url"], r["title"], r["section"], r["text"], _tok(r["title"] + " " + r["section"] + " " + r["text"])))
    return out


MIN_SCORE = 2.5  # below this the library does not cover the question


def ask(question: str, k: int = 3) -> dict:
    """BM25 over the cached MedlinePlus sections; the answer quotes the best sentences with citations."""
    docs = corpus()
    q = list(dict.fromkeys(_tok(question)))
    n = len(docs)
    avg = sum(len(d.toks) for d in docs) / n
    df = {t: sum(1 for d in docs if t in d.toks) for t in q}
    scored = []
    for d in docs:
        s = 0.0
        for t in q:
            f = d.toks.count(t)
            if f:
                idf = math.log(1 + (n - df[t] + 0.5) / (df[t] + 0.5))
                s += idf * f * 2.2 / (f + 1.2 * (0.25 + 0.75 * len(d.toks) / avg))
        if s > 0:
            scored.append((round(s, 6), d))
    scored.sort(key=lambda x: (-x[0], x[1].url, x[1].section))
    need = max(1, math.ceil(len(q) / 2))
    known = sum(1 for t in q if df[t])
    top = [x for x in scored[:k] if x[0] >= MIN_SCORE and len(set(q) & set(x[1].toks)) >= need]
    if not q or known / len(q) < 0.6 or not top:
        return {
            "covered": False,
            "answer": "This is not covered in the reference library here. Please use your clinical judgement and current guidelines.",
            "citations": [],
            "label": AI_LABEL,
            "disclaimer": DISCLAIMER,
        }
    qs = set(q)
    parts, cites = [], []
    for i, (_, d) in enumerate(top, 1):
        sents = [s.strip() for s in re.split(r"(?<=[.!?])\s+|\n", d.text) if len(s.strip()) > 30]
        best = sorted(sents, key=lambda s: (-len(qs & set(_tok(s))), sents.index(s)))[:2]
        parts.append(" ".join(best) + f" [{i}]")
        cites.append({"n": i, "title": d.title, "section": d.section, "url": d.url})
    return {"covered": True, "answer": "\n".join(parts), "citations": cites, "label": AI_LABEL, "disclaimer": DISCLAIMER}
