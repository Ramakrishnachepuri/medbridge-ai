"""The MedBridge agent as a LangGraph state graph.

    extract -> retrieve -> safety --(emergency / out of scope)--> respond
                                  \\-> generate -> verify -> translate -> respond

* extract:   detects the language, lab tests and medicines in the question, links them to the
             user's report values when a report is open, and builds an English search query.
* retrieve:  hybrid search over the cached MedlinePlus sections.
* safety:    emergency detection and the scope guard (no diagnosis, prescribing or dosing).
* generate:  extractive writer (offline) or the LLM, citing a source after every sentence.
* verify:    every claim must cite a retrieved source that supports it, or it is removed.
* translate: Telugu or Hindi when asked (LLM only), checked by a sanity test, labelled as
             machine translated.
"""

from __future__ import annotations

import re
import time
from typing import Any, TypedDict

from langgraph.graph import END, StateGraph

from .. import safety as safety_mod
from ..config import get_settings
from ..i18n import t
from ..knowledge.store import Hit, KnowledgeBase, get_kb
from ..llm.providers import LLMError, get_provider
from ..models import AgentStep, AssistantAnswer, Citation, LabValue, Sentence
from ..reports.catalog import catalog, match_test, norm_name
from .translate import back_translate, detect_lang, glossary_query, question_to_english, sanity_check, translate_with_llm
from .verify import verify
from .writer import ExtractiveWriter, LLMWriter

NOT_FOUND_SCORE = 0.33


class State(TypedDict, total=False):
    question: str
    lang: str
    report: list[LabValue] | None
    query: str
    tests: list[str]
    report_facts: list[str]
    hits: list[Hit]
    safety: safety_mod.SafetyResult
    draft: str
    verification: Any
    answer: AssistantAnswer
    steps: list[AgentStep]
    english_answer: str


def _step(state: State, node: str, detail: str, t0: float) -> list[AgentStep]:
    return [*state.get("steps", []), AgentStep(node=node, detail=detail, ms=int((time.perf_counter() - t0) * 1000))]


