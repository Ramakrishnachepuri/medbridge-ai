"""In-app notification adapters (SAAS_NOTIFY_ADAPTER).

The text of every notice comes from a fixed template here, with only the variables the template
names, each a short plain value. No template carries a medicine name, a diagnosis, a test value or a
reason for a visit (api.md 8.2: outbound messages say "open the app", never the clinical detail), so a
notice is safe on a lock screen or in an email copy.

* ``outbox`` (functional, default everywhere): one row in mb.notification_outbox, written in the
  caller's own transaction (transactional outbox: the notice exists exactly when the action committed).
* ``mock`` (demo/test only): keeps notices in memory.
"""

from __future__ import annotations

import re
import threading
import uuid
from dataclasses import dataclass, field

from ..adapters import AdapterRefused

# template: (subject, body, allowed variables)
TEMPLATES: dict[str, tuple[str, str, tuple[str, ...]]] = {
    # M10 track RX: at signing (flag SAAS_FLAG_RX_PATIENT_NOTIFY); no medicine, no doctor, no diagnosis
    "rx_ready": ("A new prescription is ready", "A new prescription is ready. Open MedBridge to view it.", ()),
    "rx_issued": ("A new prescription is ready", "Your doctor has issued a prescription. Open MedBridge to view or download it.", ()),
    "appointment_reminder": ("Appointment reminder", "You have a MedBridge appointment on {when}. Open MedBridge for the details.", ("when",)),
    "record_shared": ("A record was shared with you", "Someone shared a health record with you on MedBridge. Open MedBridge to see it.", ()),
    "break_glass_reviewed": ("Emergency access to your record was reviewed", "An emergency access to your record was reviewed. See Access history in MedBridge.", ()),
    # M9 restore (0019 pt_reminders_fire writes this text in the database): never the medicine name
    "medicine_reminder": ("Medicine reminder", "It is time for a medicine on your list. Open MedBridge to see which one.", ()),
    "test_notice": ("Test notice", "This is a test notice from MedBridge ({label}).", ("label",)),
}
_VAR = re.compile(r"^[A-Za-z0-9 :,./+-]{1,40}$")


def render(template: str, variables: dict[str, str] | None = None) -> tuple[str, str]:
    if template not in TEMPLATES:
        raise AdapterRefused("unknown_template")
    subject, body, allowed = TEMPLATES[template]
    variables = dict(variables or {})
    if set(variables) != set(allowed):
        raise AdapterRefused("template_variables")
    for v in variables.values():
        if not isinstance(v, str) or not _VAR.match(v):
            raise AdapterRefused("template_variables")
    return subject, body.format(**variables)


@dataclass
class OutboxNotify:
    name: str = "outbox"

    def notify_patient(self, cur, patient_id: str, template: str, variables: dict[str, str] | None = None) -> str:
        subject, body = render(template, variables)
        cur.execute("SELECT ntf_notify_patient(%s, %s, %s, %s, %s) AS id", (patient_id, template, subject, body, self.name))
        return str(cur.fetchone()["id"])


@dataclass
class MockNotify:
    name: str = "mock"
    sent: list[dict] = field(default_factory=list)
    _lock: threading.Lock = field(default_factory=threading.Lock, repr=False)

    def notify_patient(self, cur, patient_id: str, template: str, variables: dict[str, str] | None = None) -> str:
        subject, body = render(template, variables)
        nid = str(uuid.uuid4())
        with self._lock:
            self.sent.append({"id": nid, "patient_id": patient_id, "template": template, "subject": subject, "body": body})
            del self.sent[:-200]
        return nid


def make(name: str, env: str):
    return OutboxNotify() if name == "outbox" else MockNotify()


def notify_patient_safely(cur, env: str, patient_id: str, template: str, variables: dict[str, str] | None = None) -> dict:
    """Send one in-app notice inside a savepoint of the caller's transaction. A notice that cannot be
    sent (adapter off, refused) never undoes the action that triggered it; the result says what
    happened so the caller can audit it. Never pretends: no adapter means "unavailable"."""
    import psycopg

    from ..adapters import AdapterConfigError
    from . import make

    try:
        ad = make("notify", env)
    except AdapterConfigError:
        return {"adapter": "none", "sent": False, "reason": "adapter_unavailable"}
    try:
        with cur.connection.transaction():
            nid = ad.notify_patient(cur, patient_id, template, variables)
        return {"adapter": ad.name, "sent": True, "id": nid}
    except (AdapterRefused, psycopg.Error) as e:
        return {"adapter": ad.name, "sent": False, "reason": e.__class__.__name__}
