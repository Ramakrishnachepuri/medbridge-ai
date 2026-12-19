"""Optional Google Calendar + Meet sync for doctors (flag SAAS_FLAG_GOOGLE_CALENDAR, OFF by default).

M10 Phase 3, FR-11/FR-12, eval section 5. MedBridge stays the system of record for slots and bookings;
this only (a) reads the doctor's busy times so MedBridge does not offer a slot they are busy in, and
(b) writes each video appointment into a calendar MedBridge created on the doctor's account, with a Meet
link. Least-privilege scopes, nothing else:

    https://www.googleapis.com/auth/calendar.freebusy      busy times only, no event contents
    https://www.googleapis.com/auth/calendar.app.created   only calendars MedBridge created

Privacy (health data never leaves MedBridge): the event title is always "MedBridge appointment"; the
description is a link to the doctor's MedBridge page, doctor.html (which needs a sign-in), and nothing else;
no patient name, reason, speciality or clinic department; the patient is NEVER added as an attendee;
sendUpdates=none, so Google sends no invitations; visibility private. The event id is derived from the
appointment id, so a retry updates the same event (idempotent).

``GoogleCalendarHttp`` talks to Google over HTTPS (httpx). Tests inject a fake Google with an httpx
MockTransport; ``fake`` (SAAS_GCAL_ADAPTER=fake, dev/test only) is the same class against an in-process
fake. Refresh tokens are stored sealed (mb_auth.gcal_connections.refresh_token_enc) and purged on
disconnect.
"""

from __future__ import annotations

import base64
import hashlib
import os
import secrets
import uuid
from dataclasses import dataclass
from datetime import datetime
from urllib.parse import urlencode

import httpx

SCOPES = ("https://www.googleapis.com/auth/calendar.freebusy", "https://www.googleapis.com/auth/calendar.app.created")
AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
TOKEN_URL = "https://oauth2.googleapis.com/token"
REVOKE_URL = "https://oauth2.googleapis.com/revoke"
API = "https://www.googleapis.com/calendar/v3"
EVENT_TITLE = "MedBridge appointment"
CALENDAR_NAME = "MedBridge"
_B32HEX = str.maketrans("ABCDEFGHIJKLMNOPQRSTUVWXYZ234567", "abcdefghijklmnopqrstuv0123456789")


class CalendarError(RuntimeError):
    def __init__(self, reason: str):
        super().__init__(reason)
        self.reason = reason


def event_id_for(appointment_id: str) -> str:
    """Google event ids: base32hex characters (a-v, 0-9), 5-1024 long. Derived from the appointment id."""
    raw = uuid.UUID(appointment_id).bytes
    return "mb" + base64.b32encode(raw).decode().rstrip("=").translate(_B32HEX)


def pkce_pair() -> tuple[str, str]:
    verifier = secrets.token_urlsafe(48)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    return verifier, challenge


@dataclass(frozen=True)
class NeutralEvent:
    appointment_id: str
    start: datetime
    end: datetime
    app_link: str  # the doctor's MedBridge page, doctor.html (needs sign-in); the only text besides the title
    meet: bool = True  # ask Google for a Meet link (video visit with SAAS_FLAG_GOOGLE_MEET on); else a plain event

    def body(self) -> dict:
        if self.start.tzinfo is None or self.end.tzinfo is None or self.end <= self.start:
            raise CalendarError("invalid_time_range")
        body = {
            "id": event_id_for(self.appointment_id),
            "summary": EVENT_TITLE,
            "description": f"{'Join' if self.meet else 'Details'} from MedBridge: {self.app_link}",
            "start": {"dateTime": self.start.isoformat()},
            "end": {"dateTime": self.end.isoformat()},
            "visibility": "private",
            "guestsCanSeeOtherGuests": False,
            "guestsCanInviteOthers": False,
            "attendees": [],  # never the patient
            "reminders": {"useDefault": True},
        }
        if self.meet:
            body["conferenceData"] = {"createRequest": {"requestId": event_id_for(self.appointment_id), "conferenceSolutionKey": {"type": "hangoutsMeet"}}}
        return body


def _error_of(r: httpx.Response) -> str:
    try:
        d = r.json()
    except ValueError:
        return ""
    return str(d.get("error", "")) if isinstance(d, dict) else ""