class MedBridgeAgent:
    def __init__(self, provider_name: str | None = None, kb: KnowledgeBase | None = None):
        self.settings = get_settings()
        self.kb = kb or get_kb()
        self.provider = get_provider(provider_name)
        self.provider_name = self.provider.name if self.provider else "offline"
        self.graph = self._build()

    # ── nodes ──────────────────────────────────────────────────────────────
    def extract(self, state: State) -> State:
        t0 = time.perf_counter()
        q = state["question"].strip()
        qlang = detect_lang(q)
        query = q
        how = "English question"
        if qlang != "en":
            if self.provider:
                try:
                    query = question_to_english(self.provider, q)
                    how = f"{qlang} question translated to English by the LLM for search"
                except LLMError:
                    query = glossary_query(q)
                    how = f"{qlang} question mapped with the offline glossary (LLM unavailable)"
            else:
                query = glossary_query(q)
                how = f"{qlang} question mapped to English search terms with the offline glossary"
        # lab tests named in the question (word n-grams against the catalog aliases)
        words = re.findall(r"[A-Za-z0-9]+(?:-[A-Za-z0-9]+)?", query)
        tests: list[str] = []
        used: set[int] = set()
        for n in (3, 2, 1):
            for i in range(len(words) - n + 1):
                span = set(range(i, i + n))
                cand = " ".join(words[i : i + n])
                if span & used or len(cand) < 2 or cand.lower() in ("is", "it", "in", "na", "k", "hb"):
                    continue
                m = match_test(cand)
                if m and (n > 1 or cand.lower() in m.aliases or norm_name(cand) in m.aliases):
                    used |= span
                    if m.id not in tests:
                        tests.append(m.id)
        facts: list[str] = []
        for v in state.get("report") or []:
            if v.test_id and v.test_id in tests and v.ref is not None:
                verdict = {"high": "above", "low": "below", "normal": "within"}.get(v.flag)
                if verdict:
                    facts.append(f"Your report shows {v.name} {v.value_text} {v.unit}".rstrip() + f", which is {verdict} the report's range ({v.ref.text}).")
        cat = catalog()
        extra: list[str] = []
        for x in tests:
            for term in (cat[x].name, *cat[x].aliases[:4]):
                if term.lower() not in query.lower() and term not in extra and len(term) > 2:
                    extra.append(term)
        expanded = " ".join([query, *extra])
        detail = f"{how}; tests: {', '.join(cat[x].name for x in tests) or 'none'}" + (f"; {len(facts)} linked to your report" if facts else "")
        return {"query": expanded, "tests": tests, "report_facts": facts, "steps": _step(state, "extract", detail, t0)}

    def retrieve(self, state: State) -> State:
        t0 = time.perf_counter()
        hits = self.kb.search(state["query"], k=self.settings.retrieval_k)
        detail = ", ".join(f"{h.chunk.title} ({h.score:.2f})" for h in hits[:3])
        return {"hits": hits, "steps": _step(state, "retrieve", detail, t0)}

    def safety(self, state: State) -> State:
        t0 = time.perf_counter()
        res = safety_mod.check(state["question"])
        if not res.blocked and state["query"] != state["question"]:
            res2 = safety_mod.check(state["query"])  # also check the English rendering
            if res2.blocked:
                res = res2
        detail = (
            f"EMERGENCY ({res.emergency_reason})"
            if res.emergency
            else f"out of scope: {res.scope}"
            if res.scope
            else "ok" + (" (emergency topic, note added)" if res.emergency_topic else "")
        )
        return {"safety": res, "steps": _step(state, "safety", detail, t0)}

    def generate(self, state: State) -> State:
        t0 = time.perf_counter()
        hits = state["hits"]
        if not hits or hits[0].score < NOT_FOUND_SCORE:
            return {"draft": "NOT_FOUND", "steps": _step(state, "generate", f"best source score {hits[0].score if hits else 0:.2f} is below {NOT_FOUND_SCORE}, not answering", t0)}
        if self.provider:
            writer = LLMWriter(self.provider)
            try:
                draft = writer.write(state["query"], hits)
                detail = f"{self.provider.model}, {writer.last_reply.ms} ms, {writer.last_reply.completion_tokens} tokens"
            except LLMError as exc:
                draft = ExtractiveWriter().write(state["query"], hits, self.kb._df, len(self.kb.chunks))
                detail = f"LLM unavailable ({exc.__class__.__name__}); used the extractive writer"
        else:
            draft = ExtractiveWriter().write(state["query"], hits, self.kb._df, len(self.kb.chunks))
            detail = "extractive writer (offline, no LLM)"
        return {"draft": draft, "steps": _step(state, "generate", detail, t0)}

    def verify_citations(self, state: State) -> State:
        t0 = time.perf_counter()
        draft = state["draft"]
        if draft.strip().upper().startswith("NOT_FOUND"):
            return {"verification": None, "steps": _step(state, "verify", "nothing to verify (not found)", t0)}
        ver = verify(draft, state["hits"], self.kb)
        detail = f"{len(ver.kept)} of {ver.total} sentences kept"
        if ver.removed:
            detail += f"; removed: {', '.join(ver.reasons)}"
        return {"verification": ver, "steps": _step(state, "verify", detail, t0)}

    def translate(self, state: State) -> State:
        """Builds the final answer. Translates it when Telugu or Hindi was asked for."""
        t0 = time.perf_counter()
        lang = state["lang"]
        ver = state.get("verification")
        hits = state.get("hits", [])
        base = dict(
            question=state["question"],
            lang=lang,
            disclaimer=t("disclaimer", lang),
            provider=self.provider_name,
            model=self.provider.model if self.provider else "extractive (no LLM)",
        )
        if ver is None or not ver.kept or all(not s.citations for s in ver.kept):
            ans = AssistantAnswer(kind="not_found", answer=t("not_in_sources", lang), machine_translated=lang != "en", removed=ver.removed if ver else [], **base)
            return {"answer": ans, "steps": _step(state, "translate", "no supported sentences: honest not-found reply", t0)}
        used = sorted({c for s in ver.kept for c in s.citations})
        renumber = {old: i + 1 for i, old in enumerate(used)}
        sentences = [Sentence(text=s.text, citations=[renumber[c] for c in s.citations], supported=True, support_score=s.support_score) for s in ver.kept]
        citations = [
            Citation(n=renumber[c], url=hits[c - 1].chunk.url, title=hits[c - 1].chunk.title, section=hits[c - 1].chunk.section, excerpt=hits[c - 1].chunk.text[:600]) for c in used
        ]
        english = " ".join(s.text + "".join(f" [{c}]" for c in s.citations) for s in sentences)
        facts = state.get("report_facts") or []
        answer_text = " ".join([*facts, english]) if facts else english
        note = ""
        machine = False
        if lang != "en":
            if self.provider:
                try:
                    tr = translate_with_llm(self.provider, answer_text, lang)
                    chk = sanity_check(answer_text, tr, lang)
                    if chk.ok:  # only pay for the back-translation when the cheap checks pass
                        back = back_translate(self.provider, tr)
                        sim = self.kb.max_similarity(re.sub(r"\[\d+\]", "", answer_text), [re.sub(r"\[\d+\]", "", back)])
                        chk = sanity_check(answer_text, tr, lang, roundtrip=sim)
                    if chk.ok:
                        answer_text, machine = tr, True
                        note = f"translated to {lang} by {self.provider.model}; checks passed (script {chk.script_ratio:.0%}, round trip {chk.roundtrip_similarity})"
                    else:
                        answer_text = f"{t('translation_failed', lang)}\n\n{answer_text}"
                        note = f"translation failed the checks (script {chk.script_ratio:.0%}, other script chars {chk.mixed_script_chars}, round trip {chk.roundtrip_similarity}, markers {chk.markers_preserved}, numbers {chk.numbers_preserved}); showing English"
                except LLMError:
                    answer_text = f"{t('english_only', lang)}\n\n{answer_text}"
                    note = "LLM unavailable for translation; showing English"
            else:
                answer_text = f"{t('english_only', lang)}\n\n{answer_text}"
                note = "offline mode cannot translate free text; showing English with a note"
        if state["safety"].emergency_topic:
            answer_text = f"{t('emergency_topic_note', lang)}\n\n{answer_text}"
        ans = AssistantAnswer(
            kind="answer",
            answer=answer_text,
            sentences=sentences,
            citations=citations,
            removed=ver.removed,
            emergency=t("emergency_topic_note", lang) if state["safety"].emergency_topic else None,
            machine_translated=machine,
            **base,
        )
        return {"answer": ans, "english_answer": english, "steps": _step(state, "translate", note or "English, no translation needed", t0)}

    def respond_blocked(self, state: State) -> State:
        t0 = time.perf_counter()
        lang = state["lang"]
        res = state["safety"]
        base = dict(
            question=state["question"],
            lang=lang,
            disclaimer=t("disclaimer", lang),
            provider=self.provider_name,
            model=self.provider.model if self.provider else "extractive (no LLM)",
            machine_translated=lang != "en",
        )
        if res.emergency:
            text = f"{t('emergency_title', lang)} {t('emergency_body', lang)}"
            ans = AssistantAnswer(kind="emergency", answer=text, emergency=text, safety_reason=res.emergency_reason, **base)
        else:
            ans = AssistantAnswer(kind="refusal", answer=t(f"scope_{res.scope}", lang), safety_reason=res.scope, **base)
        return {"answer": ans, "steps": _step(state, "respond", f"{ans.kind} reply from fixed safety text, no model involved", t0)}

    # ── graph ──────────────────────────────────────────────────────────────
    def _build(self):
        g = StateGraph(State)
        g.add_node("extract", self.extract)
        g.add_node("retrieve", self.retrieve)
        g.add_node("safety", self.safety)
        g.add_node("generate", self.generate)
        g.add_node("verify", self.verify_citations)
        g.add_node("translate", self.translate)
        g.add_node("respond_blocked", self.respond_blocked)
        g.set_entry_point("extract")
        g.add_edge("extract", "retrieve")
        g.add_edge("retrieve", "safety")
        g.add_conditional_edges("safety", lambda s: "blocked" if s["safety"].blocked else "ok", {"blocked": "respond_blocked", "ok": "generate"})
        g.add_edge("generate", "verify")
        g.add_edge("verify", "translate")
        g.add_edge("translate", END)
        g.add_edge("respond_blocked", END)
        return g.compile()

    def ask(self, question: str, lang: str = "en", report: list[LabValue] | None = None) -> AssistantAnswer:
        out = self.graph.invoke({"question": question, "lang": lang, "report": report, "steps": []})
        ans: AssistantAnswer = out["answer"]
        ans.steps = out["steps"]
        return ans
