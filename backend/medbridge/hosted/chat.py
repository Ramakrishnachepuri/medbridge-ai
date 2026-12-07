"""The /api/v1/chat pipeline.

question
  -> safety pre-screen (emergency, then scope, then prompt-injection)   no LLM, fixed text
  -> scrub identifiers, clean context (age, sex, results, medicine names only)
  -> English search query (LLM rewrite for Telugu/Hindi, offline word lists otherwise)
  -> safety check again on the English query
  -> retrieve MedlinePlus passages (FAISS + keyword re-rank, LangChain retriever)
  -> LLM answer as JSON {general, from_your_data}
       lanes: no personal data -> Gemini, Gemini fallback model, Groq
              personal data    -> Groq only
  -> post-generation checks: citations must point to retrieved passages, numbers must appear
     in the cited passage (general) or the user's data (from_your_data), English sentences
     must be supported by the cited passage (agent/verify.py), forbidden advice removed
  -> on any provider failure, quota, budget cap or failed check: retrieval-only answer,
     mode="fallback", with a notice saying so
"""

from __future__ import annotations

import json
import logging
import re
import time
from dataclasses import dataclass, field
from functools import lru_cache

from .. import __version__
from ..agent.verify import verify
from ..agent.writer import ExtractiveWriter
from ..config import DATA_DIR
from ..i18n import t
from ..knowledge.store import Hit, tokens
from . import safety
from .lang import needs_translation, notice, offline_english_query
from .privacy import clean_context, context_block, flag, scrub
from .prompts import QUERY_SYSTEM, build_messages, system_prompt
from .providers import ProviderPool
from .schemas import ChatRequest, ChatResponse, Citation, Context, Sections

log = logging.getLogger("medbridge.hosted.chat")

NOT_FOUND_SCORE = 0.33
_MARK = re.compile(r"\[(\d+(?:\s*[,;]\s*\d+)*)\]")
_ADVICE_ANY = re.compile(r"doctor|pharmacist|health ?care|డాక్టర్|వైద్యు|ఫార్మసిస్ట్|डॉक्टर|डाक्टर|चिकित्सक|फार्मासिस्ट|911|112|108", re.I)
_DEFINITIONAL = re.compile(
    r"^\s*(what\s+(is|are|does|do)\b|what's\b|meaning of|define\b|explain\b|tell me about)|\b(ante\s+(enti|emiti)|kya\s+(hai|hota|hoti|hain)|matlab)\b|అంటే|क्या\s+(है|होता|होती)",
    re.I,
)
_SPLIT = re.compile(r"(?<=[.!?।])\s+")


@lru_cache
def topics_by_url() -> dict[str, dict]:
    return {t["url"]: t for t in json.loads((DATA_DIR / "topics.json").read_text(encoding="utf-8"))["topics"]}


@dataclass
class Trace:
    """Internal record of one request. Logged without any user text."""

    mode: str = ""
    provider: str | None = None
    llm_calls: int = 0
    removed: int = 0
    notes: list[str] = field(default_factory=list)


_PLACEHOLDER = re.compile(r"\[(?:name|email|phone|id-number)\]|\b(?:my name is|i am|i'm|phone|email)\b", re.I)
_FOLLOW = re.compile(r"\b(it|this|that|these|those|they|them|its|same|also|and what about|what about)\b", re.I)


def _is_follow_up(query: str) -> bool:
    """Short questions or ones that point back ("is it serious?") borrow the previous user turn for search."""
    return len(tokens(query)) <= 2 or bool(_FOLLOW.search(query))


def _numbers(text: str) -> list[str]:
    return re.findall(r"\d+(?:\.\d+)?", _MARK.sub("", text))


def _sentences_with_marks(text: str) -> list[tuple[str, list[int]]]:
    text = re.sub(r"\s+", " ", text.replace("\n", " ")).strip()
    # move markers that follow the full stop back inside the sentence: "x. [1] Next" -> "x [1]. Next"
    text = re.sub(r"([.!?।])\s*((?:\[\d+(?:\s*[,;]\s*\d+)*\]\s*)+)", r" \2\1 ", text)
    out = []
    for s in _SPLIT.split(text):
        s = s.strip()
        if not s:
            continue
        cites = sorted({int(n) for g in _MARK.findall(s) for n in re.split(r"[,;]", g)})
        clean = re.sub(r"\s+([.!?।])", r"\1", _MARK.sub("", s)).strip()
        clean = re.sub(r"\s{2,}", " ", clean)
        if clean:
            out.append((clean, cites))
    return out


