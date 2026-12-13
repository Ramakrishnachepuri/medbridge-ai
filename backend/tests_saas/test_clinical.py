"""M2 clinical workspace: scribe consent, AI drafts, approval with step-up, TPG gating, checks,
care plans, patient visibility (G1-G7, H1-H8, I1-I2, F1-F5 for the new tables)."""

from __future__ import annotations

import json

import psycopg
import pytest

from medbridge.saas.clinical_ai import CORPUS_PATH

from .conftest import P, T, U, as_user

APPT_ASHA = "13000000-0000-0000-0000-000000000001"  # Farah, clinic, first consult, video
APPT_RAVI = "13000000-0000-0000-0000-000000000002"  # Kiran, solo, first booking but a TPG follow-up (seen 60 days ago)


def med(s, name: str) -> str:
    return next(m["id"] for m in s.get("/api/v2/medicine-catalog").json()["items"] if m["generic_name"] == name)


def encounter(s, pid: str, mode: str = "video", appt: str | None = None) -> str:
    r = s.post("/api/v2/encounters", json={"patient_id": pid, "mode": mode, "appointment_id": appt})
    assert r.status_code == 201, r.text
    return r.json()["id"]


def scribe(s, eid: str, script: str = "fever-en") -> dict:
    assert s.post(f"/api/v2/encounters/{eid}/recording-consent", json={"language": "en", "patient_said_yes": True}).status_code == 201
    r = s.post(f"/api/v2/encounters/{eid}/transcript", json={"script_id": script})
    assert r.status_code == 201, r.text
    r = s.post(f"/api/v2/encounters/{eid}/note-draft")
    assert r.status_code == 201, r.text
    return r.json()


@pytest.fixture
def farah(login):
    return login("farah", T["clinic"], mfa=True)


@pytest.fixture
def kiran(login):
    return login("kiran", T["solo"], mfa=True)


def test_f1_doctor_list_shows_only_granted_patients_with_today_flag(farah, kiran, login):
    items = farah.get("/api/v2/doctor/patients").json()["items"]
    assert [i["patient_id"] for i in items] == [P["asha"]] and items[0]["next_appointment"]["id"] == APPT_ASHA
    assert farah.get("/api/v2/doctor/patients", params={"q": "ravi"}).json()["items"] == []
    assert [i["patient_id"] for i in kiran.get("/api/v2/doctor/patients", params={"q": "Rav"}).json()["items"]] == [P["ravi"]]
    assert farah.get("/api/v2/doctor/patients", tenant=T["orgclinic"]).json()["items"] == []
    assert login("asha").get("/api/v2/doctor/patients").status_code == 403


def test_doctor_record_respects_scopes_and_is_audited(kiran, owner):
    rec = kiran.get(f"/api/v2/doctor/patients/{P['ravi']}/record").json()
    assert rec["areas"] == {"reports": True, "medicines": False, "notes": True, "prescriptions": True}
    assert "medicines" not in rec and "allergies" not in rec
    assert len(rec["encounters"]) == 1 and rec["notes"][0]["status"] == "signed" and rec["notes"][0]["label"].startswith("Signed by Dr Kiran")
    assert kiran.get(f"/api/v2/doctor/patients/{P['asha']}/record").status_code == 404
    n = owner.execute("SELECT count(*) FROM mb.audit_log WHERE action = 'patient.read' AND patient_id = %s AND details->>'view' = 'doctor_record'", (P["ravi"],)).fetchone()[0]
    assert n == 1


def test_scribe_needs_consent_and_never_keeps_audio(farah, owner):
    eid = encounter(farah, P["asha"], appt=APPT_ASHA)
    r = farah.post(f"/api/v2/encounters/{eid}/transcript", json={"script_id": "fever-en"})
    assert r.status_code == 409 and "consent" in r.json()["message"]
    assert farah.post(f"/api/v2/encounters/{eid}/recording-consent", json={"language": "te", "patient_said_yes": False}).status_code == 422
    note = scribe(farah, eid)
    assert (
        note["status"] == "ai_draft" and note["provenance"] == "ai" and note["ai_run_id"] and note["label"] == "Simulated, demo only. AI draft, not reviewed by a doctor"
    )  # G1, I1
    assert "fever" in note["body"]["subjective"].lower() and note["body"]["label"] == "Simulated response, demo only" and note["is_simulated"]
    row = owner.execute("SELECT raw_audio_stored, source FROM mb.scribe_transcripts WHERE encounter_id = %s", (eid,)).fetchone()
    assert row == (False, "mock_script")
    c = owner.execute("SELECT purpose, method, notice_version FROM mb.consents c JOIN mb.recording_consents r ON r.consent_id = c.id WHERE r.encounter_id = %s", (eid,)).fetchone()
    assert c == ("consult_recording", "verbal_recorded_by_doctor", "2026-12-m2")
    with pytest.raises(psycopg.errors.CheckViolation):
        owner.execute("UPDATE mb.recording_consents SET audio_retained = true WHERE encounter_id = %s", (eid,))


