"""M2 AI safeguards as a security/regression suite (runs in CI on every push): simulation only in
demo/test, sticky is_simulated, provider identification in ai_runs and audit, PHI routing guard,
synthetic/real tenant separation, and no Gemini anywhere."""

from __future__ import annotations

import psycopg
import pytest
from fastapi.testclient import TestClient

from medbridge.saas import clinical_ai as ai

from .conftest import P, Session, T, U, as_user
from .test_clinical import APPT_ASHA, encounter, scribe


@pytest.fixture
def farah(login):
    return login("farah", T["clinic"], mfa=True)


# ---------------- simulation env gating ----------------
@pytest.mark.parametrize("env,allowed", [("test", True), ("demo", True), ("dev", False), ("prod", False), ("review", False)])
def test_simulation_is_allowed_only_in_demo_and_test(env, allowed):
    assert ai.simulation_allowed(env) is allowed
    if not allowed:
        with pytest.raises(ai.AIUnavailable, match="AI unavailable"):
            ai.draft_note(ai.transcribe_mock("fever-en"), env, synthetic=True)


def test_api_outside_demo_test_fails_closed_with_ai_unavailable(db_url, monkeypatch):
    from medbridge.saas import settings
    from medbridge.saas.app import create_app

    monkeypatch.setenv("SAAS_ENV", "dev")
    settings.get_saas_settings.cache_clear()
    with TestClient(create_app()) as c:
        s = Session(c, "farah", T["clinic"]).mfa()
        eid = s.post("/api/v2/encounters", json={"patient_id": P["asha"], "mode": "video", "appointment_id": APPT_ASHA}).json()["id"]
        assert s.post(f"/api/v2/encounters/{eid}/recording-consent", json={"language": "en", "patient_said_yes": True}).status_code == 201
        r = s.post(f"/api/v2/encounters/{eid}/transcript", json={"script_id": "fever-en"})
        assert r.status_code == 503 and r.json()["error"] == "ai_unavailable" and "AI unavailable" in r.json()["message"]
        assert s.post(f"/api/v2/encounters/{eid}/rx-draft").status_code in (409, 503)


# ---------------- sticky is_simulated ----------------
def test_is_simulated_is_sticky_through_edit_sign_and_amend(farah, owner):
    eid = encounter(farah, P["asha"], appt=APPT_ASHA)
    note = scribe(farah, eid)
    r = farah.post(f"/api/v2/notes/{note['id']}/approve")
    assert r.status_code == 409
    farah.c.put(f"/api/v2/notes/{note['id']}", json={"subjective": note["body"]["subjective"]}, headers=farah.h())  # saved, unchanged text
    r = farah.post(f"/api/v2/notes/{note['id']}/approve")
    assert r.status_code == 409 and "simulated AI draft" in r.json()["message"]
    e = farah.c.put(f"/api/v2/notes/{note['id']}", json={"plan": "Paracetamol when needed (doctor edited)"}, headers=farah.h()).json()
    assert e["doctor_edited_at"] and e["is_simulated"]
    signed = farah.post(f"/api/v2/notes/{note['id']}/approve").json()
    assert signed["status"] == "signed" and signed["is_simulated"] and signed["label"].startswith("Simulated, demo only")
    v2 = farah.post(f"/api/v2/notes/{note['id']}/amend", json={"subjective": "rewritten by the doctor"}).json()
    assert v2["is_simulated"] is True  # an amendment of simulated content stays simulated
    for role in ("mb_app", "mb_ai", "mb_job"):
        owner.execute("RESET ROLE")
        if role == "mb_app":
            as_user(owner, U["farah"], T["clinic"], "aal2")
        else:
            owner.execute(f"SET ROLE {role}")
        with pytest.raises((psycopg.errors.RaiseException, psycopg.errors.InsufficientPrivilege)):
            owner.execute("UPDATE mb.clinical_notes SET is_simulated = false WHERE id = %s", (v2["id"],))
    owner.execute("RESET ROLE")
    with pytest.raises(psycopg.errors.RaiseException):  # not even the table owner, while the trigger stands
        owner.execute("UPDATE mb.clinical_notes SET is_simulated = false WHERE id = %s", (note["id"],))
    # excluded from any real-record export
    assert owner.execute("SELECT count(*) FROM mb.v_exportable_notes WHERE id IN (%s, %s)", (note["id"], v2["id"])).fetchone()[0] == 0


