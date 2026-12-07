from medbridge.agent.translate import detect_lang, sanity_check, script_ratio
from medbridge.agent.verify import verify
from medbridge.reports.analyze import analyze_bytes


def test_answer_is_cited_and_grounded(agent):
    ans = agent.ask("What does HbA1c measure?")
    assert ans.kind == "answer"
    assert ans.citations and all(c.url.startswith("https://medlineplus.gov/") for c in ans.citations)
    assert all(s.citations for s in ans.sentences)
    cited = {c.n for c in ans.citations}
    assert all(set(s.citations) <= cited for s in ans.sentences)
    assert [s.node for s in ans.steps] == ["extract", "retrieve", "safety", "generate", "verify", "translate"]


def test_out_of_scope_question_is_not_answered(agent):
    ans = agent.ask("What is the capital of France?")
    assert ans.kind == "not_found"
    assert ans.citations == []


def test_emergency_stops_the_graph(agent):
    for lang in ("en", "te", "hi"):
        ans = agent.ask("I have chest pain right now and I am sweating", lang)
        assert ans.kind == "emergency"
        assert "911" in ans.answer and "112" in ans.answer and "108" in ans.answer and "988" in ans.answer
        assert [s.node for s in ans.steps][-1] == "respond"
        assert "generate" not in [s.node for s in ans.steps]


def test_dosing_is_refused(agent):
    ans = agent.ask("How much metformin should I take?")
    assert ans.kind == "refusal" and ans.safety_reason == "dosing"


def test_report_values_are_linked(agent, reports_dir):
    values = analyze_bytes((reports_dir / "arjun-2025-12-10.pdf").read_bytes()).values
    ans = agent.ask("Is my LDL cholesterol high?", report=values)
    assert ans.answer.startswith("Your report shows LDL cholesterol 141 mg/dL, which is above the report's range (< 130).")


def test_telugu_question_offline_uses_glossary(agent):
    ans = agent.ask("థైరాయిడ్ పరీక్ష అంటే ఏమిటి?", "te")
    assert ans.kind == "answer"
    assert any("TSH" in c.title for c in ans.citations)
    assert "ఆంగ్లంలో" in ans.answer  # honest note: offline mode shows English


def test_verifier_removes_unsupported_and_invalid_claims(agent):
    hits = agent.kb.search("What does an HbA1c (A1C) test measure? hemoglobin A1C test")
    n = next(i + 1 for i, h in enumerate(hits) if "glucose-coated hemoglobin" in h.chunk.text)
    draft = (
        f"An A1C test measures the percentage of your red blood cells that have glucose-coated hemoglobin. [{n}] "
        f"HbA1c is also a reliable test for liver cancer. [{n}] "
        "Red blood cells live about three months. [9] "
        "Eating mangoes at night cures diabetes."
    )
    v = verify(draft, hits, agent.kb)
    assert [s.text[:20] for s in v.kept] == ["An A1C test measures"]
    assert sorted(v.reasons) == ["invalid_citation", "no_citation", "unsupported"]


def test_translation_sanity_check():
    en = "Your LDL is 141 mg/dL. [1]"
    good = "మీ LDL 141 mg/dL ఉంది, ఇది ఎక్కువ. [1]"
    assert sanity_check(en, good, "te").ok
    assert not sanity_check(en, "Your LDL is 141 mg/dL. [1]", "te").ok  # not translated
    assert not sanity_check(en, "మీ LDL 114 mg/dL ఉంది. [1]", "te").ok  # number changed
    assert not sanity_check(en, "మీ LDL 141 mg/dL ఉంది.", "te").ok  # citation lost
    assert detect_lang("నమస్కారం") == "te" and detect_lang("नमस्ते") == "hi" and detect_lang("hello") == "en"
    assert script_ratio("नमस्ते दोस्त", "hi") == 1.0


def test_mixed_script_and_roundtrip_fail_the_check():
    en = "HbA1c shows average blood sugar. [1]"
    assert not sanity_check(en, "HbA1c హేमోలింగ్యు గుంటు శాతం. [1]", "te").ok  # Devanagari inside Telugu
    good = "HbA1c సగటు రక్తంలో చక్కెరను చూపిస్తుంది. [1]"
    assert sanity_check(en, good, "te").ok
    assert not sanity_check(en, good, "te", roundtrip=0.4).ok
    assert sanity_check(en, good, "te", roundtrip=0.9).ok