def test_withdrawing_recording_consent_deletes_transcript_and_blanks_ai_draft(farah, owner):
    eid = encounter(farah, P["asha"], appt=APPT_ASHA)
    note = scribe(farah, eid)
    r = farah.post(f"/api/v2/encounters/{eid}/recording-consent/withdraw")
    assert r.status_code == 200 and r.json()["transcript_deleted"]
    assert owner.execute("SELECT count(*) FROM mb.scribe_transcripts WHERE encounter_id = %s", (eid,)).fetchone()[0] == 0
    assert owner.execute("SELECT status, length(body_enc) FROM mb.clinical_notes WHERE id = %s", (note["id"],)).fetchone() == ("discarded", 0)
    assert owner.execute("SELECT audio_deleted_at IS NOT NULL FROM mb.recording_consents WHERE encounter_id = %s", (eid,)).fetchone()[0]
    assert farah.post(f"/api/v2/encounters/{eid}/transcript", json={"script_id": "fever-en"}).status_code == 409


def test_patient_can_withdraw_recording_consent_too(farah, login, owner):
    eid = encounter(farah, P["asha"], appt=APPT_ASHA)
    scribe(farah, eid)
    cid = owner.execute("SELECT consent_id FROM mb.recording_consents WHERE encounter_id = %s", (eid,)).fetchone()[0]
    assert login("asha").post(f"/api/v2/consents/{cid}/withdraw").status_code == 200
    assert owner.execute("SELECT count(*) FROM mb.scribe_transcripts WHERE encounter_id = %s", (eid,)).fetchone()[0] == 0


def test_g2_ai_draft_cannot_be_approved_directly(farah):
    eid = encounter(farah, P["asha"], appt=APPT_ASHA)
    note = scribe(farah, eid)
    r = farah.post(f"/api/v2/notes/{note['id']}/approve")
    # every scribe draft in the test env is simulated, so the simulation guard answers first
    assert r.status_code == 409 and "simulated AI draft" in r.json()["message"]


def test_g2_non_simulated_ai_draft_still_hits_the_transition_rule(farah, owner):
    """The status machine itself refuses ai_draft -> approved, independent of the simulation guard."""
    eid = encounter(farah, P["asha"], appt=APPT_ASHA)
    note = scribe(farah, eid)
    owner.execute("UPDATE mb.clinical_notes SET status = 'discarded' WHERE id = %s", (note["id"],))
    tenant = owner.execute("SELECT tenant_id::text FROM mb.clinical_notes WHERE id = %s", (note["id"],)).fetchone()[0]
    run = owner.execute(
        "INSERT INTO mb.ai_runs (tenant_id, user_id, patient_id, encounter_id, purpose, lane, provider, model, model_version, consent_id, outcome, is_simulated) "
        "SELECT tenant_id, user_id, patient_id, encounter_id, purpose, lane, 'local', 'test-model', 'v1', consent_id, 'ok', false FROM mb.ai_runs WHERE id = (SELECT ai_run_id FROM mb.clinical_notes WHERE id = %s) RETURNING id",
        (note["id"],),
    ).fetchone()[0]
    as_user(owner, U["farah"], tenant)
    owner.execute("SET ROLE mb_ai")  # only the AI worker role may create ai_draft notes
    nid = owner.execute(
        "INSERT INTO mb.clinical_notes (tenant_id, encounter_id, patient_id, author_doctor_id, status, provenance, ai_run_id, body_enc) "
        "SELECT tenant_id, encounter_id, patient_id, author_doctor_id, 'ai_draft', 'ai', %s, convert_to('{}', 'UTF8') FROM mb.clinical_notes WHERE id = %s RETURNING id, is_simulated",
        (run, note["id"]),
    ).fetchone()
    owner.execute("RESET ROLE")
    assert nid[1] is False
    r = farah.post(f"/api/v2/notes/{nid[0]}/approve")
    assert r.status_code == 409 and "illegal note transition" in r.json()["message"]


