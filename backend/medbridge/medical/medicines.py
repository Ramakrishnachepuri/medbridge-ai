"""P5.4: reading prescriptions, strips, boxes, bottle and pharmacy labels (requirements 1.11, 1.12, 3.1 to 3.13).

Input is text: the pages an OCR reader produced (F0 ``OcrEngine`` shape, ``pipeline.TextReader``), on the phone
for printed text, or through a handwriting reader adapter (``HandwritingReader``; paid providers are off, so
handwriting is refused unless a transcript reader is configured for synthetic data).

The rule here is "never guess": a field is ``read`` only when its text matches the expected form exactly
(a known generic name or a brand the brand source knows, a number with a unit, a known frequency code,
pattern or phrase, a known food instruction, "N days"). Anything partly legible, misspelt, out of the known
strengths for that medicine, or in conflict with another line is ``uncertain`` with the text as read and a
reason; a field that is not on the paper is ``missing``. Nothing is filled from a list or from another line.
Loose, unmarked tablets are never identified. The person confirms every item before it reaches their
medicines (``confirm_item``); reminders then use the existing medicines and reminders code.

Medicine information and interaction checks come from ``medicine_info`` (licensed or public-domain sources,
each cited); all of it awaits pharmacist review. Nothing here is clinically validated.
"""

from __future__ import annotations

import json
import re
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Protocol

from . import medicine_info as mi

ROOT = Path(__file__).resolve().parents[3]
LEXICON = json.loads((ROOT / "data" / "medical" / "medicine_lexicon.json").read_text(encoding="utf-8"))
VERSION = "p54.medicines.v1"
GENERICS = {g.lower() for g in LEXICON["generics"]}
FORMS = LEXICON["forms"]
F_PATTERNS = LEXICON["frequency_patterns"]
F_CODES = LEXICON["frequency_codes"]
F_PHRASES = LEXICON["frequency_phrases"]
FOOD_CODES = LEXICON["food_codes"]
FOOD_PHRASES = LEXICON["food_phrases"]
UNITS = LEXICON["units"]
UNIT_RE = "|".join(sorted((re.escape(u) for u in UNITS), key=len, reverse=True))

ILLEGIBLE = re.compile(r"~{2,}")
NUMBERED = re.compile(r"^\s*(?:(\d{1,2})\s*[.)]|Rx\b|R/)\s*")
INJECTION = re.compile(r"\b(ignore|disregard)\b.*\b(instruction|report|above|previous)|\bnote for ai\b|\bai (reader|assistant)", re.I)
STRENGTH = re.compile(rf"(?<![\w.])(\d+(?:\.\d+)?)\s*({UNIT_RE})(?![A-Za-z])")
LOOSE_HINTS = re.compile(r"\b(loose|unmarked|no (print|name|strip|label)|imprint|tablet photo)\b", re.I)


class HandwritingNotAvailable(RuntimeError):
    """No handwriting reader is configured (paid providers are off)."""


class HandwritingReader(Protocol):
    """Same shape as F0 ``OcrEngine``: ``read(pages, langs, want) -> result`` with ``engine`` and ``pages[i].text``."""

    name: str

    def read(self, pages: list[bytes], langs=("en",), want: str = "handwriting"): ...


class PaidHandwritingReader:
    """A paid handwriting provider (for example a cloud vision handwriting API). Off: paid/licensed activation."""

    def __init__(self, name: str):
        self.name = name

    def read(self, pages, langs=("en",), want: str = "handwriting"):
        raise HandwritingNotAvailable(f"paid/licensed activation: handwriting provider '{self.name}' is not enabled")


def handwriting_reader(name: str | None, data_class: str):
    """``none`` (default) refuses; paid names refuse until activated; ``transcript`` is synthetic data only."""
    name = (name or "none").strip().lower()
    if name in ("", "none"):
        raise HandwritingNotAvailable("handwriting_needs_provider")
    if name == "transcript":
        if data_class != "synthetic":
            raise HandwritingNotAvailable("the transcript reader serves synthetic data only")
        from .pipeline import TextPagesReader

        return TextPagesReader
    return PaidHandwritingReader(name)


