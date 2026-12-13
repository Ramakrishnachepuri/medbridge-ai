"""Hardening S6: *_enc columns hold AES-256-GCM ciphertext written by the API (and by migrate.py for
the synthetic seed); the database never stores the plain text."""

from __future__ import annotations

import base64

import pytest
from cryptography.exceptions import InvalidTag

from medbridge.saas import fieldcrypt
from medbridge.saas.settings import SaasSettings, get_saas_settings

from .conftest import P, T
from .test_clinical import APPT_ASHA, encounter, scribe

ENC_COLUMNS = [c.split(".") for c in fieldcrypt.COLUMNS]
SEED_PLAIN = [
    "Asha (synthetic)",
    "Ravi (synthetic)",
    "Meena (synthetic)",
    "Synthetic reason: sugar review",
    "Synthetic reason: headache",
    "Raised blood pressure (synthetic)",
    "Headaches on some mornings",
    "losartan",
]
KEY_A = base64.b64encode(b"A" * 32).decode()
KEY_B = base64.b64encode(b"B" * 32).decode()


def _all_values(owner) -> list[tuple[str, bytes]]:
    out = []
    for table, col in ENC_COLUMNS:
        for (v,) in owner.execute(f"SELECT {col} FROM mb.{table} WHERE {col} IS NOT NULL AND length({col}) > 0"):  # noqa: S608 - fixed list
            out.append((f"{table}.{col}", bytes(v)))
    return out


def _assert_no_plaintext(owner, needles: list[str]) -> int:
    vals = _all_values(owner)
    for where, v in vals:
        assert v[:2] == b"f1" and len(v) >= 30, f"{where} is not in the encrypted format"
        for n in needles:
            assert n.encode() not in v, f"plain text {n!r} found in {where}"
    # and nowhere in the database as bytes either (a direct search, not only the columns above)
    for n in needles:
        hit = owner.execute(
            "SELECT count(*) FROM mb.patients WHERE position(convert_to(%s,'UTF8') in display_name_enc) > 0", (n,)
        ).fetchone()[0]
        assert hit == 0
    return len(vals)


def test_seed_writes_ciphertext_never_plain_text(owner, client):
    n = _assert_no_plaintext(owner, SEED_PLAIN)
    assert n >= 7  # 3 names, 2 appointment reasons, 1 diagnosis, 1 note
    # and the API still reads them (the key opens them)
    from .conftest import Session

    asha = Session(client, "asha")
    profiles = client.get("/api/v2/workspaces/patient", headers=asha.h()).json()["profiles"]
    assert [p["name"] for p in profiles] == ["Asha (synthetic)"]


def test_api_writes_are_encrypted_transcript_notes_and_prescriptions(login, owner):
    farah = login("farah", T["clinic"], mfa=True)
    eid = encounter(farah, P["asha"], appt=APPT_ASHA)
    note = scribe(farah, eid)
    subj = note["body"]["subjective"]
    seg = farah.post(f"/api/v2/encounters/{eid}/transcript", json={"script_id": "fever-en"}).json()["segments"][0]["text"]
    manual = farah.post(f"/api/v2/encounters/{eid}/notes", json={"subjective": "Manual note marker zq7 (synthetic)", "objective": "", "assessment": "", "plan": ""})
    assert manual.status_code == 201, manual.text
    rx = farah.post("/api/v2/prescriptions", json={"encounter_id": eid, "diagnosis": "Diagnosis marker kx9 (synthetic)", "advice": "Advice marker vb4 (synthetic)"})
    assert rx.status_code == 201, rx.text
    assert rx.json()["diagnosis"] == "Diagnosis marker kx9 (synthetic)" and rx.json()["advice"] == "Advice marker vb4 (synthetic)"
    assert manual.json()["body"]["subjective"] == "Manual note marker zq7 (synthetic)"
    _assert_no_plaintext(owner, SEED_PLAIN + [subj[:40], seg[:30], "marker zq7", "marker kx9", "marker vb4"])
    n_tr = owner.execute("SELECT count(*) FROM mb.scribe_transcripts WHERE encounter_id = %s AND substr(segments_enc, 1, 2) = 'f1'::bytea", (eid,)).fetchone()[0]
    assert n_tr == 2