def test_g3_to_g6_edit_approve_sign_then_patient_sees_it(farah, login, owner):
    eid = encounter(farah, P["asha"], appt=APPT_ASHA)
    note = scribe(farah, eid)
    asha = login("asha")
    assert asha.get(f"/api/v2/patients/{P['asha']}/clinical").json()["notes"] == []  # G6
    e = farah.c.put(
        f"/api/v2/notes/{note['id']}",
        json={**{k: note["body"][k] for k in ("subjective", "objective", "assessment", "plan")}, "plan": "Paracetamol when needed. Fluids."},
        headers=farah.h(),
    )
    assert e.status_code == 200 and e.json()["status"] == "draft" and e.json()["provenance"] == "ai_edited"  # G3
    assert farah.post(f"/api/v2/encounters/{eid}/care-plan", json={"note_id": note["id"], "kind": "follow_up", "title": "Follow-up if fever lasts 5 days"}).status_code == 201
    signed = farah.post(f"/api/v2/notes/{note['id']}/approve").json()
    assert signed["status"] == "signed" and len(signed["signature_ref"]) == 64 and signed["signature_method"] == "demo_hash"  # G5
    assert owner.execute("SELECT note_verify(%s, %s)", (note["id"], signed["signature_ref"])).fetchone()[0]
    r = farah.c.put(f"/api/v2/notes/{note['id']}", json={"plan": "changed"}, headers=farah.h())
    assert r.status_code == 409 and "locked" in r.json()["message"]
    clin = asha.get(f"/api/v2/patients/{P['asha']}/clinical").json()
    assert [n["id"] for n in clin["notes"]] == [note["id"]] and clin["notes"][0]["label"] == "Simulated, demo only. Signed by Dr Farah (synthetic)"
    assert [c["title"] for c in clin["care_plan"]] == ["Follow-up if fever lasts 5 days"]
    # family with view_summary sees the care plan but not the note (needs view_prescriptions)
    meena = login("meena").get(f"/api/v2/patients/{P['asha']}/clinical").json()
    assert meena["notes"] == [] and len(meena["care_plan"]) == 1
    item = clin["care_plan"][0]["id"]
    assert asha.post(f"/api/v2/care-plan/{item}/status", json={"status": "done"}).status_code == 200
    with pytest.raises(psycopg.errors.RaiseException):
        as_user(owner, U["asha"], T["platform"])
        owner.execute("UPDATE mb.care_plan_items SET title = 'x' WHERE id = %s", (item,))


def test_amendment_is_a_new_signed_version(farah, owner):
    eid = encounter(farah, P["asha"], appt=APPT_ASHA)
    n = farah.post(f"/api/v2/encounters/{eid}/notes", json={"subjective": "Cough", "plan": "Rest"}).json()
    farah.post(f"/api/v2/notes/{n['id']}/approve")
    v2 = farah.post(f"/api/v2/notes/{n['id']}/amend", json={"subjective": "Cough for 2 days", "plan": "Rest"}).json()
    assert v2["version"] == 2 and v2["supersedes_id"] == n["id"] and v2["status"] == "draft"
    s2 = farah.post(f"/api/v2/notes/{v2['id']}/approve").json()
    assert s2["status"] == "signed"
    assert owner.execute("SELECT status FROM mb.clinical_notes WHERE id = %s", (n["id"],)).fetchone()[0] == "amended"
    assert owner.execute("SELECT note_verify(%s, signature_ref) FROM mb.clinical_notes WHERE id = %s", (n["id"], n["id"])).fetchone()[0]


def test_g4_approval_needs_fresh_step_up_and_the_treating_doctor(farah, login, owner):
    eid = encounter(farah, P["asha"], appt=APPT_ASHA)
    n = farah.post(f"/api/v2/encounters/{eid}/notes", json={"subjective": "x"}).json()
    owner.execute("UPDATE mb_auth.sessions SET mfa_at = now() - interval '10 minutes' WHERE user_id = %s", (U["farah"],))
    r = farah.post(f"/api/v2/notes/{n['id']}/approve")
    assert r.status_code == 403 and r.json()["error"] == "step_up_required"
    # the database refuses too when app.step_up is not set, even with aal2
    as_user(owner, U["farah"], T["clinic"], "aal2")
    with pytest.raises(psycopg.errors.RaiseException, match="MFA|two-step"):
        owner.execute("SELECT mb.note_approve_sign(%s)", (n["id"],))
    owner.execute("RESET ROLE")
    farah.mfa()
    assert farah.post(f"/api/v2/notes/{n['id']}/approve").status_code == 200
    # another verified doctor with the right scopes elsewhere cannot approve this note
    other = login("kiran", T["solo"], mfa=True)
    assert other.post(f"/api/v2/notes/{n['id']}/approve").status_code == 404


def test_g7_ai_worker_role_cannot_update_notes(farah, owner):
    eid = encounter(farah, P["asha"], appt=APPT_ASHA)
    note = scribe(farah, eid)
    owner.execute("SET ROLE mb_ai")
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        owner.execute("UPDATE mb.clinical_notes SET status = 'draft' WHERE id = %s", (note["id"],))
    owner.execute("RESET ROLE")


