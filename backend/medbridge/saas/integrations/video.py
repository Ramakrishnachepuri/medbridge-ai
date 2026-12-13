"""Video consultation room links (SAAS_VIDEO_ADAPTER).

* ``jitsi_self_hosted`` (functional link builder, opt-in): an unguessable room on a Jitsi Meet server
  you host yourself (SAAS_VIDEO_BASE_URL, https only). Jitsi Meet is Apache-2.0 and needs no account,
  but it needs a server (4-8 GB RAM, UDP 10000; not possible on Render free, m3/free-integrations.md),
  so it is off by default. The room name is random (128 bits) and carries no name, id or date.
  The public meet.jit.si service is refused: it is a third party and asks moderators to sign in.
* ``mock`` (demo/test only): a link to an example.test address that is clearly not a real call.
In prod with nothing set the kind is "none" and creating a link fails closed.
"""

from __future__ import annotations

import os
import re
import secrets
from dataclasses import dataclass

from ..adapters import AdapterConfigError, AdapterRefused

_BASE = re.compile(r"^https://[a-z0-9.-]+(:[0-9]{2,5})?(/[A-Za-z0-9._-]+)*$")


@dataclass(frozen=True)
class VideoRoom:
    provider: str
    url: str
    room: str
    simulated: bool


@dataclass
class JitsiSelfHosted:
    base_url: str
    name: str = "jitsi_self_hosted"

    def create_room(self, appointment_id: str) -> VideoRoom:
        if not appointment_id:
            raise AdapterRefused("appointment_required")
        room = "mb-" + secrets.token_urlsafe(16).replace("_", "x").replace("-", "y")
        return VideoRoom(self.name, f"{self.base_url}/{room}", room, False)


@dataclass
class MockVideo:
    name: str = "mock"

    def create_room(self, appointment_id: str) -> VideoRoom:
        if not appointment_id:
            raise AdapterRefused("appointment_required")
        room = "mock-" + secrets.token_hex(8)
        return VideoRoom(self.name, f"https://video.example.test/{room}", room, True)


def make(name: str, env: str):
    if name == "mock":
        return MockVideo()
    base = os.environ.get("SAAS_VIDEO_BASE_URL", "").strip().rstrip("/")
    if not _BASE.match(base):
        raise AdapterConfigError("SAAS_VIDEO_ADAPTER=jitsi_self_hosted needs SAAS_VIDEO_BASE_URL (https, your own server)")
    if re.match(r"^https://(www\.)?(meet\.jit\.si|8x8\.vc)(/|:|$)", base):
        raise AdapterConfigError("SAAS_VIDEO_BASE_URL must be your own Jitsi server, not a public third-party service")
    return JitsiSelfHosted(base)