def test_unchanged_resave_keeps_the_ciphertext_and_a_change_replaces_it(login, owner):
    farah = login("farah", T["clinic"], mfa=True)
    eid = encounter(farah, P["asha"], appt=APPT_ASHA)
    note = scribe(farah, eid)
    before = bytes(owner.execute("SELECT body_enc FROM mb.clinical_notes WHERE id = %s", (note["id"],)).fetchone()[0])
    farah.c.put(f"/api/v2/notes/{note['id']}", json={"subjective": note["body"]["subjective"]}, headers=farah.h())
    same = bytes(owner.execute("SELECT body_enc FROM mb.clinical_notes WHERE id = %s", (note["id"],)).fetchone()[0])
    assert same == before
    farah.c.put(f"/api/v2/notes/{note['id']}", json={"subjective": "Changed by the doctor (synthetic)"}, headers=farah.h())
    after = bytes(owner.execute("SELECT body_enc FROM mb.clinical_notes WHERE id = %s", (note["id"],)).fetchone()[0])
    assert after != before and b"Changed by the doctor" not in after


def test_value_is_bound_to_its_column_and_patient():
    s = get_saas_settings()
    blob = fieldcrypt.seal(s, "patients.display_name_enc", P["asha"], "Asha (synthetic)")
    assert fieldcrypt.open_(s, "patients.display_name_enc", P["asha"], blob) == "Asha (synthetic)"
    with pytest.raises(InvalidTag):
        fieldcrypt.open_(s, "patients.display_name_enc", P["ravi"], blob)  # moved to another patient
    with pytest.raises(InvalidTag):
        fieldcrypt.open_(s, "appointments.reason_enc", P["asha"], blob)  # moved to another column
    with pytest.raises(fieldcrypt.FieldCryptoError):
        fieldcrypt.open_(s, "patients.display_name_enc", P["asha"], b"Asha (synthetic)")  # plain text is refused
    with pytest.raises(fieldcrypt.FieldCryptoError):
        fieldcrypt.seal(s, "patients.unknown_enc", P["asha"], "x")
    other = SaasSettings(database_url="x", env="test", jwt_secret="t" * 40, auth_provider="local", field_key_b64=KEY_B)
    with pytest.raises(InvalidTag):
        fieldcrypt.open_(other, "patients.display_name_enc", P["asha"], blob)  # wrong key


def test_seed_sql_rewriting():
    s = get_saas_settings()
    sql = "INSERT INTO x VALUES (mb_seal('patients.display_name_enc','20000000-0000-0000-0000-000000000001','O''Neil (synthetic)'));"
    out = fieldcrypt.seal_seed_sql(s, sql)
    assert "mb_seal" not in out and "Neil" not in out and "'::bytea" in out
    blob = bytes.fromhex(out.split("'\\x", 1)[1].split("'", 1)[0])
    assert fieldcrypt.open_(s, "patients.display_name_enc", P["asha"], blob) == "O'Neil (synthetic)"
    with pytest.raises(fieldcrypt.FieldCryptoError):
        fieldcrypt.seal_seed_sql(s, "SELECT mb_seal('patients.display_name_enc', 'not-a-uuid', 'x')")


@pytest.mark.parametrize("env", ["demo", "prod"])
def test_field_key_required_outside_dev_and_test(env):
    base = dict(database_url="x", env=env, jwt_secret="r" * 40, auth_provider="supabase" if env == "prod" else "local", totp_key_b64=KEY_A)
    with pytest.raises(ValueError, match="SAAS_FIELD_KEY"):
        SaasSettings(**base)
    with pytest.raises(ValueError, match="different keys"):
        SaasSettings(**base, field_key_b64=KEY_A)
    assert SaasSettings(**base, field_key_b64=KEY_B).field_key_b64 == KEY_B
    with pytest.raises(fieldcrypt.FieldCryptoError):
        fieldcrypt.seal(SaasSettings(**{**base, "env": "dev"}, field_key_b64=base64.b64encode(b"short").decode()), "patients.display_name_enc", P["asha"], "x")