@dataclass
class GoogleCalendarHttp:
    client_id: str
    redirect_uri: str
    transport: httpx.BaseTransport | None = None
    name: str = "google"

    def _client(self) -> httpx.Client:
        return httpx.Client(transport=self.transport, timeout=10.0)

    # -- OAuth (doctor connects their own Google account) --
    def auth_url(self, state: str, code_challenge: str) -> str:
        q = {
            "client_id": self.client_id,
            "redirect_uri": self.redirect_uri,
            "response_type": "code",
            "scope": " ".join(SCOPES),
            "access_type": "offline",
            "prompt": "consent",
            "include_granted_scopes": "false",
            "state": state,
            "code_challenge": code_challenge,
            "code_challenge_method": "S256",
        }
        return f"{AUTH_URL}?{urlencode(q)}"

    def _secret(self) -> str:
        return os.environ.get("SAAS_GOOGLE_CLIENT_SECRET", "")  # read when used, never logged

    def exchange(self, code: str, verifier: str) -> dict:
        with self._client() as h:
            r = h.post(
                TOKEN_URL,
                data={
                    "code": code,
                    "client_id": self.client_id,
                    "client_secret": self._secret(),
                    "redirect_uri": self.redirect_uri,
                    "grant_type": "authorization_code",
                    "code_verifier": verifier,
                },
            )
        if r.status_code != 200:
            raise CalendarError("token_exchange_failed")
        d = r.json()
        granted = set(str(d.get("scope", "")).split())
        if not d.get("refresh_token") or not set(SCOPES) <= granted or granted - set(SCOPES) - {"openid"}:
            raise CalendarError("scope_mismatch")  # exactly the two least-privilege scopes
        return {"refresh_token": d["refresh_token"], "scopes": sorted(granted & set(SCOPES))}

    def access_token(self, refresh_token: str) -> str:
        with self._client() as h:
            r = h.post(TOKEN_URL, data={"refresh_token": refresh_token, "client_id": self.client_id, "client_secret": self._secret(), "grant_type": "refresh_token"})
        if r.status_code in (400, 401) and _error_of(r) == "invalid_grant":
            # Google refused the stored grant (access removed, password changed, grant expired): only the
            # doctor can fix it, by connecting again (scheduling marks the connection needs_reconnect)
            raise CalendarError("token_revoked")
        if r.status_code != 200 or not r.json().get("access_token"):
            raise CalendarError("token_refresh_failed")
        return r.json()["access_token"]

    def revoke(self, refresh_token: str) -> None:
        """Ends MedBridge's access at Google (RFC 7009). Google answers 200, or 400 for a token that is
        already invalid; anything else is reported so the disconnect is audited as not confirmed."""
        with self._client() as h:
            r = h.post(REVOKE_URL, data={"token": refresh_token})
        if r.status_code not in (200, 400):
            raise CalendarError(f"revoke_{r.status_code}")

    # -- calendar --
    def _call(self, method: str, path: str, token: str, **kw) -> httpx.Response:
        with self._client() as h:
            r = h.request(method, API + path, headers={"Authorization": f"Bearer {token}"}, **kw)
        if r.status_code >= 400 and r.status_code != 404:
            raise CalendarError(f"google_{r.status_code}")
        return r

    def ensure_calendar(self, token: str, calendar_id: str | None) -> str:
        if calendar_id:
            r = self._call("GET", f"/calendars/{calendar_id}", token)
            if r.status_code == 200:
                return calendar_id
        r = self._call("POST", "/calendars", token, json={"summary": CALENDAR_NAME, "timeZone": "Asia/Kolkata"})
        return str(r.json()["id"])

    def freebusy(self, token: str, start: datetime, end: datetime) -> list[tuple[str, str]]:
        r = self._call("POST", "/freeBusy", token, json={"timeMin": start.isoformat(), "timeMax": end.isoformat(), "items": [{"id": "primary"}]})
        busy = r.json().get("calendars", {}).get("primary", {}).get("busy", [])
        return [(b["start"], b["end"]) for b in busy]

    def upsert_event(self, token: str, calendar_id: str, ev: NeutralEvent) -> dict:
        body = ev.body()
        # conferenceDataVersion=1 only when a Meet link is wanted (a plain event otherwise: no conference)
        q = {"conferenceDataVersion": "1", "sendUpdates": "none"} if ev.meet else {"sendUpdates": "none"}
        r = self._call("PUT", f"/calendars/{calendar_id}/events/{body['id']}", token, params=q, json=body)
        if r.status_code == 404:
            r = self._call("POST", f"/calendars/{calendar_id}/events", token, params=q, json=body)
        return self._meet(r.json())

    def get_event(self, token: str, calendar_id: str, appointment_id: str) -> dict:
        r = self._call("GET", f"/calendars/{calendar_id}/events/{event_id_for(appointment_id)}", token)
        return self._meet(r.json()) if r.status_code == 200 else {"status": "failed", "url": None}

    def cancel_event(self, token: str, calendar_id: str, appointment_id: str) -> None:
        self._call("DELETE", f"/calendars/{calendar_id}/events/{event_id_for(appointment_id)}", token, params={"sendUpdates": "none"})

    @staticmethod
    def _meet(ev: dict) -> dict:
        cd = ev.get("conferenceData") or {}
        status = (cd.get("createRequest") or {}).get("status", {}).get("statusCode", "")
        url = None
        for ep in cd.get("entryPoints") or []:
            if ep.get("entryPointType") == "video" and str(ep.get("uri", "")).startswith("https://meet.google.com/"):
                url = ep["uri"]
        url = url or (ev.get("hangoutLink") if str(ev.get("hangoutLink", "")).startswith("https://meet.google.com/") else None)
        return {"event_id": ev.get("id"), "status": "ready" if url else ("failed" if status == "failure" else "pending"), "url": url}
