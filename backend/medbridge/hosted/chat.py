"""The /api/v1/chat pipeline.

question
  -> safety pre-screen (emergency, then scope, then prompt-injection)   no LLM, fixed text
  -> scrub identifiers, clean context (age, sex, results, medicine names only)
  -> English search query (LLM rewrite for Telugu/Hindi, offline word lists otherwise)
  -> safety check again on the English query
  -> retrieve MedlinePlus passages (FAISS + keyword re-rank, LangChain retriever)
  -> LLM answer as JSON {general, from_your_data}
       lanes: no personal data -> Groq (Gemini only when MB_DISABLE_GEMINI=false and a key is set)
              personal data    -> no model by default (MB_PRIVATE_NO_LLM); with it off Groq only, never Gemini
       report values (context or own values stated, MB_REPORT_VALUES_NO_LLM on by default) and
       any other private request (MB_PRIVATE_NO_LLM on by default):
              no model at all, retrieval + the user's own values
  -> post-generation checks: citations must point to retrieved passages, numbers must appear
     in the cited passage (general) or the user's data (from_your_data), English sentences
     must be supported by the cited passage (agent/verify.py), forbidden advice removed
  -> on any provider failure, quota, budget cap or failed check: retrieval-only answer,
     mode="fallback", with a notice saying so

Privacy lane: a request is "private" (never cached) when it carries report context, its question or
a user turn makes a first-person health statement with or without a number (privacy.py
states_personal_health), carries a personal identifier (has_identifier), OR its question or history
states the user's own values (states_personal_values / history_has_personal_data), e.g. a follow-up
that sends back an earlier answer written from report data. With MB_PRIVATE_NO_LLM (default on since
v1.1.1) a private request is answered from MedlinePlus retrieval and the user's own values with no
model call at all (no Groq, no Gemini) until the Groq terms are verified; with it off, Groq only,
never Gemini.

Pregnancy: fever in pregnancy gets fixed guidance (pregnancy.py, based on an NHS page) with the local
emergency line and no model call; other pregnancy questions the pages here do not cover get a fixed
"ask your doctor or midwife" text instead of "not in my sources".

Formatting: the model may use short paragraphs, "- " bullets and at most two "### " headings.
Each paragraph and bullet is checked sentence by sentence exactly as before (citations, numbers,
support, forbidden advice, language); a heading is kept only when it is short, states no number,
passes the same forbidden-output and language checks, its words are found in the passages cited
below it (English), and at least one checked line follows it. Structure is kept with newlines.
"""

from __future__ import annotations

import json
import logging
import re
import time
from contextvars import ContextVar
from dataclasses import dataclass, field
from functools import lru_cache

from .. import __version__
from ..agent.verify import verify
from ..agent.writer import ExtractiveWriter
from ..config import DATA_DIR
from ..i18n import t
from ..knowledge.store import Hit, tokens
from . import emergency, pregnancy, safety, timing
from .glossary import fix_terms
from .lang import needs_translation, notice, offline_english_query
from .numbers import source_text_with_numbers, stated_numbers, supported
from .privacy import (
    clean_context,
    context_block,
    flag,
    has_identifier,
    history_has_personal_data,
    history_has_personal_values,
    scrub,
    states_personal_health,
    states_personal_values,
)
from .prompts import QUERY_SYSTEM, build_messages, system_prompt
from .providers import ProviderPool
from .schemas import ChatRequest, ChatResponse, Citation, Context, Sections

log = logging.getLogger("medbridge.hosted.chat")

NOT_FOUND_SCORE = 0.33
_MARK = re.compile(r"\[(\d+(?:\s*[,;\-–]\s*\d+)*)\]")
_ADVICE_ANY = re.compile(r"doctor|pharmacist|health ?care|డాక్టర్|వైద్యు|ఫార్మసిస్ట్|डॉक्टर|डाक्टर|चिकित्सक|फार्मासिस्ट|911|112|108", re.I)
_DEFINITIONAL = re.compile(
    r"^\s*(what\s+(is|are|does|do)\b|what's\b|meaning of|define\b|explain\b|tell me about)|\b(ante\s+(enti|emiti)|kya\s+(hai|hota|hoti|hain)|matlab)\b|అంటే|क्या\s+(है|होता|होती)",
    re.I,
)
_SPLIT = re.compile(r"(?<=[.!?।])\s+")
# Citation markers some models write instead of "[n]" (gpt-oss: "【2】", "【2†L1-L4】", "[2†source]";
# others "［2］", "[^2]"). They are read as the plain "[n]" they stand for, so the sentence is then
# checked against passage n exactly like any other cited sentence (no check is relaxed).
_ALT_MARK = re.compile(r"【\s*(\d+)\s*(?:†[^】]*)?】|\[\s*(\d+)\s*†[^\]]*\]|［\s*(\d+)\s*］|\[\^(\d+)\]")


def normalize_markers(text: str) -> str:
    return _ALT_MARK.sub(lambda m: f"[{next(g for g in m.groups() if g)}]", text) if text else text