def test_h1_h2_ai_prescription_needs_every_item_reviewed(farah, login):
    eid = encounter(farah, P["asha"], appt=APPT_ASHA)
    scribe(farah, eid)
    rx = farah.post(f"/api/v2/encounters/{eid}/rx-draft").json()
    assert rx["status"] == "ai_draft" and all(i["provenance"] == "ai" and not i["doctor_reviewed"] for i in rx["items"]) and rx["items"]  # H1
    assert farah.post(f"/api/v2/prescriptions/{rx['id']}/approve", json={"acknowledge_checks": True}).status_code == 409
    farah.post(f"/api/v2/prescriptions/{rx['id']}/review")
    farah.c.put(f"/api/v2/prescriptions/{rx['id']}", json={"diagnosis": "Viral sore throat"}, headers=farah.h())
    r = farah.post(f"/api/v2/prescriptions/{rx['id']}/approve", json={"acknowledge_checks": True})
    assert r.status_code == 409 and "1 item(s) not reviewed" in r.json()["message"]  # H2
    farah.post(f"/api/v2/prescriptions/{rx['id']}/items/{rx['items'][0]['id']}/review", json={})
    r = farah.post(f"/api/v2/prescriptions/{rx['id']}/approve", json={"acknowledge_checks": True})
    assert r.status_code == 409 and "simulated AI item" in r.json()["message"]  # reviewed but not edited
    farah.post(f"/api/v2/prescriptions/{rx['id']}/items/{rx['items'][0]['id']}/review", json={"dose": "1 tablet (500 mg) after food"})
    signed = farah.post(f"/api/v2/prescriptions/{rx['id']}/approve", json={"acknowledge_checks": True}).json()
    assert signed["status"] == "signed" and "Demo signature, not a valid prescription" in signed["label"] and "SYN-C1" in signed["label"]  # H7, H8
    assert signed["is_simulated"] and signed["label"].startswith("Simulated, demo only")
    v = farah.get(f"/api/v2/verify/prescription/{rx['id']}", params={"hash": signed["signature_ref"]}).json()
    assert v["valid_in_demo"] is True
    assert farah.get(f"/api/v2/verify/prescription/{rx['id']}", params={"hash": "0" * 64}).json()["valid_in_demo"] is False
    clin = login("asha").get(f"/api/v2/patients/{P['asha']}/clinical").json()
    assert [r["id"] for r in clin["prescriptions"]] == [rx["id"]] and clin["prescriptions"][0]["items"][0]["name_as_written"] == "paracetamol"


def _draft(s, eid, diagnosis="Hypertension"):
    return s.post("/api/v2/prescriptions", json={"encounter_id": eid, "diagnosis": diagnosis}).json()["id"]


def _add(s, rid, med_id):
    return s.post(f"/api/v2/prescriptions/{rid}/items", json={"medicine_id": med_id, "dose": "1 tablet", "frequency": "Once a day", "days": 5})


def test_h3_prohibited_medicines_are_refused(farah):
    eid = encounter(farah, P["asha"], appt=APPT_ASHA)
    rid = _draft(farah, eid)
    for name in ("morphine", "amphetamine"):
        r = _add(farah, rid, med(farah, name))
        assert r.status_code == 409 and "cannot be prescribed by telemedicine" in r.json()["message"]


def test_tpg_list_a_needs_video_on_first_consult_and_list_b_needs_follow_up(farah, kiran):
    audio = encounter(farah, P["asha"], mode="audio")
    rid = _draft(farah, audio)
    r = _add(farah, rid, med(farah, "metformin"))
    assert r.status_code == 409 and "List A" in r.json()["message"]
    assert _add(farah, rid, med(farah, "paracetamol")).status_code == 201  # List O any mode
    video = encounter(farah, P["asha"], appt=APPT_ASHA)
    rid2 = _draft(farah, video)
    assert _add(farah, rid2, med(farah, "metformin")).status_code == 201
    r = _add(farah, rid2, med(farah, "sitagliptin"))
    assert r.status_code == 409 and "follow-up" in r.json()["message"]
    # Ravi saw Dr Kiran 60 days ago: this audio consult is a follow-up, so List A refills and List B add-ons are allowed
    fu = encounter(kiran, P["ravi"], mode="audio", appt=APPT_RAVI)
    rid3 = _draft(kiran, fu)
    assert _add(kiran, rid3, med(kiran, "losartan")).status_code == 201
    assert _add(kiran, rid3, med(kiran, "spironolactone")).status_code == 201


def test_h4_diagnosis_required(farah):
    eid = encounter(farah, P["asha"], appt=APPT_ASHA)
    rid = _draft(farah, eid, diagnosis="")
    _add(farah, rid, med(farah, "paracetamol"))
    r = farah.post(f"/api/v2/prescriptions/{rid}/approve", json={"acknowledge_checks": True})
    assert r.status_code == 409 and "diagnosis" in r.json()["message"]


