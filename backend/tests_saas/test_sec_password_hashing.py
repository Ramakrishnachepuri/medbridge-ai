"""Security assessment SEC-03 (2026-12-30): argon2id password hashing behind SAAS_FLAG_ARGON2_REHASH (rollback safety).

Production 4a35085 verifies only the legacy scrypt "s1" form, so argon2id is written only while the flag is on
(off by default, pinned off in render.production.yaml). Flag off: every new, changed or reset password is "s1"
with the scrypt parameters unchanged, no hash is rewritten at sign-in, and an argon2id "a2" hash (written while
the flag was on) still verifies. Flag on: new hashes are argon2id at the OWASP Password Storage minimum
(m=19 MiB, t=2, p=1), and a legacy "s1" hash is replaced with argon2id the next time the account signs in with
its password (main sign-in and the review sign-in). A failed sign-in changes nothing. Synthetic data only.
"""

from __future__ import annotations

import hashlib
import secrets

import pytest

from medbridge.saas import flags, review

from .conftest import EMAIL
from .m10_support import GOOD_PW, m10, password_login  # noqa: F401
from .test_review_env import _code, _enrol, _login, rclient  # noqa: F401


def _legacy_s1(pw: str) -> bytes:
    salt = secrets.token_bytes(16)
    return b"s1" + salt + hashlib.scrypt(pw.encode(), salt=salt, n=2**14, r=8, p=1, dklen=32)


def _a2(pw: str) -> bytes:
    return review._argon2_a2(pw, secrets.token_bytes(16))  # as written while the flag was on


@pytest.fixture
def rehash_on(monkeypatch):
    monkeypatch.setenv("SAAS_FLAG_ARGON2_REHASH", "on")


@pytest.fixture
def rehash_off(monkeypatch):
    monkeypatch.delenv("SAAS_FLAG_ARGON2_REHASH", raising=False)


# ------------------------------------------------------------------ flag off (the default): rollback safe


def test_the_flag_is_off_by_default_and_a_bad_value_refuses_start_up(monkeypatch, rehash_off):
    assert flags.load("prod").argon2_rehash is False and flags.load("dev").argon2_rehash is False
    assert review.argon2_writes() is False
    monkeypatch.setenv("SAAS_FLAG_ARGON2_REHASH", "maybe")
    with pytest.raises(flags.FlagError):
        flags.load("dev")
    monkeypatch.setenv("SAAS_FLAG_ARGON2_REHASH", "on")
    assert flags.load("dev").argon2_rehash is True


def test_flag_off_new_hashes_are_scrypt_with_the_unchanged_parameters(rehash_off):
    a, b = review.hash_password(GOOD_PW), review.hash_password(GOOD_PW)
    assert len(a) == len(b) == 50 and a[:2] == b[:2] == b"s1" and a != b  # fixed layout (0011/0029 CHECKs), random salt
    # exactly what production 4a35085 computes: scrypt n=2**14, r=8, p=1, 32 bytes over the stored salt
    assert a == b"s1" + a[2:18] + hashlib.scrypt(GOOD_PW.encode(), salt=a[2:18], n=2**14, r=8, p=1, dklen=32)
    assert review.password_ok(GOOD_PW, a) and not review.password_ok(GOOD_PW + "x", a)
    assert not review.needs_rehash(a)


def test_flag_off_argon2id_hashes_still_verify_and_are_never_downgraded(rehash_off):
    a2 = _a2(GOOD_PW)
    assert review.password_ok(GOOD_PW, a2) and not review.password_ok(GOOD_PW + "x", a2)
    assert not review.needs_rehash(a2) and not review.needs_rehash(_legacy_s1(GOOD_PW))


def test_flag_off_sign_in_keeps_scrypt_and_an_argon2id_account_still_signs_in(m10, owner, monkeypatch):  # noqa: F811
    c = m10()
    monkeypatch.delenv("SAAS_FLAG_ARGON2_REHASH", raising=False)
    who = EMAIL["ravi"]
    q = "SELECT p.hash FROM mb_auth.passwords p JOIN mb.users u ON u.id = p.user_id WHERE u.email = %s"
    put = (
        "INSERT INTO mb_auth.passwords (user_id, hash, set_reason) SELECT id, %s, 'register' FROM mb.users WHERE email = %s"
        " ON CONFLICT (user_id) DO UPDATE SET hash = EXCLUDED.hash, set_reason = 'register'"
    )
    old = _legacy_s1(GOOD_PW)
    owner.execute(put, (old, who))
    assert password_login(c, who).status_code == 200
    assert bytes(owner.execute(q, (who,)).fetchone()[0]) == old  # nothing rewritten while the flag is off
    # an account rehashed while the flag was on (then turned off) is not locked out, and is left as argon2id
    a2 = _a2(GOOD_PW)
    owner.execute(put, (a2, who))
    assert password_login(c, who).status_code == 200
    assert bytes(owner.execute(q, (who,)).fetchone()[0]) == a2
    assert password_login(c, who, "Wrong password 999").status_code == 400