# With report context, "general" must stay general MedlinePlus information: a sentence in it that
# talks about the user's own result/value/level ("your result", "మీ ... స్థాయిలు", "आपका ... स्तर")
# is an interpretation of their data without the from_your_data checks, so it is removed. (Seen live
# on 2026-12-09: a Telugu answer said what the user's HbA1c meant inside "general".)
_OWN_DATA_IN_GENERAL = re.compile(
    r"\byour\s+(?:\w+\s+){0,2}(?:result|results|value|values|level|levels|reading|readings|number|numbers|report)\b|\byou\s+(?:have|may have|might have|probably have)\s+(?:pre-?)?diabetes"
    r"|మీ\s+(?:\S+\s+){0,2}(?:స్థాయి|ఫలిత|విలువ|రిపోర్ట)|(?:ఈ|మీ)\s+ఫలిత"
    r"|(?:आपका|आपकी|आपके)\s+(?:\S+\s+){0,2}(?:स्तर|लेवल|रिज़ल्ट|रिजल्ट|नतीजा|नतीजे|वैल्यू|मान|रिपोर्ट)",
    re.I,
)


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
    private: bool = False
    # the answer carries country-specific emergency text (emergency reply or urgent-topic note); such
    # answers are never cached, so the country is never kept beyond the request
    emergency_text: bool = False
    # a short fixed code for why no model was asked (private_no_llm, report_values_no_llm,
    # pregnancy_fever, ...). Never user text; this is what the request log shows.
    reason: str = ""
    notes: list[str] = field(default_factory=list)


# The request's country hint (schemas.ChatRequest.country), for the emergency texts of this request only.
_COUNTRY: ContextVar[str | None] = ContextVar("mb_country", default=None)
# The request's question mentions pregnancy: a "not in my sources" answer becomes the fixed pregnancy
# guidance (pregnancy.py). Set per request, never kept.
_PREGNANCY: ContextVar[bool] = ContextVar("mb_pregnancy", default=False)


_PLACEHOLDER = re.compile(r"\[(?:name|email|phone|id-number)\]|\b(?:my name is|i am|i'm|phone|email)\b", re.I)
_FOLLOW = re.compile(
    r"\b(it|this|that|these|those|they|them|its|same|also|and what about|what about|and for|for my|for him|for her"
    # Hinglish and Tenglish words that point back ("iska normal range kya hai?", "daani normal range enti?")
    r"|iska|iski|iske|isko|isme|ismein|uska|uski|uske|usko|yeh|ye|woh|wo|daani|dani|deeni|dini|adi|idi|vaati|deeniki|daaniki)\b"
    r"|इसका|इसकी|इसके|इसको|इसमें|उसका|उसकी|उसके|यह|ये|वह|దాని|దీని|అది|ఇది|వాటి",
    re.I,
)
# A follow-up about another person with no new facts ("and for my mother?", "మరి మా అమ్మకి?",
# "और मेरी माँ के लिए?", "aur papa ke liye?"). It is searched as the conversation's topic plus
# "who should get tested", so the answer is the general guidance for adults, never about that person.
_PERSON_REF = re.compile(
    r"\b(mother|mom|mum|father|dad|parents?|wife|husband|son|daughter|brother|sister|grand(?:mother|father|ma|pa)|him|her|them|child|children|kids?"
    r"|amma|ammaki|nanna|nannaki|ammamma|nanamma|thatha|bharya|bhartha|koduku|kuthuru|akka|anna|chelli|thammudu"
    r"|mummy|mumm?ie|papa|pitaji|mataji|maa|maaji|bhai|behen|bahan|beta|beti|biwi|pati|patni|dadi|nani|dada|nana)\b"
    r"|అమ్మ|నాన్న|భార్య|భర్త|కొడుకు|కూతురు|అమ్మమ్మ|నానమ్మ|తాత|అక్క|అన్న|చెల్లి|తమ్ముడు|ఆయన|ఆమె|అతను|వాళ్ళ|వారి"
    r"|माँ|मां|माता|मम्मी|पिता|पापा|पत्नी|पति|बेटा|बेटी|बेटे|भाई|बहन|दादी|नानी|दादा|नाना|उनके|उनकी|उनका|उसके|उसकी",
    re.I,
)
_LANG_SCRIPT = {"hi": re.compile(r"[\u0900-\u097F]"), "te": re.compile(r"[\u0C00-\u0C7F]")}
_INDIC = re.compile(r"[\u0900-\u097F\u0C00-\u0C7F]")


def _is_follow_up(query: str) -> bool:
    """Short questions or ones that point back ("is it serious?") borrow earlier turns for search."""
    return len(tokens(query)) <= 2 or bool(_FOLLOW.search(query))


def _in_language(text: str, lang: str) -> bool:
    """True when a sentence is written in the answer language: Telugu/Hindi need their own script
    (English medical terms inside are fine); English must not be in Telugu or Devanagari script."""
    if lang in _LANG_SCRIPT:
        return bool(_LANG_SCRIPT[lang].search(text))
    return not _INDIC.search(text)


# words in topic titles and aliases that do not name a topic by themselves ("is it bad?", "how often?")
_GENERIC = set(
    "test tests blood level levels count normal range high low what values value result results not over ask doctor three two month talk talking "
    "questions report good bad enough taking full total side effects problem rate safety visit prepare lab laboratory reference target picture profile "
    "direct indirect random studies approval approved counter drug medicine medicines prescription appointment ii 12 25 ki kami mini water drinking basic "
    "complex post pre type function volume serum chronic disease failure lack deficiency attack cell cells red white average packed estimated sunshine".split()
)


