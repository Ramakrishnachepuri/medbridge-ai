"""P5.T provider failure and fallback pack for the providers on this branch (11.8; owner section 15). The document
reader is the seam where F0's OcrEngine plugs in at integration; here every way a reader can fail is played with
synthetic text: it times out or drops the connection (the failure surfaces, no analysis is made up and the harness
records it per document), it returns nothing, garbage, fewer pages than were sent, or lines it is unsure of (no value
is ever filled from an unsure or missing line and no number in the answer is ungrounded). Models are refused for
personal data. Speech adapters that need paid activation, unknown ones and the mock in production refuse to start,
and typing works the same way in English, Telugu and Hindi when no speech is available. The F0 registry, gateway
and storage adapters are tested on saas-f0 and again on saas-int (test pack T-PROV-F0)."""

from __future__ import annotations

from types import SimpleNamespace

import pytest

from medbridge.medical import evaluate as E
from medbridge.medical import guidance as G
from medbridge.medical import voice_dialogue as V
from medbridge.medical.pipeline import LOW_CONFIDENCE, PersonalDataRefused, analyze_files, guard_model_use
from medbridge.medical.synthetic.generate import DEFAULT_SEED, generate
from medbridge.saas import voice_providers as VP

HEAD = "Kovela Diagnostic Centre\nSYNTHETIC TEST DOCUMENT - NOT A REAL PERSON OR REAL RESULT\nLaboratory Report: Biochemistry and Haematology\nReport Date: 17/05/2026\n\nCBC\nTest   Result   Unit   Reference Range   Flag\n"
LINES = ["Hemoglobin | 10.9 | g/dL | 13.0 - 17.0 | L", "Platelet Count | 250 | x10^3/uL | 150 - 410 |", "Total Leucocyte Count (TLC) | 7.2 | x10^3/uL | 4.0 - 11.0 |"]
FOOT = "\nEnd of report. SYNTHETIC TEST DOCUMENT - NOT A REAL PERSON OR REAL RESULT"


def reader(pages: list[str], unsure: tuple[str, ...] = (), conf: float = 0.3, fail: Exception | None = None):
    def read(files, langs=("en",), want="text"):
        if fail:
            raise fail
        return SimpleNamespace(
            engine="mock-ocr", uncertain=(), pages=tuple(SimpleNamespace(text=t, lines=tuple(SimpleNamespace(text=u, confidence=conf) for u in unsure)) for t in pages)
        )

    return SimpleNamespace(name="mock-ocr", read=read)


def values(a) -> dict:
    return {m["name"]: m["value"] for m in a.public_measurements()}


@pytest.mark.parametrize("err", [TimeoutError("reader timed out"), ConnectionError("reader unreachable"), RuntimeError("HTTP 503 from the reader")])
def test_a_reader_that_fails_surfaces_the_failure_and_makes_nothing_up(err):
    with pytest.raises(type(err)):
        analyze_files([b"%PDF-"], reader([], fail=err))


def test_the_harness_records_an_adapter_failure_per_document_instead_of_crashing():
    class Down:
        name = "down"
        description = "an adapter whose provider is down"

        def analyze(self, pages):
            raise TimeoutError("provider timed out")

    docs = generate(12, DEFAULT_SEED)
    m, rows = E.run(docs, Down())
    assert m["errors"] == 12 and m["type_recognition"]["correct"] == 0 and m["hallucination"]["ungrounded_numbers"] == 0
    assert all(r.get("error", "").startswith("TimeoutError") for r in rows)


@pytest.mark.parametrize("pages", [[""], ["   \n\n  "], ["\x00\x01\x02 %%%% ~~~ 0x0x0x ||| ;;;"], ["SYNTHETIC TEST DOCUMENT - NOT A REAL PERSON OR REAL RESULT"]])
def test_empty_or_garbled_reader_output_gives_no_values_and_no_ungrounded_numbers(pages):
    a = analyze_files([b"x"], reader(pages))
    assert all(v is None for v in values(a).values())
    assert a.numbers_ungrounded == 0


def test_lines_the_reader_is_unsure_of_are_never_filled():
    a = analyze_files([b"x"], reader([HEAD + "\n".join(LINES) + FOOT], unsure=tuple(LINES), conf=LOW_CONFIDENCE - 0.01))
    v = values(a)
    assert {k: v[k] for k in v if k.split()[0] in ("Hemoglobin", "Platelet", "Total")} and all(x is None for x in v.values())
    assert a.unclear_count == len(v) >= 3 and a.numbers_ungrounded == 0
    sure = analyze_files([b"x"], reader([HEAD + "\n".join(LINES) + FOOT], unsure=tuple(LINES), conf=LOW_CONFIDENCE + 0.2))
    assert values(sure)["Hemoglobin"] == 10.9


def test_a_reader_that_drops_a_page_never_invents_the_missing_values():
    two = [HEAD + LINES[0] + FOOT, HEAD + LINES[1] + FOOT]
    full = analyze_files([b"1", b"2"], reader(two))
    short = analyze_files([b"1", b"2"], reader(two[:1]))
    assert values(full).get("Platelet Count") == 250
    assert "Platelet Count" not in values(short) and values(short)["Hemoglobin"] == 10.9
    assert short.numbers_ungrounded == 0 and "250" not in str(short.answers)


@pytest.mark.parametrize("data_class", ["personal", "real", "", "Synthetic"])
def test_models_are_refused_for_anything_but_synthetic_data(data_class):
    with pytest.raises(PersonalDataRefused):
        guard_model_use(data_class)
    guard_model_use("synthetic")


@pytest.mark.parametrize("name", [n for n, a in VP.ADAPTERS.items() if a.status == "needs_paid_activation"])
def test_every_paid_speech_adapter_refuses_to_start(monkeypatch, name):
    monkeypatch.setenv(VP.ENV_STT, name)
    with pytest.raises(VP.SpeechConfigRefused, match="paid activation"):
        VP.load("prod")


def test_unknown_or_mock_speech_in_production_refuses_and_the_device_default_starts(monkeypatch):
    monkeypatch.setenv(VP.ENV_TTS, "whisper-cloud")
    with pytest.raises(VP.SpeechConfigRefused, match="not a known"):
        VP.load("prod")
    monkeypatch.setenv(VP.ENV_TTS, "mock")
    with pytest.raises(VP.SpeechConfigRefused, match="development and tests only"):
        VP.load("prod")
    monkeypatch.delenv(VP.ENV_TTS)
    monkeypatch.delenv(VP.ENV_STT, raising=False)
    cfg = VP.load("prod")
    assert cfg.stt.name == cfg.tts.name == "browser" and cfg.public()["audio_to_server"] is False


@pytest.mark.parametrize(("lang", "words"), [("en", "I have had a dry cough for a week"), ("te", "వారం రోజులుగా పొడి దగ్గు ఉంది"), ("hi", "एक हफ़्ते से सूखी खाँसी है")])
def test_without_speech_typing_works_the_same_way_in_every_language(lang, words):
    r = V.turn(None, words, lang, G.Context(age_years=45, sex="female"), synthetic=True)
    assert r["status"] != "error" and r["state"]["utterances"] == [words]
    assert r["step"] == "confirm" and words in r["say"]
