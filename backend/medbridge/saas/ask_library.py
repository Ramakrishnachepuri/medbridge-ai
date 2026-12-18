"""Ask MedBridge for patients (M9 UAT-02): relevant, de-duplicated answers from the MedlinePlus library.

The patient route asks this module, never the doctor assistant's raw passage search. Order:

1. Topic first. The question is matched against the topic names patients use, in English, Telugu,
   Hindi and romanised forms (data/topics.json plus data/symptom_topics.json for fever, headache,
   cough and chest pain). A matched topic answers from its own MedlinePlus page only: in English from
   the page section that fits the question (what it is, causes, symptoms, treatment, results ...), in
   Telugu and Hindi from the page's prewritten summary.
2. No topic: an English question is searched (FAISS with the hosted index, or keyword BM25) and a
   passage only counts when it really contains the question's own subject words (one of them in its
   title or section). Otherwise the library does not cover the question. A Telugu or Hindi question
   with no topic is not covered (the search model only reads English).
3. Every passage is cleaned before use (list items that the page parser stored twice, agency credit
   lines), list introductions are joined to their items, and near-identical sentences are removed
   inside a passage and across the whole answer.

4. Pregnancy (v1.1.1, data/pregnancy_guidance.json): fever in pregnancy gets fixed NHS-based guidance
   with the confirmed country's emergency line, and any other pregnancy question the library does not
   cover gets the fixed general pregnancy guidance. An urgent topic (chest pain, heart attack, stroke)
   starts with the emergency line, and a MedlinePlus quote that says 911 gets the local-number note
   (data/emergency.json, the same rules as v1.1.1).

Nothing here calls an LLM; the answer only quotes MedlinePlus (or the topic summary written from it).
"""

from __future__ import annotations

import json
import math
import re
from dataclasses import dataclass
from functools import lru_cache

from .settings import REPO_ROOT

CORPUS_FILES = (REPO_ROOT / "data" / "corpus" / "medlineplus.jsonl", REPO_ROOT / "data" / "corpus" / "medlineplus-symptoms.jsonl")
TOPIC_FILES = (REPO_ROOT / "data" / "topics.json", REPO_ROOT / "data" / "symptom_topics.json")
PREGNANCY_PATH = REPO_ROOT / "data" / "pregnancy_guidance.json"
AI_LABEL = "AI draft"
DISCLAIMER = "AI draft from the reference library. Not a substitute for clinical judgement."
VECTOR_MIN_SCORE = 0.33
KEYWORD_MIN_SCORE = 2.5
MAX_SENTENCES = 4
ENGLISH_NOTE = {
    "en": "",
    "te": "ఈ సమాచారం MedlinePlus నుండి ఆంగ్లంలోనే చూపిస్తున్నాం.",
    "hi": "यह जानकारी MedlinePlus से अंग्रेज़ी में ही दिखाई गई है।",
}

_STOP = set(
    "a an and are as at be been but by can could do does for from had has have how i if in into is it its me my of on or our should so than that the their "
    "them then there these they this to was we were what when which who why will with would you your about after before more most much many any some other "
    "such also may might very patient doctor".split()
)
# Words that ask something about a subject but do not name one ("what causes ...", "how to treat ...").
_GENERIC_WORDS = (
    "cause causes caused reason reasons symptom symptoms sign signs treat treatment treatments treated cure manage relief relieve ease reduce lower "
    "prevent avoid mean means meaning normal high low level levels value values range result results test tests tested testing check checked "
    "get got go happen happens need needed know tell explain define definition common type types kind kinds good bad serious worry help long "
    "often take taking feel feeling start started stop work works body people person someone child children baby kid kids son daughter mother father "
    "old age adult adults man woman men women day days week weeks time times give make way ways thing things"
)
_INDIC = re.compile(r"[\u0900-\u097f\u0c00-\u0c7f]")
_ZW = re.compile(r"[\u200c\u200d]")
_SENT = re.compile(r"(?<=[.!?])\s+")
_CREDIT = re.compile(r"^(?:NIH|CDC|FDA|NLM|AHRQ|HHS)\s*:|^Learn more about laboratory tests")
_SPACE_PUNCT = re.compile(r"\s+([,.;:!?)])")
# Named conditions that are not the topic their last word names ("dengue fever" is not the Fever page,
# "whooping cough" is not the Cough page). The library has no page for them, so the answer is "not
# covered" (M9 Ask verification), in English, romanised, Telugu and Hindi.
OTHER_CONDITIONS = frozenset(
    _ZW.sub("", w)
    for w in "dengue dengu typhoid malaria malarial chikungunya yellow scarlet hay rheumatic glandular valley lassa ebola zika whooping kennel ".split()
    + ["డెంగ్యూ", "డెంగీ", "డెంగ్యు", "టైఫాయిడ్", "మలేరియా", "చికున్‌గున్యా", "చికున్గున్యా", "डेंगू", "डेंगी", "टाइफाइड", "मलेरिया", "चिकनगुनिया", "पीला", "काली"]
)