def test_allergy_and_interaction_checks_must_be_acknowledged(farah, kiran):
    eid = encounter(farah, P["asha"], appt=APPT_ASHA)
    rid = _draft(farah, eid, "Throat infection")
    _add(farah, rid, med(farah, "amoxicillin"))
    _add(farah, rid, med(farah, "metformin"))
    checks = farah.get(f"/api/v2/prescriptions/{rid}/checks").json()["items"]
    kinds = sorted(c["kind"] for c in checks)
    assert kinds == ["allergy", "duplicate"] and "Penicillin" in next(c for c in checks if c["kind"] == "allergy")["message"]
    r = farah.post(f"/api/v2/prescriptions/{rid}/approve", json={"acknowledge_checks": False})
    assert r.status_code == 409 and "acknowledge" in r.json()["message"]
    assert farah.post(f"/api/v2/prescriptions/{rid}/approve", json={"acknowledge_checks": True}).json()["checks_snapshot"] == checks
    # Kiran has no medicines scope for Ravi: the check says so instead of pretending it ran
    fu = encounter(kiran, P["ravi"], mode="video", appt=APPT_RAVI)
    rid2 = _draft(kiran, fu)
    _add(kiran, rid2, med(kiran, "lisinopril"))
    _add(kiran, rid2, med(kiran, "ibuprofen"))
    checks = kiran.get(f"/api/v2/prescriptions/{rid2}/checks").json()["items"]
    assert {c["kind"] for c in checks} == {"data_gap", "interaction"}
    inter = next(c for c in checks if c["kind"] == "interaction")
    assert inter["source_url"].startswith("https://dailymed.nlm.nih.gov/") and "NSAID" in inter["message"]


def test_h5_h6_signed_prescription_is_locked(farah, owner):
    eid = encounter(farah, P["asha"], appt=APPT_ASHA)
    rid = _draft(farah, eid, "Fever")
    _add(farah, rid, med(farah, "paracetamol"))
    farah.post(f"/api/v2/prescriptions/{rid}/approve", json={"acknowledge_checks": True})
    assert _add(farah, rid, med(farah, "cetirizine")).status_code == 409
    r = farah.c.put(f"/api/v2/prescriptions/{rid}", json={"diagnosis": "changed"}, headers=farah.h())
    assert r.status_code == 409
    as_user(owner, U["farah"], T["clinic"], "aal2")
    with pytest.raises(psycopg.errors.RaiseException):
        owner.execute("UPDATE mb.prescriptions SET signature_ref = 'x' WHERE id = %s", (rid,))


def test_admins_have_no_clinical_read_but_break_glass_does_and_is_audited(farah, login, owner):
    eid = encounter(farah, P["asha"], appt=APPT_ASHA)
    n = farah.post(f"/api/v2/encounters/{eid}/notes", json={"subjective": "x"}).json()
    farah.post(f"/api/v2/notes/{n['id']}/approve")
    sessions = {}
    for who, t in (("clinicadmin", T["clinic"]), ("orgadmin", T["orgclinic"]), ("padmin1", T["platform"]), ("auditor", T["platform"])):
        s = sessions[who] = login(who, t, mfa=True)
        assert s.get(f"/api/v2/patients/{P['asha']}/clinical").status_code in (403, 404), who
        as_user(owner, U[who], t, "aal2")
        assert owner.execute("SELECT count(*) FROM mb.clinical_notes").fetchone()[0] == 0, who
        assert owner.execute("SELECT count(*) FROM mb.care_plan_items").fetchone()[0] == 0, who
        owner.execute("RESET ROLE")
    a, b = sessions["padmin1"].mfa(), login("padmin2", mfa=True)
    bid = a.post("/api/v2/break-glass", json={"patient_id": P["asha"], "reason": "Synthetic emergency drill for testing access"}).json()["id"]
    assert b.post(f"/api/v2/break-glass/{bid}/approve").status_code == 200
    r = a.get(f"/api/v2/patients/{P['asha']}/clinical", headers={"X-MB-Break-Glass": bid})
    assert r.status_code == 200 and [x["id"] for x in r.json()["notes"]] == [n["id"]]
    assert owner.execute("SELECT count(*) FROM mb.audit_log WHERE action = 'clinical.read' AND break_glass_id = %s", (bid,)).fetchone()[0] == 1