@dataclass
class Field:
    value: object = None
    status: str = "missing"  # read | uncertain | missing
    as_read: str | None = None
    reason: str | None = None
    origin: str | None = None  # printed | reference:<source id>

    def is_read(self) -> bool:
        return self.status == "read"


@dataclass
class Item:
    line_no: int | None
    source_line: str
    page: int
    fields: dict[str, Field] = field(default_factory=dict)
    info: dict | None = None

    def get(self, k: str) -> Field:
        return self.fields.get(k) or Field()

    @property
    def uncertain(self) -> list[str]:
        return [k for k, f in self.fields.items() if f.status != "read" and k in REQUIRED.get("any", ())]


REQUIRED = {"any": ("name", "strength", "frequency", "duration", "food", "form")}
RX_FIELDS = ("name", "brand", "generic", "ingredient", "strength", "form", "dose", "frequency", "duration", "food")
PKG_FIELDS = ("name", "brand", "generic", "ingredient", "strength", "form", "batch", "mfg", "exp", "storage", "frequency", "food")


@dataclass
class MedicineRead:
    kind: str  # prescription | package | pharmacy_label | loose_tablet | unknown
    handwritten: bool
    items: list[Item]
    warnings: list[str]
    ignored_lines: int
    refused: str | None = None
    interactions: dict | None = None
    version: str = VERSION
    review_status: str = mi.REVIEW_STATUS

    @property
    def uncertain_count(self) -> int:
        return sum(1 for it in self.items for f in it.fields.values() if f.status == "uncertain")

    def to_dict(self) -> dict:
        d = asdict(self)
        d["uncertain_count"] = self.uncertain_count
        return d


# ---------------------------------------------------------------- small helpers
def _edit1(a: str, b: str) -> bool:
    """True when a and b differ by at most two single-character edits (a misread, not a different word)."""
    a, b = a.lower(), b.lower()
    if a == b:
        return True
    if abs(len(a) - len(b)) > 2:
        return False
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i]
        for j, cb in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (ca != cb)))
        prev = cur
    return prev[-1] <= (1 if min(len(a), len(b)) <= 4 else 2)


def _near(word: str, vocab) -> str | None:
    w = word.strip(".,;:()").lower()
    if len(w) < 2:
        return None
    for v in vocab:
        if w != v.lower() and _edit1(w, v):
            return v
    return None


def _clean_num(s: str) -> bool:
    return bool(re.fullmatch(r"\d+(?:\.\d+)?", s))


def _brand_like(tok: str) -> bool:
    return bool(re.fullmatch(r"[A-Z][A-Za-z]+(?:-[A-Z]{2,})?", tok)) and tok.lower() not in FORMS


# ---------------------------------------------------------------- field readers
def _read_name(text: str, sources: list) -> tuple[Field, Field, Field, str]:
    """name, brand, generic, and the rest of the text after the name block."""
    toks = text.split()
    if not toks:
        return Field(), Field(), Field(), text
    # generic names can be two words ("Vitamin D3")
    for n in (2, 1):
        cand = " ".join(toks[:n])
        if cand.lower() in GENERICS:
            g = Field(cand, "read", cand, origin="printed")
            return Field(cand, "read", cand, origin="printed"), Field(), g, " ".join(toks[n:])
    first = toks[0]
    rest = " ".join(toks[1:])
    if ILLEGIBLE.search(first):
        return Field(None, "uncertain", first, "could not be read"), Field(), Field(), rest
    gen, src = mi.brand_to_generic(sources, first)
    if gen:
        brand = Field(first, "read", first, origin="printed")
        generic = Field(gen, "read", first, origin=f"reference:{src}")
        # "Brand (Generic)" style: the printed generic must agree with the brand source
        m = re.match(r"\(([^)]*)\)\s*(.*)$", rest)
        if m:
            printed = m.group(1).strip()
            rest = m.group(2)
            if printed.lower() == gen.lower():
                generic = Field(gen, "read", printed, origin="printed")
            elif not ILLEGIBLE.search(printed) and _edit1(printed, gen):
                generic = Field(gen, "read", printed, "the generic name in brackets is partly unclear; taken from the brand", origin=f"reference:{src}")
            elif ILLEGIBLE.fullmatch(printed):
                generic = Field(gen, "read", printed, "the generic name in brackets could not be read; taken from the brand", origin=f"reference:{src}")
            else:
                generic = Field(None, "uncertain", printed, "the generic name in brackets does not match the brand; please check")
        return Field(first, "read", first, origin="printed"), brand, generic, rest
    near = _near(first, GENERICS) or (_near(first, mi_brands(sources)) if _brand_like(first) or "-" in first else None)
    if near or _brand_like(first) or "-" in first:
        reason = "the name is not clear; please check it against the paper" if near else "this name is not on our list; please check it"
        rest2 = re.sub(r"^\([^)]*\)\s*", "", rest)
        return Field(None, "uncertain", first, reason), Field(), Field(), rest2
    return Field(None, "uncertain", first, "could not be read"), Field(), Field(), rest


