"""API wall + RLS wall together (B7, C1, C2, C3, D2, D3, D4, E1, E2, E3, E5, F4, F5, K5, M3)."""

from __future__ import annotations

import pytest

from .conftest import EMAIL, P, T


def test_b7_patient_cannot_open_doctor_or_admin_workspace(login, owner):
    s = login("asha")
    for ws in ("doctor", "admin", "family"):
        r = s.get(f"/api/v2/workspaces/{ws}")
        assert r.status_code == 403 and r.json()["error"] == "no_workspace_access"
        assert "message" in r.json() and "profiles" not in r.json()
    assert owner.execute("SELECT count(*) FROM mb.audit_log WHERE action = 'workspace.doctor.open' AND outcome = 'denied'").fetchone()[0] == 1


def test_non_member_tenant_header_is_refused(login):
    s = login("asha")
    assert s.get("/api/v2/workspaces/patient", tenant=T["clinic"]).json()["error"] == "not_a_member"


def test_c1_cross_tenant_reads_are_404(login):
    kiran = login("kiran", T["solo"], mfa=True)
    assert kiran.get(f"/api/v2/patients/{P['ravi']}").status_code == 200
    for path in (f"/api/v2/patients/{P['asha']}", f"/api/v2/patients/{P['asha']}/reports", f"/api/v2/patients/{P['asha']}/medicines"):
        assert kiran.get(path).status_code == 404


def test_c2_grant_from_one_tenant_does_not_apply_in_another(login):
    farah = login("farah", mfa=True)
    assert farah.get(f"/api/v2/patients/{P['asha']}/reports", tenant=T["clinic"]).status_code == 200
    assert farah.get(f"/api/v2/patients/{P['asha']}/reports", tenant=T["orgclinic"]).status_code == 404
    home = farah.get("/api/v2/workspaces/doctor", tenant=T["orgclinic"]).json()
    assert home["patients"] == []


def test_c3_org_admin_manages_child_clinic_without_clinical_read(login):
    s = login("orgadmin", T["orgclinic"], mfa=True)
    home = s.get("/api/v2/workspaces/admin")
    assert home.status_code == 200 and home.json()["member_count"] == 2
    assert s.get(f"/api/v2/patients/{P['asha']}/reports").status_code in (403, 404)


def test_d2_stranger_gets_nothing(login):
    s = login("stranger")
    for pid in P.values():
        for sub in ("", "/reports", "/medicines", "/appointments"):
            assert s.get(f"/api/v2/patients/{pid}{sub}").status_code == 404


def test_d3_platform_admin_without_break_glass_is_denied_and_audited(login, owner):
    s = login("padmin1", mfa=True)
    r = s.get(f"/api/v2/patients/{P['asha']}/reports")
    assert r.status_code == 404 and "items" not in r.json()  # 0 rows: looks like no such patient
    assert owner.execute("SELECT count(*) FROM mb.audit_log WHERE actor_user_id = '10000000-0000-0000-0000-000000000009' AND outcome = 'denied'").fetchone()[0] >= 1


def test_d4_clinic_admin_sees_appointment_metadata_only(login):
    s = login("clinicadmin", T["clinic"], mfa=True)
    items = s.get("/api/v2/admin/appointments").json()["items"]
    assert len(items) == 1
    assert set(items[0]) == {"id", "doctor_name", "mode", "status", "kind", "starts_at"}


def test_e1_family_invite_is_invited_until_accepted_with_consent(login, owner):
    ravi = login("ravi")
    r = ravi.post("/api/v2/family-links", {"patient_id": P["ravi"], "member_email": EMAIL["meena"], "relationship": "sister", "scopes": ["view_reports", "book_appointments"]})
    assert r.status_code == 201 and r.json()["status"] == "invited"
    lid, consent = r.json()["id"], r.json()["consent_id"]
    c = owner.execute("SELECT purpose, scopes, notice_version, given_by_user_id::text FROM mb.consents WHERE id = %s", (consent,)).fetchone()
    assert c[0] == "family_sharing" and sorted(c[1]) == ["book_appointments", "view_reports"] and c[2] == "2026-12-m1"
    meena = login("meena")
    assert meena.get(f"/api/v2/patients/{P['ravi']}/reports").status_code == 404  # invited is not access
    assert meena.post(f"/api/v2/family-links/{lid}/accept").json()["status"] == "active"
    assert meena.get(f"/api/v2/patients/{P['ravi']}/reports").status_code == 200


def test_e1_member_cannot_widen_own_scopes(owner):
    from .conftest import U, as_user

    as_user(owner, U["meena"], T["platform"])
    import psycopg
    import pytest

    with pytest.raises(psycopg.errors.RaiseException, match="cannot change scopes"):
        owner.execute("UPDATE mb.family_links SET scopes = scopes || '{view_medicines}' WHERE id = '31000000-0000-0000-0000-000000000001'")


def test_e2_scope_missing_means_403(login):
    meena = login("meena")
    assert meena.get(f"/api/v2/patients/{P['asha']}/reports").status_code == 200
    r = meena.get(f"/api/v2/patients/{P['asha']}/medicines")
    assert r.status_code == 403 and r.json()["error"] == "no_access"


