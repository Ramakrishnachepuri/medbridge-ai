"""Account and appointment email (SAAS_EMAIL_SENDER = none | resend | capture). M10 Phase 3.

Content rule (owner, eval section 2): an email carries only a code or a link, how long it is valid, the
product name "MedBridge" and a "not you?" line. Never a doctor's name, a speciality, a reason for a visit,
a symptom, a medicine or any other health detail; appointment notices say only that there is an update
and when. Templates take a fixed set of parameters (TEMPLATE_PARAMS) and nothing else, so a caller cannot
slip a health detail in. Sender name: "MedBridge".

* resend: POST https://api.resend.com/emails with the key from RESEND_API_KEY (read at send time, never
  logged, never in an error or a repr). Resend Free allows 100 emails a day and 3,000 a month; the daily
  and monthly counters (mb_auth.email_quota, UTC days) stop sending before those limits and answer
  "email_busy". Appointment notices leave SAAS_EMAIL_AUTH_RESERVE sends a day for sign-in mail.
* capture: keeps messages in this process's memory for tests (dev/test only, flags.py).
* none: nothing is sent; a feature that needs email is off (flags.py refuses registration without one).

Outside prod only synthetic addresses (@example.test) are accepted, like every other adapter.
"""

from __future__ import annotations

import logging
import os
import re
import threading
import time
import uuid
from dataclasses import dataclass, field

import httpx

from .db import tx
from .flags import Flags

log = logging.getLogger("medbridge.saas.mailer")
RESEND_URL = "https://api.resend.com/emails"
_ADDR = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
_NOT_YOU = "If this was not you, you can ignore this email. Nobody can sign in with it unless they can read your email."
FOOTER = "\n\nMedBridge\nThis is an automatic message. Please do not reply."

