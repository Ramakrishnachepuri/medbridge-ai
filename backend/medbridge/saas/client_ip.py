"""The caller's IP for the per-IP sign-in limits (M9 security fix: forged X-Forwarded-For).

Before: uvicorn ran with ``--proxy-headers --forwarded-allow-ips "*"``, which trusts every peer and takes
the LEFT-most X-Forwarded-For entry. Render APPENDS to whatever the client sent (Render's own header demo:
"The fake value is kept and the real IP is appended ... Don't trust the leftmost entry",
https://github.com/johnbeynon/header-test; https://render.com/articles/fastapi-production-best-practices:
``--forwarded-allow-ips="*"`` "is a critical vulnerability, allowing bad actors to spoof their IP address"),
so any client could pick a new "IP" per request and never meet a per-IP limit.

Now uvicorn runs with ``--no-proxy-headers`` (the ASGI peer is the real TCP peer) and this module decides:

* Default: trust NO forwarding header. The IP is the TCP peer. X-Forwarded-For, X-Real-IP, Forwarded,
  True-Client-IP and CF-Connecting-IP are ignored.
* Only when the TCP peer is in ``SAAS_TRUSTED_PROXIES`` (exact IPs or CIDRs, e.g. Render's private load
  balancer range) are headers read, and then only:
  1. ``SAAS_CLIENT_IP_HEADER`` (review: ``true-client-ip``): set by Render's Cloudflare edge to the real
     client, overwriting a client-sent value (a client-sent CF-Connecting-IP is refused by Cloudflare);
     through the static-site rewrite Render also sends the visitor IP in it
     (https://render.com/articles/how-to-proxy-analytics-through-your-own-domain).
  2. else X-Forwarded-For with ``SAAS_TRUSTED_PROXY_HOPS`` = N: the client is the N-th entry from the RIGHT
     (the entries the trusted infrastructure appended). Entries left of it are client-controlled and never
     read. A chain shorter than N, or a value that is not an IP address, gives the TCP peer (fail closed:
     one shared bucket, never a client-chosen one).
* X-Real-IP and Forwarded (RFC 7239) are never read: Render documents neither.

Rate-limit values (medbridge.saas.auth.LIMITS) are not touched here.
"""

from __future__ import annotations

import ipaddress
from dataclasses import dataclass
from typing import TYPE_CHECKING

if TYPE_CHECKING:  # settings.py imports this module; the Blueprint guard job runs without the web stack
    from starlette.requests import Request


def _ip(value: str) -> str | None:
    v = value.strip()
    if v.startswith("[") and "]" in v:  # [v6]:port
        v = v[1 : v.index("]")]
    elif v.count(":") == 1:  # v4:port
        v = v.split(":", 1)[0]
    try:
        return str(ipaddress.ip_address(v))
    except ValueError:
        return None


def parse_trusted(raw: str) -> tuple[str, ...]:
    """SAAS_TRUSTED_PROXIES: comma list of IPs / CIDRs; '*' is refused (that is the bug being fixed)."""
    out = []
    for part in (p.strip() for p in raw.split(",")):
        if not part:
            continue
        if part == "*":
            raise ValueError("SAAS_TRUSTED_PROXIES: '*' is not allowed (it lets any client forge its IP)")
        try:
            out.append(str(ipaddress.ip_network(part, strict=False)))
        except ValueError as e:
            raise ValueError(f"SAAS_TRUSTED_PROXIES: {part!r} is not an IP address or CIDR") from e
    return tuple(out)


@dataclass(frozen=True)
class ClientIp:
    trusted: tuple[str, ...] = ()
    header: str = ""
    hops: int = 0

    def __post_init__(self) -> None:
        object.__setattr__(self, "_nets", tuple(ipaddress.ip_network(n) for n in self.trusted))
        if not 0 <= self.hops <= 10:
            raise ValueError("SAAS_TRUSTED_PROXY_HOPS must be 0..10")

    def peer_trusted(self, peer: str | None) -> bool:
        p = _ip(peer or "")
        if p is None:
            return False
        a = ipaddress.ip_address(p)
        return any(a in n for n in self._nets)  # type: ignore[attr-defined]

    def of(self, request: Request) -> str:
        peer = request.client.host if request.client else ""
        fallback = peer or "0.0.0.0"
        if not self.peer_trusted(peer):
            return fallback
        if self.header:
            v = _ip(request.headers.get(self.header, ""))
            if v:
                return v
        if self.hops:
            chain = [e for e in ",".join(request.headers.getlist("x-forwarded-for")).split(",") if e.strip()]
            if len(chain) >= self.hops:
                v = _ip(chain[-self.hops])
                if v:
                    return v
        return fallback


def of(request: Request, s) -> str:
    """The caller's IP under the settings' trust rules (SaasSettings.client_ip)."""
    return s.client_ip.of(request)