@lru_cache
def _topic_vocab() -> frozenset[str]:
    words: set[str] = set()
    for topic in topics_by_url().values():
        words.update(tokens(topic["title"]))
        for a in topic.get("aliases", {}).get("en", []):
            words.update(tokens(a))
    return frozenset(words - _GENERIC)


def names_topic(text: str) -> bool:
    """True when English search text names a health topic of its own (HbA1c, LDL, thyroid...)."""
    return bool(set(tokens(text)) & _topic_vocab())


def follow_up_terms(history: list[dict]) -> str:
    """Search terms a follow-up borrows from the conversation, so a chain of follow-ups keeps its topic.

    "What is HbA1c?" -> "what is the normal range?" -> "how often should it be checked?" -> "and for my
    mother?": the last question borrows the previous question AND the last question that named a topic
    (HbA1c). When no user turn left in the history names a topic, the topic is taken from the start of
    the latest answer instead.
    """
    users = [h["content"] for h in history if h["role"] == "user"]
    if not users:
        return ""
    picked = [users[-1]]
    anchor = next((u for u in reversed(users) if names_topic(offline_english_query(u))), None)
    if anchor and anchor not in picked:
        picked.append(anchor)
    if anchor is None:
        first = _answer_topic(history)
        if first:
            picked.append(first[:160])
    return " ".join(_PLACEHOLDER.sub(" ", offline_english_query(p)) for p in picked)[:300]


def _answer_topic(history: list[dict]) -> str:
    """When no user turn in the window names a topic: the newest answer sentence that does (answers
    usually repeat the test name, e.g. "HbA1c" in English letters), else the start of the last answer."""
    answers = [h["content"] for h in reversed(history) if h["role"] == "assistant" and h["content"].strip()]
    for a in answers:
        for sent in _SPLIT.split(_MARK.sub("", a).strip()):
            if names_topic(offline_english_query(sent)):
                return sent
    return _SPLIT.split(_MARK.sub("", answers[0]).strip())[0] if answers else ""


def follow_up_topic(history: list[dict]) -> str:
    """What a vague follow-up refers to, for the prompt: the conversation's topic question (or, beyond
    the history window, the start of the last answer) and the previous question."""
    users = [h["content"] for h in history if h["role"] == "user"]
    if not users:
        return ""
    anchor = next((u for u in reversed(users) if names_topic(offline_english_query(u))), None)
    if anchor is None:
        anchor = _answer_topic(history)[:200] or None
    parts = [p for p in (anchor, users[-1]) if p]
    if len(parts) == 2 and parts[0] == parts[1]:
        parts = parts[:1]
    return " -> ".join(_PLACEHOLDER.sub(" ", p).strip() for p in parts)[:400]


def _numbers(text: str, lang: str = "en") -> list[str]:
    """Numbers stated in a sentence. Digits inside a name (HbA1c, B12, T4, D3, एचबीए1सी) are part of the
    word; Devanagari/Telugu digits count as 0-9; in Telugu/Hindi, number words before a unit count too."""
    return stated_numbers(_MARK.sub("", text), lang)


def _native_stops(text: str, lang: str) -> str:
    """Models sometimes end Hindi/Telugu sentences with the CJK full stop "。" (seen live on 2026-12-09).
    Shown as the danda "।" in Hindi and "." in Telugu. Display only: the checks already ran."""
    if lang not in ("hi", "te") or not re.search("[。｡]", text):
        return text
    stop = "।" if lang == "hi" else "."
    return re.sub(r"\s*[。｡]+\s*", f"{stop} ", text).strip()


def _cite_numbers(group: str) -> list[int]:
    """[1], [1, 2], [1;3] and ranges [1-3] / [1–3]."""
    out: list[int] = []
    for part in re.split(r"[,;]", group):
        bounds = [int(x) for x in re.split(r"[\-–]", part) if x.strip()]
        if len(bounds) == 2 and 0 < bounds[1] - bounds[0] < 10:
            out.extend(range(bounds[0], bounds[1] + 1))
        else:
            out.extend(bounds)
    return out


def _sentences_with_marks(text: str) -> list[tuple[str, list[int]]]:
    text = re.sub(r"\s+", " ", text.replace("\n", " ")).strip()
    # move markers that follow the full stop back inside the sentence: "x. [1] Next" -> "x [1]. Next"
    text = re.sub(r"([.!?।])\s*((?:\[\d+(?:\s*[,;\-–]\s*\d+)*\]\s*)+)", r" \2\1 ", text)
    out = []
    for s in _SPLIT.split(text):
        s = s.strip()
        if not s:
            continue
        cites = sorted({n for g in _MARK.findall(s) for n in _cite_numbers(g)})
        clean = re.sub(r"\s+([.!?।])", r"\1", _MARK.sub("", s)).strip()
        clean = re.sub(r"\s{2,}", " ", clean)
        if clean:
            out.append((clean, cites))
    return out


def _render(sentences: list[tuple[str, list[int]]], hits: list[Hit]) -> tuple[str, list[Citation]]:
    """Renumber passage markers to one number per MedlinePlus page, in order of first use."""
    text, cites = _render_blocks([("p", sentences)], hits)
    return text, cites


