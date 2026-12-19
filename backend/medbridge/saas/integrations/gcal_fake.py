"""An in-process fake of the Google OAuth token endpoint and Calendar v3 API, for tests and for
SAAS_GCAL_ADAPTER=fake (dev/test only). It records every request so tests can prove what MedBridge sends
(no attendees, neutral text, sendUpdates=none, conferenceData createRequest, the two scopes)."""

from __future__ import annotations

import json
import threading
from dataclasses import dataclass, field
from urllib.parse import parse_qs, urlsplit

import httpx

from .gcal import SCOPES


@dataclass
class FakeGoogle:
    meet_ready: bool = True
    busy: list[tuple[str, str]] = field(default_factory=list)
    granted_scopes: tuple[str, ...] = SCOPES
    calendars: dict[str, dict] = field(default_factory=dict)
    events: dict[str, dict] = field(default_factory=dict)
    requests: list[dict] = field(default_factory=list)
    revoked: list[str] = field(default_factory=list)
    refresh_revoked: bool = False  # tests: Google answers invalid_grant to every refresh (the doctor removed access)
    _lock: threading.Lock = field(default_factory=threading.Lock, repr=False)

    def transport(self) -> httpx.MockTransport:
        return httpx.MockTransport(self.handle)

    def handle(self, req: httpx.Request) -> httpx.Response:
        u = urlsplit(str(req.url))
        body = req.content.decode() if req.content else ""
        with self._lock:
            self.requests.append({"method": req.method, "host": u.netloc, "path": u.path, "query": parse_qs(u.query), "body": body, "auth": req.headers.get("authorization", "")})
        if u.netloc == "oauth2.googleapis.com" and u.path == "/token":
            form = parse_qs(body)
            if form.get("grant_type") == ["authorization_code"]:
                if form.get("code") != ["good-code"] or not form.get("code_verifier"):
                    return httpx.Response(400, json={"error": "invalid_grant"})
                return httpx.Response(200, json={"access_token": "at-1", "refresh_token": "rt-secret-1", "scope": " ".join(self.granted_scopes), "expires_in": 3599})
            if form.get("grant_type") == ["refresh_token"]:
                if self.refresh_revoked or not form.get("refresh_token", [""])[0].startswith("rt-"):
                    return httpx.Response(400, json={"error": "invalid_grant"})
                return httpx.Response(200, json={"access_token": "at-2", "expires_in": 3599})
            return httpx.Response(400, json={"error": "unsupported_grant_type"})
        if u.netloc == "oauth2.googleapis.com" and u.path == "/revoke":
            self.revoked.append(parse_qs(body).get("token", [""])[0])
            return httpx.Response(200, json={})
        if u.netloc != "www.googleapis.com" or not u.path.startswith("/calendar/v3"):
            return httpx.Response(404, json={})
        if not req.headers.get("authorization", "").startswith("Bearer at-"):
            return httpx.Response(401, json={"error": "unauthorized"})
        path = u.path[len("/calendar/v3") :]
        parts = [p for p in path.split("/") if p]
        if path == "/freeBusy" and req.method == "POST":
            return httpx.Response(200, json={"calendars": {"primary": {"busy": [{"start": a, "end": b} for a, b in self.busy]}}})
        if parts == ["calendars"] and req.method == "POST":
            cid = f"cal{len(self.calendars) + 1}@group.calendar.google.com"
            self.calendars[cid] = json.loads(body)
            return httpx.Response(200, json={"id": cid, **self.calendars[cid]})
        if len(parts) == 2 and parts[0] == "calendars" and req.method == "GET":
            return httpx.Response(200 if parts[1] in self.calendars else 404, json={"id": parts[1]})
        if len(parts) >= 3 and parts[0] == "calendars" and parts[2] == "events":
            cid = parts[1]
            if cid not in self.calendars:
                return httpx.Response(404, json={})
            if len(parts) == 3 and req.method == "POST":
                ev = json.loads(body)
                return self._store(cid, ev)
            eid = parts[3]
            key = f"{cid}/{eid}"
            if req.method == "PUT":
                if key not in self.events:
                    return httpx.Response(404, json={})
                return self._store(cid, json.loads(body))
            if req.method == "GET":
                return httpx.Response(200, json=self.events[key]) if key in self.events else httpx.Response(404, json={})
            if req.method == "DELETE":
                self.events.pop(key, None)
                return httpx.Response(204)
        return httpx.Response(404, json={})

    def _store(self, cid: str, ev: dict) -> httpx.Response:
        ev = dict(ev)
        if "createRequest" not in (ev.get("conferenceData") or {}):
            ev.pop("conferenceData", None)  # a plain event (no Meet asked for): Google adds no conference
        elif self.meet_ready:
            ev["conferenceData"] = {
                "createRequest": {**ev.get("conferenceData", {}).get("createRequest", {}), "status": {"statusCode": "success"}},
                "entryPoints": [{"entryPointType": "video", "uri": "https://meet.google.com/abc-defg-hij"}],
            }
            ev["hangoutLink"] = "https://meet.google.com/abc-defg-hij"
        else:
            ev["conferenceData"] = {"createRequest": {**ev.get("conferenceData", {}).get("createRequest", {}), "status": {"statusCode": "pending"}}}
        self.events[f"{cid}/{ev['id']}"] = ev
        return httpx.Response(200, json=ev)