# template -> (subject, body); {name} placeholders only from TEMPLATE_PARAMS
TEMPLATES: dict[str, tuple[str, str]] = {
    "login_code": ("Your MedBridge sign-in code", "Your MedBridge sign-in code is {code}.\nIt works once and expires in {minutes} minutes.\n\n" + _NOT_YOU),
    "register_code": (
        "Confirm your email for MedBridge",
        "Your MedBridge confirmation code is {code}.\nOr open this link on the same device: {link}\nThe code works once and expires in {minutes} minutes; the link works once and expires in {link_minutes} minutes.\n\n"
        "If you did not create a MedBridge account, you can ignore this email.",
    ),
    "register_exists": (
        "Your MedBridge account",
        "Someone tried to create a MedBridge account with this email address. You already have an account.\n"
        'To sign in, open MedBridge: {link}\nIf you forgot your password, choose "Forgot password" there.\n\n' + _NOT_YOU,
    ),
    "invite": (
        "You are invited to MedBridge",
        "You are invited to create a MedBridge account.\nOpen this link to start: {link}\nThe invitation works once and expires in {days} days.\n\n"
        "If you did not expect this, you can ignore this email.",
    ),
    "application_approved": (
        "Your MedBridge application is approved",
        "Your application to join MedBridge as a {role} is approved.\nOpen this link to create your MedBridge sign-in with this email address (a password, or Continue with Google): {link}\n"
        "The link works once and expires in {days} days. After you sign in, accept the invitation waiting for you, then set up an authenticator app. You need it before any clinic screen opens.\n\n"
        "If you did not apply, you can ignore this email.",
    ),
    "application_approved_existing": (
        "Your MedBridge application is approved",
        "Your application to join MedBridge as a {role} is approved, and the role is now on your MedBridge account.\nSign in with this email address here: {link}\n"
        "Doctors and clinic admins set up an authenticator app at their next sign-in. You need it before any clinic screen opens.\n\n"
        "If you did not apply, you can ignore this email: the role does nothing until someone signs in with this address and its authenticator.",
    ),
    "reset_code": (
        "Reset your MedBridge password",
        "Your MedBridge password reset code is {code}.\nOr open this link on the same device: {link}\nThe code works once and expires in {minutes} minutes; the link works once and expires in {link_minutes} minutes.\n\n"
        "If you did not ask to reset your password, you can ignore this email. Your password stays the same.",
    ),
    "reset_staff": (
        "Reset your MedBridge sign-in",
        "A password reset was asked for this MedBridge account. Clinic staff accounts are reset by your clinic's administrator.\n"
        "Please ask your clinic admin to reset your sign-in.\n\n" + _NOT_YOU,
    ),
    "account_changed": (
        "Your MedBridge account was changed",
        "This is to let you know: {what} on your MedBridge account.\n\n"
        "If this was not you, reset your password now and tell your clinic. You can also sign out every device from your account settings.",
    ),
    "recovery_requested": (
        "MedBridge account recovery requested",
        "Someone asked to recover your MedBridge account without its second sign-in step.\n"
        "For your safety this completes only after {hours} hours. Until then nothing changes.\n"
        "If this was not you, cancel it now: {link}",
    ),
    "recovery_code": (
        "Finish recovering your MedBridge account",
        "Your MedBridge recovery code is {code}.\nIt works once and expires in {minutes} minutes.\n\n" + _NOT_YOU,
    ),
    "email_change_code": (
        "Confirm your new email for MedBridge",
        "Your MedBridge code to confirm this new email address is {code}.\nIt works once and expires in {minutes} minutes.\n\n"
        "If you did not ask for this, you can ignore this email.",
    ),
    "staff_reset": (
        "Set a new MedBridge password",
        "Your clinic's administrator reset your MedBridge sign-in.\nSet a new password here: {link}\nThe link works once and expires in {hours} hours. "
        "After that you set up your authenticator or passkey again.\n\nIf you did not expect this, contact your clinic admin.",
    ),
    "appointment_update": (
        "MedBridge appointment update",
        "You have a MedBridge appointment update: {kind}.\nWhen: {when}\nOpen MedBridge to see the details: {link}",
    ),
    # M10 track RX: a signed prescription. Neutral on purpose: no doctor, clinic, medicine, diagnosis, and
    # not even the word "prescription"; the link opens MedBridge and shows the item only after sign-in.
    "rx_ready": (
        "Your MedBridge update",
        "There is a new item in your MedBridge account. Sign in to see it: {link}\nThe link works for 72 hours and only after you sign in.\n\n"
        "If you did not expect this, you can ignore this email.\nTo stop these emails: {optout}",
    ),
    # TE and HI need a human review before real patients (owner rule)
    "rx_ready_te": (
        "మీ MedBridge అప్‌డేట్",
        "మీ MedBridge ఖాతాలో కొత్త అంశం ఉంది. చూడటానికి సైన్ ఇన్ చేయండి: {link}\nఈ లింక్ 72 గంటలు పనిచేస్తుంది, సైన్ ఇన్ చేసిన తర్వాత మాత్రమే.\n\nమీరు దీన్ని ఊహించకపోతే, ఈ ఈమెయిల్‌ను పట్టించుకోకండి.\nఈ ఈమెయిల్స్ ఆపడానికి: {optout}",
    ),
    "rx_ready_hi": (
        "आपका MedBridge अपडेट",
        "आपके MedBridge खाते में एक नई चीज़ है। देखने के लिए साइन इन करें: {link}\nयह लिंक 72 घंटे चलता है, और सिर्फ़ साइन इन के बाद।\n\n"
        "अगर आपको इसकी उम्मीद नहीं थी, तो इस ईमेल को अनदेखा करें।\nये ईमेल बंद करने के लिए: {optout}",
    ),
}
TEMPLATE_PARAMS: dict[str, frozenset[str]] = {
    "login_code": frozenset({"code", "minutes"}),
    "register_code": frozenset({"code", "link", "minutes", "link_minutes"}),
    "register_exists": frozenset({"link"}),
    "invite": frozenset({"link", "days"}),
    "application_approved": frozenset({"link", "days", "role"}),
    "application_approved_existing": frozenset({"link", "role"}),
    "reset_code": frozenset({"code", "link", "minutes", "link_minutes"}),
    "reset_staff": frozenset(),
    "account_changed": frozenset({"what"}),
    "recovery_requested": frozenset({"hours", "link"}),
    "recovery_code": frozenset({"code", "minutes"}),
    "email_change_code": frozenset({"code", "minutes"}),
    "staff_reset": frozenset({"link", "hours"}),
    "appointment_update": frozenset({"kind", "when", "link"}),
    "rx_ready": frozenset({"link", "optout"}),
    "rx_ready_te": frozenset({"link", "optout"}),
    "rx_ready_hi": frozenset({"link", "optout"}),
}
RX_TEMPLATES = {"en": "rx_ready", "te": "rx_ready_te", "hi": "rx_ready_hi"}
# "account_changed" may say only one of these (no free text)
CHANGES = {
    "password": "your password was changed",
    "passkey_added": "a passkey (fingerprint or face sign-in) was added",
    "passkey_removed": "a passkey was removed",
    "google_linked": "a Google account was linked for sign-in",
    "email_changed": "the email address for sign-in was changed",
    "recovered": "your account was recovered and every device was signed out",
    "authenticator_removed": "the authenticator app was removed",
    "staff_reset": "your clinic admin reset your sign-in",
}
APPOINTMENT_KINDS = {"booked": "booked", "changed": "changed", "cancelled": "cancelled"}
AUTH_TEMPLATES = frozenset(TEMPLATES) - {"appointment_update"} - set(RX_TEMPLATES.values())
# the only extra headers a caller may add (RFC 8058 one-click unsubscribe), each a single https URL line
EXTRA_HEADERS = frozenset({"List-Unsubscribe", "List-Unsubscribe-Post"})


