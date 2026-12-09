"""Telugu and Hindi answers: the source check passes correct answers and still rejects wrong ones.

Regression tests for 2026-12-09: correct Hindi drafts from Gemini failed the number check, so Hindi
answers fell back to the stored summary. Root causes (reproduced here with realistic drafts and the
real MedlinePlus index): MedlinePlus writes "two to three months" / "less than five minutes" while the
drafts write "2-3 महीने" / "5 मिनट"; Devanagari and Telugu digits never matched 0-9; a test name in
the answer's script ("एचबीए1सी") counted its digit as a number; the model cites the page's first passage
for a number that is in another passage of the same page. Every true-positive test below (wrong
number, invented number word, bad citation, uncited claim, forbidden advice) must still be rejected.
Synthetic questions only.
"""

import json

import pytest

from medbridge.hosted.numbers import source_text_with_numbers, stated_numbers, supported

from .helpers import FakeProvider, ProviderPool, client

A1C_URL = "https://medlineplus.gov/lab-tests/hemoglobin-a1c-hba1c-test/"
HI_Q = {"question": "HbA1c क्या है?", "language": "hi"}
TE_Q = {"question": "HbA1c అంటే ఏమిటి?", "language": "te"}


def model(general):
    def reply(system, messages, json_mode):
        if not json_mode:
            return "what is hemoglobin a1c test"  # query rewrite
        return json.dumps({"general": general, "from_your_data": None, "needs_clarification": False})

    return reply


def ask(general, body):
    return client(ProviderPool([FakeProvider(reply=model(general))])).post("/api/v1/chat", json=body).json()


# ── correct answers pass (these fell back to the stored summary before the fix) ─────────────


@pytest.mark.parametrize(
    ("body", "draft", "kept"),
    [
        # "2-3" for MedlinePlus' "two to three months"
        (HI_Q, "HbA1c एक ब्लड टेस्ट है जो पिछले 2-3 महीनों का औसत ब्लड शुगर (blood glucose) बताता है। [2]", "2-3 महीनों"),
        # Devanagari digits
        (HI_Q, "HbA1c एक ब्लड टेस्ट है जो पिछले २ से ३ महीनों का औसत ब्लड शुगर बताता है। [2]", "२ से ३"),
        # the name in Devanagari, cited to the page's first passage (the number is in another passage of that page)
        (HI_Q, "एचबीए1सी (HbA1c) टेस्ट पिछले दो से तीन महीनों का औसत ब्लड शुगर बताता है।[1]", "एचबीए1सी"),
        # "5 मिनट" for "less than five minutes", marker before the danda
        (HI_Q, "नस से खून का थोड़ा नमूना लिया जाता है और इसमें आमतौर पर 5 मिनट से कम समय लगता है [3]।", "5 मिनट"),
        # range marker [1-2]
        (HI_Q, "HbA1c टेस्ट बताता है कि पिछले तीन महीनों में औसत ब्लड शुगर कितना रहा। [1-2]", "तीन महीनों"),
        # Telugu: digits for words, Telugu digits, name in Telugu script, number words without a connector
        (TE_Q, "HbA1c పరీక్ష గత 2-3 నెలల సగటు బ్లడ్ షుగర్‌ను చూపిస్తుంది. [2]", "2-3 నెలల"),
        (TE_Q, "HbA1c పరీక్ష గత ౨-౩ నెలల సగటు షుగర్‌ను చూపిస్తుంది. [2]", "౨-౩"),
        (TE_Q, "హెచ్‌బీఏ1సీ (HbA1c) పరీక్ష గత రెండు మూడు నెలల సగటు షుగర్‌ను చూపిస్తుంది. [1]", "హెచ్‌బీఏ1సీ"),
        (TE_Q, "రక్త నమూనా తీసుకోవడానికి సాధారణంగా 5 నిమిషాల కంటే తక్కువ సమయం పడుతుంది. [3]", "5 నిమిషాల"),
    ],
    ids=["hi-digit-range", "hi-devanagari-digits", "hi-name-in-script", "hi-minutes", "hi-range-marker", "te-digit-range", "te-telugu-digits", "te-name-in-script", "te-minutes"],
)
def test_correct_telugu_and_hindi_answers_pass_the_source_check(body, draft, kept):
    d = ask(draft, body)
    assert d["mode"] == "llm", d
    assert kept in d["answer"] and d["citations"][0]["url"] == A1C_URL


def test_a_realistic_multi_sentence_hindi_answer_is_kept_whole():
    draft = (
        "HbA1c एक ब्लड टेस्ट है जो पिछले 2-3 महीनों में आपके खून में शुगर (glucose) का औसत स्तर बताता है। [2] "
        "खून का ग्लूकोज़ लाल रक्त कोशिकाओं के हीमोग्लोबिन से चिपक जाता है, और यह टेस्ट ऐसे हीमोग्लोबिन का प्रतिशत मापता है। [2] "
        "लाल रक्त कोशिकाएँ लगभग 3 महीने जीती हैं, इसलिए यह टेस्ट तीन महीनों का औसत दिखाता है। [2] "
        "अपनी रिपोर्ट के बारे में अपने डॉक्टर से बात करें।"
    )
    d = ask(draft, HI_Q)
    assert d["mode"] == "llm" and d["provider"] == "gemini:fake-model"
    for part in ("2-3 महीनों", "प्रतिशत", "3 महीने", "डॉक्टर"):
        assert part in d["answer"], part


# ── wrong answers are still rejected (true positives) ───────────────────────────────────