def test_encounter_guard_doctor_cannot_open_for_someone_else_or_reopen(farah, owner):
    as_user(owner, U["farah"], T["clinic"], "aal2")
    with pytest.raises(psycopg.errors.RaiseException):
        owner.execute(
            "INSERT INTO mb.encounters (tenant_id, patient_id, doctor_id, mode_used, consent_basis) VALUES (%s, %s, '40000000-0000-0000-0000-0000000000d1', 'video', 'explicit')",
            (T["clinic"], P["asha"]),
        )
    owner.execute("RESET ROLE")
    eid = encounter(farah, P["asha"], appt=APPT_ASHA)
    assert farah.post(f"/api/v2/encounters/{eid}/close").status_code == 200
    assert farah.post(f"/api/v2/encounters/{eid}/close").status_code == 409
    assert farah.post(f"/api/v2/encounters/{eid}/notes", json={"subjective": "late"}).status_code in (201, 409)


def test_unverified_doctor_cannot_open_encounter(login, owner):
    owner.execute(
        "INSERT INTO mb.access_grants (tenant_id, patient_id, grantee_user_id, grantee_role, source, consent_id, scopes, valid_from, valid_until, status)"
        " VALUES (%s, %s, '10000000-0000-0000-0000-00000000000d', 'doctor', 'referral', '30000000-0000-0000-0000-000000000003', '{demographics,notes}', now() - interval '1 hour', now() + interval '1 day', 'active')",
        (T["orgclinic"], P["asha"]),
    )
    s = login("gopal.doctor@example.test", T["orgclinic"], mfa=True)
    r = s.post("/api/v2/encounters", json={"patient_id": P["asha"], "mode": "video"})
    assert r.status_code in (404, 409)


def test_assistant_cites_only_local_sources_or_says_not_covered(farah, owner):
    r = farah.post("/api/v2/assistant/ask", json={"question": "What does a high HbA1c mean?"}).json()
    assert r["covered"] and r["citations"] and all(c["url"].startswith("https://medlineplus.gov/") for c in r["citations"])
    urls = {json.loads(line)["url"] for line in CORPUS_PATH.read_text().splitlines()}
    assert {c["url"] for c in r["citations"]} <= urls and "[1]" in r["answer"] and "clinical judgement" in r["disclaimer"]
    r = farah.post("/api/v2/assistant/ask", json={"question": "How to treat a snake bite?"}).json()
    assert not r["covered"] and r["citations"] == [] and "not covered" in r["answer"]
    rows = owner.execute("SELECT provider, model, model_version, lane::text, is_simulated FROM mb.ai_runs WHERE purpose = 'ask' ORDER BY created_at").fetchall()
    assert rows and all(r == ("faiss", "all-MiniLM-L6-v2+faiss", "medlineplus-corpus-2026-12", "non_personal", False) for r in rows)


def test_no_clinical_ai_run_uses_gemini(farah, owner):
    eid = encounter(farah, P["asha"], appt=APPT_ASHA)
    scribe(farah, eid)
    farah.post(f"/api/v2/encounters/{eid}/rx-draft")
    rows = owner.execute("SELECT provider, lane::text FROM mb.ai_runs WHERE encounter_id = %s", (eid,)).fetchall()
    assert len(rows) == 3 and all(p == "mock" and lane == "personal" for p, lane in rows)
    with pytest.raises(psycopg.errors.CheckViolation):
        owner.execute(
            "INSERT INTO mb.ai_runs (tenant_id, purpose, lane, provider, model, consent_id, outcome) SELECT tenant_id, 'scribe_note', 'personal', 'gemini-2', 'x', consent_id, 'ok' FROM mb.ai_runs WHERE encounter_id = %s LIMIT 1",
            (eid,),
        )


def test_totp_secret_is_encrypted_at_rest(login, owner):
    login("farah", T["clinic"], mfa=True)
    row = owner.execute("SELECT secret_b32, secret_enc FROM mb_auth.totp_factors WHERE user_id = %s", (U["farah"],)).fetchone()
    assert row[0] is None and bytes(row[1])[:2] == b"v1" and len(bytes(row[1])) > 40


# ---------------- M2 fixes and additions (02:05 CST update) ----------------
def test_approval_needs_active_grant_and_live_consent_revoked_grant(farah, login, owner):
    eid = encounter(farah, P["asha"], appt=APPT_ASHA)
    n = farah.post(f"/api/v2/encounters/{eid}/notes", json={"subjective": "x"}).json()
    rid = _draft(farah, eid, "Fever")
    _add(farah, rid, med(farah, "paracetamol"))
    assert login("asha").post("/api/v2/grants/32000000-0000-0000-0000-000000000001/revoke").status_code == 200
    assert farah.post(f"/api/v2/notes/{n['id']}/approve").status_code in (403, 404, 409)
    assert farah.post(f"/api/v2/prescriptions/{rid}/approve", json={"acknowledge_checks": True}).status_code in (403, 404, 409)
    assert owner.execute("SELECT status FROM mb.clinical_notes WHERE id = %s", (n["id"],)).fetchone()[0] == "draft"
    owner.execute(
        "SELECT set_config('app.user_id', %s, false), set_config('app.tenant_id', %s, false), set_config('app.aal', 'aal2', false), set_config('app.step_up', 'on', false)",
        (U["farah"], T["clinic"]),
    )
    assert owner.execute("SELECT mb.doctor_can_approve_for(%s, %s, 'notes')", (eid, U["farah"])).fetchone()[0] is False


