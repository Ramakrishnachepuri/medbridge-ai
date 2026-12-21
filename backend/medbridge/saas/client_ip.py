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

Static-site rewrite (production finding 2026-12-21, docs/security/client-ip.md): the web service's /api/*
rewrite is a Render proxy that re-enters the API's Cloudflare edge from Render's shared outbound addresses,
so Cloudflare sets True-Client-IP to that Render egress address and every browser user (browsers only use the
rewrite) shared one per-IP bucket. With ``SAAS_REWRITE_PROXIES`` (Render's outbound CIDRs) set:

* only when the trusted header value is inside SAAS_REWRITE_PROXIES (a caller that Cloudflare saw coming from
  Render) is X-Forwarded-For read, from the RIGHT, skipping entries in SAAS_TRUSTED_PROXIES,
  SAAS_REWRITE_PROXIES and Cloudflare's published ranges (CLOUDFLARE_RANGES), at most MAX_WALK entries. The
  first other entry is the visitor if it is a valid global IP address; anything else (junk, a private or
  reserved address, a too-short chain) gives the Render egress address itself (one shared bucket). The walk
  never steps past an entry it does not skip, so it never reaches the client-written part of the chain;
* the result is a ``ViaRewrite`` string, and every per-IP limiter also counts it in one aggregate bucket per
  limit kind (``<kind>:rewrite``, auth.REWRITE_LIMITS). Any Render-hosted caller can write the left part of
  X-Forwarded-For (it shares those egress addresses), so the aggregate bounds what such a caller can do in
  total, whatever it forges. A caller outside Render is unaffected: Cloudflare overwrites True-Client-IP with
  its real address, which is not in SAAS_REWRITE_PROXIES, so X-Forwarded-For is never read for it.

Rate-limit values (medbridge.saas.auth.LIMITS, M10_LIMITS) are not touched here.
"""

from __future__ import annotations

import hashlib
import ipaddress
from dataclasses import dataclass
from typing import TYPE_CHECKING

if TYPE_CHECKING:  # settings.py imports this module; the Blueprint guard job runs without the web stack
    from starlette.requests import Request


def _ip(value: str) -> str | None:
    """One address from a header value: v4, v4:port, v6, [v6] or [v6]:port. An IPv4-mapped IPv6 address
    (::ffff:1.2.3.4) is the IPv4 address (one bucket, and the range checks see it). A zone id (fe80::1%eth0),
    a non-numeric port or anything else is junk (None)."""
    v = value.strip()
    if v.startswith("["):  # [v6] or [v6]:port
        end = v.find("]")
        rest = v[end + 1 :] if end > 0 else "x"
        if rest and not (rest.startswith(":") and rest[1:].isdigit() and len(rest) <= 6):
            return None
        v = v[1:end]
    elif v.count(":") == 1:  # v4:port
        v, port = v.split(":", 1)
        if not (port.isdigit() and len(port) <= 5):
            return None
    if "%" in v or not v:
        return None
    try:
        a = ipaddress.ip_address(v)
    except ValueError:
        return None
    if a.version == 6 and a.ipv4_mapped is not None:
        a = a.ipv4_mapped
    return str(a)


# Cloudflare's published edge ranges (https://www.cloudflare.com/ips-v4 and https://www.cloudflare.com/ips-v6,
# also https://api.cloudflare.com/client/v4/ips; fetched 2026-12-21). Render's edge is Cloudflare
# (https://render.com/articles/how-render-handles-ddos-attacks), so these entries in X-Forwarded-For are
# infrastructure hops, never the visitor. Pinned by tests_saas/test_m9_client_ip.py.
CLOUDFLARE_RANGES = (
    "173.245.48.0/20",
    "103.21.244.0/22",
    "103.22.200.0/22",
    "103.31.4.0/22",
    "141.101.64.0/18",
    "108.162.192.0/18",
    "190.93.240.0/20",
    "188.114.96.0/20",
    "197.234.240.0/22",
    "198.41.128.0/17",
    "162.158.0.0/15",
    "104.16.0.0/13",
    "104.24.0.0/14",
    "172.64.0.0/13",
    "131.0.72.0/22",
    "2400:cb00::/32",
    "2606:4700::/32",
    "2803:f800::/32",
    "2405:b500::/32",
    "2405:8100::/32",
    "2a06:98c0::/29",
    "2c0f:f248::/32",
)
MAX_WALK = 8  # X-Forwarded-For entries read from the right through the rewrite, at most
REWRITE_BUCKET = "rewrite"  # the aggregate bucket suffix: <kind>:rewrite
REWRITE_FACTOR = 10  # aggregate max = 10 x the per-IP max, same window (auth.REWRITE_LIMITS, rxnotify.REWRITE_LIMITS)


class ViaRewrite(str):
    """A client IP that came through a Render-hosted caller (True-Client-IP inside SAAS_REWRITE_PROXIES):
    the visitor taken from X-Forwarded-For, or the Render egress address when none could be taken. Every
    per-IP limiter also counts it in the kind's aggregate bucket (limit_buckets)."""

    via_rewrite = True


def limit_buckets(kind: str, key: str, mx: int, aggregate: dict[str, tuple[int, int]]) -> list[tuple[str, int]]:
    """The (bucket, max events) pairs one limited attempt counts in: the key's own hashed bucket, plus
    ``<kind>:rewrite`` with aggregate[kind]'s max when the key came through a Render-hosted caller. A kind
    without an aggregate entry refuses such a key outright (fail closed, never an unbounded spoofer)."""
    out = [(f"{kind}:{hashlib.sha256(key.encode()).hexdigest()[:24]}", mx)]
    if getattr(key, "via_rewrite", False):
        agg = aggregate.get(kind)
        out.append((f"{kind}:{REWRITE_BUCKET}", agg[0] if agg else 0))
    return out


def _parse_nets(raw: str, name: str) -> tuple[str, ...]:
    out = []
    for part in (p.strip() for p in raw.split(",")):
        if not part:
            continue
        if part == "*":
            raise ValueError(f"{name}: '*' is not allowed (it lets any client forge its IP)")
        try:
            if "%" in part:  # a zone id (fe80::1%eth0) names an interface, not an address range
                raise ValueError(part)
            net = ipaddress.ip_network(part, strict=False)
        except ValueError as e:
            raise ValueError(f"{name}: {part!r} is not an IP address or CIDR") from e
        if net.prefixlen == 0:
            raise ValueError(f"{name}: {part!r} is the whole internet (it lets any client forge its IP)")
        out.append(str(net))
    return tuple(out)


def parse_trusted(raw: str) -> tuple[str, ...]:
    """SAAS_TRUSTED_PROXIES: comma list of IPs / CIDRs; '*' is refused (that is the bug being fixed)."""
    return _parse_nets(raw, "SAAS_TRUSTED_PROXIES")


def parse_rewrite(raw: str) -> tuple[str, ...]:
    """SAAS_REWRITE_PROXIES: Render's outbound CIDRs (comma list); '*', /0 and non-global ranges refused."""
    out = _parse_nets(raw, "SAAS_REWRITE_PROXIES")
    for n in out:
        net = ipaddress.ip_network(n)
        if not net.is_global:
            raise ValueError(f"SAAS_REWRITE_PROXIES: {n} is not a public range (Render's outbound ranges are public)")
    return out


@dataclass(frozen=True)
class ClientIp:
    trusted: tuple[str, ...] = ()
    header: str = ""
    hops: int = 0
    rewrite: tuple[str, ...] = ()  # SAAS_REWRITE_PROXIES: Render's outbound CIDRs (static-site rewrite)

    def __post_init__(self) -> None:
        object.__setattr__(self, "_nets", tuple(ipaddress.ip_network(n) for n in self.trusted))
        object.__setattr__(self, "_rnets", tuple(ipaddress.ip_network(n) for n in self.rewrite))
        object.__setattr__(self, "_skip", self._nets + self._rnets + tuple(ipaddress.ip_network(n) for n in CLOUDFLARE_RANGES))  # type: ignore[attr-defined]
        if not 0 <= self.hops <= 10:
            raise ValueError("SAAS_TRUSTED_PROXY_HOPS must be 0..10")
        if self.rewrite and not self.header:
            raise ValueError("SAAS_REWRITE_PROXIES needs SAAS_CLIENT_IP_HEADER (the edge-set header names the Render caller)")

    @staticmethod
    def _within(ip: str, nets) -> bool:
        a = ipaddress.ip_address(ip)
        return any(a in n for n in nets)

    def peer_trusted(self, peer: str | None) -> bool:
        p = _ip(peer or "")
        if p is None:
            return False
        return self._within(p, self._nets)  # type: ignore[attr-defined]

    def _visitor(self, request: Request) -> str | None:
        """Through the rewrite: X-Forwarded-For from the right, past infrastructure hops only."""
        chain = [e for e in ",".join(request.headers.getlist("x-forwarded-for")).split(",") if e.strip()]
        for entry in reversed(chain[-MAX_WALK:]):
            v = _ip(entry)
            if v is None:
                return None  # junk: stop, never look further left (client-written)
            if self._within(v, self._skip):  # type: ignore[attr-defined]
                continue
            return v if ipaddress.ip_address(v).is_global else None
        return None

    def of(self, request: Request) -> str:
        peer = request.client.host if request.client else ""
        fallback = peer or "0.0.0.0"
        if not self.peer_trusted(peer):
            return fallback
        if self.header:
            v = _ip(request.headers.get(self.header, ""))
            if v:
                if self.rewrite and self._within(v, self._rnets):  # type: ignore[attr-defined]
                    return ViaRewrite(self._visitor(request) or v)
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
