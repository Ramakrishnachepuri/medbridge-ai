from medbridge.family import dashboard, doctor_questions, timeline
from medbridge.medicines.assistant import DOSE, interactions, medicine_view


def test_medicine_view_from_cache_has_sources_and_no_doses():
    v = medicine_view("metformin", live=False)
    assert v["found"] and v["origin"] == "cache"
    assert [i["text"] for i in v["ingredients"]] == ["metformin"]
    urls = [s["url"] for s in v["sources"]]
    assert any(u.startswith("https://rxnav.nlm.nih.gov/") for u in urls)
    assert any(u.startswith("https://api.fda.gov/drug/label.json") for u in urls)
    assert any(u.startswith("https://dailymed.nlm.nih.gov/") for u in urls)
    assert any(u.startswith("https://medlineplus.gov/") for u in urls)
    for items in v["sections"].values():
        for it in items:
            assert not DOSE.search(it["text"]), it["text"]
            assert it["url"].startswith("https://api.fda.gov/")


def test_supplement_without_label_is_explained():
    v = medicine_view("cholecalciferol", live=False)
    assert v["found"] and "label_missing" in v


def test_unknown_medicine_is_reported():
    v = medicine_view("notarealdrug", live=False)
    assert v["found"] is False


def test_label_interaction_mentions():
    pairs = {(p["a"], p["b"]): p for p in interactions(["aspirin", "losartan", "levothyroxine", "metformin"], live=False)}
    assert pairs[("aspirin", "losartan")]["b_label_mentions_a"]  # losartan label mentions NSAIDs
    assert pairs[("levothyroxine", "metformin")]["a_label_mentions_b"]  # antidiabetic agents


def test_family_dashboard_and_timeline():
    d = dashboard()
    assert [m["relation"] for m in d["members"]] == ["Self", "Mother", "Father"]
    sita = timeline("sita")
    hba1c = next(s for s in sita["series"] if s["test_id"] == "hba1c")
    assert [p["value"] for p in hba1c["points"]] == [6.1, 6.6, 6.4]
    assert all(p["high"] == 5.6 for p in hba1c["points"])


def test_doctor_questions_come_from_the_users_data():
    venkat = timeline("venkat")
    from medbridge.family import member_reports

    latest = member_reports("venkat")[-1]["values"]
    out = doctor_questions(latest, ["aspirin", "losartan"], "en", venkat["series"])
    text = " ".join(q["question"] for q in out["questions"])
    assert "Potassium is 5.3 mmol/L" in text
    assert "LDL cholesterol went from 168 to 94" in text
    assert "The label for losartan mentions aspirin" in text
    assert not any(w in text.lower() for w in ("you have", "diagnos", " mg "))
    te = doctor_questions(latest, [], "te")
    assert te["machine_translated"] and "పరిధి" in te["questions"][0]["question"]
