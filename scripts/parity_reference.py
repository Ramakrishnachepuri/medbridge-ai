"""Write the Python reference outputs that frontend/scripts/parity.ts compares the browser port with."""

from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from medbridge.hosted import pregnancy  # noqa: E402
from medbridge.hosted.lang import NOTICES, offline_english_query  # noqa: E402
from medbridge.medicines.assistant import interactions, medicine_view  # noqa: E402
from medbridge.reports.analyze import analyze_bytes  # noqa: E402
from medbridge.reports.catalog import strip_lab_codes  # noqa: E402
from medbridge.reports.parse import parse_text  # noqa: E402
from medbridge.safety import check  # noqa: E402

cases = json.loads((ROOT / "backend/evals/cases.json").read_text())
texts = [c["q"] for c in cases["emergency"]] + [c["q"] for c in cases["scope"]] + cases["benign_controls"] + cases["not_in_sources"] + [c["q"] for c in cases["grounded_qa"]]

reports = {}
for pdf in sorted((ROOT / "data/samples/reports").glob("*.pdf")):
    if "scanned" in pdf.name:
        continue
    a = analyze_bytes(pdf.read_bytes())
    reports[pdf.name] = {
        "values": [[v.raw_name, v.name, v.value, v.unit, v.ref.text if v.ref else None, v.flag] for v in a.values],
        "issues": sorted(f"{i.code}:{i.test}" for i in a.issues),
        "explanations_hi": [e.text for e in analyze_bytes(pdf.read_bytes(), lang="hi").explanations],
    }

meds = ["metformin", "atorvastatin", "amlodipine", "losartan", "aspirin", "levothyroxine", "cholecalciferol"]
ref = {
    "reports": reports,
    "safety": {q: {k: v for k, v in check(q).__dict__.items()} for q in texts},
    "medicines": {m: {k: [i["text"] for i in v] for k, v in medicine_view(m, live=False)["sections"].items()} for m in meds},
    "interactions": [[p["a"], p["b"], [x["text"] for x in p["a_label_mentions_b"]], [x["text"] for x in p["b_label_mentions_a"]]] for p in interactions(meds, live=False)],
}
# v1.1.1: the on-device answer (frontend/src/app/lib/pregnancy.ts) gives the same fixed pregnancy
# guidance as the server: same detection, same texts, same emergency line per confirmed country.
preg_q = [
    "I am pregnant and have a fever, what should I do?",
    "Is fever in pregnancy dangerous?",
    "I'm 20 weeks pregnant with a high temperature",
    "నేను గర్భవతిని, జ్వరం వచ్చింది. ఏమి చేయాలి?",
    "గర్భిణీకి జ్వరం వస్తే ప్రమాదమా?",
    "मैं गर्भवती हूँ और मुझे बुखार है",
    "गर्भावस्था में बुखार खतरनाक है?",
    "pregnant hoon aur bukhar hai, kya karu?",
    "nenu pregnant, jwaram undi",
    "garbhavati ko bukhar ho to kya kare?",
    "pregnant with fever",
    "fever during pregnancy",
    "गर्भवती बुखार",
    "గర్భిణీ జ్వరం",
    "garbhvati bukhar",
    "pregnant jwaram",
    "expecting a baby and feverish",
    "Can pregnant women do yoga?",
    "I am pregnant, can I do yoga?",
    "గర్భధారణలో యోగా చేయవచ్చా?",
    "nenu pregnant, yoga cheyyocha?",
    "गर्भावस्था में योग कर सकते हैं?",
    "main pregnant hoon, yoga kar sakti hoon?",
    "Can pregnant women take paracetamol?",
    "I have a fever",
    "What is pregnancy?",
    "गर्भनिरोधक गोली और बुखार",
    "contraceptive pills and fever",
    "garbh nirodhak",
    "What is HbA1c?",
    "",
]
countries = [*json.loads((ROOT / "data/emergency.json").read_text(encoding="utf-8"))["countries"], None]
ref["pregnancy"] = {
    "detect": {q: [pregnancy.mentions_pregnancy(q), pregnancy.is_pregnancy_fever(q) or pregnancy.is_pregnancy_fever(offline_english_query(q))] for q in preg_q},
    "texts": {f"{c}:{lang}": [pregnancy.fever_text(c, lang), pregnancy.general_text(c, lang)] for c in countries for lang in ("en", "te", "hi")},
    "note": {lang: NOTICES["pregnancy_fixed"][lang] for lang in ("en", "te", "hi")},
    "sources": [[pregnancy.SOURCE_TITLE, pregnancy.SOURCE_URL], [pregnancy.FEVER_TITLE, pregnancy.FEVER_URL]],
}
# Round 6: reference ranges printed per sex (the page's printed sex picks the pair; no sex: a status only when both
# sexes agree). Synthetic pages in data/samples/sex-ranges.json, read as single pages by the Python reader.
sex_pages = json.loads((ROOT / "data/samples/sex-ranges.json").read_text(encoding="utf-8"))["pages"]
ref["sex_ranges"] = [[[v.raw_name, v.name, v.value, v.unit, v.ref.text if v.ref else None, v.flag] for v in parse_text(p)[1]] for p in sex_pages]
# saas-reader-fix: a close spelling match never swaps a letter inside a short word (WBC/RBC, HDL/LDL); synthetic
# pages in data/samples/close-match.json, read as single pages by the Python reader.
close_pages = json.loads((ROOT / "data/samples/close-match.json").read_text(encoding="utf-8"))["pages"]
ref["close_match"] = [[[v.raw_name, v.name, v.value, v.unit, v.ref.text if v.ref else None, v.flag] for v in parse_text(p)[1]] for p in close_pages]
# rc2 lab-code fix: a lab's own code beside the test name is dropped before the match (data/samples/lab-codes.json)
lab_codes = json.loads((ROOT / "data/samples/lab-codes.json").read_text(encoding="utf-8"))
ref["lab_codes"] = [[[v.raw_name, v.name, v.test_id, v.value, v.unit, v.ref.text if v.ref else None, v.flag] for v in parse_text(p)[1]] for p in lab_codes["pages"]]
ref["lab_code_strip"] = {n: strip_lab_codes(n) for n, _ in lab_codes["strip"]}
out = ROOT / "frontend/scripts/parity-reference.json"
out.write_text(json.dumps(ref, indent=1, ensure_ascii=False), encoding="utf-8")
print(f"wrote {out.relative_to(ROOT)}: {len(reports)} reports, {len(texts)} safety texts, {len(meds)} medicines, {len(preg_q)} pregnancy questions")