def tok(t: str) -> list[str]:
    """Same tokens as the doctor assistant's keyword search (clinical_ai._tok)."""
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


GENERIC = frozenset(tok(_GENERIC_WORDS))


# ---------------------------------------------------------------- cleaning and sentences
def _norm_line(s: str) -> str:
    return _SPACE_PUNCT.sub(r"\1", " ".join(s.split()))


def clean_lines(text: str) -> list[str]:
    """The passage's lines with exact repeats and agency credit lines removed. The cached lab-test pages
    store every nested list item twice (once inside its parent item, once on its own)."""
    out: list[str] = []
    seen: set[str] = set()
    for raw in text.split("\n"):
        ln = _norm_line(raw)
        if not ln or _CREDIT.match(ln):
            continue
        key = ln.lower()
        if key in seen:
            continue
        seen.add(key)
        out.append(ln)
    return out


def _item(s: str) -> str:
    s = s.rstrip(" .;,")
    return s[0].lower() + s[1:] if len(s) > 1 and s[0].isupper() and s[1].islower() else s


def sentences(text: str) -> list[str]:
    """Readable sentences: a line that ends with ':' is joined to the list items under it
    ('Causes include: asthma, allergies, smoking.'); a ':' line with no items is dropped."""
    lines = clean_lines(text)
    out: list[str] = []
    i = 0
    while i < len(lines):
        sents = [s.strip() for s in _SENT.split(lines[i]) if s.strip()]
        i += 1
        if sents and sents[-1].endswith(":"):
            items = []
            while i < len(lines) and not re.search(r"[.!?]$", lines[i]) and not lines[i].endswith(":") and len(items) < 8:
                items.append(_item(lines[i]))
                i += 1
            if items:
                sents[-1] = f"{sents[-1]} {', '.join(items)}."
            else:
                sents.pop()
        out.extend(s for s in sents if len(s) >= 20 and not s.endswith(":"))
    return dedupe(out)


def near_duplicate(a: str, b: str) -> bool:
    """Same sentence in other words: most words shared, or one sentence is inside the other."""
    ta, tb = set(tok(a)), set(tok(b))
    if not ta or not tb:
        return a.strip().lower() == b.strip().lower()
    inter = len(ta & tb)
    return inter / len(ta | tb) >= 0.8 or (min(len(ta), len(tb)) >= 4 and inter / min(len(ta), len(tb)) >= 0.9)


def dedupe(sents: list[str], keep: list[str] | None = None) -> list[str]:
    kept = list(keep or [])
    out: list[str] = []
    for s in sents:
        if any(near_duplicate(s, k) for k in kept):
            continue
        kept.append(s)
        out.append(s)
    return out


# ---------------------------------------------------------------- library
@dataclass
class Passage:
    url: str
    title: str
    section: str
    text: str
    toks: list[str]
    head: set[str]


@lru_cache
def passages() -> tuple[Passage, ...]:
    out = []
    for path in CORPUS_FILES:
        for line in path.read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            r = json.loads(line)
            if r["section"].lower().startswith(("other names", "references")):
                continue
            text = "\n".join(clean_lines(r["text"]))
            out.append(Passage(r["url"], r["title"], r["section"], text, tok(r["title"] + " " + r["section"] + " " + text), set(tok(r["title"] + " " + r["section"]))))
    return tuple(out)


