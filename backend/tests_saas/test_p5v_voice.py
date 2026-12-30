"""P5.V Voice Health Assistant API and migration 0069 (synthetic data only; speech itself is on the device and mocked).

Proves: the routes do not exist with the flag off and options say off; the speech set-up is browser (on-device only
for real accounts) with paid adapters disabled; a turn is stateless, screens red flags first and stores nothing
(audit rows hold codes only, never the words); finishing records a voice row in guidance_sessions with codes only,
idempotently; real accounts get the emergency check and no suggestion; the consultation summary is saved only with
consent, sealed (the person's words never appear in the database in plain text), readable by whoever may read the
person's records, deletable only by a writer, and every save, read and delete is audited; a summary cannot be put on
a Which Doctor row; strangers and staff get nothing; no route takes audio; the down script removes 0069 cleanly.
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from .conftest import P, Session, T, U

ROOT = Path(__file__).resolve().parents[2]
CANARY = "PLUM-canary-5512"
CALM = ["I have an itchy red rash on my arm " + CANARY, "yes", "none of these", "for about five days", "mild", "no"]


@pytest.fixture
def va(db_url, monkeypatch):
    monkeypatch.setenv("SAAS_FLAG_VOICE_ASSISTANT", "on")
    from fastapi.testclient import TestClient

    from medbridge.saas.app import create_app

    with TestClient(create_app()) as tc:
        yield tc


def talk(s: Session, pid: str, words: list, lang: str = "en") -> list[dict]:
    st, out = {}, []
    for w in words:
        body = {"state": st, "language": lang} | ({"choice": w} if isinstance(w, dict) else {"utterance": w})
        r = s.post(f"/api/v2/patient/{pid}/voice/turn", body)
        assert r.status_code == 200, r.text
        out.append(r.json())
        st = out[-1]["state"]
    return out


def finish(s: Session, pid: str, state: dict, key: str = "voice-key-0001", lang: str = "en"):
    return s.post(f"/api/v2/patient/{pid}/voice/finish", {"state": state, "language": lang}, headers={"Idempotency-Key": key})


def rows(owner, pid: str) -> list[dict]:
    cur = owner.execute("SELECT row_to_json(g)::text FROM mb.guidance_sessions g WHERE patient_id = %s ORDER BY created_at", (pid,))
    return [json.loads(r[0]) for r in cur.fetchall()]


def test_routes_do_not_exist_with_the_flag_off_and_options_say_off(login, client):
    asha = login("asha")
    assert asha.get("/api/v2/patient/voice/options").status_code == 404
    assert asha.post(f"/api/v2/patient/{P['asha']}/voice/turn", {"utterance": "knee pain"}).status_code == 404
    assert asha.post(f"/api/v2/patient/{P['asha']}/voice/finish", {"state": {}}).status_code == 404
    assert client.get("/api/v2/auth/options").json()["voice_assistant"] is False


def test_options_say_on_browser_speech_paid_disabled_and_on_device_only_for_real_accounts(va, owner):
    assert va.get("/api/v2/auth/options").json()["voice_assistant"] is True
    asha = Session(va, "asha")
    o = asha.get("/api/v2/patient/voice/options", params={"language": "hi"}).json()
    assert o["enabled"] and o["languages"] == ["en", "te", "hi"] and o["synthetic_account"] is True and o["on_device_only"] is False
    assert o["speech"]["stt"] == o["speech"]["tts"] == "browser" and o["speech"]["audio_to_server"] is False and o["speech"]["audio_stored"] is False
    assert {a["name"] for a in o["speech"]["adapters"] if a["status"] == "needs_paid_activation" and not a["enabled"]} == {"sarvam", "deepgram", "google", "azure"}
    assert 0 < o["slow_rate"] < 1 and o["hello"] and o["review_status"] == "awaiting clinician review"
    owner.execute("UPDATE mb.users SET is_synthetic = false WHERE id = %s", (U["asha"],))
    real = Session(va, "asha").get("/api/v2/patient/voice/options").json()
    assert real["synthetic_account"] is False and real["on_device_only"] is True


def test_a_disabled_paid_speech_adapter_refuses_start_up(db_url, monkeypatch):
    monkeypatch.setenv("SAAS_FLAG_VOICE_ASSISTANT", "on")
    monkeypatch.setenv("SAAS_STT_ADAPTER", "sarvam")
    from medbridge.saas import voice_providers
    from medbridge.saas.app import create_app

    # the P5.V speech check refuses a disabled paid adapter
    with pytest.raises(voice_providers.SpeechConfigRefused, match="sarvam"):
        voice_providers.load("test")
    # saas-int: create_app() runs the F0 provider registry (integrations_api) before voice_api, and the registry
    # refuses the same disabled adapter first, so start-up still fails closed, now with the registry's message
    with pytest.raises(RuntimeError, match="SAAS_STT_ADAPTER: sarvam is a disabled stub"):
        create_app()


def test_a_turn_is_stateless_red_flags_first_and_audited_with_codes_only(va, owner):
    asha = Session(va, "asha")
    out = talk(asha, P["asha"], [f"I have a cough {CANARY}", "yes", {"id": "warning_signs", "values": ["none"]}, "since yesterday and now I am struggling to breathe"])
    assert [o["step"] for o in out[:3]] == ["confirm", "warning_signs", "duration"]
    em = out[3]
    assert em["status"] == "emergency" and "rf_breathing" in em["red_flags"] and "112" in em["emergency"]["numbers"] and em["say"] == em["emergency"]["text"]
    assert rows(owner, P["asha"]) == []  # nothing stored by a turn
    audit = owner.execute("SELECT details::text FROM mb.audit_log WHERE action = 'guidance.voice_turn' AND patient_id = %s", (P["asha"],)).fetchall()
    assert len(audit) == 4 and not any(CANARY in a[0] or "cough" in a[0] for a in audit)
    te = talk(asha, P["asha"], ["నాకు ఛాతీలో తీవ్రమైన నొప్పి ఉంది"], "te")[0]
    assert te["status"] == "emergency" and te["emergency"]["text"] and te["language"] == "te"


def test_finish_records_a_voice_row_with_codes_only_idempotently_and_offers_doctors(va, owner):
    asha = Session(va, "asha")
    out = talk(asha, P["asha"], CALM)
    assert out[-1]["status"] == "recommendation" and out[-1]["card"]["specialty"]["code"] == "dermatology"
    r = finish(asha, P["asha"], out[-1]["state"])
    assert r.status_code == 200, r.text
    c = r.json()
    assert c["status"] == "recommendation" and c["specialty"]["code"] == "dermatology" and c["session_id"] and c["say"]
    assert finish(asha, P["asha"], out[-1]["state"]).json()["session_id"] == c["session_id"]  # retried: the same row
    stored = rows(owner, P["asha"])
    assert len(stored) == 1 and stored[0]["kind"] == "voice" and stored[0]["source"] == "voice" and stored[0]["data_class"] == "synthetic"
    assert stored[0]["summary_enc"] is None and CANARY not in json.dumps(stored) and "rash" not in json.dumps(stored)
    assert all(d["bookable"] for d in c["doctors"])
    early = finish(asha, P["asha"], out[1]["state"], "voice-key-0002")
    assert early.status_code == 422 and early.json()["error"] == "not_finished"
    assert finish(asha, P["asha"], out[-1]["state"], "").status_code == 400
    o = asha.post(f"/api/v2/patient/{P['asha']}/voice/{c['session_id']}/outcome", {"outcome": "booked"})
    assert o.status_code == 200 and o.json()["outcome"] == "booked"


def test_real_accounts_get_the_emergency_check_and_no_suggestion(va, owner):
    owner.execute("UPDATE mb.users SET is_synthetic = false WHERE id = %s", (U["asha"],))
    asha = Session(va, "asha")
    out = talk(asha, P["asha"], CALM)
    assert out[-1]["status"] == "awaiting_clinician_review" and out[-1]["card"] is None
    r = finish(asha, P["asha"], out[-1]["state"])
    assert r.status_code == 403 and r.json()["error"] == "awaiting_clinician_review"
    em = talk(asha, P["asha"], ["I can't breathe"])[0]
    assert em["status"] == "emergency" and em["card"] is None and em["emergency"]["text"]
    f = finish(asha, P["asha"], em["state"], "voice-key-0003")
    assert f.status_code == 200 and f.json()["status"] == "emergency" and "specialty" not in f.json() and f.json()["emergency_guidance"]["text"]
    assert [x["data_class"] for x in rows(owner, P["asha"])] == ["personal"]


def test_summary_needs_consent_is_sealed_readable_deletable_and_audited(va, owner, dba):
    asha = Session(va, "asha")
    out = talk(asha, P["asha"], CALM)
    sid = finish(asha, P["asha"], out[-1]["state"]).json()["session_id"]
    url = f"/api/v2/patient/{P['asha']}/voice/{sid}/summary"
    no = asha.post(url, {"consent": False, "state": out[-1]["state"]})
    assert no.status_code == 422 and no.json()["error"] == "consent_required"
    assert rows(owner, P["asha"])[0]["summary_enc"] is None
    ok = asha.post(url, {"consent": True, "state": out[-1]["state"], "language": "en"})
    assert ok.status_code == 200, ok.text
    assert ok.json()["summary"] is True and CANARY in ok.json()["text"] and "not a diagnosis" in ok.json()["text"]
    blob, consent_at = owner.execute("SELECT summary_enc, summary_consent_at FROM mb.guidance_sessions WHERE id = %s", (sid,)).fetchone()
    assert bytes(blob)[:2] == b"f1" and CANARY.encode() not in bytes(blob) and b"rash" not in bytes(blob) and consent_at is not None
    got = asha.get(url).json()
    assert CANARY in got["text"] and got["specialty"] == "dermatology"
    meena = Session(va, "meena")  # daughter with view scopes: may read, may not save or delete
    assert meena.get(url).status_code == 200
    assert meena.post(url, {"consent": True, "state": out[-1]["state"]}).status_code == 404
    assert meena.c.delete(url, headers=meena.h()).status_code == 404
    assert Session(va, "stranger").get(url).status_code == 404
    farah = Session(va, "farah", T["clinic"]).mfa()
    assert farah.get(url).status_code == 403
    gone = asha.c.delete(url, headers=asha.h())
    assert gone.status_code == 200 and gone.json()["summary"] is False
    assert owner.execute("SELECT summary_enc IS NULL AND summary_consent_at IS NULL FROM mb.guidance_sessions WHERE id = %s", (sid,)).fetchone()[0]
    assert asha.get(url).status_code == 404
    acts = [a[0] for a in owner.execute("SELECT action FROM mb.audit_log WHERE entity_id = %s AND action LIKE 'guidance.voice_summary.%%' ORDER BY id", (sid,)).fetchall()]
    assert acts == ["guidance.voice_summary.save", "guidance.voice_summary.read", "guidance.voice_summary.read", "guidance.voice_summary.delete"]
    details = owner.execute("SELECT string_agg(details::text, ' ') FROM mb.audit_log WHERE entity_id = %s", (sid,)).fetchone()[0]
    assert CANARY not in details and "rash" not in details


def test_the_doctor_workspace_reads_a_consented_summary_only_with_a_grant_and_audited(va, owner):
    asha = Session(va, "asha")
    out = talk(asha, P["asha"], CALM)
    sid = finish(asha, P["asha"], out[-1]["state"], key="voice-key-doc1").json()["session_id"]
    farah = Session(va, "farah", T["clinic"]).mfa()  # Asha's appointment grant covers reports in Farah's clinic
    lst = f"/api/v2/doctor/patients/{P['asha']}/voice-summaries"
    assert farah.get(lst).json()["items"] == []  # nothing until the person consents
    assert asha.post(f"/api/v2/patient/{P['asha']}/voice/{sid}/summary", {"consent": True, "state": out[-1]["state"]}).status_code == 200
    items = farah.get(lst).json()["items"]
    assert [i["id"] for i in items] == [sid] and items[0]["specialty"] == "dermatology" and items[0]["summary_consent_at"]
    assert "text" not in items[0] and "summary_enc" not in items[0] and CANARY not in json.dumps(items)
    got = farah.get(f"{lst}/{sid}")
    assert got.status_code == 200 and CANARY in got.json()["text"] and "not a diagnosis" in got.json()["text"]
    kiran = Session(va, "kiran", T["solo"]).mfa()  # no grant on Asha: the same answer as a stranger
    assert kiran.get(lst).status_code == 404 and kiran.get(f"{lst}/{sid}").status_code == 404
    assert asha.get(lst).status_code == 403  # a patient is not a doctor
    asha.c.delete(f"/api/v2/patient/{P['asha']}/voice/{sid}/summary", headers=asha.h())
    assert farah.get(lst).json()["items"] == [] and farah.get(f"{lst}/{sid}").status_code == 404
    acts = [a[0] for a in owner.execute("SELECT action FROM mb.audit_log WHERE action LIKE 'guidance.voice_summary.%%' AND patient_id = %s ORDER BY id", (P["asha"],)).fetchall()]
    assert acts.count("guidance.voice_summary.list") >= 3 and "guidance.voice_summary.read" in acts
    details = owner.execute("SELECT string_agg(details::text, ' ') FROM mb.audit_log WHERE patient_id = %s", (P["asha"],)).fetchone()[0]
    assert CANARY not in details and "rash" not in details


def test_the_doctor_summary_routes_do_not_exist_with_the_flag_off(login, client):
    farah = Session(client, "farah", T["clinic"]).mfa()
    assert farah.get(f"/api/v2/doctor/patients/{P['asha']}/voice-summaries").status_code == 404


def test_a_summary_cannot_go_on_a_which_doctor_row_or_unsealed_or_without_consent(va, owner):
    owner.execute(
        "INSERT INTO mb.guidance_sessions (id, tenant_id, patient_id, kind, source, language, status, specialty, urgency, kb_version, idempotency_key, created_by)"
        " VALUES ('90000000-0000-0000-0000-000000000001', mb.platform_tenant(), %s, 'which_doctor', 'text', 'en', 'recommendation', 'orthopedics', 'routine', 'p52.symptoms.v1', 'seed-key-0001', %s)",
        (P["asha"], U["asha"]),
    )
    asha = Session(va, "asha")
    r = asha.post(f"/api/v2/patient/{P['asha']}/voice/90000000-0000-0000-0000-000000000001/summary", {"consent": True, "state": {"utterances": ["knee"]}})
    assert r.status_code == 404
    with pytest.raises(Exception):  # noqa: B017 - the 0063 check: a summary needs a consent time
        owner.execute(
            "UPDATE mb.guidance_sessions SET summary_enc = '\\x6631000000000000000000000000000000000000000000000000000000000000'::bytea WHERE id = '90000000-0000-0000-0000-000000000001'"
        )
    with pytest.raises(Exception):  # noqa: B017 - plain text is not in the sealed format
        owner.execute(
            "UPDATE mb.guidance_sessions SET summary_enc = convert_to('my knee hurts', 'UTF8'), summary_consent_at = now() WHERE id = '90000000-0000-0000-0000-000000000001'"
        )


def test_the_functions_are_definers_and_no_route_takes_audio(va, owner):
    for fn in ("guidance_voice_summary_set", "guidance_voice_summary_get", "guidance_voice_summary_clear"):
        assert owner.execute("SELECT bool_and(prosecdef) FROM pg_proc WHERE proname = %s AND pronamespace = 'mb'::regnamespace", (fn,)).fetchone()[0], fn
    cols = {
        r[0]
        for r in owner.execute(
            "SELECT column_name FROM information_schema.columns WHERE table_schema = 'mb' AND table_name = 'guidance_sessions' AND column_name ILIKE '%%audio%%'"
        ).fetchall()
    }
    assert cols == set()
    spec = va.get("/openapi.json")
    paths = spec.json()["paths"] if spec.status_code == 200 else {}
    for path, ops in paths.items():
        if "/voice" in path:
            for op in ops.values():
                content = (op.get("requestBody") or {}).get("content") or {}
                assert set(content) <= {"application/json"}, path


def test_down_script_removes_0069_and_it_applies_again(db_url, dba):
    """DDL needs the function owner: ``dba`` (``owner`` is mb_definer in the non-superuser owner job)."""
    from medbridge.saas import migrate

    dba.execute((ROOT / "db/down/0069_p5v_voice_summary.down.sql").read_text())
    n = dba.execute("SELECT count(*) FROM pg_proc WHERE proname LIKE 'guidance_voice_summary_%%'").fetchone()[0]
    assert n == 0 and dba.execute("SELECT to_regclass('mb.guidance_sessions') IS NOT NULL").fetchone()[0]
    assert migrate.apply(db_url) == ["migrations/0069_p5v_voice_summary.sql"]
    assert dba.execute("SELECT count(*) FROM pg_proc WHERE proname LIKE 'guidance_voice_summary_%%'").fetchone()[0] == 3
