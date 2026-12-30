"""Security assessment SEC-03 (2026-12-30): argon2id password hashing with a transparent rehash on sign-in.

New hashes are argon2id at the OWASP Password Storage minimum (m=19 MiB, t=2, p=1); legacy scrypt "s1" hashes
(n=2**14, below that minimum) still verify, and are replaced with argon2id the next time the account signs in
with its password (main sign-in and the review sign-in). A failed sign-in changes nothing. Synthetic data only.
"""

from __future__ import annotations

import hashlib
import secrets

from medbridge.saas import review

from .conftest import EMAIL
from .m10_support import GOOD_PW, m10, password_login  # noqa: F401
from .test_review_env import _code, _enrol, _login, rclient  # noqa: F401


def _legacy_s1(pw: str) -> bytes:
    salt = secrets.token_bytes(16)
    return b"s1" + salt + hashlib.scrypt(pw.encode(), salt=salt, n=2**14, r=8, p=1, dklen=32)


def test_new_hashes_are_argon2id_at_or_above_the_owasp_minimum():
    p = review.ARGON2_PARAMS
    assert p["memory_cost"] >= 19456 and p["time_cost"] >= 2 and p["parallelism"] == 1 and p["hash_len"] == 32
    a, b = review.hash_password(GOOD_PW), review.hash_password(GOOD_PW)
    assert len(a) == len(b) == 50 and a[:2] == b[:2] == b"a2" and a != b  # fixed layout (0011/0029 CHECKs), random salt
    assert GOOD_PW.encode() not in a
    assert review.password_ok(GOOD_PW, a) and not review.password_ok(GOOD_PW + "x", a)
    assert not review.needs_rehash(a)


def test_legacy_scrypt_hashes_still_verify_and_are_marked_for_rehash():
    old = _legacy_s1(GOOD_PW)
    assert review.password_ok(GOOD_PW, old) and not review.password_ok("Another password 2026", old)
    assert review.needs_rehash(old)


def test_malformed_or_missing_hashes_never_verify():
    for bad in (None, b"", b"a2" + b"\0" * 10, b"s1" + b"\0" * 47, b"zz" + b"\0" * 48):
        assert not review.password_ok(GOOD_PW, bad)
    assert not review.needs_rehash(None) and not review.needs_rehash(b"")


def test_sign_in_with_a_legacy_hash_upgrades_it_and_the_password_keeps_working(m10, owner):  # noqa: F811
    c = m10()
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


def test_review_sign_in_upgrades_a_legacy_review_password_hash(rclient, owner):  # noqa: F811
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