def _norm_en(t: str) -> str:
    return " " + " ".join(re.findall(r"[a-z0-9]+", t.lower())) + " "


def _norm_indic(t: str) -> str:
    return " ".join(_ZW.sub("", t).split())


@lru_cache
def topics() -> tuple[dict, ...]:
    out: list[dict] = []
    for path in TOPIC_FILES:
        for t in json.loads(path.read_text(encoding="utf-8"))["topics"]:
            al = t.get("aliases", {})
            en = sorted({_norm_en(a).strip() for a in [t["title"], *al.get("en", [])] if _norm_en(a).strip()}, key=lambda a: (-len(a), a))
            ind = sorted({_norm_indic(a) for lang in ("te", "hi") for a in al.get(lang, []) if len(_norm_indic(a)) >= 2}, key=lambda a: (-len(a), a))
            out.append({**t, "_en": en, "_in": ind})
    return tuple(out)


def _names_other_condition(prev: str | None) -> bool:
    """The word right before the topic name makes it another condition the library has no page for
    ('dengue fever', 'whooping cough', 'డెంగ్యూ జ్వరం'). Words like 'high', 'mild', 'tez' or 'tension' do not."""
    return bool(prev) and _ZW.sub("", prev) in OTHER_CONDITIONS


def match_topics(question: str) -> list[dict]:
    """Topics the question names, most specific first (the longest alias wins: 'type 2 diabetes' over
    'diabetes', 'cholesterol test' over 'cholesterol'). At most two, with no overlapping words."""
    qe, qi = _norm_en(question), _norm_indic(question)
    found: list[tuple[int, int, str, int, int, dict]] = []  # (-len, start, space, end, file order, topic)
    for n, t in enumerate(topics()):
        best = None
        for a in t["_en"]:
            pos = qe.find(f" {a} ")
            if pos >= 0:
                best = (-len(a), pos, "en", pos + len(a) + 1, n, {**t, "_hit": a})
                break
        for a in t["_in"]:
            start = 0
            while True:
                pos = qi.find(a, start)
                if pos < 0:
                    break
                if pos == 0 or not _INDIC.match(qi[pos - 1]):
                    cand = (-len(a), pos, "in", pos + len(a), n, {**t, "_hit": t["_en"][-1] if t["_en"] else ""})
                    if best is None or cand[:2] < best[:2]:
                        best = cand
                    break
                start = pos + 1
        if best:
            before = (qe if best[2] == "en" else qi)[: best[1]].split()
            if _names_other_condition(before[-1] if before else None):
                continue
            found.append(best)
    found.sort(key=lambda x: (x[0], x[1], x[4]))
    picked: list[tuple] = []
    for f in found:
        if any(f[5]["url"] == p[5]["url"] for p in picked):
            continue
        # a second topic only of the same kind ("LDL and HDL", "dehydration ... headache"), not a word of
        # context ("what does creatinine show about the kidneys" stays on the creatinine test)
        if picked and f[5].get("kind") != picked[0][5].get("kind"):
            continue
        if any(f[2] == p[2] and f[1] < p[3] and p[1] < f[3] for p in picked):
            continue
        picked.append(f)
        if len(picked) == 2:
            break
    out = [p[5] for p in picked]
    if len(out) == 2:  # "LDL కొలెస్ట్రాల్", "LDL cholesterol": LDL's own name says cholesterol, so the general page goes
        out = [t for t in out if not any(_names_inside(o, t) for o in out if o is not t)]
    return out


# ---------------------------------------------------------------- follow-up questions (M9 parity #25)
# A question that points back ("what are its symptoms?", "how is it treated?", "దాని లక్షణాలు ఏమిటి?",
# "इसके लक्षण क्या हैं?") and names no topic of its own is answered with the newest earlier question of the
# conversation that does name one. The browser port (askLibrary.ts followupQuestion) is the same rule.
_FOLLOW_EN = re.compile(r"\b(?:it|its|this|that|these|those|they|them|their)\b|^\s*(?:and|also|what about|how about)\b", re.I)
_FOLLOW_INDIC = frozenset("ఇది అది దీని దాని దీన్ని దాన్ని దీనికి దానికి ఇవి అవి వాటి వీటి यह ये वह वो इस इसका इसकी इसके इसे इसमें उस उसका उसकी उसके उसे उसमें".split())
_INDIC_WORD = re.compile(r"[\u0900-\u097f\u0c00-\u0c7f\u200c\u200d]+")