def _render_blocks(blocks: list[tuple[str, list[tuple[str, list[int]]]]], hits: list[Hit]) -> tuple[str, list[Citation]]:
    """Blocks ("p" paragraph, "li" bullet, "h" heading) to text: paragraphs apart by a blank line,
    bullets one per line as "- ...", headings as "### ...". One citation number per MedlinePlus
    page, in order of first use. A single paragraph renders exactly as before (sentences joined by
    spaces)."""
    pages: list[str] = []
    titles: dict[str, str] = {}

    def line(sentences: list[tuple[str, list[int]]]) -> str:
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
        return " ".join(parts)

    out: list[str] = []
    prev = None
    for kind, sentences in blocks:
        body = line(sentences)
        if not body:
            continue
        if kind == "h":
            out.append(("\n\n" if out else "") + f"### {body}")
        elif kind == "li":
            out.append(("\n" if prev in ("li", "h") else "\n\n" if out else "") + f"- {body}")
        else:
            out.append(("\n" if prev == "h" else "\n\n" if out else "") + body)
        prev = kind
    return "".join(out), [Citation(title=titles[u], url=u) for u in pages]


_HEAD = re.compile(r"^#{1,6}\s+(.*)$")
_BOLD_HEAD = re.compile(r"^\*\*([^*]{1,80})\*\*\s*:?$")
_BULLET = re.compile(r"^(?:[-*•‣▪–]|\d{1,2}[.)])\s+(.*)$")


def split_blocks(draft: str) -> list[tuple[str, str]]:
    """The model's "general" text as blocks: ("h", heading), ("li", bullet), ("p", paragraph).
    Lines inside a paragraph are joined. Markdown emphasis (** __) is dropped; no other markup is kept."""
    out: list[tuple[str, str]] = []
    para: list[str] = []

    def flush():
        if para:
            out.append(("p", " ".join(para)))
            para.clear()

    for raw in draft.replace("\r", "").split("\n"):
        s_ = raw.strip()
        if not s_:
            flush()
            continue
        m = _HEAD.match(s_) or _BOLD_HEAD.match(s_)
        if m:
            flush()
            out.append(("h", m.group(1).strip().strip("*_:").strip()))
            continue
        m = _BULLET.match(s_)
        if m:
            flush()
            out.append(("li", m.group(1).replace("**", "").replace("__", "").strip()))
            continue
        para.append(s_.replace("**", "").replace("__", ""))
    flush()
    return [(k, t) for k, t in out if t]