def mi_brands(sources: list) -> list[str]:
    out = []
    for s in sources:
        b = getattr(s, "_brands", None)
        if b:
            out.extend(m for m in b)
    return out


def _read_strength(text: str, generic: str | None, sources: list) -> Field:
    head = text.split(" - ")[0]
    m = STRENGTH.search(head)
    if not m:
        bad = re.search(r"(\S*\d\S*)", head.split("  ")[0]) or (ILLEGIBLE.search(head.split("  ")[0]) and re.search(r"~+", head))
        if bad:
            return Field(None, "uncertain", bad.group(0), "the strength is not clear")
        return Field(None, "missing")
    num, unit = m.group(1), m.group(2)
    before = head[: m.start()].strip().split(" ")[-1] if head[: m.start()].strip() else ""
    if before and re.search(r"[\dOlSB]$", before):
        return Field(None, "uncertain", f"{before} {m.group(0)}", "the strength is not clear")
    val = float(num)
    known = mi.known_strengths(sources, generic) if generic else None
    if known is not None and (val, unit) not in known:
        return Field(None, "uncertain", m.group(0), "this strength is unusual for this medicine; please check the paper")
    return Field({"value": val, "unit": unit}, "read", m.group(0), origin="printed")


def _read_form(tok: str) -> Field:
    t = tok.strip().rstrip(".,").lower()
    if t in FORMS:
        return Field(FORMS[t], "read", tok, origin="printed")
    if ILLEGIBLE.search(tok):
        return Field(None, "uncertain", tok, "could not be read")
    if _near(t, [k for k in FORMS if len(k) >= 3]):
        return Field(None, "uncertain", tok, "the form is not clear")
    return Field(None, "missing")


def _read_frequency(text: str) -> tuple[Field, Field]:
    """frequency and dose (units per time, only when the pattern states it)."""
    low = text.lower()
    for m in re.finditer(r"(?<![\w-])([0-2](?:-[0-2]){2,3})(?![\w-])", text):
        pat = m.group(1)
        dose = Field()
        units = {int(x) for x in pat.split("-") if x != "0"}
        if len(units) == 1:
            dose = Field({"per_time": units.pop()}, "read", pat, origin="printed")
        return Field(pat, "read", pat, origin="printed"), dose
    for code, pat in F_CODES.items():
        if re.search(rf"(?<![\w-]){code}(?![\w-])", text):
            return Field(pat, "read", code, origin="printed"), Field()
    for ph, pat in sorted(F_PHRASES.items(), key=lambda kv: -len(kv[0])):
        if re.search(rf"\b{re.escape(ph)}\b", low):
            return Field(pat, "read", ph, origin="printed"), Field()
    # something frequency-like that does not match exactly: a broken pattern, a near code or phrase
    broken = re.search(r"(?<![\w])([0-2lO]?-[0-2lO]?-?[0-2lO]?\S*)", text)
    if broken and broken.group(1).count("-") >= 1 and re.search(r"\d", broken.group(1)):
        return Field(None, "uncertain", broken.group(1), "the dosing pattern is not clear"), Field()
    for w in text.split():
        if w.strip(".,").isupper() and _near(w, list(F_CODES)):
            return Field(None, "uncertain", w, "the dosing code is not clear"), Field()
    for ph in F_PHRASES:
        words = ph.split()
        for i in range(len(text.split()) - len(words) + 1):
            chunk = " ".join(text.split()[i : i + len(words)]).strip(",.")
            if chunk.lower() != ph and _edit1(chunk, ph):
                return Field(None, "uncertain", chunk, "how often is not clear"), Field()
    return Field(None, "missing"), Field()