def is_followup(question: str) -> bool:
    if _FOLLOW_EN.search(question):
        return True
    return any(_ZW.sub("", w) in _FOLLOW_INDIC for w in _INDIC_WORD.findall(question))


# UAT E4 (2026-12-18): "What is dengue fever and how is it treated?" after "What is fever?" was answered with
# the Fever page because of its "it". A question that names a new topic of its own (one the library has no
# page for) is never a follow-up, so it is "not covered" as when asked first. It names its own topic when it
# names another condition ("dengue", "typhoid", "డెంగ్యూ", "डेंगू") anywhere, or when it opens by asking what
# something is ("what is X", "tell me about X") and X is not a pointing word or a word about the earlier topic
# ("what is the treatment for it?" still follows on).
_OWN_SUBJECT_EN = re.compile(
    r"^\s*(?:what\s+is|what\s+are|what\s*'?s|tell\s+me\s+about|explain|define|meaning\s+of)\s+(?:(?:a|an|the)\s+)?([a-z][a-z'-]*)", re.I
)
_POINTING_OR_ASPECT = frozenset(
    "it its this that these those they them their there treatment treatments cure symptoms symptom signs sign cause causes "
    "reason reasons risk risks test tests result results normal level levels range meaning difference best right usual "
    "way ways side effect effects dose doses medicine medicines diet food foods prevention outlook".split()
)


def names_own_topic(question: str) -> bool:
    if any(w in OTHER_CONDITIONS for w in re.findall(r"[a-z]+", question.lower())):
        return True
    if any(_ZW.sub("", w) in OTHER_CONDITIONS for w in _INDIC_WORD.findall(question)):
        return True
    m = _OWN_SUBJECT_EN.match(question)
    return bool(m) and m.group(1).lower() not in _POINTING_OR_ASPECT


def followup_question(question: str, history: list[str]) -> str | None:
    """The question to answer when this one follows on from the conversation: the newest earlier question
    that names a library topic, then this one. None when this question stands alone (it names a topic of
    its own, in the library or not, does not point back, or nothing earlier names a topic)."""
    if not history or match_topics(question) or names_own_topic(question) or not is_followup(question):
        return None
    for prev in reversed(history[-6:]):
        if match_topics(prev):
            return f"{prev} {question}"
    return None


def _names_inside(specific: dict, general: dict) -> bool:
    """One of the specific topic's English names contains the general topic's title as words."""
    g = _norm_en(general["title"])
    return any(g in f" {a} " and a != g.strip() for a in specific["_en"])


