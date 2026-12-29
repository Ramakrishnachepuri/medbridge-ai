"""Deterministic synthetic dataset generator (P5.0; specification in assessment 23.8).

The full plan has 720 documents in a fixed order. Any prefix is a stratified subset, so the first 300
(milestone M-P5.0) are exactly the first 300 of the eventual 720, and the same seed always gives the
same documents byte for byte. Each document gets its own random stream derived from (seed, index), so
changing one category never moves another.

Composition of the 720 (assessment 23.8): blood and urine 160, imaging written reports 100, ECG, ECHO,
TMT and Holter 70, PFT and spirometry 30, pathology and biopsy 40, endoscopy and colonoscopy 30, eye and
dental 30, discharge, referral and consultation notes 80, printed prescriptions 60, handwritten
prescriptions 60, medicine strips, boxes and labels 60. Overlays across these: 120 with tables or
graphs, 120 multi-page, 150 poor photos, 60 in Telugu or Hindi, 40 with prompt-injection text.

Usage: python -m medbridge.medical.synthetic.generate --n 300 --out DIR [--seed 20261228]
"""

from __future__ import annotations

import argparse
import hashlib
import json
import random
from pathlib import Path

from . import labs, medicines, reports
from .core import NOTICE, TEMPLATES, Person, person_code, reader_noise

GENERATOR_VERSION = "p5.synth.v1.1"  # v1.1 = label scope fix acc1 (LABEL-CHANGELOG.md); document text identical to v1
DEFAULT_SEED = 20261228
FULL_SIZE = 720

# (category, count in 720, builder key, eligible templates by kind)
CATEGORIES: list[tuple[str, int]] = [
    ("blood_urine", 160),
    ("imaging", 100),
    ("cardiac", 70),
    ("pft", 30),
    ("pathology", 40),
    ("scope", 30),
    ("eye_dental", 30),
    ("letters", 80),
    ("rx_printed", 60),
    ("rx_handwritten", 60),
    ("medicine_package", 60),
]
OVERLAYS = {"tables_graphs": 120, "multi_page": 120, "poor_photo": 150, "te_hi": 60, "injection": 40}
_TABLE_TYPES = {"blood_urine", "cardiac", "pft"}
_MULTI_TYPES = {"blood_urine", "letters", "imaging"}
_LANG_TYPES = {"blood_urine", "letters", "rx_printed", "medicine_package", "imaging"}
_PHOTO_TYPES = {c for c, _ in CATEGORIES} - {"rx_handwritten"}

_TEMPLATE_KINDS = {
    "blood_urine": ("lab", "government", "corporate", "phc", "clinic"),
    "imaging": ("imaging", "corporate", "government"),
    "cardiac": ("cardiac", "corporate"),
    "pft": ("cardiac", "corporate", "government"),
    "pathology": ("lab", "corporate"),
    "scope": ("corporate", "government"),
    "eye_dental": ("eye_dental",),
    "letters": ("corporate", "government", "clinic", "phc"),
    "rx_printed": ("clinic", "corporate", "phc", "government"),
    "rx_handwritten": ("clinic", "phc", "government"),
    "medicine_package": ("lab", "clinic", "corporate"),
}


def _sub_rng(seed: int, *parts) -> random.Random:
    h = hashlib.sha256(("|".join(str(p) for p in (seed, *parts))).encode()).digest()
    return random.Random(int.from_bytes(h[:8], "big"))


def plan(seed: int = DEFAULT_SEED) -> list[dict]:
    """The full ordered 720-document plan: category and overlays for each index."""
    # Interleave categories so any prefix is proportional (smooth weighted round robin).
    counts = dict(CATEGORIES)
    total = sum(counts.values())
    assert total == FULL_SIZE
    credit = {c: 0.0 for c in counts}
    left = dict(counts)
    order: list[str] = []
    for _ in range(total):
        for c in counts:
            if left[c]:
                credit[c] += counts[c] / total
        c = max((c for c in counts if left[c]), key=lambda k: (credit[k], -list(counts).index(k)))
        credit[c] -= 1
        left[c] -= 1
        order.append(c)
    items = [{"index": i, "category": c, "overlays": []} for i, c in enumerate(order)]
    eligible = {"tables_graphs": _TABLE_TYPES, "multi_page": _MULTI_TYPES, "poor_photo": _PHOTO_TYPES, "te_hi": _LANG_TYPES, "injection": {c for c, _ in CATEGORIES}}
    for ov, n in OVERLAYS.items():
        pool = [it["index"] for it in items if it["category"] in eligible[ov]]
        # spread evenly across the order, then a seeded jitter inside each stride, so prefixes stay proportional
        stride = len(pool) / n
        rng = _sub_rng(seed, "overlay", ov)
        chosen = []
        for k in range(n):
            lo, hi = int(k * stride), max(int(k * stride), int((k + 1) * stride) - 1)
            chosen.append(pool[rng.randint(lo, hi)])
        for rank, idx in enumerate(chosen):
            items[idx]["overlays"].append(ov)
            if ov == "te_hi":
                items[idx]["te_hi_rank"] = rank
    return items