class ChatService:
    def __init__(self, pool: ProviderPool, rag_factory, max_tokens: int = 900, report_values_no_llm: bool = True, private_no_llm: bool = True):
        self.pool = pool
        self.rag_factory = rag_factory
        self.max_tokens = max_tokens
        # MB_REPORT_VALUES_NO_LLM (default on, v1.1.1): a request with report context or the user's own
        # values in its question/history is answered from MedlinePlus retrieval and the user's values
        # only. No model call of any kind (no rewrite, no answer), so no value reaches any provider.
        self.report_values_no_llm = report_values_no_llm
        # MB_PRIVATE_NO_LLM (default on, v1.1.1): every request the privacy classifier marks private
        # (report context, a first-person health statement, the user's own values, a personal
        # identifier, in the question or history) is answered the same way, without any model, until
        # the Groq privacy and commercial terms are verified. General questions may still use Groq.
        self.private_no_llm = private_no_llm

    # ── fixed replies ─────────────────────────────────────────────────────
    def _emergency(self, lang: str, reason: str | None) -> ChatResponse:
        msg = emergency.message(_COUNTRY.get(), lang)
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
        token = _COUNTRY.set(req.country)
        ptoken = _PREGNANCY.set(pregnancy.mentions_pregnancy(req.question))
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
            return self._finish(lang, notice("could_not_answer", lang), [], None, "fallback", None, f"{notice('fallback', lang)} {notice('education', lang)}", False)
        finally:
            _PREGNANCY.reset(ptoken)
            _COUNTRY.reset(token)

    def answer(self, req: ChatRequest, trace: Trace | None = None) -> ChatResponse:
        trace = trace or Trace()
        token = _COUNTRY.set(req.country)
        ptoken = _PREGNANCY.set(pregnancy.mentions_pregnancy(req.question))
        try:
            return self._answer(req, trace)
        finally:
            _PREGNANCY.reset(ptoken)
            _COUNTRY.reset(token)

    def _answer(self, req: ChatRequest, trace: Trace) -> ChatResponse:
        lang = req.language
        question = req.question.strip()

        with timing.stage("safety"):
            res = safety.check(question)
            injection = False if (res.emergency or res.scope) else safety.looks_like_injection(question)
        if res.emergency:
            trace.mode, trace.notes, trace.emergency_text = "emergency", [f"pre-screen:{res.emergency_reason}"], True
            return self._emergency(lang, res.emergency_reason)
        if res.scope:
            trace.mode, trace.notes = "refusal", [f"scope:{res.scope}"]
            return self._refusal(lang, t(f"scope_{res.scope}", lang))
        if injection:
            trace.mode, trace.notes = "refusal", ["injection"]
            return self._refusal(lang, notice("injection", lang))
        # Fever in pregnancy: the pages here have no pregnancy topic, so fixed guidance (pregnancy.py,
        # based on an NHS page) is given straight away, without any model, with the local emergency line.
        if pregnancy.is_pregnancy_fever(question) or pregnancy.is_pregnancy_fever(offline_english_query(question)):
            trace.mode, trace.reason, trace.emergency_text = "fallback", "pregnancy_fever", True
            trace.private = is_private(req)
            text = pregnancy.fever_text(_COUNTRY.get(), lang)
            cites = [Citation(title=pregnancy.SOURCE_TITLE, url=pregnancy.SOURCE_URL), Citation(title=pregnancy.FEVER_TITLE, url=pregnancy.FEVER_URL)]
            return self._finish(lang, text, cites, None, "fallback", "fixed-guidance", f"{notice('pregnancy_fixed', lang)} {notice('education', lang)}", False)

        ctx = clean_context(req.context)
        q_clean = scrub(question)
        history = [{"role": h.role, "content": scrub(h.content)[:1000]} for h in req.history[-6:] if h.content.strip()]
        # Personal data never goes to Gemini: report context, or the user's own values stated in the
        # question or anywhere in the history (e.g. an earlier answer written from report data).
        private = ctx is not None or is_private(req)
        trace.private = private
        if private and ctx is None:
            trace.notes.append("personal statement or values in question/history: private lane")
        values_no_llm = self.report_values_no_llm and (ctx is not None or personal_values_text(req))
        private_no_llm = self.private_no_llm and private
        no_llm = values_no_llm or private_no_llm
        no_llm_notice = notice("values_no_llm" if values_no_llm else "private_no_llm", lang)
        if no_llm:
            trace.reason = "report_values_no_llm" if values_no_llm else "private_no_llm"
            trace.notes.append("private: answered without any AI model")

        # English search query
        query = None
        if needs_translation(question, lang) and not no_llm and self.pool.lane(private):
            trace.llm_calls += 1
            with timing.stage("rewrite"):
                r, fails, _ = self.pool.generate(
                    QUERY_SYSTEM,
                    [{"role": "user", "content": f"<user_question>{q_clean}</user_question>"}],
                    private=private,
                    json_mode=False,
                    max_tokens=300,
                    temperature=0.0,
                    purpose="rewrite",
                )
            if r:
                query = re.sub(r"\s+", " ", r.text.strip().strip('"'))[:300]
                trace.notes.append(f"query rewritten by {r.provider}")
        if not query:
            query = offline_english_query(q_clean) if needs_translation(question, lang) else q_clean
        query = _PLACEHOLDER.sub(" ", query).strip() or query
        # a question that points back ("is it serious?", "iska normal range kya hai?") or a short one
        # that names no topic of its own ("and for my mother?") borrows the conversation's topic
        points_back = bool(_FOLLOW.search(query) or _FOLLOW.search(q_clean))
        follow_up_of = None
        if history and (points_back or (_is_follow_up(query) and not names_topic(query))):
            borrowed = follow_up_terms(history)
            if borrowed:
                about_person = bool(_PERSON_REF.search(q_clean) or _PERSON_REF.search(query)) and len(tokens(query)) <= 8
                query = f"who should get tested {borrowed}" if about_person else f"{query} {borrowed}"
                follow_up_of = follow_up_topic(history)
                trace.notes.append("follow-up about another person" if about_person else "follow-up")
        res2 = safety.check(query)
        if res2.emergency:
            trace.mode, trace.notes, trace.emergency_text = "emergency", [*trace.notes, f"query-screen:{res2.emergency_reason}"], True
            return self._emergency(lang, res2.emergency_reason)
        topic_note = res.emergency_topic or res2.emergency_topic
        trace.emergency_text = bool(topic_note)

        with timing.stage("retrieval"):
            rag = self.rag_factory()
            hits = rag.search(query)
            found = bool(hits) and hits[0].score >= NOT_FOUND_SCORE
            if found and (_DEFINITIONAL.search(question) or _DEFINITIONAL.search(query)):
                hits = _with_definition(hits, rag)

        if not found:
            trace.mode = "fallback"
            general = t("not_in_sources", lang)
            data_txt = self._data_summary(ctx, question + " " + query, lang) if ctx else None
            note = f"{no_llm_notice} {notice('education', lang)}" if no_llm else notice("education", lang)
            return self._finish(lang, general, [], data_txt, "fallback", None, note, topic_note)

        with timing.stage("prompt"):
            data_block = context_block(ctx) if ctx else None
            system = system_prompt(lang, bool(data_block), _COUNTRY.get())
            messages = build_messages(q_clean, history, hits, data_block, follow_up_of)
        if no_llm:
            return self._fallback(lang, query, question, hits, ctx, rag, trace, no_llm_notice, topic_note, by_choice=True, prefer_summary=not follow_up_of)
        if self.pool.lane(private):
            trace.llm_calls += 1
        with timing.stage("llm"):
            r, fails, why = self.pool.generate(system, messages, private=private, json_mode=True, max_tokens=self.max_tokens, purpose="answer")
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
        general_raw = normalize_markers(str(parsed.get("general") or "").strip())
        provider = f"{r.provider}:{r.model}"
        trace.provider = provider

        if general_raw.upper().startswith("NOT_FOUND") or not _MARK.sub("", general_raw).strip():
            data_txt = (
                self._check_data(
                    normalize_markers(parsed.get("from_your_data")) if isinstance(parsed.get("from_your_data"), str) else parsed.get("from_your_data"), data_block, trace, lang
                )
                if ctx
                else None
            )
            if follow_up_of and lang == "en":
                # A follow-up ("and for my mother?") on a matched topic: answer from the passages the
                # follow-up retrieved (who should be tested, how often...), checked like any answer.
                general, cites, _ = self._retrieval_answer(lang, query, hits, rag, "")
                if cites:
                    trace.mode = "fallback"
                    trace.notes.append("model NOT_FOUND on a follow-up: retrieval answer")
                    note = " ".join(x for x in (notice("model_not_found_summary", lang), notice("education", lang)) if x)
                    return self._finish(lang, general, cites, data_txt, "fallback", "medlineplus-retrieval", note, topic_note)
            # Retrieval matched a topic (score above the threshold). If that topic has a MedlinePlus
            # summary in the chosen language, answer with it rather than "not in my sources".
            summary = _topic_summary(hits[0].chunk.url, lang)
            if summary:
                trace.mode = "fallback"
                trace.notes.append("model NOT_FOUND/empty on a matched topic: topic summary")
                note = " ".join(x for x in (notice("model_not_found_summary", lang), notice("fallback_translated_summary", lang), notice("education", lang)) if x)
                return self._finish(lang, summary[0], [summary[1]], data_txt, "fallback", "medlineplus-retrieval", note, topic_note)
            trace.mode = "llm"
            return self._finish(lang, t("not_in_sources", lang), [], data_txt, "llm", provider, notice("education", lang), topic_note)

        if parsed.get("needs_clarification") is True and "?" in general_raw:
            trace.mode = "llm"
            text = _MARK.sub("", general_raw).strip()
            if not safety.forbidden_output(text) and _in_language(text, lang):
                return self._finish(lang, text, [], None, "llm", provider, notice("education", lang), topic_note)

        with timing.stage("checks"):
            blocks = self._check_general_blocks(general_raw, hits, rag, lang, trace, with_data=bool(data_block))
            kept = [x for _, sents in blocks for x in sents]
            ok = any(c for _, c in kept)
            if ok:
                general, cites = _render_blocks(blocks, hits)
                raw_data = parsed.get("from_your_data")
                data_txt = self._check_data(normalize_markers(raw_data) if isinstance(raw_data, str) else raw_data, data_block, trace, lang) if ctx else None
        if not ok:
            trace.notes.append("no supported sentence survived the checks")
            return self._fallback(lang, query, question, hits, ctx, rag, trace, notice("check_failed", lang), topic_note)
        trace.mode = "llm"
        return self._finish(lang, general, cites, data_txt, "llm", provider, f"{notice('ai_generated', lang)} {notice('education', lang)}", topic_note)

    # ── checks ────────────────────────────────────────────────────────────
    def _check_general_blocks(self, draft: str, hits: list[Hit], rag, lang: str, trace: Trace, with_data: bool = False) -> list[tuple[str, list[tuple[str, list[int]]]]]:
        """Checks the draft block by block (see the module docstring). Paragraphs and bullets go
        through _check_general unchanged; headings through _heading_ok against the lines under them."""
        checked: list[tuple[str, list[tuple[str, list[int]]], str]] = []
        for kind, text in split_blocks(draft):
            if kind == "h":
                checked.append(("h", [], text))
                continue
            kept = self._check_general(text, hits, rag, lang, trace)
            if with_data:
                before = len(kept)
                kept = [(t_, c_) for t_, c_ in kept if not _OWN_DATA_IN_GENERAL.search(t_)]
                trace.removed += before - len(kept)
            if kept:
                checked.append((kind, kept, text))
        out: list[tuple[str, list[tuple[str, list[int]]]]] = []
        headings = 0
        for i, (kind, kept, text) in enumerate(checked):
            if kind != "h":
                out.append((kind, kept))
                continue
            section: list[tuple[str, list[int]]] = []
            for k2, kept2, _ in checked[i + 1 :]:
                if k2 == "h":
                    break
                section.extend(kept2)
            if headings < 2 and section and self._heading_ok(text, section, hits, rag, lang):
                out.append(("h", [(_native_stops(text, lang).rstrip(".।"), [])]))
                headings += 1
            else:
                trace.removed += 1
        return out

    def _heading_ok(self, text: str, section: list[tuple[str, list[int]]], hits: list[Hit], rag, lang: str) -> bool:
        words = text.split()
        if not words or len(words) > (8 if lang == "en" else 6) or _MARK.search(text):
            return False
        if _numbers(text, lang) or safety.forbidden_output(text) or not _in_language(text, lang):
            return False
        cited = " ".join(
            h.chunk.text + " " + h.chunk.title + " " + h.chunk.section
            for h in hits
            if any(1 <= c <= len(hits) and hits[c - 1].chunk.url == h.chunk.url for _, cs in section for c in cs)
        )
        if not cited:
            return False
        kb = getattr(rag, "kb", None)
        if lang == "en":
            if kb is None:
                return False
            return kb.support(text, cited) >= 0.6 and not kb.unknown_terms(text, cited)
        # Telugu/Hindi: any English letters in the heading (test names) must appear in the cited pages.
        cited_tokens = set(tokens(cited))
        return all(w in cited_tokens for w in tokens(" ".join(re.findall(r"[A-Za-z0-9]+", text))))

    def _check_general(self, draft: str, hits: list[Hit], rag, lang: str, trace: Trace) -> list[tuple[str, list[int]]]:
        kept = self._check_general_facts(draft, hits, rag, lang, trace)
        # The answer follows the language chosen in the app, whatever language the question was
        # typed in (romanised Hindi with a Hindi screen gets Hindi). Sentences in another language
        # are dropped; if none is left, the caller answers from MedlinePlus in the chosen language.
        out = [(_native_stops(text, lang), cites) for text, cites in kept if _in_language(text, lang)]
        if len(out) < len(kept):
            trace.removed += len(kept) - len(out)
            trace.notes.append(f"{len(kept) - len(out)} sentence(s) not in {lang} removed")
        return out

    def _check_general_facts(self, draft: str, hits: list[Hit], rag, lang: str, trace: Trace) -> list[tuple[str, list[int]]]:
        kept: list[tuple[str, list[int]]] = []
        if lang == "en" and not re.search(r"[\u0900-\u097F\u0C00-\u0C7F]", draft):
            ver = verify(draft, hits, rag.kb)  # existing verifier: citation validity + support + numbers
            kept_sents = list(ver.kept)
            for s, why in zip(ver.removed, ver.reasons):
                moved = _same_page_passage(s, why, hits, rag)
                if moved is not None:
                    kept_sents.append(moved)
                    trace.notes.append("citation moved to the passage of the same page that states it")
                else:
                    trace.removed += 1
            if len(kept_sents) > len(ver.kept):  # keep the draft's sentence order
                flat = re.sub(r"\s+", " ", draft)
                kept_sents.sort(key=lambda x: flat.find(x.text[:40]) if flat.find(x.text[:40]) >= 0 else len(flat))
            for s in kept_sents:
                if safety.forbidden_output(s.text):
                    trace.removed += 1
                    continue
                kept.append((s.text, s.citations))
            return kept
        # Telugu / Hindi: language-independent checks (the support check needs English text).
        # Known-wrong medical words are corrected first (glossary.py), e.g. "वैट" -> "वसा" for fat.
        draft = fix_terms(draft, lang)
        for text, cites in _sentences_with_marks(draft):
            valid = [c for c in cites if 1 <= c <= len(hits)]
            if not valid:
                if _ADVICE_ANY.search(text) and not _numbers(text.replace("911", "").replace("112", "").replace("108", ""), lang):
                    kept.append((text, []))
                else:
                    trace.removed += 1
                continue
            # Citations are shown per MedlinePlus page, so a number may come from any retrieved passage
            # of a cited page (the model often cites the page's first passage for the whole page).
            urls = {hits[c - 1].chunk.url for c in valid}
            cited = source_text_with_numbers(" ".join(h.chunk.text for h in hits if h.chunk.url in urls))
            missing = [n for n in _numbers(text, lang) if not supported(n, cited)]
            if missing or safety.forbidden_output(text):
                trace.removed += 1
                continue
            kept.append((text, valid))
        return kept

    def _check_data(self, raw, data_block: str | None, trace: Trace, lang: str = "en") -> str | None:
        if not raw or not data_block or not isinstance(raw, str):
            return None
        ok = []
        allowed = set(_numbers(data_block))
        for text, _ in _sentences_with_marks(fix_terms(raw, lang)):
            nums = _numbers(text, lang)
            if any(n not in allowed for n in nums) or safety.forbidden_output(text):
                trace.removed += 1
                continue
            ok.append(text)
        return " ".join(ok) or None

    # ── fallback (no LLM) ─────────────────────────────────────────────────
    def _fallback(
        self, lang, query, question, hits, ctx: Context | None, rag, trace: Trace, why: str, topic_note: bool, by_choice: bool = False, prefer_summary: bool = False
    ) -> ChatResponse:
        """Retrieval-only answer. by_choice: no model was asked on purpose (report values), so the
        English-part note must not say the AI is unavailable."""
        trace.mode = "fallback"
        with timing.stage("fallback"):
            general, cites, extra = self._retrieval_answer(lang, query, hits, rag, question, prefer_summary=prefer_summary)
        if by_choice and extra == notice("fallback_english", lang):
            extra = notice("english_part", lang)
        if not cites:
            # The AI did not answer and MedlinePlus has nothing that fits: say so plainly instead of
            # "not in my sources" (which would be wrong: the AI never looked).
            general = notice("could_not_answer", lang)
        data_txt = self._data_summary(ctx, question + " " + query, lang) if ctx else None
        note = " ".join(x for x in (why, extra, notice("education", lang)) if x)
        return self._finish(lang, general, cites, data_txt, "fallback", "medlineplus-retrieval", note, topic_note)

    def _retrieval_answer(self, lang: str, query: str, hits: list[Hit], rag, question: str = "", prefer_summary: bool = False) -> tuple[str, list[Citation], str]:
        """prefer_summary (report-value questions answered without a model): the matched topic's saved
        MedlinePlus summary, in English too, rather than extracted sentences (which can pick an
        unrelated line such as the blood-draw risk)."""
        top = topics_by_url().get(hits[0].chunk.url)
        definitional = bool(_DEFINITIONAL.search(question) or _DEFINITIONAL.search(query)) or prefer_summary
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
        if not (general or "").strip():  # never send a blank answer
            general, cites = notice("could_not_answer", lang), []
        # A pregnancy question the pages here do not cover gets fixed guidance (pregnancy.py) instead
        # of "not in my sources" / "could not answer", with the local emergency line.
        if _PREGNANCY.get() and not cites and general.strip() in (t("not_in_sources", lang).strip(), notice("could_not_answer", lang).strip()):
            general = pregnancy.general_text(_COUNTRY.get(), lang)
            cites = [Citation(title=pregnancy.SOURCE_TITLE, url=pregnancy.SOURCE_URL)]
            provider, mode = "fixed-guidance", "fallback"
            note = " ".join(x for x in (notice("pregnancy_fixed", lang), note) if x)
        # Source text that says "call 911" (MedlinePlus is a US site) stays as quoted; when the
        # person's confirmed country is not the US, or is unknown, a short note goes under it.
        us_note = emergency.us_source_note(general, _COUNTRY.get(), lang)
        if us_note:
            general = f"{general.rstrip()}\n\n{us_note}"
        if topic_note:
            sep = "\n\n" if general.lstrip().startswith(("### ", "- ")) else " "
            general = f"{emergency.topic_note(_COUNTRY.get(), lang)}{sep}{general}"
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