# ---------------------------------------------------------------- what the question asks
# (intent, cue in the question, section heading it reads, sentence cue on a one-section page)
INTENTS: tuple[tuple[str, str, str, str], ...] = (
    ("use", r"\bused for\b|\bwhy\b.{0,30}\b(?:test|tests|tested|need|needed|done|checked|ordered)\b", r"used for|why do i need", r"\bused\b|\btests?\b|\bcheck|\bscreen|\bmonitor"),
    (
        "causes",
        r"\b(?:cause|causes|caused|causing|why|reason|reasons|due to|trigger|triggers)\b",
        r"cause",
        r"\bcaus|\bdue to\b|\brelated to\b|\bbecause\b|\binfections?\b|\bmore likely\b",
    ),
    ("symptoms", r"\b(?:symptom|symptoms|sign|signs)\b", r"symptom|sign", r"\bsymptoms?\b|\bsigns?\b"),
    (
        "treatment",
        r"\b(?:treat|treated|treating|treatment|treatments|cure|manage|management|relief|relieve|ease|get rid of|remedy|remedies|feel better)\b",
        r"treat|manag",
        r"\btreat|\bease\b|\bhelp\b|\brelax|\bdrink\b|\bliquids?\b|\bwater\b|\blifestyle\b|\bfeel (?:much )?better\b|\bpain relievers?\b|\bshould not\b",
    ),
    ("diagnosis", r"\b(?:diagnos\w*|find out if)\b", r"diagnos", r"\bdiagnos|\bfind out\b|\bchecks?\b"),
    ("prevent", r"\b(?:prevent|prevented|prevention|avoid)\b", r"prevent", r"\bprevent|\bavoid|\blower your risk\b"),
    ("risk", r"\bwho\b|\b(?:risk|risks|more likely)\b", r"who is more likely|risk", r"\brisks?\b|\bmore likely\b"),
    ("prepare", r"\b(?:prepare|preparation|fasting|fast before|before the test)\b", r"prepare", r"\bprepar|\bfast(?:ing)?\b"),
    ("results", r"\b(?:mean|means|meaning|result|results|high|low|normal|range|value|values|level)\b", r"results mean", r"\bnormal\b|\bhigh(?:er)?\b|\blow(?:er)?\b|\bresults?\b"),
    (
        "urgent",
        r"\b(?:when|worry|worried|serious|dangerous|emergency|right away|hospital|child|children|baby|babies|infant|kid|kids|son|daughter)\b",
        r"when|call|worry",
        r"\bright away\b|\bimmediate|\bserious\b|\bmedical (?:help|care|attention)\b|\bhealth care provider\b|\bchild(?:ren)?\b|\bvery high\b|\bshould not\b",
    ),
)
_DEFINE = re.compile(r"\b(?:what is|what are|what s|whats|meaning of|define|explain|tell me about|about)\b", re.I)


def intents_of(question: str, kind: str) -> list[str]:
    q = " ".join(re.findall(r"[a-z0-9']+", question.lower())).replace("'", " ")
    got = [name for name, cue, _h, _s in INTENTS if re.search(cue, q) and not (name == "results" and kind != "lab-test")]
    if "causes" in got and ("use" in got or kind == "lab-test"):
        got.remove("causes")  # "why is it tested" asks what the test is for, not what causes it
        if "use" not in got:
            got.insert(0, "use")
    out = got[:2]
    if not out or out == ["urgent"] or (_DEFINE.search(q) and len(out) < 2):
        out = ["define", *out]  # "my child has a fever": what it is, then when to get help
    return out[:2]


def _intent(name: str) -> tuple[str, str, str, str]:
    return next(i for i in INTENTS if i[0] == name)


def _pick(sents: list[str], question: str, cue: str | None, n: int) -> list[str]:
    """No cue: the first n sentences (a section about exactly this). With a cue (a one-section page):
    the n sentences that say this part, best first by cue and subject words, kept in page order."""
    if not cue:
        return sents[:n]
    qs = set(tok(question)) - GENERIC
    hits = [(-(len(qs & set(tok(s))) + 2), i) for i, s in enumerate(sents) if re.search(cue, s, re.I)]
    chosen = sorted(i for _, i in sorted(hits)[:n])
    return [sents[i] for i in chosen]


@lru_cache
def _section_heads() -> tuple[frozenset[str], ...]:
    return tuple(frozenset(tok(p.section)) for p in passages())


def _topic_sections(topic: dict, question: str) -> list[tuple[Passage, list[str]]]:
    secs = [p for p in passages() if p.url == topic["url"]]
    if not secs:
        return []
    main = next((p for p in secs if p.section == topic.get("section")), secs[0])
    hit = set(tok(topic.get("_hit", ""))) - GENERIC
    heads = _section_heads()
    weight = {t: math.log(len(heads) / (1 + sum(1 for h in heads if t in h))) for t in hit}
    scored = [(sum(weight[t] for t in hit & set(tok(p.section))), -i, p) for i, p in enumerate(secs) if re.match(r"what (?:is|are)\b", p.section, re.I)]
    own = max((x for x in scored if x[0] > 0), default=(0, 0, None), key=lambda x: (x[0], x[1]))[2]
    define = own or main  # "What is LDL?": the page's "What are LDL and HDL?", not its general "What is cholesterol?"
    out: list[tuple[Passage, list[str]]] = []
    names = intents_of(question, topic.get("kind", ""))
    for name in names:
        if name == "define":
            out.append((define, _pick(sentences(define.text), question, None, 1 if "urgent" in names else 2 if len(names) > 1 else 3)))
            worry = next((p for p in secs if p is not define and re.search(r"\bworry\b", p.section, re.I)), None)
            if worry is not None:  # "What is high blood pressure?": the defining section only explains blood pressure
                out.append((worry, _pick(sentences(worry.text), question, None, 1)))
            continue
        _n, _cue, heading, sent_cue = _intent(name)
        sec = next((p for p in secs if re.search(heading, p.section, re.I)), None)
        if sec is not None:
            out.append((sec, _pick(sentences(sec.text), question, None, 3)))
        else:  # one-section page (the symptom pages): the sentences that say this part
            got = _pick(sentences(main.text), question, sent_cue, 3)
            out.append((main, got or _pick(sentences(main.text), question, None, 2)))
    return out


