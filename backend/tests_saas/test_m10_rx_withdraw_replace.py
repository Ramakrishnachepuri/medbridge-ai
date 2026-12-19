"""M10 final (integration stage, migration 0043): the signing doctor withdraws a signed prescription with a
reason from a fixed list, or starts a newer version that replaces it once signed (like a note amendment).
Both need a fresh identity check and are audited; the patient sees "Withdrawn by the doctor" or "Replaced
by a newer version"; the public check (QR) says withdrawn or replaced; an unsigned replacement draft changes
nothing. Synthetic data only."""

from __future__ import annotations

import psycopg
import pytest

from .conftest import P, T, U, as_user
from .test_m10_rx_notify import people, rxapp, sign_rx  # noqa: F401 - rxapp is a fixture

REASONS = ("entered_in_error", "wrong_patient", "wrong_medicine_or_dose", "no_longer_needed")


def code_of(asha, rid: str) -> str:
    return asha.get(f"/api/v2/prescriptions/{rid}/verification").json()["verify_code"]


def patient_rx(asha, rid: str) -> dict:
    rows = asha.get(f"/api/v2/patients/{P['asha']}/clinical").json()["prescriptions"]
    return next(r for r in rows if r["id"] == rid)


def audits(owner, action: str, entity: str) -> list:
    return owner.execute("SELECT outcome, details FROM mb.audit_log WHERE action = %s AND entity_id = %s ORDER BY occurred_at", (action, entity)).fetchall()


def test_withdraw_needs_a_listed_reason_and_shows_withdrawn_everywhere(rxapp, owner):  # noqa: F811
    c = rxapp(SAAS_FLAG_RX_PUBLIC_VERIFY="on")
    farah, asha, _ = people(c)
    rid = sign_rx(farah)
    code = code_of(asha, rid)
    assert farah.post(f"/api/v2/prescriptions/{rid}/withdraw", json={"reason": "because I said so"}).status_code == 422
    assert farah.post(f"/api/v2/prescriptions/{rid}/withdraw", json={}).status_code == 422
    r = farah.post(f"/api/v2/prescriptions/{rid}/withdraw", json={"reason": "wrong_medicine_or_dose"})
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["status"] == "revoked" and out["withdraw_reason"] == "wrong_medicine_or_dose" and out["revoked_at"]
    assert out["label"] == "Withdrawn by the doctor"
    mine = patient_rx(asha, rid)
    assert mine["status"] == "revoked" and mine["label"] == "Withdrawn by the doctor" and mine["withdraw_reason"] == "wrong_medicine_or_dose"
    assert c.get(f"/api/v2/verify/rx/{code}").json()["result"] == "withdrawn"
    assert [(o, d) for o, d in audits(owner, "rx.withdraw", rid)] == [("success", {"reason": "wrong_medicine_or_dose", "care_grant_active": True})]
    # once withdrawn it stays withdrawn: no second withdrawal, no replacement
    again = farah.post(f"/api/v2/prescriptions/{rid}/withdraw", json={"reason": "no_longer_needed"})
    assert again.status_code == 409 and "only a signed prescription" in again.json()["message"]
    assert farah.post(f"/api/v2/prescriptions/{rid}/replace").status_code == 409
    assert owner.execute("SELECT withdraw_reason, withdrawn_by_user_id::text FROM mb.prescriptions WHERE id = %s", (rid,)).fetchone() == ("wrong_medicine_or_dose", U["farah"])
    # the 0024 revocation record keeps the withdrawal through a backup restore
    assert owner.execute("SELECT count(*) FROM mb.revocation_records WHERE kind = 'prescription' AND target_id = %s", (rid,)).fetchone()[0] == 1


def test_withdraw_and_replace_need_a_fresh_check_and_the_doctor(rxapp, owner):  # noqa: F811
    c = rxapp()
    farah, asha, _ = people(c)
    rid = sign_rx(farah)
    assert asha.post(f"/api/v2/prescriptions/{rid}/withdraw", json={"reason": "entered_in_error"}).status_code == 403
    assert asha.post(f"/api/v2/prescriptions/{rid}/replace").status_code == 403
    owner.execute("UPDATE mb_auth.sessions SET mfa_at = now() - interval '10 minutes' WHERE user_id = %s", (U["farah"],))
    for path, body in ((f"/api/v2/prescriptions/{rid}/withdraw", {"reason": "entered_in_error"}), (f"/api/v2/prescriptions/{rid}/replace", None)):
        r = farah.post(path, json=body)
        assert r.status_code == 403 and r.json()["error"] == "step_up_required"
    assert owner.execute("SELECT status FROM mb.prescriptions WHERE id = %s", (rid,)).fetchone()[0] == "signed"
    # the database refuses too without a fresh step-up, and for anyone but the signing doctor
    as_user(owner, U["farah"], T["clinic"], "aal2")
    with pytest.raises(psycopg.errors.RaiseException, match="fresh two-step check"):
        owner.execute("SELECT mb.rx_withdraw(%s, 'entered_in_error')", (rid,))
    with pytest.raises(psycopg.errors.RaiseException, match="fresh two-step check"):
        owner.execute("SELECT mb.rx_replace(%s)", (rid,))
    owner.execute("RESET ROLE")
    as_user(owner, U["kiran"], T["clinic"], "aal2")
    owner.execute("SELECT set_config('app.step_up', 'on', false)")
    with pytest.raises(psycopg.Error, match="not found|only the signing doctor"):
        owner.execute("SELECT mb.rx_withdraw(%s, 'entered_in_error')", (rid,))
    owner.execute("RESET ROLE")
    owner.execute("SELECT set_config('app.step_up', '', false)")
    farah.mfa()
    assert farah.post(f"/api/v2/prescriptions/{rid}/withdraw", json={"reason": "entered_in_error"}).status_code == 200


