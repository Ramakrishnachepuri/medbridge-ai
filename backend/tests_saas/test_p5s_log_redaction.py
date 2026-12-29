"""P5.S row 10.22: no medical information, passwords, one-time codes or secrets in ordinary logs.

The redaction runs when a record is created (``logredact.install``, called by ``create_app``), so it holds for
child loggers and for handlers added after the app started, which the earlier handler and logger filters missed.
Every value below is synthetic.
"""

from __future__ import annotations

import logging

import pytest

from medbridge.saas import logredact

SECRETS = {
    "password=Hunter2-synthetic": "Hunter2-synthetic",
    "client_secret: 'GOCSPX-synthetic-xyz'": "GOCSPX-synthetic-xyz",
    "Authorization: Bearer abc.def-ghi_synthetic": "abc.def-ghi_synthetic",
    "otpauth://totp/MedBridge:asha?secret=JBSWY3DPEHPK3PXP&issuer=MedBridge": "JBSWY3DPEHPK3PXP",
    "key sk_test_51Hsyntheticsyntheticsynthetic": "sk_test_51Hsyntheticsyntheticsynthetic",
    "rzp_test_AbCdEf12345678 used": "rzp_test_AbCdEf12345678",
    "resend re_SyntheticKey_1234567890": "re_SyntheticKey_1234567890",
    "webhook whsec_SyntheticSecret123": "whsec_SyntheticSecret123",
    "aws AKIAABCDEFGHIJKLMNOP": "AKIAABCDEFGHIJKLMNOP",
    "token=opaque-refresh-synthetic-01": "opaque-refresh-synthetic-01",
    "api_key=demo-key-synthetic-01": "demo-key-synthetic-01",
    "sign-in code 482913 sent": "482913",
    "call +91 9876543210 now": "9876543210",
    "phone 9876543210": "9876543210",
    "uk +44 7700900123": "7700900123",
    "mail asha.synthetic@example.test": "asha.synthetic@example.test",
    "jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.sig_part-1": "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.sig_part-1",
    "-----BEGIN PRIVATE KEY-----\nMIIBsynthetic\n-----END PRIVATE KEY-----": "MIIBsynthetic",
}


@pytest.mark.parametrize("text,secret", SECRETS.items(), ids=list(range(len(SECRETS))))
def test_each_secret_shape_is_replaced(text, secret):
    out = logredact.redact(text)
    assert secret not in out, out


def test_plain_operational_words_are_kept():
    # the incident playbook quotes these lines; they must stay readable
    for line in ("calendar sync failed: token_refresh_failed", "erase_all: revoke_503", "records storage alert: platform usage passed 300 MB", "status 409 for request 7"):
        assert logredact.redact(line) == line


class _List(logging.Handler):
    def __init__(self):
        super().__init__()
        self.lines: list[str] = []

    def emit(self, record):
        self.lines.append(self.format(record))


def test_any_logger_and_a_handler_added_later_get_redacted_records():
    logredact.install()
    logredact.install()  # idempotent: one wrapper only
    assert getattr(logging.getLogRecordFactory(), "_mb_redacting", False)
    h = _List()
    log = logging.getLogger("medbridge.saas.records.p5s_probe")  # a child logger with no filter of its own
    log.addHandler(h)
    log.propagate = False
    try:
        log.warning("upload by %s password=%s code %s", "asha.synthetic@example.test", "Hunter2-synthetic", "482913")
        try:
            raise ValueError("bad url https://x.example.test/?token=opaque-refresh-synthetic-01")
        except ValueError:
            log.exception("failed for 9876543210")
    finally:
        log.removeHandler(h)
    text = "\n".join(h.lines)
    for s in ("asha.synthetic@example.test", "Hunter2-synthetic", "482913", "opaque-refresh-synthetic-01", "9876543210"):
        assert s not in text, s
    assert "ValueError" in text  # the error class stays, so the line is still useful


def test_the_app_installs_the_redaction(client, caplog):
    caplog.set_level(logging.DEBUG)
    assert getattr(logging.getLogRecordFactory(), "_mb_redacting", False)
    logging.getLogger("medbridge.saas.auth.p5s_probe").warning("otp for asha.synthetic@example.test is 482913, secret=JBSWY3DPEHPK3PXP")
    assert "482913" not in caplog.text and "example.test" not in caplog.text and "JBSWY3DPEHPK3PXP" not in caplog.text