# ---------------------------------------------------------------- search when no topic is named
def subject_words(question: str) -> list[str]:
    return [t for t in dict.fromkeys(tok(question)) if t not in GENERIC]


def _relevant(p: Passage, subject: list[str]) -> bool:
    """The passage contains every subject word of the question, and is about it: one of them is in its
    title or section, or the passage keeps coming back to them (twice or more each)."""
    if not subject or not all(t in p.toks for t in subject):
        return False
    return any(t in p.head for t in subject) or all(p.toks.count(t) >= 2 for t in subject)


def _keyword_candidates(question: str, k: int = 10) -> list[Passage]:
    docs = passages()
    q = list(dict.fromkeys(tok(question)))
    if not q:
        return []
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
        if s >= KEYWORD_MIN_SCORE:
            scored.append((round(s, 6), d))
    scored.sort(key=lambda x: (-x[0], x[1].url, x[1].section))
    return [d for _, d in scored[:k]]


def _faiss_candidates(question: str, k: int = 10) -> list[Passage]:
    from ..hosted.rag import get_rag

    by_key = {(p.url, p.section): p for p in passages()}
    out: list[Passage] = []
    for h in get_rag().retriever.search(question, k=k):
        p = by_key.get((h.chunk.url, h.chunk.section))
        if h.score >= VECTOR_MIN_SCORE and p is not None and p not in out:
            out.append(p)
    return out


def _search_sections(question: str, retriever: str) -> list[tuple[Passage, list[str]]]:
    subject = subject_words(question)
    if not subject:
        return []
    cands = _faiss_candidates(question) if retriever == "faiss" else _keyword_candidates(question)
    out: list[tuple[Passage, list[str]]] = []
    for p in cands:
        if not _relevant(p, subject) or any(p.url == q.url for q, _ in out):
            continue
        cue = "|".join(rf"\b{re.escape(t)}" for t in subject)
        sents = sentences(p.text)
        got = _pick(sents, question, cue, 2)
        out.append((p, got or sents[:2]))
        if len(out) == 2:
            break
    return out


# ---------------------------------------------------------------- answer
def _assemble(parts: list[tuple[str, str, str, list[str]]]) -> tuple[str, list[dict]]:
    """parts: (url, title, section, sentences). One line and one citation per source page, ending with
    its marker (two sections of the same page share them, the section names joined); a sentence already
    said, in any words, is not said again; at most MAX_SENTENCES in all."""
    groups: dict[str, list[str]] = {}
    meta: dict[str, tuple[str, list[str]]] = {}
    said: list[str] = []
    for url, title, section, sents in parts:
        room = MAX_SENTENCES - len(said)
        fresh = dedupe(sents, said)[: max(room, 0)]
        if not fresh:
            continue
        said.extend(fresh)
        groups.setdefault(url, []).extend(fresh)
        t, secs = meta.setdefault(url, (title, []))
        if section not in secs:
            secs.append(section)
    lines, cites = [], []
    for n, (url, sents) in enumerate(groups.items(), 1):
        lines.append(" ".join(sents) + f" [{n}]")
        cites.append({"n": n, "title": meta[url][0], "section": "; ".join(meta[url][1]), "url": url})
    return "\n".join(lines), cites


def _summary_sentences(text: str) -> list[str]:
    return [s.strip() for s in re.split(r"\s*\[\d+\]\s*", text) if s.strip()]


