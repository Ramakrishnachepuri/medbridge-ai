"""M10 final, access track (item 6, safety): the signing doctor can withdraw their own signed prescription even
after the care grant ended, still with a fresh step-up, a reason from the fixed list and an audit row; replace
still needs an active grant. Migration 0050. Synthetic data only."""

from __future__ import annotations

from .conftest import P, Session, T, U
from .test_m10_rx_notify import people, rxapp, sign_rx  # noqa: F401 - rxapp is a fixture


def _end_grant(owner) -> None:
    n = owner.execute("UPDATE mb.access_grants SET status = 'expired' WHERE patient_id = %s AND grantee_user_id = %s AND status = 'active'", (P["asha"], U["farah"])).rowcount
    assert n >= 1


def test_the_signing_doctor_withdraws_after_the_care_grant_ended(rxapp, owner):  # noqa: F811
    c = rxapp()
    farah, asha, _ = people(c)
    rid = sign_rx(farah)
    _end_grant(owner)
    assert farah.get(f"/api/v2/patients/{P['asha']}/clinical").status_code in (403, 404)  # the record is closed to her now
    # replace still needs an active grant
    assert farah.post(f"/api/v2/prescriptions/{rid}/replace").status_code in (403, 404)
    assert owner.execute("SELECT count(*) FROM mb.prescriptions WHERE supersedes_id = %s", (rid,)).fetchone()[0] == 0
    assert farah.post(f"/api/v2/prescriptions/{rid}/withdraw", json={"reason": "made up"}).status_code == 422
    owner.execute("UPDATE mb_auth.sessions SET mfa_at = now() - interval '10 minutes' WHERE user_id = %s", (U["farah"],))
    r = farah.post(f"/api/v2/prescriptions/{rid}/withdraw", json={"reason": "wrong_patient"})
    assert r.status_code == 403 and r.json()["error"] == "step_up_required"  # still a fresh step-up
    farah.mfa()
    r = farah.post(f"/api/v2/prescriptions/{rid}/withdraw", json={"reason": "wrong_patient"})
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["status"] == "revoked" and out["withdraw_reason"] == "wrong_patient" and out["care_grant_active"] is False
    assert "items" not in out and "diagnosis" not in out  # no content without a grant
    row = owner.execute("SELECT status, withdrawn_by_user_id::text FROM mb.prescriptions WHERE id = %s", (rid,)).fetchone()
    assert row == ("revoked", U["farah"])
    aud = owner.execute("SELECT outcome, patient_id::text, details FROM mb.audit_log WHERE action = 'rx.withdraw' AND entity_id = %s ORDER BY occurred_at", (rid,)).fetchall()
    assert aud[-1][0] == "success" and aud[-1][1] == P["asha"] and aud[-1][2] == {"reason": "wrong_patient", "care_grant_active": False}
    # the patient sees it withdrawn
    mine = next(x for x in asha.get(f"/api/v2/patients/{P['asha']}/clinical").json()["prescriptions"] if x["id"] == rid)
    assert mine["status"] == "revoked" and mine["label"] == "Withdrawn by the doctor"
    # a second withdraw is refused (already withdrawn)
    assert farah.post(f"/api/v2/prescriptions/{rid}/withdraw", json={"reason": "wrong_patient"}).status_code == 409


def test_only_the_signing_doctor_and_only_in_its_clinic_can_withdraw_without_a_grant(rxapp, owner):  # noqa: F811
    c = rxapp()
    farah, asha, _ = people(c)
    rid = sign_rx(farah)
    _end_grant(owner)
    assert asha.post(f"/api/v2/prescriptions/{rid}/withdraw", json={"reason": "wrong_patient"}).status_code == 403  # not a doctor
    kiran = Session(c, "kiran", T["clinic"]).mfa()
    r = kiran.post(f"/api/v2/prescriptions/{rid}/withdraw", json={"reason": "wrong_patient"})
    assert r.status_code in (403, 404, 409)
    assert owner.execute("SELECT status FROM mb.prescriptions WHERE id = %s", (rid,)).fetchone()[0] == "signed"