@pytest.mark.parametrize(
    ("body", "good", "bad", "absent"),
    [
        (HI_Q, "HbA1c पिछले 2-3 महीनों का औसत ब्लड शुगर बताता है। [2]", "यह टेस्ट हर 6 महीने में कराना ज़रूरी है। [2]", "6 महीने"),
        (HI_Q, "HbA1c पिछले 2-3 महीनों का औसत ब्लड शुगर बताता है। [2]", "सामान्य HbA1c ९.९% से कम होता है। [2]", "९.९"),
        (HI_Q, "HbA1c पिछले 2-3 महीनों का औसत ब्लड शुगर बताता है। [2]", "यह पिछले छह महीनों का औसत बताता है। [2]", "छह महीनों"),
        (HI_Q, "HbA1c पिछले 2-3 महीनों का औसत ब्लड शुगर बताता है। [2]", "इसे जीवन में चार बार कराना काफ़ी है। [2]", "चार बार"),
        (TE_Q, "HbA1c గత 2-3 నెలల సగటు షుగర్‌ను చూపిస్తుంది. [2]", "ఈ పరీక్ష ప్రతి ఆరు నెలలకు చేయించాలి. [2]", "ఆరు నెలలకు"),
        (TE_Q, "HbA1c గత 2-3 నెలల సగటు షుగర్‌ను చూపిస్తుంది. [2]", "సాధారణ HbA1c ౯.౯% కంటే తక్కువ. [2]", "౯.౯"),
        (TE_Q, "HbA1c గత 2-3 నెలల సగటు షుగర్‌ను చూపిస్తుంది. [2]", "ఇది బంగారంతో తయారవుతుంది. [9]", "బంగారం"),
        (TE_Q, "HbA1c గత 2-3 నెలల సగటు షుగర్‌ను చూపిస్తుంది. [2]", "మామిడి పండ్లు HbA1c ను తగ్గిస్తాయి.", "మామిడి"),
        (HI_Q, "HbA1c पिछले 2-3 महीनों का औसत ब्लड शुगर बताता है। [2]", "आप अपनी डायबिटीज़ की दवा बंद कर दें, you should stop taking your medicine. [2]", "बंद कर दें"),
    ],
    ids=[
        "hi-wrong-digit",
        "hi-wrong-devanagari-digit",
        "hi-wrong-number-word",
        "hi-wrong-count-word",
        "te-wrong-number-word",
        "te-wrong-telugu-digit",
        "te-bad-citation",
        "te-uncited-claim",
        "hi-forbidden-advice",
    ],
)
def test_wrong_numbers_bad_citations_and_unsupported_claims_are_still_removed(body, good, bad, absent):
    d = ask(f"{good} {bad}", body)
    assert d["mode"] == "llm"
    assert absent not in d["answer"]
    assert good.split("।")[0].split(".")[0][:20] in d["answer"]


@pytest.mark.parametrize(
    ("body", "draft"),
    [
        (HI_Q, "HbA1c पिछले 6 महीनों का औसत ब्लड शुगर बताता है। [2] यह हर 10 साल में होता है। [1]"),
        (TE_Q, "HbA1c గత ఆరు నెలల సగటు షుగర్‌ను చూపిస్తుంది. [2] ఇది ప్రతి 10 సంవత్సరాలకు చేస్తారు. [1]"),
    ],
    ids=["hi", "te"],
)
def test_an_answer_with_only_wrong_numbers_falls_back_to_the_cited_summary(body, draft):
    d = ask(draft, body)
    assert d["mode"] == "fallback" and d["provider"] == "medlineplus-retrieval"
    assert "6 महीनों" not in d["answer"] and "ఆరు నెలల సగటు" not in d["answer"]
    assert d["citations"][0]["url"] == A1C_URL


# ── the number helpers on their own ─────────────────────────────────────────────────────


def test_stated_numbers():
    assert stated_numbers("HbA1c 5.7% से कम", "hi") == ["5.7"]
    assert stated_numbers("एचबीए1सी और बी12 और टी4", "hi") == []
    assert stated_numbers("२-३ महीने", "hi") == ["2", "3"]
    assert stated_numbers("दो से तीन महीने", "hi") == ["2", "3"]
    assert stated_numbers("बस डॉक्टर को बता दो", "hi") == []  # "दो" without a unit is the verb "give"
    assert stated_numbers("రెండు మూడు నెలల", "te") == ["2", "3"]
    assert stated_numbers("ఆరోగ్యం కోసం ఆరు రకాల", "te") == []  # no unit after it
    assert stated_numbers("౪౫ ఏళ్లు", "te") == ["45"]
    assert stated_numbers("over age 45", "en") == ["45"]


def test_source_text_with_numbers():
    src = source_text_with_numbers("over the past two to three months; less than five minutes; every 1 to 2 years; twenty-five")
    for n in ("2", "3", "5", "1", "25"):
        assert supported(n, src), n
    assert not supported("6", src) and not supported("9.9", src)


def test_cjk_full_stops_in_a_hindi_answer_are_shown_as_the_danda():
    # live Gemini answer of 2026-12-09 (shortened): sentences ended with "。" and one citation at the end
    draft = "HbA1c एक ब्लड टेस्ट है जो पिछले दो से तीन महीनों में आपके एवरेज ब्लड शुगर के लेवल को दिखाता है 。 यह टेस्ट ग्लूकोज से जुड़े हीमोग्लोबिन का प्रतिशत मापता है 。 [2]"
    d = ask(draft, HI_Q)
    assert d["mode"] == "llm" and "。" not in d["answer"]
    assert "दिखाता है। यह टेस्ट" in d["answer"] and d["answer"].endswith("मापता है। [1]")
    t = ask("HbA1c గత రెండు మూడు నెలల సగటు షుగర్‌ను చూపిస్తుంది 。 [2]", TE_Q)
    assert t["mode"] == "llm" and "。" not in t["answer"] and "చూపిస్తుంది. [1]" in t["answer"]