@lru_cache
def pregnancy() -> dict:
    d = json.loads(PREGNANCY_PATH.read_text(encoding="utf-8"))
    return {**d, "_preg": re.compile(d["pregnancy_pattern"], re.I), "_fever": re.compile(d["fever_pattern"], re.I)}


def _fixed(kind: str, lang: str, country: str | None, base: dict) -> dict:
    from . import emergency

    g = pregnancy()
    text = f"{g[kind].get(lang) or g[kind]['en']} {emergency.pregnancy_line(country, lang)}"
    cites = [{"n": i, "title": src["title"], "section": "", "url": src["url"]} for i, src in enumerate(g["sources"], 1)] if kind == "fever" else []
    return {**base, "covered": True, "answer": text, "citations": cites, "route": "fixed", "topics": []}


def ask_patient(question: str, lang: str, retriever: str, country: str | None = None) -> dict:
    from . import emergency

    lang = lang if lang in ("en", "te", "hi") else "en"
    base = {"label": AI_LABEL, "disclaimer": DISCLAIMER, "retrieval": retriever}
    preg = bool(pregnancy()["_preg"].search(question))
    if preg and pregnancy()["_fever"].search(question):
        return _fixed("fever", lang, country, base)
    found = match_topics(question)
    parts: list[tuple[str, str, str, list[str]]] = []
    route = "topic"
    note = ""
    if found:
        for t in found:
            summ = t.get("summary", {}).get(lang) if lang != "en" else None
            if summ:
                parts.append((t["url"], t["title"], t.get("section", "Summary"), _summary_sentences(summ)))
            else:
                note = ENGLISH_NOTE[lang]
                for p, sents in _topic_sections(t, question):
                    parts.append((p.url, p.title, p.section, sents))
    elif not _INDIC.search(question):
        route = "search"
        try:
            hits = _search_sections(question, retriever)
        except Exception as e:  # noqa: BLE001 - index or embedder not available: the documented keyword fallback
            hits = _search_sections(question, "keyword")
            base = {**base, "retrieval": "keyword", "fallback_reason": e.__class__.__name__}
        parts = [(p.url, p.title, p.section, sents) for p, sents in hits]
        note = ENGLISH_NOTE[lang]
    answer, cites = _assemble(parts)
    if not cites:
        if preg:
            return _fixed("general", lang, country, base)
        return {**base, "covered": False, "answer": "", "citations": [], "route": "none", "topics": []}
    lines = [note] if note else []
    if any(t.get("urgent_topic") for t in found):
        lines.insert(0, emergency.topic_note(country, lang))
    lines.append(answer)
    us = emergency.us_source_note(answer, country, lang)
    if us:
        lines.append(us)
    return {**base, "covered": True, "answer": "\n".join(lines), "citations": cites, "route": route, "topics": [t["id"] for t in found]}


# ---------------------------------------------------------------- browser parity fixture
PARITY_PATH = REPO_ROOT / "data" / "synthetic" / "patient-ask-parity.json"
EVAL_PATH = REPO_ROOT / "data" / "synthetic" / "ask-relevance-eval.json"
PARITY_EXTRA = (
    ("en", "What is the difference between LDL and HDL?"),
    ("en", "What is LDL cholesterol?"),
    ("en", "Why is a CBC done?"),
    ("en", "What is insulin?"),
    ("en", "Is fasting needed before a cholesterol test?"),
    ("en", "What does creatinine show about the kidneys?"),
    ("en", "Can dehydration cause headache?"),
    ("te", "What is insulin?"),
    ("hi", "What is a migraine?"),
    # out of the library (M9 Ask verification): a named condition, nonsense, Telugu and Hindi
    ("en", "What is whooping cough?"),
    ("te", "డెంగ్యూ జ్వరం అంటే ఏమిటి?"),
    ("hi", "डेंगू बुखार क्या है?"),
    ("hi", "mujhe tez bukhar hai"),
    ("en", "What is Fabry disease?"),
    ("en", "Xyzzy plugh frobnicate?"),
    ("te", "మెదడు వాపు వ్యాధి అంటే ఏమిటి?"),
    ("hi", "कुष्ठ रोग क्या है?"),
)
# (lang, question, confirmed country): the emergency and pregnancy lines follow the country
PARITY_COUNTRY = (
    ("en", "What causes chest pain?", "IN"),
    ("en", "What causes chest pain?", None),
    ("hi", "What causes chest pain?", "GB"),
    ("en", "I am pregnant and have a fever", "IN"),
    ("te", "I am pregnant and have a fever", None),
    ("hi", "मैं गर्भवती हूँ और मुझे बुखार है", "US"),
    ("en", "Is it safe to travel while pregnant?", "IN"),
    ("en", "What is a stroke?", "IN"),
    ("en", "What is a heart attack?", None),
)