def test_approval_needs_live_consent_withdrawn_consent(farah, login, owner):
    eid = encounter(farah, P["asha"], appt=APPT_ASHA)
    n = farah.post(f"/api/v2/encounters/{eid}/notes", json={"subjective": "x"}).json()
    owner.execute(
        "SELECT set_config('app.user_id', %s, false), set_config('app.tenant_id', %s, false), set_config('app.aal', 'aal2', false), set_config('app.step_up', 'on', false)",
        (U["farah"], T["clinic"]),
    )
    assert owner.execute("SELECT mb.doctor_can_approve_for(%s, %s, 'notes')", (eid, U["farah"])).fetchone()[0] is True
    assert login("asha").post("/api/v2/consents/30000000-0000-0000-0000-000000000003/withdraw").status_code == 200
    assert owner.execute("SELECT mb.doctor_can_approve_for(%s, %s, 'notes')", (eid, U["farah"])).fetchone()[0] is False
    assert farah.post(f"/api/v2/notes/{n['id']}/approve").status_code in (403, 404, 409)
    assert owner.execute("SELECT status FROM mb.clinical_notes WHERE id = %s", (n["id"],)).fetchone()[0] == "draft"


def test_problems_and_vitals_reach_patient_and_family_only_after_signing(farah, login, owner):
    eid = encounter(farah, P["asha"], appt=APPT_ASHA)
    assert farah.post(f"/api/v2/encounters/{eid}/problems", json={"description": "Viral sore throat", "code": "J02.9"}).status_code == 201
    assert farah.post(f"/api/v2/encounters/{eid}/vitals", json={"kind": "temperature_c", "value": 38.4}).status_code == 201
    r = farah.post(f"/api/v2/encounters/{eid}/vitals", json={"kind": "spo2", "value": 150})
    assert r.status_code == 409  # range check
    asha, meena = login("asha"), login("meena")
    assert [p["description"] for p in asha.get(f"/api/v2/patients/{P['asha']}/clinical").json()["problems"]] == []
    n = farah.post(f"/api/v2/encounters/{eid}/notes", json={"subjective": "Sore throat"}).json()
    farah.post(f"/api/v2/notes/{n['id']}/approve")
    clin = asha.get(f"/api/v2/patients/{P['asha']}/clinical").json()
    assert [p["description"] for p in clin["problems"]] == ["Viral sore throat"] and {v["kind"] for v in clin["vitals"]} == {"temperature_c", "glucose_mg_dl"}
    fam = meena.get(f"/api/v2/patients/{P['asha']}/clinical").json()
    assert len(fam["problems"]) == 1 and fam["notes"] == []
    assert asha.post(f"/api/v2/patients/{P['asha']}/vitals", json={"kind": "pulse", "value": 72}).status_code == 201
    assert meena.post(f"/api/v2/patients/{P['asha']}/vitals", json={"kind": "pulse", "value": 72}).status_code == 403  # no manage_medicines
    for who, t in (("clinicadmin", T["clinic"]), ("padmin1", T["platform"])):
        as_user(owner, U[who], t, "aal2")
        assert owner.execute("SELECT count(*) FROM mb.patient_problems").fetchone()[0] == 0
        assert owner.execute("SELECT count(*) FROM mb.patient_vitals").fetchone()[0] == 0
        owner.execute("RESET ROLE")


def test_kiran_sees_ravis_problem_list_and_can_resolve_it(kiran, login):
    rec = kiran.get(f"/api/v2/doctor/patients/{P['ravi']}/record").json()
    assert [p["code"] for p in rec["problems"]] == ["I10"] and {v["kind"] for v in rec["vitals"]} == {"bp_systolic", "bp_diastolic"}
    assert kiran.c.put(f"/api/v2/problems/{rec['problems'][0]['id']}", json={"status": "resolved"}, headers=kiran.h()).status_code == 200
    assert login("ravi").get(f"/api/v2/patients/{P['ravi']}/clinical").json()["problems"][0]["status"] == "resolved"