class EmailUnavailable(RuntimeError):
    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


def render(template: str, params: dict) -> tuple[str, str]:
    if template not in TEMPLATES:
        raise EmailUnavailable("unknown_template")
    if set(params) != set(TEMPLATE_PARAMS[template]):
        raise EmailUnavailable("bad_template_params")
    for k, v in params.items():
        v = str(v)
        if k == "code" and not re.fullmatch(r"\d{6}", v):
            raise EmailUnavailable("bad_template_params")
        if k in ("link", "optout") and not re.fullmatch(r"https?://[A-Za-z0-9.:-]+(/[A-Za-z0-9._~/#=?&%-]*)?", v):
            raise EmailUnavailable("bad_template_params")
        if k in ("minutes", "link_minutes", "hours", "days") and not re.fullmatch(r"\d{1,4}", v):
            raise EmailUnavailable("bad_template_params")
        if k == "what" and v not in CHANGES.values():
            raise EmailUnavailable("bad_template_params")
        if k == "kind" and v not in APPOINTMENT_KINDS.values():
            raise EmailUnavailable("bad_template_params")
        if k == "when" and not re.fullmatch(r"[0-9A-Za-z ,:()+-]{4,60}", v):
            raise EmailUnavailable("bad_template_params")
    subject, body = TEMPLATES[template]
    return subject, body.format(**{k: str(v) for k, v in params.items()}) + FOOTER


