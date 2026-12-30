"""Clinical AI adapters for the doctor workspace (M2). Synthetic data only.

* Transcriber: ``mock`` (default; scripted synthetic consultations in EN / TE / HI from
  data/synthetic/consultations.json) or ``whisper_self`` (faster-whisper, MIT, self-hosted, behind
  SCRIBE_TRANSCRIBER=whisper_self; optional, never used in CI). Raw audio is never stored.
* Note generator: ``mock`` (deterministic: groups the script's tagged lines into SOAP) or
  ``groq`` (dev/demo, synthetic data only, never real patients: Groq's terms 4.3 bar medical advice; through the existing OpenAI-compatible adapter; the
  reply must pass ``validate_soap``), ``local`` (self-hosted Ollama, default qwen3:4b, Apache-2.0). Primary + fallback, then a
  labelled simulation only in demo/test. A privacy guard sits in front of every provider.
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

from . import untrusted
from .settings import REPO_ROOT

SCRIPTS_PATH = REPO_ROOT / "data" / "synthetic" / "consultations.json"
CORPUS_PATH = REPO_ROOT / "data" / "corpus" / "medlineplus.jsonl"
SOAP_KEYS = ("subjective", "objective", "assessment", "plan")
AI_LABEL = "AI draft"
DISCLAIMER = "AI draft from the reference library. Not a substitute for clinical judgement."


class AdapterError(RuntimeError):
    pass


# Provider selection by env (no vendor lock-in). First value is the default. Unknown values fail
# closed. Notes have a primary and an optional fallback; after both, the clearly labelled
# simulation runs ONLY where simulation is allowed (demo and test). Elsewhere: "AI unavailable".
PROVIDERS: dict[str, tuple[str, tuple[str, ...]]] = {
    "transcriber": ("SAAS_TRANSCRIBER", ("mock", "whisper_self")),
    "notes": ("SAAS_NOTE_PROVIDER", ("mock", "local", "groq")),
    "notes_fallback": ("SAAS_NOTE_FALLBACK", ("none", "mock", "local", "groq")),
    "retriever": ("SAAS_ASSISTANT_RETRIEVER", ("faiss", "keyword")),
}
SIMULATION_ENVS = ("demo", "test")
SIMULATED_LABEL = "Simulated response, demo only"
# Self-hosted (data stays on our server or the user's device). Personal data may go only here.
SELF_HOSTED = frozenset({"mock", "whisper_self", "local", "faiss", "keyword"})


class PrivacyGuardError(AdapterError):
    pass


class AIUnavailable(AdapterError):
    pass


def provider(kind: str) -> str:
    env, allowed = PROVIDERS[kind]
    v = os.environ.get(env, allowed[0]).strip().lower()
    if v not in allowed:
        raise AdapterError(f"{env} must be one of {allowed}")
    return v


def simulation_allowed(env: str) -> bool:
    return env in SIMULATION_ENVS


def privacy_guard(name: str, *, personal: bool, synthetic: bool, env: str) -> None:
    """Adapter-layer rule: personal or patient data goes only to self-hosted providers. Groq (an
    external API) may receive text only when the data is synthetic and env is dev or demo (M6: the
    earlier allowance for non-personal real text is removed; Groq is for synthetic data only)."""
    if name in SELF_HOSTED:
        return
    if name == "groq" and synthetic and env in ("dev", "demo"):  # M6: Groq for synthetic data only
        return
    raise PrivacyGuardError(f"{name} may not receive this data here")


def require_simulation(env: str) -> None:
    if not simulation_allowed(env):
        raise AIUnavailable("AI unavailable: the simulation provider is off in this environment and no real provider is set up.")


@lru_cache
def scripts() -> dict[str, dict]:
    return {s["id"]: s for s in json.loads(SCRIPTS_PATH.read_text(encoding="utf-8"))["scripts"]}


# ---------------- transcription ----------------
def transcribe_mock(script_id: str) -> dict:
    """Simulation: returns the text of a scripted synthetic consultation (demo and test only)."""
    s = scripts().get(script_id)
    if not s:
        raise AdapterError("unknown_script")
    segs = [{"speaker": x["speaker"], "text": x["text"], "en": x.get("en", x["text"]), "tag": x["tag"]} for x in s["segments"]]
    return {"language": s["language"], "segments": segs, "script_id": script_id, "provider": "mock", "model": "scripted", "version": "1", "is_simulated": True}


def whisper_enabled() -> bool:
    return provider("transcriber") == "whisper_self"


def transcribe_whisper_self(audio: bytes, language: str) -> dict:  # pragma: no cover - optional, not in CI
    """Self-hosted faster-whisper (MIT) on our own server. Audio is processed in memory and dropped;
    it never goes to a third party. The model files are fetched once from the model hub at set-up."""
    if not whisper_enabled():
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


# ---------------- unit-aware number check (LLM drafts) ----------------
# Every number in a generated note must appear in the transcript WITH THE SAME UNIT ("30 minutes"
# must not become "2 hours" or "30 hours"; "500 mg" must not become "500 mcg"). A bare number
# must appear somewhere in the transcript. Number words up to twenty and the tens are read too.
_UNIT_ALIASES = {  # canonical unit: spellings
    "mg": "mg milligram milligrams",
    "mcg": "mcg µg microgram micrograms",
    "g": "g gram grams",
    "kg": "kg kilo kilos",
    "ml": "ml millilitre milliliter millilitres milliliters",
    "l": "l litre liter litres liters",
    "iu": "iu unit units",
    "s": "s sec secs second seconds",
    "min": "min mins minute minutes",
    "h": "h hr hrs hour hours",
    "d": "day days",
    "wk": "wk wks week weeks",
    "mo": "month months",
    "y": "yr yrs year years",
    "mmhg": "mmhg",
    "bpm": "bpm",
    "%": "% percent",
    "c": "°c c",
    "f": "°f f",
    "deg": "deg degree degrees",
    "x": "x time times",
    "tab": "tab tabs tablet tablets",
    "puff": "puff puffs",
    "drop": "drop drops",
    "mmol": "mmol",
    "mg/dl": "mg/dl",
    "kg/m2": "kg/m2",
}
_UNITS = {alias: unit for unit, aliases in _UNIT_ALIASES.items() for alias in aliases.split()}
_WORDS = {w: str(i) for i, w in enumerate("zero one two three four five six seven eight nine ten eleven twelve".split())}
_WORDS.update({w: str(13 + i) for i, w in enumerate("thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty".split()) if w != "twenty"})
_WORDS.update({"twenty": "20", "thirty": "30", "forty": "40", "fifty": "50", "sixty": "60", "seventy": "70", "eighty": "80", "ninety": "90", "hundred": "100"})
_WORDS.update({"once": "1", "twice": "2", "half": "0.5"})
_UNIT_RE = "|".join(sorted((re.escape(u) for u in _UNITS), key=len, reverse=True))
_NUM_RE = re.compile(r"(?<![\w.])(\d+(?:\.\d+)?|(?:" + "|".join(_WORDS) + r")\b)(?:\s*-?\s*(" + _UNIT_RE + r")(?![a-z]))?", re.I)


def number_pairs(text: str) -> set[tuple[str, str]]:
    """(number, normalised unit or '') pairs in a text. '1,000' -> '1000'; '2.0' -> '2'."""
    out = set()
    for m in _NUM_RE.finditer(text.replace(",", "").replace("\u00a0", " ")):
        raw = m.group(1).lower()
        n = _WORDS.get(raw, raw)
        if "." in n:
            n = n.rstrip("0").rstrip(".") or "0"
        unit = _UNITS.get((m.group(2) or "").lower(), "")
        if raw in ("once", "twice") and not unit:
            unit = "x"
        out.add((n, unit))
    return out


def unsupported_numbers(note: dict, transcript: dict) -> list[str]:
    src_text = " ".join(s.get("en") or s["text"] for s in transcript["segments"])
    src = number_pairs(src_text)
    src_nums = {n for n, _ in src}
    bad = []
    for k in SOAP_KEYS:
        for n, unit in sorted(number_pairs(note.get(k, ""))):
            if unit in ("c", "f") and ((n, "deg") in src or (n, "") in src):
                continue  # "38.4 degrees" said, "38.4 °C" written
            if unit and (n, unit) not in src:
                bad.append(f"{k}:{n} {unit}")
            elif not unit and n not in src_nums:
                bad.append(f"{k}:{n}")
    return bad


def check_note_numbers(note: dict, transcript: dict) -> dict:
    bad = unsupported_numbers(note, transcript)
    if bad:
        raise AdapterError("note_numbers_unsupported:" + ",".join(bad[:5]))
    return note


def build_note_messages(transcript: dict) -> list[dict]:
    """P5.S row 10.9: the transcript is untrusted data, fenced with a per-call nonce; the system turn carries the rule.
    The reply is still held to validate_soap and check_note_numbers."""
    lines = "\n".join(f"{s['speaker']}: {s.get('en') or s['text']}" for s in transcript["segments"])
    return [{"role": "system", "content": untrusted.system_with_rule(NOTE_PROMPT)}, {"role": "user", "content": untrusted.fence(lines, "consultation transcript")}]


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


def _note_groq(transcript: dict) -> dict:  # pragma: no cover - needs a key; synthetic data, dev/demo only
    """External API: reached only through draft_note, after privacy_guard allowed it."""
    from ..config import get_settings
    from ..llm.providers import OpenAICompatProvider

    s = get_settings()
    if "groq" not in (s.openai_base_url or ""):
        raise AdapterError("only_groq_allowed")
    reply = OpenAICompatProvider(s).chat(build_note_messages(transcript), temperature=0.0, max_tokens=700)
    return parse_note_reply(reply.text)


# Models whose licences do not allow commercial use (AI provider review, 13 December 2026). The
# local adapter refuses them even if configured. Default local model: Qwen3 (Apache-2.0).
NON_COMMERCIAL_MODELS = re.compile(r"qwen2\.5|qwen2_5|ministral|sarvam", re.I)
LOCAL_DEFAULT_MODEL = "qwen3:4b"


def local_model() -> str:
    from ..config import get_settings

    name = (get_settings().ollama_model or LOCAL_DEFAULT_MODEL).strip()
    if NON_COMMERCIAL_MODELS.search(name):
        raise AdapterError("model_licence_not_allowed")
    return name


def _note_local(transcript: dict) -> dict:  # pragma: no cover - needs a local Ollama server
    """Self-hosted LLM (Ollama, on our own server) through the existing provider adapter."""
    from ..config import get_settings
    from ..llm.providers import OllamaProvider

    local_model()  # licence guard before any call
    reply = OllamaProvider(get_settings()).chat(build_note_messages(transcript), temperature=0.0, max_tokens=700)
    return parse_note_reply(reply.text)


NOTE_ADAPTERS = {
    # name: (callable(transcript) -> note, model id, model version, simulated)
    "mock": (lambda t: draft_note_mock(t), "soap-mock", "1", True),
    "local": (lambda t: _note_local(t), "ollama-local", "configured", False),  # model name recorded from OLLAMA_MODEL
    "groq": (lambda t: _note_groq(t), "groq-openai-compatible", "configured", False),
}


def draft_note(transcript: dict, env: str, synthetic: bool) -> dict:
    """Primary, then fallback, then the labelled simulation (demo/test only). Each step passes the
    privacy guard first. Returns note + provider, model, version, is_simulated, tried."""
    from .integrations import ai as ai_cfg

    provider("notes"), provider("notes_fallback")  # legacy names still fail closed on an unknown value
    try:
        cfg = ai_cfg.ai_config(env)  # M6: SAAS_AI_PRIMARY + SAAS_AI_FALLBACK (comma list); Gemini refused
    except ai_cfg.AdapterConfigError as e:
        raise AIUnavailable(f"AI unavailable: {e}") from e
    chain = cfg.chain
    tried: list[str] = []
    for name in chain:
        if name == "mock" and not (simulation_allowed(env) and cfg.simulation_enabled):
            tried.append("mock:off")
            continue
        try:
            privacy_guard(name, personal=True, synthetic=synthetic, env=env)
            fn, model, version, simulated = NOTE_ADAPTERS[name]
            note = fn(transcript)
            if not simulated:
                check_note_numbers(note, transcript)  # a generated number or unit not said moves to the next provider
            note["transcript_language"] = transcript["language"]
            if simulated:
                note["label"] = SIMULATED_LABEL
            if name == "local":
                model = local_model()  # record the configured model name, not a placeholder
            return {
                "note": note,
                "provider": name,
                "model": model,
                "version": version,
                "is_simulated": simulated,
                "tried": tried,
                "data_class": "synthetic" if synthetic else "phi",
            }
        except AdapterError as e:
            tried.append(f"{name}:{e.__class__.__name__}")
        except Exception as e:  # noqa: BLE001 - a failing provider moves on to the next one
            tried.append(f"{name}:{e.__class__.__name__}")
    raise AIUnavailable("AI unavailable: no note provider could run here (" + ", ".join(tried) + ").")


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


MIN_SCORE = 2.5  # keyword fallback: below this the library does not cover the question
VECTOR_MIN_SCORE = 0.33  # same not-found threshold as the hosted assistant (medbridge/hosted/chat.py)
NOT_COVERED = "This is not covered in the reference library here. Please use your clinical judgement and current guidelines."


def _extract(question: str, text: str) -> str:
    qs = set(_tok(question))
    sents = [s.strip() for s in re.split(r"(?<=[.!?])\s+|\n", text) if len(s.strip()) > 30]
    best = sorted(sents, key=lambda s: (-len(qs & set(_tok(s))), sents.index(s)))[:2]
    return " ".join(best)


def ask(question: str, k: int = 3, *, patient_lang: str | None = None, country: str | None = None) -> dict:
    """Retrieval over the existing FAISS index of the cached MedlinePlus passages (the hosted
    assistant's LangChain retriever, fastembed ONNX embeddings). If the index or its libraries are
    not available, or SAAS_ASSISTANT_RETRIEVER=keyword, it falls back to the keyword (BM25) search
    below. Either way the answer only quotes the cited passages.

    patient_lang set: the patient Ask MedBridge (M9, ask_library.ask_patient): topic first, a strict
    relevance check for anything else, and no repeated sentences. Same retriever setting."""
    if patient_lang is not None:
        from .ask_library import ask_patient

        return ask_patient(question, patient_lang, provider("retriever"), country)
    if provider("retriever") == "faiss":
        try:
            return ask_faiss(question, k)
        except Exception as e:  # noqa: BLE001 - any import or index failure means the documented fallback
            res = ask_keyword(question, k)
            res["fallback_reason"] = e.__class__.__name__
            return res
    return ask_keyword(question, k)


def ask_faiss(question: str, k: int = 3) -> dict:
    from ..hosted.rag import get_rag

    hits = [h for h in get_rag().search(question)[:k] if h.score >= VECTOR_MIN_SCORE]
    if not hits:
        return {"covered": False, "answer": NOT_COVERED, "citations": [], "label": AI_LABEL, "disclaimer": DISCLAIMER, "retrieval": "faiss"}
    parts, cites = [], []
    for i, h in enumerate(hits, 1):
        parts.append(_extract(question, h.chunk.text) + f" [{i}]")
        cites.append({"n": i, "title": h.chunk.title, "section": h.chunk.section, "url": h.chunk.url})
    return {"covered": True, "answer": "\n".join(parts), "citations": cites, "label": AI_LABEL, "disclaimer": DISCLAIMER, "retrieval": "faiss"}


def ask_keyword(question: str, k: int = 3) -> dict:
    """Fallback: BM25 over the cached MedlinePlus sections (same corpus, same citation rules)."""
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
            "answer": NOT_COVERED,
            "citations": [],
            "label": AI_LABEL,
            "disclaimer": DISCLAIMER,
            "retrieval": "keyword",
        }
    parts, cites = [], []
    for i, (_, d) in enumerate(top, 1):
        parts.append(_extract(question, d.text) + f" [{i}]")
        cites.append({"n": i, "title": d.title, "section": d.section, "url": d.url})
    return {"covered": True, "answer": "\n".join(parts), "citations": cites, "label": AI_LABEL, "disclaimer": DISCLAIMER, "retrieval": "keyword"}