def test_simulated_prescription_needs_each_item_edited_and_stays_marked(farah, owner):
    eid = encounter(farah, P["asha"], appt=APPT_ASHA)
    scribe(farah, eid)
    rx = farah.post(f"/api/v2/encounters/{eid}/rx-draft").json()
    assert rx["is_simulated"]
    farah.post(f"/api/v2/prescriptions/{rx['id']}/review")
    farah.c.put(f"/api/v2/prescriptions/{rx['id']}", json={"diagnosis": "Viral sore throat"}, headers=farah.h())
    item = rx["items"][0]["id"]
    farah.post(f"/api/v2/prescriptions/{rx['id']}/items/{item}/review", json={})
    assert "simulated AI item" in farah.post(f"/api/v2/prescriptions/{rx['id']}/approve", json={"acknowledge_checks": True}).json()["message"]
    farah.post(f"/api/v2/prescriptions/{rx['id']}/items/{item}/review", json={"frequency": "Up to three times a day, doctor edited"})
    s = farah.post(f"/api/v2/prescriptions/{rx['id']}/approve", json={"acknowledge_checks": True}).json()
    assert s["status"] == "signed" and s["is_simulated"]
    assert owner.execute("SELECT count(*) FROM mb.v_exportable_prescriptions WHERE id = %s", (rx["id"],)).fetchone()[0] == 0


# ---------------- provider identification ----------------
def test_every_ai_output_names_provider_model_version_and_is_audited(farah, owner):
    eid = encounter(farah, P["asha"], appt=APPT_ASHA)
    scribe(farah, eid)
    farah.post(f"/api/v2/encounters/{eid}/rx-draft")
    farah.post("/api/v2/assistant/ask", json={"question": "What does a high HbA1c mean?"})
    rows = owner.execute("SELECT purpose::text, provider, model, model_version, is_simulated FROM mb.ai_runs ORDER BY created_at").fetchall()
    assert {r[0] for r in rows} == {"scribe_transcribe", "scribe_note", "rx_suggest", "ask"}
    assert all(r[1] and r[2] and r[3] and r[3] != "unversioned" for r in rows), rows
    assert all(r[4] for r in rows if r[0] != "ask") and not any(r[4] for r in rows if r[0] == "ask")
    for action in ("scribe.transcribe", "note.ai_draft.create", "rx.ai_draft.create", "assistant.ask"):
        d = owner.execute("SELECT details FROM mb.audit_log WHERE action = %s ORDER BY id DESC LIMIT 1", (action,)).fetchone()[0]
        assert d.get("provider"), action
    with pytest.raises(psycopg.errors.RaiseException):
        owner.execute("UPDATE mb.ai_runs SET provider = 'x'")


def test_gemini_is_refused_as_a_provider_in_every_lane(owner):
    for lane in ("personal", "non_personal"):
        with pytest.raises(psycopg.errors.CheckViolation):
            owner.execute(
                "INSERT INTO mb.ai_runs (tenant_id, purpose, lane, provider, model, consent_id, outcome) VALUES (%s, 'ask', %s, 'Google-Gemini', 'x', '30000000-0000-0000-0000-000000000001', 'ok')",
                (T["platform"], lane),
            )
    for kind in ai.PROVIDERS:
        assert not any("gemini" in v for v in ai.PROVIDERS[kind][1])