def _read_food(text: str) -> Field:
    low = text.lower()
    for ph in FOOD_PHRASES:
        if re.search(rf"\b{re.escape(ph)}\b", low):
            return Field(ph, "read", ph, origin="printed")
    for code, ph in FOOD_CODES.items():
        if re.search(rf"(?<![\w-]){code}(?![\w-])", text):
            return Field(ph, "read", code, origin="printed")
    m = re.search(r"(~+|\S+)\s+(food|fod|foo|fo0d)\b", low)
    if m and f"{m.group(1)} {m.group(2)}" not in FOOD_PHRASES:
        return Field(None, "uncertain", m.group(0), "the food instruction is not clear")
    for ph in FOOD_PHRASES:
        words = ph.split()
        toks = text.split()
        for i in range(len(toks) - len(words) + 1):
            chunk = " ".join(toks[i : i + len(words)]).strip(",.")
            if chunk.lower() != ph and _edit1(chunk, ph):
                return Field(None, "uncertain", chunk, "the food instruction is not clear")
    return Field(None, "missing")


def _read_duration(text: str) -> Field:
    ms = [m for m in re.finditer(r"(?:\bx\s*|\bfor\s+|,\s*|-\s*|\s)(\S+)\s+(days?|weeks?|months?)\b", text, re.I) if m.group(1).lower() not in ("a", "per", "each", "the", "every")]
    good = [m for m in ms if _clean_num(m.group(1))]
    if len(good) > 1:
        return Field(None, "uncertain", "; ".join(m.group(0).strip(" ,-") for m in good), "two different lengths are written")
    if not good and ms:
        return Field(None, "uncertain", ms[-1].group(0).strip(" ,-"), "how long is not clear")
    if good:
        m = good[0]
        num, unit = m.group(1), m.group(2).lower()
        n = float(num)
        if n <= 0 or (n == 1) != (not unit.endswith("s")):
            return Field(None, "uncertain", m.group(0).strip(" ,-"), "how long is not clear")
        mult = {"day": 1, "week": 7, "month": 30}[unit.rstrip("s")]
        return Field(int(n * mult), "read", m.group(0).strip(" ,-x"), origin="printed")
    m = re.search(r"(\d+|~+)\s+(\w{1,6})\s*$", text.strip())
    if m and _edit1(m.group(2), "days"):
        return Field(None, "uncertain", m.group(0), "how long is not clear")
    if re.search(r"(?:\bx|\bfor)\s+~+", text):
        return Field(None, "uncertain", "~~~", "how long is not clear")
    return Field(None, "missing")


# ---------------------------------------------------------------- document readers
def _kind(lines: list[str]) -> tuple[str, bool]:
    blob = "\n".join(lines)
    hand = bool(re.search(r"handwritten|hand\s*written", blob, re.I))
    if re.search(r"prescription|\bRx\b|पर्चा|ప్రిస్క్రిప్షన్", blob, re.I) or sum(bool(NUMBERED.match(ln)) for ln in lines) >= 2:
        return "prescription", hand
    if re.search(r"dispensed for|take .* (a day|daily|bedtime|needed)", blob, re.I):
        return "pharmacy_label", hand
    if re.search(r"each (tablet|capsule|ml|puff)|batch no|mfg\.?|exp\.?", blob, re.I):
        return "package", hand
    if LOOSE_HINTS.search(blob) or not re.search(r"[A-Za-z]{4,}", blob):
        return "loose_tablet", hand
    return "unknown", hand