# (lang, history, question): follow-ups for the browser parity fixture
FOLLOWUP_CASES = (
    ("en", ["What is diabetes?"], "What are its symptoms?"),
    ("en", ["What is diabetes?"], "How is it treated?"),
    ("en", ["What is fever?", "Xyzzy plugh?"], "What causes it?"),
    ("en", ["What is diabetes?"], "What is fever?"),
    ("en", ["What is diabetes?"], "What is Fabry disease?"),
    ("en", [], "What are its symptoms?"),
    ("en", ["Xyzzy plugh?"], "What are its symptoms?"),
    ("te", ["జ్వరం అంటే ఏమిటి?"], "దాని లక్షణాలు ఏమిటి?"),
    ("hi", ["बुखार क्या है?"], "इसके लक्षण क्या हैं?"),
    ("hi", ["What is a migraine?"], "And how is it treated?"),
    # UAT E4: a new topic of its own is never a follow-up, even with "it" or "what about"
    ("en", ["What is fever?"], "What is dengue fever and how is it treated?"),
    ("en", ["What is fever?", "What is dengue?"], "What is dengue fever and how is it treated?"),
    ("en", ["What is fever?"], "What about typhoid?"),
    ("en", ["What is fever?"], "What is Lyme disease and how is it treated?"),
    ("te", ["జ్వరం అంటే ఏమిటి?"], "డెంగ్యూ జ్వరం అంటే ఏమిటి, దానికి చికిత్స ఏమిటి?"),
    ("hi", ["बुखार क्या है?"], "डेंगू बुखार क्या है और इसका इलाज कैसे होता है?"),
    # a question about the earlier topic still follows on
    ("en", ["What is fever?"], "What is the treatment for it?"),
    ("en", ["What is diabetes?"], "What are its signs?"),
)


def followup_cases() -> list[dict]:
    out = []
    for lang, hist, q in FOLLOWUP_CASES:
        f = followup_question(q, list(hist))
        r = ask_patient(f or q, lang, "keyword", "IN")
        out.append(
            {
                "lang": lang,
                "history": list(hist),
                "question": q,
                "expected": {"followup": f, "covered": r["covered"], "urls": [c["url"] for c in r["citations"]], "answer": r["answer"]},
            }
        )
    return out


def parity_cases() -> list[dict]:
    cases = [(c["lang"], c["q"], "IN") for c in json.loads(EVAL_PATH.read_text(encoding="utf-8"))["cases"]] + [(lang, q, "IN") for lang, q in PARITY_EXTRA] + list(PARITY_COUNTRY)
    out = []
    for lang, q, country in cases:
        r = ask_patient(q, lang, "keyword", country)
        out.append(
            {
                "lang": lang,
                "country": country,
                "question": q,
                "expected": {"covered": r["covered"], "route": r["route"], "urls": [c["url"] for c in r["citations"]], "answer": r["answer"]},
            }
        )
    return out


if __name__ == "__main__":  # python -m medbridge.saas.ask_library  (rewrites the browser parity fixture)
    PARITY_PATH.write_text(
        json.dumps(
            {
                "note": "Generated by python -m medbridge.saas.ask_library (keyword retrieval); the browser port frontend/src/saas/patient/askLibrary.ts must give the same answers (vitest + pytest check).",
                "cases": parity_cases(),
                "followups": followup_cases(),
            },
            ensure_ascii=False,
            indent=1,
        )
        + "\n",
        encoding="utf-8",
    )
    print(f"wrote {PARITY_PATH}")