def _render(sentences: list[tuple[str, list[int]]], hits: list[Hit]) -> tuple[str, list[Citation]]:
    """Renumber passage markers to one number per MedlinePlus page, in order of first use."""
    pages: list[str] = []
    titles: dict[str, str] = {}
    parts = []
    for text, cites in sentences:
        nums = []
        for c in cites:
            url = hits[c - 1].chunk.url
            if url not in pages:
                pages.append(url)
                titles[url] = hits[c - 1].chunk.title
            n = pages.index(url) + 1
            if n not in nums:
                nums.append(n)
        parts.append(text + "".join(f" [{n}]" for n in nums))
    return " ".join(parts), [Citation(title=titles[u], url=u) for u in pages]


class ChatService:
    def __init__(self, pool: ProviderPool, rag_factory):
        self.pool = pool
        self.rag_factory = rag_factory

    # ── fixed replies ─────────────────────────────────────────────────────
    def _emergency(self, lang: str, reason: str | None) -> ChatResponse:
        msg = f"{t('emergency_title', lang)} {t('emergency_body', lang)}"
        return ChatResponse(
            answer=msg,
            sections=Sections(general=msg),
            emergency=True,
            emergency_message=msg,
            language=lang,
            mode="emergency",
            notice=notice("education", lang),
        )

    def _refusal(self, lang: str, text: str) -> ChatResponse:
        return ChatResponse(answer=text, sections=Sections(general=text), language=lang, mode="refusal", notice=notice("education", lang))

    # ── main entry ────────────────────────────────────────────────────────
    def answer_safe(self, req: ChatRequest, trace: Trace | None = None) -> ChatResponse:
        """answer(), but an unexpected error gives a retrieval-only answer instead of a 500."""
        trace = trace or Trace()
        try:
            return self.answer(req, trace)
        except Exception as exc:
            log.error("chat pipeline error, answering from retrieval only: %s", exc.__class__.__name__)
            trace.notes.append(f"pipeline error {exc.__class__.__name__}")
            lang = req.language
            try:
                rag = self.rag_factory()
                q = scrub(req.question.strip())
                q = offline_english_query(q) if needs_translation(q, lang) else q
                hits = rag.search(q)
                if hits and hits[0].score >= NOT_FOUND_SCORE:
                    return self._fallback(lang, q, req.question, hits, None, rag, trace, notice("fallback", lang), False)
            except Exception as exc2:
                log.error("retrieval fallback failed too: %s", exc2.__class__.__name__)
            trace.mode = "fallback"
            return self._finish(lang, t("not_in_sources", lang), [], None, "fallback", None, f"{notice('fallback', lang)} {notice('education', lang)}", False)

    def answer(self, req: ChatRequest, trace: Trace | None = None) -> ChatResponse:
        trace = trace or Trace()
        lang = req.language
        question = req.question.strip()

        res = safety.check(question)
        if res.emergency:
            trace.mode, trace.notes = "emergency", [f"pre-screen:{res.emergency_reason}"]
            return self._emergency(lang, res.emergency_reason)
        if res.scope:
            trace.mode, trace.notes = "refusal", [f"scope:{res.scope}"]
            return self._refusal(lang, t(f"scope_{res.scope}", lang))
        if safety.looks_like_injection(question):
            trace.mode, trace.notes = "refusal", ["injection"]
            return self._refusal(lang, notice("injection", lang))

        ctx = clean_context(req.context)
        private = ctx is not None
        q_clean = scrub(question)
        history = [{"role": h.role, "content": scrub(h.content)[:1000]} for h in req.history[-6:] if h.content.strip()]

        # English search query
        query = None
        if needs_translation(question, lang) and self.pool.lane(private):
            trace.llm_calls += 1
            r, fails, _ = self.pool.generate(
                QUERY_SYSTEM, [{"role": "user", "content": f"<user_question>{q_clean}</user_question>"}], private=private, json_mode=False, max_tokens=300, temperature=0.0
            )
            if r:
                query = re.sub(r"\s+", " ", r.text.strip().strip('"'))[:300]
                trace.notes.append(f"query rewritten by {r.provider}")
        if not query:
            query = offline_english_query(q_clean) if needs_translation(question, lang) else q_clean
        query = _PLACEHOLDER.sub(" ", query).strip() or query
        if history and _is_follow_up(query):
            prev = next((h["content"] for h in reversed(history) if h["role"] == "user"), "")
            if prev:
                query = f"{query} {_PLACEHOLDER.sub(' ', offline_english_query(prev))[:200]}"
        res2 = safety.check(query)
        if res2.emergency:
            trace.mode, trace.notes = "emergency", [*trace.notes, f"query-screen:{res2.emergency_reason}"]
            return self._emergency(lang, res2.emergency_reason)
        topic_note = res.emergency_topic or res2.emergency_topic

        rag = self.rag_factory()
        hits = rag.search(query)
        found = bool(hits) and hits[0].score >= NOT_FOUND_SCORE

        if not found:
            trace.mode = "fallback"
            general = t("not_in_sources", lang)
            data_txt = self._data_summary(ctx, question + " " + query, lang) if ctx else None
            return self._finish(lang, general, [], data_txt, "fallback", None, notice("education", lang), topic_note)

        data_block = context_block(ctx) if ctx else None
        if self.pool.lane(private):
            trace.llm_calls += 1
        r, fails, why = self.pool.generate(system_prompt(lang, bool(data_block)), build_messages(q_clean, history, hits, data_block), private=private, json_mode=True)
        if r is None:
            if why == "quota":
                key = "resting"  # free-tier limits: say so, in the user's language
            elif private and self.pool.available:
                key = "private_lane_down"
            else:
                key = "fallback"
            trace.notes.extend(fails)
            return self._fallback(lang, query, question, hits, ctx, rag, trace, notice(key, lang), topic_note)

        parsed = _parse_json(r.text)
        if parsed is None:
            trace.notes.append("unparseable model output")
            return self._fallback(lang, query, question, hits, ctx, rag, trace, notice("check_failed", lang), topic_note)
        general_raw = str(parsed.get("general") or "").strip()
        provider = f"{r.provider}:{r.model}"
        trace.provider = provider

        if general_raw.upper().startswith("NOT_FOUND") or not general_raw:
            trace.mode = "llm"
            data_txt = self._check_data(parsed.get("from_your_data"), data_block, trace) if ctx else None
            return self._finish(lang, t("not_in_sources", lang), [], data_txt, "llm", provider, notice("education", lang), topic_note)

        if parsed.get("needs_clarification") is True and "?" in general_raw:
            trace.mode = "llm"
            text = _MARK.sub("", general_raw).strip()
            if not safety.forbidden_output(text):
                return self._finish(lang, text, [], None, "llm", provider, notice("education", lang), topic_note)

        kept = self._check_general(general_raw, hits, rag, lang, trace)
        if not any(c for _, c in kept):
            trace.notes.append("no supported sentence survived the checks")
            return self._fallback(lang, query, question, hits, ctx, rag, trace, notice("check_failed", lang), topic_note)
        general, cites = _render(kept, hits)
        data_txt = self._check_data(parsed.get("from_your_data"), data_block, trace) if ctx else None
        trace.mode = "llm"
        return self._finish(lang, general, cites, data_txt, "llm", provider, f"{notice('ai_generated', lang)} {notice('education', lang)}", topic_note)

    # ── checks ────────────────────────────────────────────────────────────
    def _check_general(self, draft: str, hits: list[Hit], rag, lang: str, trace: Trace) -> list[tuple[str, list[int]]]:
        kept: list[tuple[str, list[int]]] = []
        if lang == "en" and not re.search(r"[\u0900-\u097F\u0C00-\u0C7F]", draft):
            ver = verify(draft, hits, rag.kb)  # existing verifier: citation validity + support + numbers
            trace.removed += len(ver.removed)
            for s in ver.kept:
                if safety.forbidden_output(s.text):
                    trace.removed += 1
                    continue
                kept.append((s.text, s.citations))
            return kept
        # Telugu / Hindi: language-independent checks (the support check needs English text)
        for text, cites in _sentences_with_marks(draft):
            valid = [c for c in cites if 1 <= c <= len(hits)]
            if not valid:
                if _ADVICE_ANY.search(text) and not _numbers(text.replace("911", "").replace("112", "").replace("108", "")):
                    kept.append((text, []))
                else:
                    trace.removed += 1
                continue
            cited = " ".join(hits[c - 1].chunk.text for c in valid)
            missing = [n for n in _numbers(text) if not re.search(rf"(?<![\d.]){re.escape(n)}(?!\d)", cited)]
            if missing or safety.forbidden_output(text):
                trace.removed += 1
                continue
            kept.append((text, valid))
        return kept

    def _check_data(self, raw, data_block: str | None, trace: Trace) -> str | None:
        if not raw or not data_block or not isinstance(raw, str):
            return None
        ok = []
        allowed = set(_numbers(data_block))
        for text, _ in _sentences_with_marks(raw):
            nums = _numbers(text)
            if any(n not in allowed for n in nums) or safety.forbidden_output(text):
                trace.removed += 1
                continue
            ok.append(text)
        return " ".join(ok) or None

    # ── fallback (no LLM) ─────────────────────────────────────────────────
    def _fallback(self, lang, query, question, hits, ctx: Context | None, rag, trace: Trace, why: str, topic_note: bool) -> ChatResponse:
        trace.mode = "fallback"
        general, cites, extra = self._retrieval_answer(lang, query, hits, rag, question)
        data_txt = self._data_summary(ctx, question + " " + query, lang) if ctx else None
        note = " ".join(x for x in (why, extra, notice("education", lang)) if x)
        return self._finish(lang, general, cites, data_txt, "fallback", "medlineplus-retrieval", note, topic_note)

    def _retrieval_answer(self, lang: str, query: str, hits: list[Hit], rag, question: str = "") -> tuple[str, list[Citation], str]:
        top = topics_by_url().get(hits[0].chunk.url)
        definitional = bool(_DEFINITIONAL.search(question) or _DEFINITIONAL.search(query))
        if top and top.get("summary", {}).get(lang) and (lang != "en" or definitional):
            text = top["summary"][lang]
            return re.sub(r"\[\d+\]", "[1]", text), [Citation(title=top["title"], url=top["url"])], notice("fallback_translated_summary", lang) if lang != "en" else ""
        draft = ExtractiveWriter().write(query, hits, rag.kb._df, len(rag.kb.chunks))
        if draft.strip().upper().startswith("NOT_FOUND"):
            return t("not_in_sources", lang), [], ""
        ver = verify(draft, hits, rag.kb)
        kept = [(s.text, s.citations) for s in ver.kept if s.citations]
        if not kept:
            return t("not_in_sources", lang), [], ""
        general, cites = _render(kept, hits)
        return general, cites, notice("fallback_english", lang)

    def _data_summary(self, ctx: Context | None, text: str, lang: str) -> str | None:
        if not ctx or not ctx.results:
            return None
        q = set(tokens(text))
        rel = [r for r in ctx.results if set(tokens(r.test)) & q]
        if not rel and re.search(r"\b(my|report|results?|values?|mera|meri|naa|maa)\b|రిపోర్ట|रिपोर्ट", text, re.I):
            rel = ctx.results[:6]
        if not rel:
            return None
        lines = []
        for r in rel[:6]:
            f = flag(r.value, r.range)
            lines.append(
                notice(
                    "your_value",
                    lang,
                    test=r.test,
                    value=r.value if r.value is not None else "?",
                    unit=r.unit or "",
                    range_part=notice("range_part", lang, range=r.range) if r.range else "",
                    flag_part=notice(f"flag_{f}", lang) if f else "",
                )
                .replace("  ", " ")
                .replace(" .", ".")
                .replace(" ।", "।")
            )
        lines.append(notice("ask_doctor", lang))
        return " ".join(lines)

    def _finish(self, lang, general, cites, data_txt, mode, provider, note, topic_note) -> ChatResponse:
        if topic_note:
            general = f"{t('emergency_topic_note', lang)} {general}"
        answer = general if not data_txt else f"{general}\n\n{data_txt}"
        return ChatResponse(
            answer=answer,
            sections=Sections(general=general, from_your_data=data_txt),
            citations=cites,
            emergency=False,
            language=lang,
            mode=mode,
            provider=provider,
            notice=note,
        )


def _parse_json(text: str) -> dict | None:
    s = text.strip()
    s = re.sub(r"^```(?:json)?\s*|\s*```$", "", s)
    try:
        d = json.loads(s)
    except ValueError:
        m = re.search(r"\{.*\}", s, re.S)
        if not m:
            return None
        try:
            d = json.loads(m.group(0))
        except ValueError:
            return None
    return d if isinstance(d, dict) else None


def version() -> str:
    return __version__


def now_ms(t0: float) -> int:
    return int((time.perf_counter() - t0) * 1000)