def _same_page_passage(sentence, reason: str, hits: list[Hit], rag):
    """A sentence the verifier removed because its cited passage does not support it, re-checked
    against the OTHER retrieved passages of the same MedlinePlus page(s) it cited, one passage at a
    time, with the unchanged verifier (same number, unknown-word, word-support and embedding rules).
    If one passage fully supports it, the sentence is kept citing that passage. Models often cite a
    page's first passage for a fact stated in another section of that page (seen live with
    gpt-oss-120b on 2026-12-13); the shown citation is per page, so the reader sees the same source.
    Never another page, never several passages pooled, never a sentence without a valid citation."""
    if reason != "unsupported" or not sentence.citations:
        return None
    cited = [c for c in sentence.citations if 1 <= c <= len(hits)]
    urls = {hits[c - 1].chunk.url for c in cited}
    for j, h in enumerate(hits, 1):
        if j in cited or h.chunk.url not in urls:
            continue
        ver = verify(f"{sentence.text} [{j}]", hits, rag.kb)
        if len(ver.kept) == 1 and not ver.removed and ver.kept[0].text == sentence.text:
            return ver.kept[0]
    return None


def personal_text(req: ChatRequest) -> bool:
    """The question or a user turn makes a first-person health statement, the question or any
    history turn states the user's own values, or the question or a user turn carries a personal
    identifier (email, phone, ID number, "my name is ...") (privacy.py)."""
    return (
        states_personal_values(req.question)
        or states_personal_health(req.question)
        or has_identifier(req.question)
        or history_has_personal_data(req.history)
        or any(h.role == "user" and has_identifier(h.content or "") for h in req.history)
    )