def test_attach_only_reports_the_doctor_can_read(farah, kiran, login):
    eid = encounter(farah, P["asha"], appt=APPT_ASHA)
    assert farah.post(f"/api/v2/encounters/{eid}/attachments", json={"report_id": "50000000-0000-0000-0000-000000000001", "note": "Latest sugar test"}).status_code == 201
    assert farah.post(f"/api/v2/encounters/{eid}/attachments", json={"report_id": "50000000-0000-0000-0000-000000000002"}).status_code == 409  # Ravi's report
    assert farah.post(f"/api/v2/encounters/{eid}/attachments", json={}).status_code == 422
    items = farah.get(f"/api/v2/encounters/{eid}/attachments").json()["items"]
    assert len(items) == 1 and items[0]["lab_name"] == "Synthetic Lab"
    assert kiran.get(f"/api/v2/encounters/{eid}/attachments").json()["items"] == []
    assert len(login("asha").get(f"/api/v2/encounters/{eid}/attachments").json()["items"]) == 1


def test_signed_to_issued_demo_step_stores_only_the_pdf_hash(farah, owner):
    eid = encounter(farah, P["asha"], appt=APPT_ASHA)
    rid = _draft(farah, eid, "Fever")
    _add(farah, rid, med(farah, "paracetamol"))
    sha = "ab" * 32
    assert farah.post(f"/api/v2/prescriptions/{rid}/issue", json={"pdf_sha256": sha, "pdf_bytes": 2048}).status_code == 409  # not signed yet
    farah.post(f"/api/v2/prescriptions/{rid}/approve", json={"acknowledge_checks": True})
    r = farah.post(f"/api/v2/prescriptions/{rid}/issue", json={"pdf_sha256": sha, "pdf_bytes": 2048}).json()
    assert r["status"] == "issued"
    doc = owner.execute(
        "SELECT kind::text, object_key, encode(sha256, 'hex'), wrapped_dek FROM mb.documents d JOIN mb.prescriptions p ON p.pdf_document_id = d.id WHERE p.id = %s", (rid,)
    ).fetchone()
    assert doc[0] == "prescription_pdf" and doc[1].startswith("demo-not-stored/") and doc[2] == sha and bytes(doc[3]) == b"\x00"
    assert farah.post(f"/api/v2/prescriptions/{rid}/issue", json={"pdf_sha256": sha, "pdf_bytes": 2048}).status_code == 409
    assert farah.get(f"/api/v2/verify/prescription/{rid}", params={"hash": r["signature_ref"]}).json()["valid_in_demo"] is True


def test_dashboard_and_timeline(farah, kiran, login):
    eid = encounter(farah, P["asha"], appt=APPT_ASHA)
    scribe(farah, eid)
    d = farah.get("/api/v2/doctor/dashboard").json()
    assert d["pending_notes"] and d["scribe_active"] == 1 and d["consultations_7d"] == 1 and d["todays_appointments"] in (0, 1)
    k = kiran.get("/api/v2/doctor/dashboard").json()
    assert [f["title"] for f in k["follow_ups"]] == ["Follow-up consultation with Dr Kiran"] and k["pending_notes"] == []
    tl = login("asha").get(f"/api/v2/patients/{P['asha']}/timeline").json()["items"]
    assert "note" not in {i["kind"] for i in tl}  # the AI draft is not visible to the patient
    assert "note" in {i["kind"] for i in farah.get(f"/api/v2/patients/{P['asha']}/timeline").json()["items"]}
    assert {"consultation", "note", "problem", "vital", "care_plan", "report"} <= {i["kind"] for i in login("ravi").get(f"/api/v2/patients/{P['ravi']}/timeline").json()["items"]}


def test_self_hosted_transcription_is_off_by_default(farah):
    eid = encounter(farah, P["asha"], appt=APPT_ASHA)
    r = farah.c.post(f"/api/v2/encounters/{eid}/transcript-audio", content=b"\x1a\x45\xdf\xa3", headers={**farah.h(), "Content-Type": "audio/webm"})
    assert r.status_code == 501 and r.json()["error"] == "transcriber_off"


def test_assistant_uses_the_faiss_index_by_default(farah):
    from medbridge.hosted.rag import get_rag

    r = farah.post("/api/v2/assistant/ask", json={"question": "What does a high HbA1c mean?"}).json()
    assert r["retrieval"] == "faiss" and r["covered"] and get_rag().embeddings is not None and get_rag().embeddings.loaded


def test_assistant_keyword_fallback(farah, monkeypatch):
    monkeypatch.setenv("SAAS_ASSISTANT_RETRIEVER", "keyword")
    r = farah.post("/api/v2/assistant/ask", json={"question": "What does a high HbA1c mean?"}).json()
    assert r["retrieval"] == "keyword" and r["covered"] and r["citations"][0]["url"].startswith("https://medlineplus.gov/")
    r = farah.post("/api/v2/assistant/ask", json={"question": "How to treat a snake bite?"}).json()
    assert r["retrieval"] == "keyword" and not r["covered"]
