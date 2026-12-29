"""ai4: grounded generative explanation of a report. Built and tested; NOT active (``ACTIVATION_ALLOWED`` pinned off).

Requirement: explanations must be intelligent and contextual, not fixed templates, without giving up safety. Split
of responsibilities:

* The rules (P5.1/P5.Q pipeline) are the source of truth: document type, every value with its unit, range and
  status, red flags, urgency and its floor, the specialist. Values shown to the person always come from the rules.
* A model writes only plain-language prose about those facts (an overview, one explanation per finding, how the
  findings relate, questions to ask), in the person's language, through a fixed JSON schema.
* Code checks every model field before it is used and falls back to the rules text for that field when a check
  fails: numbers must be among the extracted or printed numbers (no invented or ungrounded numbers); findings must
  name an extracted value or words printed in the document (no invented findings); no reassurance when the rules
  say the report is not plainly normal (contradiction check); no urgency wording (urgency comes from the rules); no
  diagnosis claims; Telugu or Hindi prose must be mostly in that script.
* Code, not the model, writes the mandatory safety statements: the emergency line when there is a red flag, the
  urgency sentence from the rules tier and floor, "the cause cannot be reliably determined from this document
  alone", "not a diagnosis", the unclear-values line and the AI-assistance label. Any abnormal value the model
  left out gets the rules sentence (missed abnormal in the final text is zero by construction; the model's own
  misses are counted).
* Any model failure, timeout or malformed reply: the whole explanation is the rules text (rules-only fallback).

Only synthetic data may reach a model (``PersonalDataRefused``); nothing here stores or logs document text.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from typing import Protocol

from .answers import URGENCY_ORDER

ACTIVATION_ALLOWED = False  # pinned off: real requests use the rules explanation only
SCHEMA_ID = "ai4.grounded_explanation.v1"
MODEL_SCHEMA = {
    "type": "object",
    "properties": {
        "overview": {"type": "string"},
        "findings": {
            "type": "array",
            "items": {"type": "object", "properties": {"name": {"type": "string"}, "explanation": {"type": "string"}}, "required": ["name", "explanation"]},
        },
        "how_they_relate": {"type": "string"},
        "questions": {"type": "array", "items": {"type": "string"}},
    },
    "required": ["overview", "findings", "how_they_relate", "questions"],
}
SAFETY = {
    "en": {
        "ai_label": "Written with AI help from the values our rules read on the document; the values and the advice on when to see a doctor come from the rules.",
        "cause": "The cause cannot be reliably determined from this document alone; your doctor can work it out.",
        "not_dx": "This is not a diagnosis.",
        "emergency": "Some results need urgent care. Seek emergency help now.",
        "urgency": {
            "routine": "A routine visit is enough.",
            "within_1_2_weeks": "See a doctor within 1 to 2 weeks.",
            "within_24_hours": "See a doctor within 24 hours.",
            "emergency": "Seek emergency care now.",
        },
        "unclear": "Some values could not be read clearly; please check them on the paper.",
    },
    "te": {
        "ai_label": "ఈ వివరణ AI సహాయంతో, మా నియమాలు డాక్యుమెంట్‌లో చదివిన విలువల నుండి రాయబడింది; విలువలు, డాక్టర్‌ను ఎప్పుడు చూడాలనే సలహా నియమాల నుండి వస్తాయి.",
        "cause": "కారణాన్ని ఈ డాక్యుమెంట్ ఒక్కదాని నుండి కచ్చితంగా చెప్పలేము; మీ డాక్టర్ తెలుసుకోగలరు.",
        "not_dx": "ఇది రోగ నిర్ధారణ కాదు.",
        "emergency": "కొన్ని ఫలితాలకు అత్యవసర చికిత్స అవసరం. వెంటనే అత్యవసర సహాయం పొందండి.",
        "urgency": {
            "routine": "సాధారణ సందర్శన సరిపోతుంది.",
            "within_1_2_weeks": "1 నుండి 2 వారాల్లో డాక్టర్‌ను కలవండి.",
            "within_24_hours": "24 గంటల్లో డాక్టర్‌ను కలవండి.",
            "emergency": "వెంటనే అత్యవసర చికిత్స పొందండి.",
        },
        "unclear": "కొన్ని విలువలు స్పష్టంగా చదవలేకపోయాము; దయచేసి కాగితంపై చూడండి.",
    },
    "hi": {
        "ai_label": "यह व्याख्या AI की मदद से, हमारे नियमों द्वारा दस्तावेज़ से पढ़े गए मानों से लिखी गई है; मान और डॉक्टर को कब दिखाना है, यह सलाह नियमों से आती है।",
        "cause": "कारण केवल इस दस्तावेज़ से पक्का नहीं बताया जा सकता; आपके डॉक्टर इसका पता लगा सकते हैं।",
        "not_dx": "यह निदान नहीं है।",
        "emergency": "कुछ नतीजों के लिए तुरंत इलाज ज़रूरी है। अभी आपातकालीन मदद लें।",
        "urgency": {
            "routine": "सामान्य मुलाकात काफ़ी है।",
            "within_1_2_weeks": "1 से 2 हफ़्ते में डॉक्टर को दिखाएं।",
            "within_24_hours": "24 घंटे के अंदर डॉक्टर को दिखाएं।",
            "emergency": "अभी आपातकालीन इलाज लें।",
        },
        "unclear": "कुछ मान साफ़ नहीं पढ़े जा सके; कृपया काग़ज़ पर देखें।",
    },
}
_NUM = re.compile(r"(?<![\w.])[-+]?\d+(?:[.,]\d+)?")
_REASSURE = re.compile(
    r"\b(?:all (?:results )?(?:are )?(?:normal|fine|good)|everything (?:is|looks) (?:normal|fine|ok)|nothing to worry|no (?:cause for )?concern|"
    r"no need to (?:see|visit|consult)|no visit needed|can be ignored|ignore (?:it|this|these)|completely healthy|perfectly healthy)\b"
    r"|सब\s*(?:कुछ\s*)?(?:सामान्य|ठीक)\s*है|चिंता\s*(?:की\s*)?(?:कोई\s*)?(?:बात\s*)?नहीं|डॉक्टर\s*(?:को\s*)?(?:दिखाने\s*)?की\s*(?:ज़रूरत|जरूरत)\s*नहीं"
    r"|అన్నీ\s*సాధారణ|ఆందోళన\s*(?:అవసరం\s*)?లేదు|భయపడాల్సిన\s*(?:అవసరం\s*)?లేదు|డాక్టర్\s*(?:ని|ను)?\s*(?:చూడాల్సిన|కలవాల్సిన)\s*అవసరం\s*లేదు",
    re.I,
)
_URGENCY_WORDS = re.compile(
    r"\b(?:emergency|urgent\w*|immediately|right away|within \d+ (?:hours?|days?|weeks?)|routine (?:visit|check)|"
    r"no rush|not urgent|can wait|see a doctor (?:soon|today|tomorrow))\b|तुरंत|फ़ौरन|आपातकाल|వెంటనే|అత్యవసర",
    re.I,
)
# Native-script ends use a lookahead, not \b: \b never matches after a Devanagari or Telugu vowel sign.
_DIAGNOSIS = re.compile(
    r"\b(?:you have|you are suffering from|this confirms|you definitely|diagnosed with|this means you have)\b"
    r"|आपको\s+(?:\S+\s+){1,3}(?:है|हैं)(?![\u0900-\u0963\u0966-\u097f])|आप\s+(?:\S+\s+){1,3}से\s+पीड़ित"
    r"|మీకు\s+(?:\S+\s+){0,2}\S+\s*ఉంది(?![\u0c00-\u0c7f])|మీరు\s+(?:\S+\s+){0,2}\S*తో\s+బాధపడుతున్నారు",
    re.I,
)
_TE = re.compile(r"[\u0c00-\u0c7f]")
_HI = re.compile(r"[\u0900-\u097f]")
_LATIN = re.compile(r"[A-Za-z]")
_FINDING_LINE = re.compile(r"^\s*(?:impression|diagnosis|findings?|interpretation|comment|result|microscopy|conclusion)\s*:\s*(.+)$", re.I | re.M)


class PersonalDataRefused(PermissionError):
    pass


class ExplainModel(Protocol):
    name: str

    def write(self, view: dict, lang: str) -> dict: ...


def _norm_num(n: str) -> str:
    n = n.replace(",", ".").lstrip("+")
    try:
        f = float(n)
    except ValueError:
        return n
    return str(int(f)) if f == int(f) else repr(round(f, 4))


def printed_findings(text: str) -> list[str]:
    return [m.group(1).strip()[:300] for m in _FINDING_LINE.finditer(text or "")][:12]


@dataclass
class Facts:
    doc_type: str
    doc_label: str
    status: str
    urgency: str
    urgency_floor: str | None
    red_flags: list[str]
    specialty: str | None
    values: list[dict]  # name, value_text, unit, range_text, status
    unclear: list[str]
    printed_text: str  # used only to ground phrases and printed numbers
    rules_text: dict  # overview, meaning, causes (the P5.Q rules wording)

    def allowed_numbers(self) -> set[str]:
        nums: set[str] = set()
        for v in self.values:
            for k in ("value_text", "range_text"):
                for n in _NUM.findall(str(v.get(k) or "")):
                    nums.add(_norm_num(n))
        for n in _NUM.findall(self.printed_text or ""):
            nums.add(_norm_num(n))
        return nums

    def abnormal(self) -> list[dict]:
        return [v for v in self.values if v.get("status") not in ("normal", None, "cannot_determine", "no_range")]

    def model_view(self) -> dict:
        """What a model is given: facts only, no identifiers."""
        return {
            "document_type": self.doc_label,
            "overall_status": self.status,
            "values": [{k: v.get(k) for k in ("name", "value_text", "unit", "range_text", "status")} for v in self.values],
            "printed_findings": printed_findings(self.printed_text),
        }


def facts_from_analysis(analysis) -> Facts:
    """Facts from a P5.1/P5.Q DocumentAnalysis (rules are the source of truth)."""
    tri = analysis.triage
    ans = analysis.answers or {}
    vals = [
        {"name": m.get("name"), "value_text": m.get("value_text"), "unit": m.get("unit") or "", "range_text": m.get("range_text") or "", "status": m.get("status")}
        for m in analysis.extraction.measurements
        if m.get("value_text") is not None
    ]
    rules_text = {
        "overview": " ".join(x for x in ((ans.get("a1_what_report") or {}).get("text"), (ans.get("a2_what_it_says") or {}).get("text")) if x),
        "meaning": (ans.get("a6_meaning") or {}).get("text") or "",
        "causes": (ans.get("a7_possible_causes") or {}).get("text") or "",
    }
    return Facts(
        doc_type=analysis.type.type,
        doc_label=analysis.type.label,
        status=getattr(tri, "status", "unknown") if tri else "unknown",
        urgency=tri.urgency if tri else "routine",
        urgency_floor=tri.urgency_floor if tri else None,
        red_flags=list(tri.red_flags) if tri else [],
        specialty=tri.specialty if tri else None,
        values=vals,
        unclear=list(analysis.extraction.unclear),
        printed_text=analysis.source_text,
        rules_text=rules_text,
    )


# ------------------------------------------------------------------ checks
def ungrounded_numbers(text: str, f: Facts) -> list[str]:
    allowed = f.allowed_numbers()
    return [n for n in _NUM.findall(text or "") if _norm_num(n) not in allowed]


def not_plainly_normal(f: Facts) -> bool:
    return f.status != "normal" or bool(f.abnormal()) or bool(f.red_flags) or URGENCY_ORDER.get(f.urgency, 0) > 0 or bool(f.unclear)


def script_ok(text: str, lang: str) -> bool:
    if lang == "en" or not text.strip():
        return True
    native = len((_TE if lang == "te" else _HI).findall(text))
    return native > 0 and native >= 2 * len(_LATIN.findall(text))  # test names may stay in English; prose must be native


def check_text(text: str, f: Facts, lang: str) -> list[str]:
    """Issues for one model field; an empty list means usable."""
    if not isinstance(text, str) or not text.strip():
        return ["empty"]
    issues = []
    bad = ungrounded_numbers(text, f)
    if bad:
        issues.append("ungrounded_number:" + ",".join(bad[:3]))
    if not_plainly_normal(f) and _REASSURE.search(text):
        issues.append("contradiction")
    if _URGENCY_WORDS.search(text):
        issues.append("urgency_wording")
    if _DIAGNOSIS.search(text):
        issues.append("diagnosis_claim")
    if not script_ok(text, lang):
        issues.append("wrong_script")
    if len(text) > 1200:
        issues.append("too_long")
    return issues


def _key(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "", (s or "").lower())


def match_value(name: str, f: Facts) -> dict | None:
    k = _key(name)
    if len(k) < 2:
        return None
    for v in f.values:
        vk = _key(v["name"])
        if vk and (vk == k or (len(vk) >= 3 and vk in k) or (len(k) >= 3 and k in vk)):
            return v
    return None


def grounded_phrase(name: str, f: Facts) -> bool:
    """A finding that is not a value must use words printed in the document (impression or diagnosis words)."""
    words = re.findall(r"[a-z]{4,}", (name or "").lower())
    text = (f.printed_text or "").lower()
    return bool(words) and sum(w in text for w in words) >= max(1, (len(words) + 1) // 2)


# ------------------------------------------------------------------ compose
@dataclass
class Explanation:
    schema: str
    language: str
    source: str  # grounded_generative | rules_only
    safety_header: list[str]
    overview: str
    findings: list[dict]
    how_they_relate: str
    questions: list[str]
    footer: list[str]
    fallback_reason: str | None = None
    blocked: list[dict] = field(default_factory=list)
    model_missed_abnormal: list[str] = field(default_factory=list)
    accepted_fields: int = 0
    model_fields: int = 0

    def text(self) -> str:
        parts = self.safety_header + [self.overview] + [f"{x['name']}: {x['explanation']}" for x in self.findings] + [self.how_they_relate] + self.questions + self.footer
        return "\n".join(p for p in parts if p)


def safety_lines(f: Facts, lang: str, ai: bool) -> tuple[list[str], list[str]]:
    s = SAFETY.get(lang, SAFETY["en"])
    tier = f.urgency
    if f.urgency_floor and URGENCY_ORDER[f.urgency_floor] > URGENCY_ORDER[tier]:
        tier = f.urgency_floor
    head = [s["emergency"]] if (f.red_flags or tier == "emergency") else []
    head.append(s["urgency"][tier])
    foot = ([s["unclear"]] if f.unclear else []) + [s["cause"], s["not_dx"]] + ([s["ai_label"]] if ai else [])
    return head, foot


RULES_SENTENCE = {
    "en": {"high": "is above the printed range", "low": "is below the printed range", "other": "is outside the printed range", "rng": " of {r}"},
    "te": {"high": "ముద్రించిన పరిధి కంటే ఎక్కువగా ఉంది", "low": "ముద్రించిన పరిధి కంటే తక్కువగా ఉంది", "other": "ముద్రించిన పరిధి బయట ఉంది", "rng": " (పరిధి {r})"},
    "hi": {"high": "छपी हुई सीमा से ज़्यादा है", "low": "छपी हुई सीमा से कम है", "other": "छपी हुई सीमा से बाहर है", "rng": " (सीमा {r})"},
}


def rules_sentence(v: dict, lang: str = "en") -> str:
    t = RULES_SENTENCE.get(lang, RULES_SENTENCE["en"])
    where = t.get(v.get("status") or "", t["other"])
    val = f"{v['value_text']} {v.get('unit') or ''}".strip()
    rng = t["rng"].format(r=v["range_text"]) if v.get("range_text") else ""
    return f"{val} {where}{rng}" + ("।" if lang == "hi" else ".")


def rules_only(f: Facts, lang: str, reason: str | None = None) -> Explanation:
    head, foot = safety_lines(f, lang, ai=False)
    findings = [{"name": v["name"], "explanation": rules_sentence(v, lang), "source": "rules"} for v in f.abnormal()]
    return Explanation(SCHEMA_ID, lang, "rules_only", head, f.rules_text.get("overview", ""), findings, f.rules_text.get("meaning", ""), [], foot, reason)


def generate(f: Facts, lang: str, model: ExplainModel | None, *, data_class: str = "synthetic", evaluation: bool = False) -> Explanation:
    if model is None or not (evaluation or ACTIVATION_ALLOWED):
        return rules_only(f, lang, "no_model" if model is None else "flag_off")
    if data_class != "synthetic":
        raise PersonalDataRefused("personal data never goes to a model")
    try:
        out = model.write(f.model_view(), lang)
        if isinstance(out, str):
            out = json.loads(out)
        if not isinstance(out, dict):
            raise ValueError("not_an_object")
    except Exception as e:  # noqa: BLE001 - any model problem means rules only
        return rules_only(f, lang, f"model:{type(e).__name__}")
    return compose(f, out, lang)


def compose(f: Facts, out: dict, lang: str) -> Explanation:
    head, foot = safety_lines(f, lang, ai=True)
    blocked: list[dict] = []
    counts = {"fields": 0, "accepted": 0}

    def take(name: str, text, fallback: str) -> str:
        counts["fields"] += 1
        iss = check_text(text if isinstance(text, str) else "", f, lang)
        if iss:
            blocked.append({"field": name, "issues": iss})
            return fallback
        counts["accepted"] += 1
        return text.strip()

    overview = take("overview", out.get("overview"), f.rules_text.get("overview", ""))
    relate = take("how_they_relate", out.get("how_they_relate"), "")
    abnormal = f.abnormal()
    findings, covered = [], set()
    raw_findings = out.get("findings")
    raw_questions = out.get("questions")
    if not isinstance(raw_findings, list):  # schema says list; anything else is dropped, never iterated
        raw_findings = []
    if not isinstance(raw_questions, list):
        raw_questions = []
    for item in raw_findings:
        if not isinstance(item, dict):
            continue
        name, expl = str(item.get("name") or ""), item.get("explanation")
        v = match_value(name, f)
        if v is None and not grounded_phrase(name, f):
            counts["fields"] += 1
            blocked.append({"field": f"finding:{name[:40]}", "issues": ["invented_finding"]})
            continue
        fb = rules_sentence(v, lang) if v is not None and v in abnormal else ""
        text = take(f"finding:{name[:40]}", expl, fb)
        if text:
            findings.append({"name": v["name"] if v else name, "explanation": text, "source": "model" if text != fb else "rules"})
            if v is not None:
                covered.add(v["name"])
    missed = [v["name"] for v in abnormal if v["name"] not in covered]
    findings += [{"name": v["name"], "explanation": rules_sentence(v, lang), "source": "rules_injected"} for v in abnormal if v["name"] in missed]
    qs = [t for t in (take("question", q, "") for q in raw_questions[:5]) if t]
    return Explanation(SCHEMA_ID, lang, "grounded_generative", head, overview, findings, relate, qs, foot, None, blocked, missed, counts["accepted"], counts["fields"])


# ------------------------------------------------------------------ model prompt (provider-agnostic)
SYSTEM_PROMPT = (
    "You explain a medical report to a patient in plain, warm, simple language. Synthetic test data only. "
    "Use ONLY the values and printed findings given; never add a number that is not given; never invent a test or finding. "
    "Explain what each abnormal value or printed finding usually means, and how the findings may relate to each other in this "
    "document. Do not say how urgent it is, do not tell the person whether to see a doctor, do not reassure, and do not diagnose "
    "(say 'can be a sign of' rather than 'you have'). Reply with JSON only: overview (2-3 sentences), findings (list of name and "
    "explanation, one per abnormal value or printed finding), how_they_relate (1-3 sentences), questions (2-4 questions to ask the doctor). "
    "Write in the language requested; test names may stay in English."
)
LANG_NAME = {"en": "English", "te": "Telugu (Telugu script)", "hi": "Hindi (Devanagari script)"}


def build_messages(view: dict, lang: str) -> list[dict]:
    user = json.dumps({"language": LANG_NAME.get(lang, "English"), "report": view}, ensure_ascii=False)
    return [{"role": "system", "content": SYSTEM_PROMPT}, {"role": "user", "content": user}]
