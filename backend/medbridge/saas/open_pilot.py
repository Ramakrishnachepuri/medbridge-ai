"""Open pilot (owner, 2026-12-27, widened 14:10 CST): SAAS_FLAG_OPEN_PILOT (flags.py), production only, off by default.

While it is on (with the invite pilot), anyone may create a PATIENT account on the platform tenant (Continue with
Google, or email + password with the emailed code) and doctors and clinics may Apply with Google or with email (an
applicant account with NO role; the two-admin approval is unchanged). Staff (member) invitations, family access
and platform admin access are unchanged (allow-list or invitation only).

Each open sign-up is a pilot account (mb_auth.pilot_accounts, kind 'patient' or 'applicant'): a real account (not
synthetic), so the pilot notice comes before any workspace and AI stays off (pilot.ai_blocked).

How the server knows an account joined through the open pilot, with no migration: in the same transaction that
creates the account, a marker row is written to mb_auth.attempts with the bucket
"open_pilot_account:<google|email>:<user id>"
(the sign-in role already reads and writes that table; review_farah.py keeps its single-use mark the same way),
and an audit row pilot.open_signup. Nothing in MedBridge deletes mb_auth.attempts rows; an owner must never purge
buckets that start with "open_pilot_account:" (REPORT.md). The platform admin's Pilot accounts list reads it.

Limits, checked server-side under one transaction-level advisory lock (two sign-ups at the same moment are
counted one after the other), fail closed (any error means no account):
  * SAAS_OPEN_PILOT_MAX_ACCOUNTS (default 100) open sign-ups in total, patients and applicants together, revoked
    ones included; pilot-list accounts are counted apart and never limited here;
  * SAAS_OPEN_PILOT_DAILY_MAX (default 20) new open sign-ups per calendar day in India (Asia/Kolkata, IST);
  * the pilot end time SAAS_PILOT_UNTIL (required with the open pilot, at most 30 days away at start);
  * per IP: open_pilot_ip (auth.M10_LIMITS) on top of the existing google_ip limit;
  * optional Cloudflare Turnstile (SAAS_TURNSTILE_SECRET): never required; when set, the Google step that can
    create an account, and the email sign-up's first step, need a token Cloudflare confirms.
The email sign-up checks the limits before it sends a code too, so a full pilot sends no email.
"""

from __future__ import annotations

import httpx

from .flags import OPEN_PILOT_DAY_ZONE, TURNSTILE_VERIFY_URL, Flags

MARK_PREFIX = "open_pilot_account:"
LOCK_KEY = 2026122701  # pg_advisory_xact_lock key for the open pilot counters

COUNTS_SQL = (
    "SELECT count(*) AS total,"
    " count(*) FILTER (WHERE a.added_at >= (date_trunc('day', now() AT TIME ZONE %s) AT TIME ZONE %s)) AS today"
    " FROM mb_auth.pilot_accounts a WHERE EXISTS (SELECT 1 FROM mb_auth.attempts t"
    " WHERE t.bucket IN (%s || 'google:' || a.user_id::text, %s || 'email:' || a.user_id::text))"
)
# How each pilot account joined, for the platform admin's list: open (google | email) from the marker; a pilot-list
# account from its sign-in factors (a Google identity and no password set at sign-up: google; otherwise email).
VIA_SQL = (
    "CASE WHEN EXISTS (SELECT 1 FROM mb_auth.attempts t WHERE t.bucket = 'open_pilot_account:google:' || {u}::text) THEN 'open_google'"
    " WHEN EXISTS (SELECT 1 FROM mb_auth.attempts t WHERE t.bucket = 'open_pilot_account:email:' || {u}::text) THEN 'open_email'"
    " WHEN EXISTS (SELECT 1 FROM mb_auth.google_identities g WHERE g.user_id = {u})"
    " AND NOT EXISTS (SELECT 1 FROM mb_auth.passwords pw WHERE pw.user_id = {u} AND pw.set_reason = 'register') THEN 'allowlist_google'"
    " ELSE 'allowlist_email' END"
)
LAST_SIGN_IN_SQL = "(SELECT max(s.created_at) FROM mb_auth.sessions s WHERE s.user_id = {u})"

TEXT = {
    "open_pilot_full": "The MedBridge pilot is full. No new accounts can be made.",
    "open_pilot_today_full": "Today's places in the MedBridge pilot are taken. Please try again tomorrow.",
    "open_pilot_closed": "The MedBridge pilot is closed for new accounts.",
    "turnstile_failed": "We could not check that you are a person. Please try again.",
}


def counts(cur) -> dict:
    """Open pilot accounts in total and made today (India calendar day). mb_auth role."""
    cur.execute(COUNTS_SQL, (OPEN_PILOT_DAY_ZONE, OPEN_PILOT_DAY_ZONE, MARK_PREFIX, MARK_PREFIX))
    r = cur.fetchone()
    return {"total": int(r["total"]), "today": int(r["today"])}


def refusal(c: dict, flags: Flags) -> str | None:
    if c["total"] >= flags.open_pilot_max:
        return "open_pilot_full"
    if c["today"] >= flags.open_pilot_daily_max:
        return "open_pilot_today_full"
    return None


def reserve(cur, flags: Flags) -> tuple[str | None, dict]:
    """Inside the account creation transaction, before the account is written: take the open pilot lock and read
    the counts. Returns (refusal code or None, counts). The lock is held until that transaction ends, so the
    next sign-up sees this one's account."""
    cur.execute("SELECT pg_advisory_xact_lock(%s)", (LOCK_KEY,))
    c = counts(cur)
    return refusal(c, flags), c


def mark(cur, user_id: str, via: str) -> None:
    """The open pilot marker of a new account (same transaction as the account); via is google or email."""
    if via not in ("google", "email"):
        raise ValueError("via")
    cur.execute("INSERT INTO mb_auth.attempts (bucket) VALUES (%s)", (f"{MARK_PREFIX}{via}:{user_id}",))


class Turnstile:
    """Cloudflare Turnstile siteverify (free). Only used when SAAS_TURNSTILE_SECRET is set. Fails closed: a
    missing token, a network error or any answer but success is a refusal. Tests replace `transport`."""

    def __init__(self, url: str = TURNSTILE_VERIFY_URL):
        self.url = url
        self.transport: httpx.BaseTransport | None = None

    def verify(self, secret: str, token: str, ip: str) -> bool:
        token = (token or "").strip()
        if not secret or not token or len(token) > 2048:
            return False
        data = {"secret": secret, "response": token}
        if ip:
            data["remoteip"] = ip
        try:
            with httpx.Client(timeout=5.0, transport=self.transport) as c:
                r = c.post(self.url, data=data)
            return r.status_code == 200 and r.json().get("success") is True
        except (httpx.HTTPError, ValueError):
            return False