@dataclass
class Mailer:
    flags: Flags
    env: str
    transport: httpx.BaseTransport | None = None  # tests inject a fake Resend
    captured: list[dict] = field(default_factory=list)
    _lock: threading.Lock = field(default_factory=threading.Lock, repr=False)

    @property
    def enabled(self) -> bool:
        return self.flags.email

    def accepts(self, to: str) -> bool:
        to = to.strip().lower()
        if self.env == "prod" and to.startswith("verify.") and to.endswith("@example.test"):
            return False  # D5: never an email for a verification account (in-app only, nothing leaves MedBridge)
        return bool(_ADDR.match(to)) and len(to) <= 254 and (self.env == "prod" or to.endswith("@example.test"))

    # -- quota (Resend Free: 100/day, 3,000/month) --
    def _take_quota(self, priority: str) -> None:
        f = self.flags
        cap = f.email_daily_cap if priority == "auth" else max(0, f.email_daily_cap - f.email_auth_reserve)
        if cap <= 0:
            raise EmailUnavailable("email_busy")
        with tx("mb_auth") as cur:
            cur.execute("SELECT coalesce(sum(sent), 0) AS n FROM mb_auth.email_quota WHERE date_trunc('month', day) = date_trunc('month', (now() AT TIME ZONE 'UTC')::date)")
            if cur.fetchone()["n"] >= f.email_monthly_cap:
                raise EmailUnavailable("email_busy")
            cur.execute(
                "INSERT INTO mb_auth.email_quota AS q (day, sent) VALUES ((now() AT TIME ZONE 'UTC')::date, 1)"
                " ON CONFLICT (day) DO UPDATE SET sent = q.sent + 1 WHERE q.sent < %s RETURNING sent",
                (cap,),
            )
            if cur.fetchone() is None:
                raise EmailUnavailable("email_busy")

    def remaining_today(self) -> int:
        with tx("mb_auth") as cur:
            cur.execute("SELECT sent FROM mb_auth.email_quota WHERE day = (now() AT TIME ZONE 'UTC')::date")
            r = cur.fetchone()
        return max(0, self.flags.email_daily_cap - (r["sent"] if r else 0))

    def send(self, to: str, template: str, params: dict, priority: str = "auth", headers: dict | None = None) -> str:
        if not self.enabled:
            raise EmailUnavailable("email_off")
        to = to.strip().lower()
        if not self.accepts(to):
            raise EmailUnavailable("synthetic_only" if _ADDR.match(to) else "invalid_address")
        if priority == "auth" and template not in AUTH_TEMPLATES:
            priority = "notice"
        subject, text = render(template, params)
        headers = dict(headers or {})
        if set(headers) - EXTRA_HEADERS or any(not re.fullmatch(r"[ -~]{1,300}", str(v)) for v in headers.values()):
            raise EmailUnavailable("bad_headers")
        self._take_quota(priority)
        if self.flags.email_sender == "capture":
            mid = "cap_" + uuid.uuid4().hex[:16]
            with self._lock:
                self.captured.append({"id": mid, "to": to, "template": template, "subject": subject, "text": text, "params": dict(params), "headers": headers, "at": time.time()})
                del self.captured[:-300]
            return mid
        return self._resend(to, subject, text, headers)

    def _resend(self, to: str, subject: str, text: str, headers: dict | None = None) -> str:
        key = os.environ.get("RESEND_API_KEY", "").strip()
        if not key:
            raise EmailUnavailable("email_off")
        try:
            with httpx.Client(transport=self.transport, timeout=10.0) as h:
                r = h.post(
                    self.flags.resend_url or RESEND_URL,
                    headers={"Authorization": f"Bearer {key}", "Idempotency-Key": uuid.uuid4().hex, "User-Agent": "MedBridge"},
                    json={"from": self.flags.email_from, "to": [to], "subject": subject, "text": text, **({"headers": headers} if headers else {})},
                )
        except httpx.HTTPError as e:
            log.warning("resend send failed: %s", e.__class__.__name__)  # never the key, never the address
            raise EmailUnavailable("email_failed") from None
        if r.status_code == 429:
            log.warning("resend send refused: rate or daily limit")
            raise EmailUnavailable("email_busy")
        if r.status_code >= 300:
            log.warning("resend send refused: status %s", r.status_code)
            raise EmailUnavailable("email_failed")
        try:
            return str(r.json().get("id") or "")[:100] or "resend"
        except ValueError:
            return "resend"

    def latest(self, to: str) -> dict | None:
        with self._lock:
            for m in reversed(self.captured):
                if m["to"] == to.strip().lower():
                    return m
        return None