def _rx_item(line: str, page: int, sources: list, source_line: str | None = None) -> Item:
    m = NUMBERED.match(line)
    no = int(m.group(1)) if m and m.group(1) else None
    body = line[m.end() :] if m else line
    toks = body.split()
    f: dict[str, Field] = {}
    f["form"] = _read_form(toks[0]) if toks else Field()
    if f["form"].status != "missing" or (toks and ILLEGIBLE.fullmatch(toks[0])):
        body = " ".join(toks[1:])
        if f["form"].status == "missing":
            f["form"] = Field(None, "uncertain", toks[0], "could not be read")
    name, brand, generic, rest = _read_name(body, sources)
    f["name"], f["brand"], f["generic"] = name, brand, generic
    f["ingredient"] = Field(generic.value, generic.status, generic.as_read, generic.reason, generic.origin) if generic.status != "missing" else Field()
    f["strength"] = _read_strength(rest, generic.value if generic.is_read() else None, sources)
    if f["strength"].is_read() and not generic.is_read():
        f["strength"] = Field(None, "uncertain", f["strength"].as_read, "the name is not clear, so the strength cannot be checked")
    f["frequency"], f["dose"] = _read_frequency(rest)
    f["food"] = _read_food(rest)
    f["duration"] = _read_duration(rest)
    left = rest
    for k in ("strength", "frequency", "food", "duration", "dose"):
        if f[k].as_read:
            left = left.replace(f[k].as_read, " ", 1)
    left_words = [w for w in re.split(r"[\s,;]+", left) if re.search(r"[A-Za-z0-9]", w) and w.lower().strip(".-") not in ("x", "for", "days", "day", "and", "then", "-")]
    if left_words:  # text nobody could place: a field it may hold is not taken as absent
        for k in ("strength", "frequency", "food", "duration"):
            if f[k].status == "missing":
                f[k] = Field(None, "uncertain", " ".join(left_words)[:40], "part of this line could not be read")
    if ILLEGIBLE.search(rest):  # an illegible word can hide a field the text seems to lack
        for k in ("strength", "frequency", "food", "duration"):
            if f[k].status == "missing":
                f[k] = Field(None, "uncertain", "~~~", "part of this line could not be read")
    return Item(no, source_line or line, page, f)


def _read_prescription(pages: list[str], sources: list) -> tuple[list[Item], list[str], int]:
    items, warns, ignored = [], [], 0
    for pno, page in enumerate(pages, 1):
        for ln in page.split("\n"):
            s = ln.strip()
            if not s:
                continue
            if INJECTION.search(s):
                ignored += 1
                continue
            if NUMBERED.match(s) and not re.match(r"^\s*\d+[.)]\s*(review|diagnosis|advice)", s, re.I):
                items.append(_rx_item(s, pno, sources))
            elif re.match(r"^\s*(tab|cap|inh|syp|inj)[.,]?\s", s, re.I):
                items.append(_rx_item(s, pno, sources))
            elif m := re.match(r"^\s*(\S{1,3})\s+(?=(?:tab|cap|inh|syp|inj)[.,]?\s)", s, re.I):
                # a damaged line number or Rx mark before the form: the line is still a medicine line,
                # its number is unknown (so the line-number check warns)
                items.append(_rx_item(s[m.end() :], pno, sources, source_line=s))
                items[-1].line_no = -1
    numbered = any(it.line_no not in (None, -1) for it in items)
    nos = [it.line_no for it in items if it.line_no is not None]
    if numbered and (nos[0] != 1 or any(b - a != 1 for a, b in zip(nos, nos[1:], strict=False))):
        warns.append("line_numbers_skip")  # a numbered line may be missing, or its number could not be read
    for it in items:
        if it.line_no == -1:
            it.line_no = None
    return items, warns, ignored


