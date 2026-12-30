"""Security assessment SEC-01 (2026-12-30): a 24-hour cap on WRONG authenticator codes per account.

The 5-per-5-minutes "totp_user" limit alone allows 1,440 guesses a day; TOTP_FAIL_CAP (20 wrong codes in 24 hours)
bounds an online guessing attack on one account that already has the first factor. Earlier wrong codes are
represented by rows in the account's own failure bucket (what the API writes), spread over the day, so the test needs
no waiting and moves no clock. Synthetic data only.
"""

from __future__ import annotations

from medbridge.saas.auth import TOTP_FAIL_CAP, LocalDevAuthProvider

from .conftest import T, U

BUCKET = LocalDevAuthProvider._totp_fail_bucket


def _earlier_wrong_codes(owner, user: str, n: int, hours_ago: float) -> None:
    for i in range(n):
        owner.execute(
            "INSERT INTO mb_auth.attempts (bucket, created_at) VALUES (%s, now() - make_interval(secs => %s))",
            (BUCKET(U[user]), hours_ago * 3600 + i),
        )


def _fails(owner, user: str) -> int:
    return owner.execute("SELECT count(*) FROM mb_auth.attempts WHERE bucket = %s", (BUCKET(U[user]),)).fetchone()[0]


def _wrong(code: str) -> str:
    return f"{(int(code) + 1) % 1_000_000:06d}"


def test_the_cap_is_20_wrong_codes_in_24_hours():
    assert TOTP_FAIL_CAP == (20, 86400)


def test_a_wrong_reauth_code_is_recorded_and_a_right_one_is_not(login, owner):
    s = login("kiran", T["solo"], mfa=True)
    assert _fails(owner, "kiran") == 0
    s.reauth()  # right code
    assert _fails(owner, "kiran") == 0
    r = s.post("/api/v2/auth/reauth/start")
    assert r.status_code == 200 and r.json()["method"] == "authenticator"
    v = s.post("/api/v2/auth/reauth/verify", {"code": _wrong(s.totp_code())})
    assert v.status_code == 400 and v.json()["error"] == "code_invalid"
    assert _fails(owner, "kiran") == 1


def test_a_wrong_enrolment_code_is_recorded(login, owner):
    s = login("farah")
    r = s.post("/api/v2/auth/mfa/enrol")
    assert r.status_code == 200
    from medbridge.saas import totp

    right = {totp.code_at(r.json()["secret"], totp.current_step() + d) for d in (-1, 0, 1)}
    wrong = next(f"{n:06d}" for n in range(10) if f"{n:06d}" not in right)
    v = s.post("/api/v2/auth/mfa/verify", {"code": wrong})
    assert v.status_code == 400
    assert _fails(owner, "farah") == 1


def test_after_20_wrong_codes_in_a_day_even_the_right_code_is_refused(login, owner):
    s = login("kiran", T["solo"], mfa=True)
    _earlier_wrong_codes(owner, "kiran", 19, hours_ago=6)  # 19 wrong codes earlier today
    assert s.post("/api/v2/auth/reauth/start").status_code == 200
    v = s.post("/api/v2/auth/reauth/verify", {"code": _wrong(s.totp_code())})  # the 20th
    assert v.status_code == 400 and v.json()["error"] == "code_invalid"
    assert _fails(owner, "kiran") == 20
    v = s.post("/api/v2/auth/reauth/verify", {"code": s.totp_code()})  # right code, but the cap is reached
    assert v.status_code == 429 and v.json()["error"] == "rate_limited"
    assert _fails(owner, "kiran") == 20  # a refused try is not checked, so it is not counted as wrong
    # the session was not marked fresh by the refused try
    assert (
        owner.execute(
            "SELECT count(*) FROM mb.audit_log WHERE actor_user_id = %s AND action = 'session.reauth' AND outcome = 'success' AND occurred_at > now() - interval '1 minute'",
            (U["kiran"],),
        ).fetchone()[0]
        == 0
    )


def test_the_cap_is_per_account(login, owner):
    _earlier_wrong_codes(owner, "kiran", 20, hours_ago=2)
    s = login("farah", T["clinic"], mfa=True)  # another account: enrolment and its codes still work
    s.reauth()
    assert _fails(owner, "farah") == 0


def test_wrong_codes_older_than_24_hours_no_longer_count(login, owner):
    s = login("kiran", T["solo"], mfa=True)
    _earlier_wrong_codes(owner, "kiran", 40, hours_ago=25)
    s.reauth()  # right code accepted: none of the 40 is inside the window
