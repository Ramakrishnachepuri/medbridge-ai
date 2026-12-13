"""Email adapters added in M6. Same contract as the M4 mock (medbridge.saas.adapters.EmailAdapter):
``accepts(to)`` and ``send(to, subject, text) -> message id``.

* ``outbox``: keeps the email in mb.notification_outbox (migration 0015) instead of delivering it; the
  person reads it in the app (GET /api/v2/me/notifications). Works with no mail server at all, so it
  is the free functional choice for review and demo, where there is no mail delivery.
* ``smtp``: delivers through an SMTP server you run or already have (for example Postfix on the API
  host, or a relay inside your network), configured only by environment variables. No account is
  created by MedBridge and no vendor is assumed. STARTTLS is required unless the server is on
  localhost. Render's free tier blocks outbound SMTP ports, so this is for a self-hosted API host.

Outside prod both accept only synthetic addresses (@example.test).
"""

from __future__ import annotations

import os
import re
import smtplib
import ssl
import uuid
from dataclasses import dataclass, field
from email.message import EmailMessage

from ..adapters import AdapterConfigError, AdapterRefused

_ADDR = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _valid(to: str, synthetic_only: bool) -> bool:
    to = to.strip().lower()
    return bool(_ADDR.match(to)) and len(to) <= 254 and (not synthetic_only or to.endswith("@example.test"))


def _check(to: str, subject: str, text: str, synthetic_only: bool) -> str:
    to = to.strip().lower()
    if not _ADDR.match(to) or len(to) > 254:
        raise AdapterRefused("invalid_address")
    if synthetic_only and not to.endswith("@example.test"):
        raise AdapterRefused("synthetic_only")
    if not subject or len(subject) > 200 or len(text) > 5000 or "\n" in subject or "\r" in subject:
        raise AdapterRefused("invalid_message")
    return to


@dataclass
class OutboxEmail:
    name: str = "outbox"
    synthetic_only: bool = True
    template: str = "email"

    def accepts(self, to: str) -> bool:
        return _valid(to, self.synthetic_only)

    def send(self, to: str, subject: str, text: str) -> str:
        from ..db import tx

        to = _check(to, subject, text, self.synthetic_only)
        with tx("mb_app") as cur:
            cur.execute("SELECT ntf_enqueue_email(%s, %s, %s, %s, %s, %s) AS id", (to, self.template, subject, text, self.name, self.synthetic_only))
            return "ntf_" + str(cur.fetchone()["id"])


@dataclass(frozen=True)
class SmtpConfig:
    host: str
    port: int = 587
    username: str = ""
    password: str = field(default="", repr=False)
    sender: str = ""
    starttls: bool = True
    timeout_s: float = 10.0

    @staticmethod
    def from_env() -> SmtpConfig:
        host = os.environ.get("SAAS_SMTP_HOST", "").strip()
        sender = os.environ.get("SAAS_SMTP_FROM", "").strip()
        if not host or not sender:
            raise AdapterConfigError("SAAS_EMAIL_ADAPTER=smtp needs SAAS_SMTP_HOST and SAAS_SMTP_FROM")
        try:
            port = int(os.environ.get("SAAS_SMTP_PORT", "587"))
            timeout = float(os.environ.get("SAAS_SMTP_TIMEOUT_S", "10"))
        except ValueError as e:
            raise AdapterConfigError("SAAS_SMTP_PORT / SAAS_SMTP_TIMEOUT_S must be numbers") from e
        starttls = os.environ.get("SAAS_SMTP_STARTTLS", "true").strip().lower() != "false"
        local = host in ("127.0.0.1", "localhost", "::1")
        if not starttls and not local:
            raise AdapterConfigError("SAAS_SMTP_STARTTLS=false is allowed only for a server on localhost")
        if not _ADDR.match(sender.lower()):
            raise AdapterConfigError("SAAS_SMTP_FROM must be an email address")
        return SmtpConfig(host, port, os.environ.get("SAAS_SMTP_USERNAME", ""), os.environ.get("SAAS_SMTP_PASSWORD", ""), sender, starttls, timeout)


@dataclass
class SmtpEmail:
    config: SmtpConfig
    name: str = "smtp"
    synthetic_only: bool = True

    def accepts(self, to: str) -> bool:
        return _valid(to, self.synthetic_only)

    def send(self, to: str, subject: str, text: str) -> str:
        to = _check(to, subject, text, self.synthetic_only)
        c = self.config
        msg = EmailMessage()
        mid = f"<mb-{uuid.uuid4().hex}@{c.sender.split('@', 1)[1]}>"
        msg["From"], msg["To"], msg["Subject"], msg["Message-ID"] = c.sender, to, subject, mid
        msg.set_content(text)
        try:
            with smtplib.SMTP(c.host, c.port, timeout=c.timeout_s) as s:
                if c.starttls:
                    s.starttls(context=ssl.create_default_context())
                if c.username:
                    s.login(c.username, c.password)
                refused = s.send_message(msg)
        except (OSError, smtplib.SMTPException) as e:
            raise AdapterRefused("smtp_failed:" + e.__class__.__name__) from e
        if refused:
            raise AdapterRefused("smtp_recipient_refused")
        return mid.strip("<>")


def make_smtp(env: str) -> SmtpEmail:
    return SmtpEmail(SmtpConfig.from_env(), synthetic_only=env != "prod")