def test_replace_makes_a_linked_draft_and_the_old_one_is_replaced_once_signed(rxapp, owner):  # noqa: F811
    c = rxapp(SAAS_FLAG_RX_PUBLIC_VERIFY="on")
    farah, asha, _ = people(c)
    old = sign_rx(farah, "Fever")
    code_old = code_of(asha, old)
    r = farah.post(f"/api/v2/prescriptions/{old}/replace")
    assert r.status_code == 201, r.text
    new = r.json()
    assert new["status"] == "draft" and new["supersedes_id"] == old and new["diagnosis"] == "Fever"
    assert len(new["items"]) == 1 and not new["items"][0]["doctor_reviewed"]
    assert new["items"][0]["dose_text"] == "1 tablet"
    # one open replacement at a time: asking again carries on with the same draft
    assert farah.post(f"/api/v2/prescriptions/{old}/replace").json()["id"] == new["id"]
    assert audits(owner, "rx.replace", new["id"])[0] == ("success", {"supersedes": old})
    # until the new version is signed, the old one is still the valid prescription
    assert c.get(f"/api/v2/verify/rx/{code_old}").json()["result"] == "valid"
    assert patient_rx(asha, old)["status"] == "signed"
    assert farah.post(f"/api/v2/prescriptions/{new['id']}/approve", json={"acknowledge_checks": True}).status_code == 409  # items not reviewed yet
    iid = new["items"][0]["id"]
    assert farah.post(f"/api/v2/prescriptions/{new['id']}/items/{iid}/review", json={"dose": "2 tablets"}).status_code == 200
    s = farah.post(f"/api/v2/prescriptions/{new['id']}/approve", json={"acknowledge_checks": True})
    assert s.status_code == 200, s.text
    assert s.json()["status"] == "signed"
    row = owner.execute("SELECT status, replaced_by_id::text FROM mb.prescriptions WHERE id = %s", (old,)).fetchone()
    assert row == ("superseded", new["id"])
    was = patient_rx(asha, old)
    assert was["label"] == "Replaced by a newer version" and was["replaced_by_id"] == new["id"]
    assert patient_rx(asha, new["id"])["status"] == "signed"
    assert c.get(f"/api/v2/verify/rx/{code_old}").json()["result"] == "replaced"
    assert c.get(f"/api/v2/verify/rx/{code_of(asha, new['id'])}").json()["result"] == "valid"
    # a replaced version is final: no withdrawal, no second replacement
    assert farah.post(f"/api/v2/prescriptions/{old}/withdraw", json={"reason": "entered_in_error"}).status_code == 409
    assert farah.post(f"/api/v2/prescriptions/{old}/replace").status_code == 409


def test_withdraw_and_replace_links_are_locked_in_the_database(rxapp, owner):  # noqa: F811
    c = rxapp()
    farah, _, _ = people(c)
    rid = sign_rx(farah)
    other = sign_rx(farah, "Fever again")
    with pytest.raises(psycopg.errors.CheckViolation):
        owner.execute("UPDATE mb.prescriptions SET status = 'revoked', revoked_at = now(), withdraw_reason = 'made up', withdrawn_by_user_id = %s WHERE id = %s", (U["farah"], rid))
    with pytest.raises(psycopg.errors.RaiseException, match="locked"):
        owner.execute("UPDATE mb.prescriptions SET supersedes_id = %s WHERE id = %s", (other, rid))
    with pytest.raises(psycopg.errors.RaiseException, match="locked"):
        owner.execute("UPDATE mb.prescriptions SET replaced_by_id = %s WHERE id = %s", (other, rid))
    farah.post(f"/api/v2/prescriptions/{rid}/withdraw", json={"reason": REASONS[0]})
    with pytest.raises(psycopg.errors.RaiseException, match="locked"):
        owner.execute("UPDATE mb.prescriptions SET withdraw_reason = 'no_longer_needed' WHERE id = %s", (rid,))
    # signed -> superseded is a legal change of state now (the replacement trigger uses it)
    owner.execute("UPDATE mb.prescriptions SET status = 'superseded' WHERE id = %s", (other,))
