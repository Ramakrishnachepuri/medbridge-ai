"""P5.S (row 10.22): no medical information, passwords, one-time codes or secrets in ordinary logs.

Before P5.S the API added ``RedactingFilter`` to the handlers that existed when the app was created and to the
``medbridge`` logger itself. A logger filter does not run for records of child loggers (``medbridge.saas.records``),
and under uvicorn the root logger usually has no handler at creation time, so a warning from a child logger could
reach the last-resort handler unfiltered. ``install()`` closes that: it wraps the log record factory, so every
record is redacted once, when it is created, whichever logger or handler later writes it.

What is replaced (the message after %-formatting; arguments are folded in first):

* email addresses, JWT-shaped tokens, six-digit one-time codes (as before, N2);
* ``password``, ``passwd``, ``secret``, ``token``, ``api_key``, ``apikey``, ``authorization``, ``cookie``,
  ``otp``, ``code`` and ``key`` written as ``name=value`` or ``name: value`` (the value goes);
* ``Bearer <token>``, ``otpauth://`` URIs (TOTP secrets), provider key shapes (``sk_``/``pk_``/``rk_`` live or
  test, ``rzp_``, ``re_``, ``whsec_``, ``ghp_``/``github_pat_``, ``AKIA``), PEM private key blocks;
* Indian mobile numbers (+91 and ten digits starting 6 to 9) and other ``+`` international numbers.

Medical content (titles, document text, messages) is never passed to a logger by MedBridge code (the
no-content rule, D7); this filter is the second wall for credentials and identifiers, not a licence to log content.
"""

from __future__ import annotations

import logging
import re

_KEY_NAMES = r"password|passwd|pwd|secret|client_secret|token|access_token|refresh_token|id_token|api[_-]?key|apikey|authorization|cookie|set-cookie|otp|code|key|passphrase"

RULES: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----.*?-----END [A-Z ]*PRIVATE KEY-----", re.S), "[private-key]"),
    (re.compile(r"otpauth://\S+", re.I), "[otpauth]"),
    (re.compile(r"\bBearer\s+[A-Za-z0-9._~+/=-]+", re.I), "Bearer [token]"),
    (re.compile(r"eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+"), "[token]"),
    (re.compile(r"\b(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{8,}"), "[key]"),
    (re.compile(r"\b(?:rzp_(?:live|test)_|whsec_|re_|ghp_|github_pat_)[A-Za-z0-9_]{8,}"), "[key]"),
    (re.compile(r"\bAKIA[0-9A-Z]{16}\b"), "[key]"),
    (re.compile(rf"(?i)\b({_KEY_NAMES})(\s*[=:]\s*)(\"[^\"]*\"|'[^']*'|[^\s,;&]+)"), r"\1\2[redacted]"),
    (re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}"), "[email]"),
    (re.compile(r"(?<![\w+])(?:\+?91[\s-]?)?[6-9]\d{9}(?!\d)"), "[phone]"),
    (re.compile(r"(?<![\w])\+\d{1,3}[\s-]?\d{6,12}(?!\d)"), "[phone]"),
    (re.compile(r"(?<!\d)\d{6}(?!\d)"), "[code]"),
]


def redact(text: str) -> str:
    for rx, rep in RULES:
        text = rx.sub(rep, text)
    return text


class RedactingFilter(logging.Filter):
    """Handler or logger filter (kept for callers that add it by hand); ``install()`` is the path that covers all."""

    def filter(self, record: logging.LogRecord) -> bool:
        if not getattr(record, "_mb_redacted", False):
            try:
                msg = record.getMessage()
            except Exception:  # noqa: BLE001 - a broken format string must not leak its arguments either
                msg = str(record.msg)
            record.msg, record.args = redact(msg), ()
            record._mb_redacted = True
        return True


_installed = {"factory": None}
_FMT = logging.Formatter()


def install() -> None:
    """Idempotent: every LogRecord created after this call is redacted at creation."""
    current = logging.getLogRecordFactory()
    if getattr(current, "_mb_redacting", False):
        return
    base = current

    def factory(*args, **kwargs):
        record = base(*args, **kwargs)
        try:
            msg = record.getMessage()
        except Exception:  # noqa: BLE001
            msg = str(record.msg)
        record.msg, record.args = redact(msg), ()
        if record.exc_info and not record.exc_text:
            # a traceback can quote a value (a URL with a key, a failed parse of a body): format it now, redacted;
            # Formatter.format reuses exc_text when it is set
            record.exc_text = redact(_FMT.formatException(record.exc_info))
        record._mb_redacted = True
        return record

    factory._mb_redacting = True  # type: ignore[attr-defined]
    logging.setLogRecordFactory(factory)
    _installed["factory"] = factory