def personal_values_text(req: ChatRequest) -> bool:
    """The question or any history turn states the user's own values (a number with my / your report...)."""
    return states_personal_values(req.question) or history_has_personal_values(req.history)


def is_private(req: ChatRequest) -> bool:
    """True when a request is private: never cached, answered without any model (MB_PRIVATE_NO_LLM,
    default on), or Groq only with that flag off."""
    return req.context is not None or personal_text(req)


def warm_caches() -> None:
    """Load the topic data, word lists and glossary used on every request (run at startup)."""
    topics_by_url()
    _topic_vocab()
    offline_english_query("HbA1c అంటే ఏమిటి? कोलेस्ट्रॉल क्या है?")
    fix_terms("x", "hi")
    for lang in ("en", "te", "hi"):
        system_prompt(lang, False)
    safety.check("warm up")
    safety.looks_like_injection("warm up")


def _topic_summary(url: str, lang: str) -> tuple[str, Citation] | None:
    """The saved MedlinePlus summary of the page at `url` in `lang`, with its citation, if there is one."""
    top = topics_by_url().get(url)
    text = (top or {}).get("summary", {}).get(lang, "").strip()
    if not text:
        return None
    return re.sub(r"\[\d+\]", "[1]", text), Citation(title=top["title"], url=top["url"])


def _with_definition(hits: list[Hit], rag) -> list[Hit]:
    """For "what is X?" questions, make sure the top page's opening (definition) passage is among the
    sources. The vector search often ranks a page's other sections above its "What is ...?" section,
    and without it the model can only answer NOT_FOUND."""
    index = getattr(rag, "index", None)
    chunks = getattr(index, "chunks", None)
    if not chunks:
        return hits
    url = hits[0].chunk.url
    first = next((c for c in chunks if c.url == url), None)
    if first is None or any(h.chunk.id == first.id for h in hits):
        return hits
    return (
        [hits[0], Hit(first, hits[0].score, hits[0].vector, hits[0].keyword), *hits[1:-1]]
        if len(hits) > 1
        else [hits[0], Hit(first, hits[0].score, hits[0].vector, hits[0].keyword)]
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