def test_e3_removing_a_scope_or_revoking_is_immediate(login):
    asha, meena = login("asha"), login("meena")
    lid = "31000000-0000-0000-0000-000000000001"
    assert asha.post(f"/api/v2/family-links/{lid}/scopes", {"scopes": ["view_summary"]}).status_code == 200
    assert meena.get(f"/api/v2/patients/{P['asha']}/reports").status_code == 403
    assert meena.get(f"/api/v2/patients/{P['asha']}").status_code == 200
    assert asha.post(f"/api/v2/family-links/{lid}/revoke").status_code == 200
    assert meena.get(f"/api/v2/patients/{P['asha']}").status_code == 404


def test_e5_withdrawn_consent_stops_dependent_access(login, owner):
    asha, meena, farah = login("asha"), login("meena"), login("farah", T["clinic"], mfa=True)
    assert farah.get(f"/api/v2/patients/{P['asha']}/reports").status_code == 200
    assert asha.post("/api/v2/consents/30000000-0000-0000-0000-000000000003/withdraw").status_code == 200
    assert farah.get(f"/api/v2/patients/{P['asha']}/reports").status_code == 404
    assert asha.post("/api/v2/consents/30000000-0000-0000-0000-000000000002/withdraw").status_code == 200
    assert meena.get(f"/api/v2/patients/{P['asha']}/reports").status_code == 404
    assert owner.execute("SELECT status FROM mb.family_links WHERE id = '31000000-0000-0000-0000-000000000001'").fetchone()[0] == "revoked"
    # a withdrawn consent cannot be withdrawn again or edited
    assert asha.post("/api/v2/consents/30000000-0000-0000-0000-000000000002/withdraw").status_code == 404


def client_notice_version(s, purpose: str, lang: str) -> str:
    return next(i["version"] for i in s.get("/api/v2/consent-notices", params={"language": lang}).json()["items"] if i["purpose"] == purpose)


def test_consent_record_has_purpose_scope_version_and_time(login):
    asha = login("asha")
    r = asha.post("/api/v2/consents", {"patient_id": P["asha"], "purpose": "family_sharing", "scopes": ["view_reports"], "language": "te"})
    # the version recorded is the Telugu notice the person was shown (hardening 0012: 2026-12-r1)
    shown = client_notice_version(asha, "family_sharing", "te")
    assert r.status_code == 201 and r.json()["notice_version"] == shown == "2026-12-r1"
    en = asha.post("/api/v2/consents", {"patient_id": P["asha"], "purpose": "family_sharing", "scopes": ["view_reports"], "language": "en"})
    assert en.json()["notice_version"] == "2026-12-m1"  # English notice unchanged
    items = asha.get("/api/v2/consents", params={"patient_id": P["asha"]}).json()["items"]
    mine = next(i for i in items if i["id"] == r.json()["id"])
    assert mine["purpose"] == "family_sharing" and mine["scopes"] == ["view_reports"] and mine["language"] == "te" and mine["given_at"]
    assert login("ravi").post("/api/v2/consents", {"patient_id": P["asha"], "purpose": "family_sharing", "scopes": []}).status_code == 404


def test_consent_notices_are_plain_english_without_em_dashes(client):
    items = client.get("/api/v2/consent-notices").json()["items"]
    # M2 adds recording; M10 final (0031 RX, marked in 0043) adds the prescription email notice
    assert {i["purpose"] for i in items} == {"health_record_storage", "family_sharing", "telemedicine_consult", "consult_recording", "email_updates"}
    for i in items:
        assert "\u2014" not in i["body"] and "\u2014" not in i["title"]
        assert "at any time" in i["body"] and "synthetic data only" in i["body"]


@pytest.mark.parametrize("lang", ["te", "hi"])
def test_m2_telugu_and_hindi_notices_exist_and_are_marked_ai_written(client, lang):
    r = client.get("/api/v2/consent-notices", params={"language": lang}).json()
    assert {i["purpose"] for i in r["items"]} == {"health_record_storage", "family_sharing", "telemedicine_consult", "consult_recording", "email_updates"}
    assert all(i["language"] == lang and i["ai_written"] for i in r["items"]) and "not reviewed" in r["language_note"]
    assert not any("\u2014" in i["body"] for i in r["items"])


MARKER = {"te": "వైద్య నిపుణులు గానీ న్యాయ నిపుణులు గానీ ఇంకా సమీక్షించలేదు", "hi": "किसी चिकित्सा या कानूनी विशेषज्ञ ने समीक्षा नहीं की है"}