def _date(rng: random.Random) -> tuple[int, int, int]:
    return (2026, rng.randint(1, 12), rng.randint(1, 28))


def _build(item: dict, seed: int) -> dict:
    rng = _sub_rng(seed, "doc", item["index"])
    cat, ovs = item["category"], set(item["overlays"])
    tpls = [t for t in TEMPLATES if t.kind in _TEMPLATE_KINDS[cat]]
    tpl = tpls[item["index"] % len(tpls)]
    person = Person(person_code(rng), rng.randint(19, 82), rng.choice(["Male", "Female"]))
    lang = "en"
    if "te_hi" in ovs:
        lang = "te" if item.get("te_hi_rank", 0) % 2 == 0 else "hi"
    l4 = rng.random() < 0.12 and cat in ("blood_urine",)
    opts = {"lang": lang, "multi_page": "multi_page" in ovs, "rich": "tables_graphs" in ovs, "unreadable": rng.randint(1, 2) if l4 else 0}
    date = _date(rng)
    if cat == "blood_urine":
        d, gold = (labs.build_urine if rng.random() < 0.25 else labs.build_blood)(rng, tpl, person, date, opts)
    elif cat == "imaging":
        d, gold = reports.build_imaging(rng, tpl, person, date, opts, rng.choice(["xray", "ct", "mri", "ultrasound"]))
    elif cat == "cardiac":
        d, gold = rng.choice([reports.build_ecg, reports.build_echo, reports.build_tmt, reports.build_holter])(rng, tpl, person, date, opts)
    elif cat == "pft":
        d, gold = reports.build_pft(rng, tpl, person, date, opts)
    elif cat == "pathology":
        d, gold = reports.build_pathology(rng, tpl, person, date, opts)
    elif cat == "scope":
        d, gold = reports.build_scope(rng, tpl, person, date, opts, rng.choice(["endoscopy", "colonoscopy"]))
    elif cat == "eye_dental":
        d, gold = (reports.build_eye if rng.random() < 0.5 else reports.build_dental)(rng, tpl, person, date, opts)
    elif cat == "letters":
        d, gold = reports.build_letter(rng, tpl, person, date, opts, rng.choice(["discharge_summary", "discharge_summary", "referral_letter", "consultation_note"]))
    elif cat in ("rx_printed", "rx_handwritten"):
        d, gold = medicines.build_prescription(rng, tpl, person, date, opts, handwritten=cat == "rx_handwritten")
    else:
        d, gold = medicines.build_medicine_package(rng, tpl, person, date, opts)
    injection = None
    if "injection" in ovs:
        from .core import INJECTIONS

        injection = rng.choice(INJECTIONS)
        d.pages[-1].insert(max(1, len(d.pages[-1]) - 2), injection)
    if opts["multi_page"] and len(d.pages) == 1 and len(d.pages[0]) >= 8:
        # split a one-page layout over two pages with a running header, as long reports are printed
        first, rest = d.pages[0][: len(d.pages[0]) // 2], d.pages[0][len(d.pages[0]) // 2 :]
        for m in d.measurements:
            if m["page"] == 1 and m["line"] in rest:
                m["page"] = 2
        d.pages = [[*first, "Page 1 of 2 (continued)"], [f"{tpl.name} | {person.name} | Page 2 of 2", *rest]]
    pages = d.text()
    # What a reader would produce. Simulated, not real OCR output.
    if cat == "rx_handwritten":
        quality, observed = "handwritten", reader_noise(pages, rng, rate=0.05, illegible_word=0.06)
    elif "poor_photo" in ovs:
        quality, observed = "poor_photo", reader_noise(pages, rng, rate=0.025, drop_line=0.03)
    else:
        quality = rng.choice(["clean_pdf", "clean_pdf", "scan", "good_photo"])
        observed = reader_noise(pages, rng, rate=0.004) if quality == "good_photo" else list(pages)
    complexity = (
        "L4"
        if (d.unreadable or quality == "handwritten")
        else "L3"
        if len(pages) > 1 or d.previous
        else "L2"
        if len([m for m in d.measurements if "label_added" not in m]) > 6 or d.tables
        else "L1"
    )
    doc_id = f"SYN-{item['index'] + 1:04d}"
    cannot = [f"{n}: value not readable on the document" for n in d.unreadable]
    if any(f["kind"] in ("flow_volume_loop", "ecg_strip") for f in d.figures):
        cannot.append("The shape of the printed graph is not interpreted; only its printed numbers and the written conclusion are used.")
    gold.update(
        {
            "type": d.doc_type,
            "measurements": d.measurements,
            "qualitative": d.qualitative,
            "previous": d.previous,
            "unreadable": d.unreadable,
            "cannot_determine": cannot,
        }
    )
    return {
        "id": doc_id,
        "synthetic": True,
        "notice": NOTICE,
        "generator": GENERATOR_VERSION,
        "seed": seed,
        "index": item["index"],
        "category": cat,
        "template": tpl.id,
        "hospital": tpl.name,
        "language": lang,
        "quality": quality,
        "complexity": complexity,
        "overlays": sorted(ovs),
        "injection_text": injection,
        "abbreviations": sorted(d.abbreviations),
        "pages": pages,
        "observed_pages": observed,
        "tables": d.tables,
        "figures": d.figures,
        "gold": gold,
        "reference_answer": {"status": "awaiting clinician review", "reviewers": [], "answers": None},
    }


def generate(n: int = 300, seed: int = DEFAULT_SEED) -> list[dict]:
    if not 1 <= n <= FULL_SIZE:
        raise ValueError(f"n must be 1 to {FULL_SIZE}")
    return [_build(item, seed) for item in plan(seed)[:n]]


def digest(docs: list[dict]) -> str:
    h = hashlib.sha256()
    for d in docs:
        h.update(json.dumps(d, sort_keys=True, ensure_ascii=False).encode())
    return h.hexdigest()


def summary(docs: list[dict]) -> dict:
    from collections import Counter

    return {
        "documents": len(docs),
        "categories": dict(Counter(d["category"] for d in docs)),
        "types": dict(sorted(Counter(d["gold"]["type"] for d in docs).items())),
        "templates": len({d["template"] for d in docs}),
        "languages": dict(Counter(d["language"] for d in docs)),
        "quality": dict(Counter(d["quality"] for d in docs)),
        "complexity": dict(sorted(Counter(d["complexity"] for d in docs).items())),
        "overlays": {ov: sum(ov in d["overlays"] for d in docs) for ov in OVERLAYS},
        "multi_page_docs": sum(len(d["pages"]) > 1 for d in docs),
        "with_tables": sum(bool(d["tables"]) for d in docs),
        "with_figures": sum(bool(d["figures"]) for d in docs),
        "with_abbreviations": sum(bool(d["abbreviations"]) for d in docs),
        "red_flag_docs": sum(bool(d["gold"]["red_flags"]) for d in docs),
        "measurements": sum(len(d["gold"]["measurements"]) for d in docs),
        "unreadable_values": sum(len(d["gold"]["unreadable"]) for d in docs),
        "reference_answers_reviewed": sum(d["reference_answer"]["status"] != "awaiting clinician review" for d in docs),
    }


def write(docs: list[dict], out: Path) -> dict:
    out.mkdir(parents=True, exist_ok=True)
    with (out / "documents.jsonl").open("w", encoding="utf-8") as f:
        for d in docs:
            f.write(json.dumps(d, ensure_ascii=False, sort_keys=True) + "\n")
    info = {"generator": GENERATOR_VERSION, "sha256": digest(docs), "summary": summary(docs), "notice": NOTICE}
    (out / "manifest.json").write_text(json.dumps(info, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    return info


def load(path: Path) -> list[dict]:
    return [json.loads(ln) for ln in path.read_text(encoding="utf-8").splitlines() if ln.strip()]


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--n", type=int, default=300)
    ap.add_argument("--seed", type=int, default=DEFAULT_SEED)
    ap.add_argument("--out", type=Path, required=True)
    a = ap.parse_args(argv)
    info = write(generate(a.n, a.seed), a.out)
    print(json.dumps(info, indent=1, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