def test_flag_off_review_sign_in_keeps_the_scrypt_review_password(rclient, owner, monkeypatch):  # noqa: F811
    monkeypatch.delenv("SAAS_FLAG_ARGON2_REHASH", raising=False)
    creds = _enrol(rclient)
    pw, secret = creds[EMAIL["kiran"]]
    q = "SELECT ra.password_hash FROM mb_auth.review_accounts ra JOIN mb.users u ON u.id = ra.user_id WHERE u.email = %s"
    first = bytes(owner.execute(q, (EMAIL["kiran"],)).fetchone()[0])
    assert first[:2] == b"s1"  # enrolment writes scrypt while the flag is off
    r = _login(rclient, EMAIL["kiran"], pw, _code(secret))
    assert r.status_code == 200, r.text
    assert bytes(owner.execute(q, (EMAIL["kiran"],)).fetchone()[0]) == first


# ------------------------------------------------------------------ flag on: argon2id writes and the rehash


def test_flag_on_new_hashes_are_argon2id_at_or_above_the_owasp_minimum(rehash_on):
    p = review.ARGON2_PARAMS
    assert p["memory_cost"] >= 19456 and p["time_cost"] >= 2 and p["parallelism"] == 1 and p["hash_len"] == 32
    a, b = review.hash_password(GOOD_PW), review.hash_password(GOOD_PW)
    assert len(a) == len(b) == 50 and a[:2] == b[:2] == b"a2" and a != b  # fixed layout (0011/0029 CHECKs), random salt
    assert GOOD_PW.encode() not in a
    assert review.password_ok(GOOD_PW, a) and not review.password_ok(GOOD_PW + "x", a)
    assert not review.needs_rehash(a)


def test_flag_on_legacy_scrypt_hashes_still_verify_and_are_marked_for_rehash(rehash_on):
    old = _legacy_s1(GOOD_PW)
    assert review.password_ok(GOOD_PW, old) and not review.password_ok("Another password 2026", old)
    assert review.needs_rehash(old)


@pytest.mark.parametrize("mode", ["on", "off"])
def test_malformed_or_missing_hashes_never_verify(mode, monkeypatch):
    monkeypatch.setenv("SAAS_FLAG_ARGON2_REHASH", mode)
    for bad in (None, b"", b"a2" + b"\0" * 10, b"s1" + b"\0" * 47, b"zz" + b"\0" * 48):
        assert not review.password_ok(GOOD_PW, bad)
    assert not review.needs_rehash(None) and not review.needs_rehash(b"")


def test_flag_on_sign_in_with_a_legacy_hash_upgrades_it_and_the_password_keeps_working(m10, owner, monkeypatch):  # noqa: F811
    c = m10()
    monkeypatch.setenv("SAAS_FLAG_ARGON2_REHASH", "on")
    who = EMAIL["ravi"]
    old = _legacy_s1(GOOD_PW)
    owner.execute(
        "INSERT INTO mb_auth.passwords (user_id, hash, set_reason) SELECT id, %s, 'register' FROM mb.users WHERE email = %s"
        " ON CONFLICT (user_id) DO UPDATE SET hash = EXCLUDED.hash, set_reason = 'register'",
        (old, who),
    )
    q_meta = "SELECT p.set_at, p.set_reason FROM mb_auth.passwords p JOIN mb.users u ON u.id = p.user_id WHERE u.email = %s"
    before = owner.execute(q_meta, (who,)).fetchone()

    def stored() -> bytes:
        return bytes(owner.execute("SELECT p.hash FROM mb_auth.passwords p JOIN mb.users u ON u.id = p.user_id WHERE u.email = %s", (who,)).fetchone()[0])

    # a wrong password changes nothing
    assert password_login(c, who, "Wrong password 999").status_code == 400
    assert stored() == old
    # the right password passes the first factor and the stored hash is now argon2id
    r = password_login(c, who)
    assert r.status_code == 200, r.text
    new = stored()
    assert new[:2] == b"a2" and len(new) == 50 and review.password_ok(GOOD_PW, new)
    # only the hash changed: set_at and set_reason (read by the recent-reset risk check) are untouched
    assert owner.execute(q_meta, (who,)).fetchone() == before
    # the same password signs in again; nothing further to upgrade
    assert password_login(c, who).status_code == 200
    assert stored() == new


def test_flag_on_review_sign_in_upgrades_a_legacy_review_password_hash(rclient, owner, monkeypatch):  # noqa: F811
    monkeypatch.setenv("SAAS_FLAG_ARGON2_REHASH", "on")
    creds = _enrol(rclient)
    pw, secret = creds[EMAIL["kiran"]]
    owner.execute(
        "UPDATE mb_auth.review_accounts SET password_hash = %s WHERE user_id = (SELECT id FROM mb.users WHERE email = %s)",
        (_legacy_s1(pw), EMAIL["kiran"]),
    )

    def stored() -> bytes:
        q = "SELECT ra.password_hash FROM mb_auth.review_accounts ra JOIN mb.users u ON u.id = ra.user_id WHERE u.email = %s"
        return bytes(owner.execute(q, (EMAIL["kiran"],)).fetchone()[0])

    wrong = "000000" if _code(secret) != "000000" else "111111"
    assert _login(rclient, EMAIL["kiran"], pw, wrong).status_code == 400  # right password, wrong code: no upgrade
    assert stored()[:2] == b"s1"
    r = _login(rclient, EMAIL["kiran"], pw, _code(secret))
    assert r.status_code == 200, r.text
    new = stored()
    assert new[:2] == b"a2" and review.password_ok(pw, new)