@pytest.mark.parametrize("lang", ["te", "hi"])
def test_hardening_te_hi_notices_are_marked_not_medically_or_legally_reviewed(client, lang):
    r = client.get("/api/v2/consent-notices", params={"language": lang}).json()
    assert r["language_note"].startswith("AI-written, not medically or legally reviewed.")
    assert len(r["items"]) == 5
    for i in r["items"]:
        # 0012 marked the four M1/M2 notices; 0043 marked the M10 prescription email notice the same way
        assert (
            i["version"] == ("2026-12-rx2" if i["purpose"] == "email_updates" else "2026-12-r1")
            and i["ai_written"]
            and i["review_note"] == "AI-written, not medically or legally reviewed"
        )
        assert MARKER[lang] in i["body"][:160]  # the marker is the notice's first sentence
    rec = next(i for i in r["items"] if i["purpose"] == "consult_recording")
    assert ("ఆడియో" if lang == "te" else "ऑडियो") in rec["body"]  # the recording notice is there too
    hrs = next(i for i in r["items"] if i["purpose"] == "health_record_storage")
    assert ("డేటా ప్రొటెక్షన్ బోర్డు" if lang == "te" else "डेटा संरक्षण बोर्ड") in hrs["body"]  # same grievance sentence as English
    en = client.get("/api/v2/consent-notices").json()
    assert en["language_note"] is None and all(i["review_note"] is None and not i["ai_written"] for i in en["items"])


def test_hardening_the_database_refuses_an_unmarked_ai_notice(owner):
    import psycopg

    with pytest.raises(psycopg.errors.CheckViolation):
        owner.execute("INSERT INTO mb.consent_notices (version, purpose, language, title, body, ai_written) VALUES ('2026-12-r2', 'family_sharing', 'te', 't', 'b', true)")


def test_f4_patient_revokes_doctor_grant(login):
    asha, farah = login("asha"), login("farah", T["clinic"], mfa=True)
    assert asha.post("/api/v2/grants/32000000-0000-0000-0000-000000000001/revoke").status_code == 200
    assert farah.get(f"/api/v2/patients/{P['asha']}").status_code == 404
    assert login("ravi").post("/api/v2/grants/32000000-0000-0000-0000-000000000002/revoke").status_code == 200
    assert login("asha").post("/api/v2/grants/32000000-0000-0000-0000-000000000002/revoke").status_code == 404


def test_f5_doctor_reads_are_audited_and_m3_patient_sees_access_history(login):
    farah = login("farah", T["clinic"], mfa=True)
    farah.get(f"/api/v2/patients/{P['asha']}")
    farah.get(f"/api/v2/patients/{P['asha']}/reports")
    hist = login("asha").get(f"/api/v2/patients/{P['asha']}/access-history").json()["items"]
    actions = [h["action"] for h in hist if not h["by_me"]]
    assert "patient.read" in actions and "reports.read" in actions
    assert login("ravi").get(f"/api/v2/patients/{P['asha']}/access-history").status_code == 404


def test_k5_break_glass_two_person_time_limited_and_audited(login, owner):
    a1, a2 = login("padmin1", mfa=True), login("padmin2", mfa=True)
    r = a1.post("/api/v2/break-glass", {"patient_id": P["asha"], "reason": "Synthetic incident drill: patient locked out"})
    assert r.status_code == 201
    bid = r.json()["id"]
    assert a1.get(f"/api/v2/patients/{P['asha']}/reports", headers={"X-MB-Break-Glass": bid}).status_code == 404  # not approved yet
    assert a1.post(f"/api/v2/break-glass/{bid}/approve").json()["error"] == "second_approver_required"
    assert a2.post(f"/api/v2/break-glass/{bid}/approve").status_code == 200
    r = a1.get(f"/api/v2/patients/{P['asha']}/reports", headers={"X-MB-Break-Glass": bid})
    assert r.status_code == 200 and len(r.json()["items"]) == 1
    assert a2.get(f"/api/v2/patients/{P['asha']}/reports", headers={"X-MB-Break-Glass": bid}).status_code == 404  # only the requester
    exp = owner.execute("SELECT expires_at - approved_at FROM mb.break_glass_sessions WHERE id = %s", (bid,)).fetchone()[0]
    assert exp.total_seconds() == 3600
    assert owner.execute("SELECT count(*) FROM mb.audit_log WHERE action = 'break_glass.read' AND break_glass_id = %s", (bid,)).fetchone()[0] == 1
    owner.execute("UPDATE mb.break_glass_sessions SET approved_at = now() - interval '61 minutes', expires_at = now() - interval '1 minute' WHERE id = %s", (bid,))
    assert a1.get(f"/api/v2/patients/{P['asha']}/reports", headers={"X-MB-Break-Glass": bid}).status_code == 404


def test_break_glass_needs_fresh_step_up(login, owner):
    a1 = login("padmin1", mfa=True)
    owner.execute("UPDATE mb_auth.sessions SET mfa_at = now() - interval '6 minutes' WHERE user_id = '10000000-0000-0000-0000-000000000009'")
    r = a1.post("/api/v2/break-glass", {"patient_id": P["asha"], "reason": "Synthetic incident drill: patient locked out"})
    assert r.status_code == 403 and r.json()["error"] == "step_up_required"
    assert login("clinicadmin", T["clinic"], mfa=True).post("/api/v2/break-glass", {"patient_id": P["asha"], "reason": "x" * 25}).status_code == 403