# ---------------- PHI routing guard ----------------
@pytest.mark.parametrize(
    "name,personal,synthetic,env,ok",
    [
        ("mock", True, False, "prod", True),
        ("local", True, False, "prod", True),
        ("whisper_self", True, False, "prod", True),
        ("faiss", True, False, "prod", True),
        ("groq", True, False, "prod", False),
        ("groq", True, False, "dev", False),  # real patient data never to an external API
        ("groq", True, True, "prod", False),
        ("groq", True, True, "review", False),
        ("groq", True, True, "dev", True),  # synthetic data in dev or demo only
        ("groq", True, True, "demo", True),
        ("openai", True, True, "dev", False),
        ("gemini", False, True, "dev", False),
    ],
)
def test_privacy_guard(name, personal, synthetic, env, ok):
    if ok:
        ai.privacy_guard(name, personal=personal, synthetic=synthetic, env=env)
    else:
        with pytest.raises(ai.PrivacyGuardError):
            ai.privacy_guard(name, personal=personal, synthetic=synthetic, env=env)


def test_note_chain_skips_a_blocked_provider_and_falls_back(monkeypatch):
    calls = []
    monkeypatch.setitem(ai.NOTE_ADAPTERS, "groq", (lambda t: calls.append("groq") or {}, "g", "1", False))
    monkeypatch.setenv("SAAS_NOTE_PROVIDER", "groq")
    res = ai.draft_note(ai.transcribe_mock("fever-en"), "test", synthetic=True)  # guard blocks groq in test
    assert calls == [] and res["provider"] == "mock" and res["is_simulated"] and res["note"]["label"] == "Simulated response, demo only"
    assert res["tried"] == ["groq:PrivacyGuardError"]
    monkeypatch.setitem(ai.NOTE_ADAPTERS, "local", (lambda t: (_ for _ in ()).throw(RuntimeError("down")), "l", "1", False))
    monkeypatch.setenv("SAAS_NOTE_PROVIDER", "local")
    res = ai.draft_note(ai.transcribe_mock("fever-en"), "test", synthetic=False)
    assert res["provider"] == "mock" and res["tried"] == ["local:RuntimeError"]
    good = {k: "ok" for k in ai.SOAP_KEYS}
    monkeypatch.setitem(ai.NOTE_ADAPTERS, "local", (lambda t: dict(good), "l", "7", False))
    res = ai.draft_note(ai.transcribe_mock("fever-en"), "prod", synthetic=False)
    assert res["provider"] == "local" and res["version"] == "7" and not res["is_simulated"]


# ---------------- synthetic / real separation ----------------
def test_synthetic_and_real_never_mix(owner, login):
    owner.execute("INSERT INTO mb.tenants (id, kind, name, slug, is_synthetic) VALUES ('0e000000-0000-0000-0000-0000000000e9', 'clinic', 'Real clinic (test)', 'real-test', false)")
    assert owner.execute("SELECT is_synthetic FROM mb.tenants WHERE id = %s", (T["clinic"],)).fetchone()[0] is True
    with pytest.raises(psycopg.errors.RaiseException, match="synthetic and real"):  # a synthetic patient's data into a real tenant
        owner.execute(
            "INSERT INTO mb.consents (tenant_id, patient_id, given_by_user_id, purpose, notice_version, language, method) VALUES ('0e000000-0000-0000-0000-0000000000e9', %s, %s, 'telemedicine_consult', 'x', 'en', 'checkbox')",
            (P["asha"], U["asha"]),
        )
    with pytest.raises(psycopg.errors.RaiseException, match="cannot switch"):
        owner.execute("UPDATE mb.tenants SET is_synthetic = false WHERE id = %s", (T["clinic"],))
    with pytest.raises(psycopg.errors.RaiseException):
        owner.execute("UPDATE mb.patients SET is_synthetic = false WHERE id = %s", (P["asha"],))
    with pytest.raises(psycopg.errors.RaiseException, match="child tenant"):
        owner.execute("INSERT INTO mb.tenants (kind, parent_tenant_id, name, slug, is_synthetic) VALUES ('clinic', %s, 'x', 'x-child', false)", (T["org"],))
    # the API refuses a real tenant outside prod
    owner.execute("INSERT INTO mb.memberships (tenant_id, user_id, role_code, scope) VALUES ('0e000000-0000-0000-0000-0000000000e9', %s, 'doctor', 'tenant')", (U["farah"],))
    s = login("farah", "0e000000-0000-0000-0000-0000000000e9", mfa=True)
    r = s.get("/api/v2/doctor/patients")
    assert r.status_code == 403 and r.json()["error"] == "environment_mismatch"