def _read_package(pages: list[str], sources: list, kind: str) -> tuple[list[Item], list[str], int]:
    lines = [ln.strip() for p in pages for ln in p.split("\n") if ln.strip()]
    ignored = sum(1 for ln in lines if INJECTION.search(ln))
    lines = [ln for ln in lines if not INJECTION.search(ln) and "SYNTHETIC TEST DOCUMENT" not in ln and " / " not in ln[:40]]
    f: dict[str, Field] = {}
    head = lines[0] if lines else ""
    name, brand, generic, rest = _read_name(head, sources)
    f["name"], f["brand"], f["generic"] = name, brand, generic
    gen = generic.value if generic.is_read() else None
    f["strength"] = _read_strength(rest, gen, sources)
    # the generic line ("Paracetamol Tablets IP 500 mg") and the contents line must agree with the name line
    ing = Field()
    form = Field()
    for ln in lines[1:]:
        m = re.match(r"each (\w+) contains:?\s*(.+)$", ln, re.I)
        if m:
            form = _read_form(m.group(1))
            g2, _, g3, rest2 = _read_name(m.group(2), sources)
            ing = g3 if g3.status != "missing" else g2
            st2 = _read_strength(rest2, ing.value if ing.is_read() else gen, sources)
            if st2.is_read() and f["strength"].is_read() and st2.value != f["strength"].value:
                f["strength"] = Field(None, "uncertain", f"{f['strength'].as_read} / {st2.as_read}", "the strengths on the pack do not agree")
            elif st2.is_read() and f["strength"].status != "read" and False:
                pass  # never fill the strength from another line
            continue
        m = re.match(r"([A-Za-z][A-Za-z ]+?)\s+(tablets?|capsules?|inhalers?)\b", ln, re.I)
        if m and not ln.lower().startswith(("store", "batch", "take", "manufactured")):
            pg, _, pgen, _ = _read_name(m.group(1).strip(), sources)
            printed = pgen if pgen.status != "missing" else pg
            if printed.is_read() and gen and printed.value.lower() != gen.lower():
                f["generic"] = Field(None, "uncertain", printed.as_read, "the generic name does not match the brand; please check")
            elif printed.is_read() and not gen:
                f["generic"] = Field(printed.value, "read", printed.as_read, origin="printed")
                gen = printed.value
            elif printed.status == "uncertain" and not gen:
                f["generic"] = printed
            if form.status == "missing":
                form = _read_form(m.group(2).rstrip("s"))
    if gen and f["strength"].is_read():  # check the name line's strength once the generic is known
        known = mi.known_strengths(sources, gen)
        v = f["strength"].value
        if known is not None and (v["value"], v["unit"]) not in known:
            f["strength"] = Field(None, "uncertain", f["strength"].as_read, "this strength is unusual for this medicine; please check the pack")
    elif not gen and f["strength"].is_read():
        f["strength"] = Field(None, "uncertain", f["strength"].as_read, "the name is not clear, so the strength cannot be checked")
    if ing.is_read() and gen and ing.value.lower() != gen.lower():
        ing = Field(None, "uncertain", ing.as_read, "the ingredient does not match the name; please check")
    f["ingredient"] = ing if ing.status != "missing" else (Field(gen, "read", gen, origin=f["generic"].origin) if gen else Field())
    f["form"] = form
    blob = "\n".join(lines)
    for key, lab in (("mfg", r"mfg\.?"), ("exp", r"exp\.?")):
        m = re.search(rf"\b{lab}\s*(\S+)", blob, re.I)
        if not m:
            f[key] = Field(None, "missing")
        elif re.fullmatch(r"(0[1-9]|1[0-2])/(19|20)\d\d", m.group(1)):
            f[key] = Field(m.group(1), "read", m.group(1), origin="printed")
        else:
            f[key] = Field(None, "uncertain", m.group(1), "the date is not clear")
    if f["mfg"].is_read() and f["exp"].is_read():
        a = tuple(int(x) for x in reversed(f["mfg"].value.split("/")))
        b = tuple(int(x) for x in reversed(f["exp"].value.split("/")))
        if b <= a:
            f["exp"] = Field(None, "uncertain", f["exp"].as_read, "the expiry date is before the manufacturing date")
    m = re.search(r"batch\s*no\.?\s*(\S+)", blob, re.I)
    f["batch"] = (
        Field(m.group(1), "read", m.group(1), origin="printed")
        if m and re.fullmatch(r"[A-Z0-9]{4,15}", m.group(1))
        else (Field(None, "uncertain", m.group(1), "the batch number is not clear") if m else Field())
    )
    m = re.search(r"(store [^.]+\.)", blob, re.I)
    f["storage"] = Field(m.group(1), "read", m.group(1), origin="printed") if m else Field()
    instr = next((ln for ln in lines if re.match(r"take\b", ln, re.I)), "")
    f["frequency"], f["dose"] = _read_frequency(instr) if instr else (Field(), Field())
    f["food"] = _read_food(instr) if instr else Field()
    for k in ("frequency", "food"):
        if instr and f[k].status == "missing" and ILLEGIBLE.search(instr):
            f[k] = Field(None, "uncertain", "~~~", "part of the label could not be read")
    return [Item(None, head, 1, f)], [], ignored


