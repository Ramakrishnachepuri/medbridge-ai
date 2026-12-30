"""F0 contract suites: one function per interface, run against EVERY adapter of that interface (fakes, free
defaults, the database-backed store in test_f0_db.py). Paid adapters are disabled stubs in F0: their contract is
that every call refuses with NotActivated and never touches a network (a socket guard proves it).

Recorded mode: ``Cassette`` replays stored request and response pairs through an httpx transport, so a provider
adapter's HTTP exchange is checked with no network, no key and no account (Resend and Turnstile here; a paid adapter
adds its cassettes at activation).
"""

from __future__ import annotations

import hashlib
import io
import uuid
from dataclasses import dataclass, field

import httpx
import pytest

from medbridge.saas.providers.base import NotActivated

OWNER_A = "20000000-0000-0000-0000-0000000000a1"
OWNER_B = "20000000-0000-0000-0000-0000000000b2"


def png(w: int = 4, h: int = 4, exif: bool = False) -> bytes:
    from PIL import Image

    im = Image.new("RGB", (w, h), (200, 30, 30))
    out = io.BytesIO()
    if exif:
        ex = Image.Exif()
        ex[0x010F] = "SyntheticCam"
        im.save(out, format="PNG", exif=ex)
    else:
        im.save(out, format="PNG")
    return out.getvalue()


def jpeg(w: int = 8, h: int = 8, exif: bool = False) -> bytes:
    from PIL import Image

    im = Image.new("RGB", (w, h), (10, 120, 200))
    out = io.BytesIO()
    if exif:
        ex = Image.Exif()
        ex[0x010F] = "SyntheticCam"
        ex[0x8825] = {2: (17.0, 23.0, 0.0)}  # GPS-like tag
        im.save(out, format="JPEG", exif=ex)
    else:
        im.save(out, format="JPEG")
    return out.getvalue()


def pdf(text: str = "Synthetic report", pages: int = 1, extra_obj: bytes = b"") -> bytes:
    """A small valid PDF with a text layer (reportlab is not needed)."""
    objs = [b"<< /Type /Catalog /Pages 2 0 R >>"]
    kids = " ".join(f"{3 + 2 * i} 0 R" for i in range(pages))
    objs.append(f"<< /Type /Pages /Kids [{kids}] /Count {pages} >>".encode())
    font_id = 3 + 2 * pages
    for i in range(pages):
        content = f"BT /F1 12 Tf 72 720 Td ({text} page {i + 1}) Tj ET".encode()
        objs.append(f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 {font_id} 0 R >> >> /Contents {4 + 2 * i} 0 R >>".encode())
        objs.append(b"<< /Length " + str(len(content)).encode() + b" >>\nstream\n" + content + b"\nendstream")
    objs.append(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
    if extra_obj:
        objs.append(extra_obj)
    out = io.BytesIO()
    out.write(b"%PDF-1.4\n")
    offsets = []
    for n, o in enumerate(objs, start=1):
        offsets.append(out.tell())
        out.write(f"{n} 0 obj\n".encode() + o + b"\nendobj\n")
    xref = out.tell()
    out.write(f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n".encode())
    for off in offsets:
        out.write(f"{off:010d} 00000 n \n".encode())
    out.write(f"trailer\n<< /Size {len(objs) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode())
    return out.getvalue()


@dataclass
class Cassette:
    """Recorded mode: replays (method, url, request check) -> response pairs; anything unrecorded is an error."""

    pairs: list[dict]
    seen: list[httpx.Request] = field(default_factory=list)

    def handle(self, request: httpx.Request) -> httpx.Response:
        self.seen.append(request)
        for p in self.pairs:
            if p["method"] == request.method and str(request.url) == p["url"]:
                if "match" in p:
                    p["match"](request)
                if p.get("raise"):
                    raise p["raise"]
                return httpx.Response(p["status"], json=p.get("json"), text=p.get("text"))
        raise AssertionError(f"unrecorded request {request.method} {request.url}")

    def transport(self) -> httpx.MockTransport:
        return httpx.MockTransport(self.handle)


def no_network(monkeypatch):
    """A stub must never open a socket: any attempt fails the test."""
    import socket

    def refuse(*a, **k):
        raise AssertionError("network used by a disabled stub")

    monkeypatch.setattr(socket.socket, "connect", refuse)
    monkeypatch.setattr(socket, "create_connection", refuse)


def assert_stub(obj, calls):
    for fn in calls:
        with pytest.raises(NotActivated):
            fn(obj)


# ---------------- BlobStore contract ----------------
def blob_contract(store):
    """put, get, head, delete, list; SHA-256 checked; wrong owner refused; caps; ciphertext only (where readable)."""
    from medbridge.saas.providers.blob_store import MB, BlobRefused

    data = pdf("blob contract")
    ref = store.put(OWNER_A, data, "application/pdf")
    assert ref.size == len(data) and ref.sha256 == hashlib.sha256(data).hexdigest() and ref.content_type == "application/pdf"
    assert store.get(ref.ref, OWNER_A) == data
    assert store.head(ref.ref, OWNER_A).sha256 == ref.sha256
    with pytest.raises(BlobRefused, match="wrong_owner"):
        store.get(ref.ref, OWNER_B)
    with pytest.raises(BlobRefused, match="wrong_owner"):
        store.delete(ref.ref, OWNER_B)
    assert [r.ref for r in store.list(OWNER_A)] == [ref.ref] and store.list(OWNER_B) == []
    assert store.usage(OWNER_A) == len(data)
    for bad, code in ((b"", "empty"), (b"x" * 10, "bad_type")):
        with pytest.raises(BlobRefused, match=code):
            store.put(OWNER_A, bad, "application/pdf" if bad == b"" else "text/html")
    with pytest.raises(BlobRefused, match="file_too_large"):
        store.put(OWNER_A, b"%PDF-" + b"0" * (store.caps.max_file), "application/pdf")
    with pytest.raises(BlobRefused, match="not_found"):
        store.get(f"{store.prefix}:{uuid.uuid4()}", OWNER_A)
    with pytest.raises(BlobRefused):
        store.get("not-a-ref", OWNER_A)
    assert store.delete(ref.ref, OWNER_A) is True
    with pytest.raises(BlobRefused, match="not_found"):
        store.get(ref.ref, OWNER_A)
    assert store.usage(OWNER_A) == 0 and MB == 1024 * 1024


def blob_caps_contract(store_factory):
    """Person cap, platform cap and the alert level (small caps so the test stays fast)."""
    from medbridge.saas.providers.blob_store import Caps

    s = store_factory(Caps(max_file=100, max_person=250, platform_cap=350, alert_at=300))
    body = b"%PDF-" + b"1" * 95
    a1 = s.put(OWNER_A, body, "application/pdf")
    a2 = s.put(OWNER_A, body, "application/pdf")
    assert not a1.alert and not a2.alert
    from medbridge.saas.providers.blob_store import BlobRefused

    with pytest.raises(BlobRefused, match="person_cap"):
        s.put(OWNER_A, body, "application/pdf")
    b1 = s.put(OWNER_B, body, "application/pdf")
    assert b1.alert is True  # 300 of 350 used: at the alert level
    with pytest.raises(BlobRefused, match="platform_cap"):
        s.put(OWNER_B, body, "application/pdf")
    assert s.usage() == 300