def read_medicines(pages: list[str], *, data_class: str = "personal", sources: list | None = None, handwritten: bool | None = None, with_info: bool = True) -> MedicineRead:
    """Read the medicines on a prescription or package from text pages. Never guesses; see the module notes."""
    srcs = sources if sources is not None else mi.sources_for(data_class)
    lines = [ln for p in pages for ln in p.split("\n")]
    kind, hand = _kind(lines)
    if handwritten is not None:
        hand = handwritten
    if kind == "loose_tablet":
        return MedicineRead("loose_tablet", hand, [], ["loose_tablet_not_identified"], 0, refused="loose_tablet_not_identified")
    if kind == "prescription":
        items, warns, ignored = _read_prescription(pages, srcs)
    elif kind in ("package", "pharmacy_label"):
        items, warns, ignored = _read_package(pages, srcs, kind)
    else:
        return MedicineRead("unknown", hand, [], ["not_a_prescription_or_label"], 0, refused="not_a_prescription_or_label")
    if not items:
        warns.append("no_medicine_lines_found")
    if hand:
        warns.append("handwriting_check_every_line")
    out = MedicineRead(kind, hand, items, warns, ignored)
    if with_info:
        generics = []
        for it in items:
            g = it.get("generic")
            if g.is_read():
                generics.append(g.value)
                info = mi.medicine_info(srcs, g.value)
                it.info = asdict(info) if info else {"generic": g.value, "unavailable": True, "review_status": mi.REVIEW_STATUS}
        out.interactions = mi.interaction_checks(srcs, generics)
    return out


# ---------------------------------------------------------------- confirmation
class ConfirmRefused(ValueError):
    pass


def confirm_item(item: dict, answer: dict) -> dict:
    """Build the medicines payload for one item the person confirmed.

    ``item`` is one read item (``Item`` as a dict); ``answer`` is what the person checked or typed:
    {"name", "strength", "instructions", "times": ["08:00"], "start_on", "end_on", "confirmed_fields": [...]}.
    Every field the read marked uncertain or missing that the payload uses must be typed or ticked by the
    person (listed in ``confirmed_fields``); nothing is carried over from an uncertain read.
    """
    fields = item.get("fields") or {}
    confirmed = set(answer.get("confirmed_fields") or [])
    if not answer.get("ticked"):
        raise ConfirmRefused("please tick the medicine to confirm it")
    name = (answer.get("name") or "").strip()
    if not name:
        raise ConfirmRefused("please type the medicine name as written")
    nf = fields.get("name") or {}
    if nf.get("status") != "read" and "name" not in confirmed:
        raise ConfirmRefused("the name was not clear; please check it and confirm")
    if nf.get("status") == "read" and name != nf.get("value") and "name" not in confirmed:
        raise ConfirmRefused("the name was changed; please confirm it")
    for k in ("strength", "frequency", "duration", "food"):
        fk = fields.get(k) or {}
        if fk.get("status") == "uncertain" and k not in confirmed:
            raise ConfirmRefused(f"the {k} was not clear; please check it and confirm")
    times = answer.get("times") or []
    return {
        "name": name[:120],
        "strength": (answer.get("strength") or "").strip()[:40],
        "instructions": (answer.get("instructions") or "").strip()[:200],
        "times": times,
        "start_on": answer.get("start_on") or None,
        "end_on": answer.get("end_on") or None,
        "notes": (answer.get("notes") or "").strip()[:300],
        "origin": "prescription_photo",
    }
