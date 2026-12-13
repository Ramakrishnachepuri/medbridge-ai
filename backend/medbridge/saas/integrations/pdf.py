"""PDF documents (SAAS_PDF_ADAPTER).

* ``builtin`` (functional, default): a small PDF 1.4 writer in pure Python (no dependency, no
  network). A4 pages, the standard Helvetica fonts, automatic wrapping and paging, an optional
  diagonal watermark on every page. Output is deterministic for the same input (no timestamps), so a
  document hash can be recorded and checked later.
  Limit: the standard PDF fonts cover Latin text only (WinAnsi); Telugu and Hindi characters are
  replaced with "?" and the document says so. Embedding an Indic font (for example Noto Sans Telugu /
  Devanagari, SIL OFL) is future work (PROVIDERS.md).
* ``mock`` (demo/test only): a one-page PDF that only says it is a mock.
"""

from __future__ import annotations

import textwrap
from dataclasses import dataclass, field

from ..adapters import AdapterRefused

A4 = (595, 842)
MARGIN = 50
MAX_LINES = 2000


@dataclass(frozen=True)
class PdfDoc:
    title: str
    lines: list[tuple[str, str]] = field(default_factory=list)  # (style, text); style: h1 | h2 | body | small
    watermark: str = ""
    footer: str = ""


_STYLE = {"h1": ("F2", 16, 22), "h2": ("F2", 12, 18), "body": ("F1", 10, 14), "small": ("F1", 8, 11)}
_WRAP = {"h1": 55, "h2": 75, "body": 95, "small": 120}


def _latin(s: str) -> tuple[str, bool]:
    out, lost = [], False
    for ch in s:
        if ch in "\r\n\t":
            ch = " "
        try:
            ch.encode("cp1252")
            out.append(ch)
        except UnicodeEncodeError:
            out.append("?")
            lost = True
    return "".join(out), lost


def _pdf_str(s: str) -> bytes:
    b = s.encode("cp1252")
    return b"(" + b.replace(b"\\", b"\\\\").replace(b"(", b"\\(").replace(b")", b"\\)") + b")"


class BuiltinPdf:
    name = "builtin"

    def render(self, doc: PdfDoc) -> bytes:
        if not doc.title or len(doc.title) > 200 or len(doc.lines) > MAX_LINES or len(doc.watermark) > 60:
            raise AdapterRefused("invalid_document")
        lost = False
        rows: list[tuple[str, str]] = []
        for style, text in [("h1", doc.title), *doc.lines]:
            if style not in _STYLE:
                raise AdapterRefused("invalid_style")
            t, l2 = _latin(text)
            lost = lost or l2
            wrapped = textwrap.wrap(t, _WRAP[style], break_long_words=True, replace_whitespace=True) or [""]
            rows += [(style, w) for w in wrapped]
        if lost:
            rows.append(("small", "Some characters (for example Telugu or Hindi) cannot be shown in this PDF and appear as ?."))
        footer, _ = _latin(doc.footer)
        watermark, _ = _latin(doc.watermark)
        pages: list[list[tuple[str, str]]] = [[]]
        y = A4[1] - MARGIN
        for style, text in rows:
            lead = _STYLE[style][2]
            if y - lead < MARGIN + 30:
                pages.append([])
                y = A4[1] - MARGIN
            pages[-1].append((style, text))
            y -= lead
        streams = [self._page_stream(p, i + 1, len(pages), footer, watermark) for i, p in enumerate(pages)]
        return self._assemble(streams, doc.title)

    def _page_stream(self, rows, n, total, footer, watermark) -> bytes:
        out = []
        if watermark:
            out.append(b"q 0.85 g BT /F2 44 Tf 0.7071 0.7071 -0.7071 0.7071 110 220 Tm " + _pdf_str(watermark) + b" Tj ET Q")
        y = A4[1] - MARGIN
        for style, text in rows:
            font, size, lead = _STYLE[style]
            y -= lead
            out.append(f"BT /{font} {size} Tf {MARGIN} {y} Td ".encode() + _pdf_str(text) + b" Tj ET")
        foot = (footer + "   " if footer else "") + f"Page {n} of {total}"
        out.append(f"BT /F1 8 Tf {MARGIN} {MARGIN - 20} Td ".encode() + _pdf_str(foot) + b" Tj ET")
        return b"\n".join(out)

    def _assemble(self, streams: list[bytes], title: str) -> bytes:
        objs: list[bytes] = []
        npages = len(streams)
        first_page = 5
        kids = " ".join(f"{first_page + 2 * i} 0 R" for i in range(npages))
        t, _ = _latin(title)
        objs.append(b"<< /Type /Catalog /Pages 2 0 R >>")
        objs.append(f"<< /Type /Pages /Kids [{kids}] /Count {npages} >>".encode())
        objs.append(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>")
        objs.append(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>")
        for i, s in enumerate(streams):
            content = first_page + 2 * i + 1
            objs.append(f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {A4[0]} {A4[1]}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents {content} 0 R >>".encode())
            objs.append(f"<< /Length {len(s)} >>\nstream\n".encode() + s + b"\nendstream")
        info = len(objs) + 1
        objs.append(b"<< /Title " + _pdf_str(t) + b" /Producer (MedBridge SaaS builtin PDF) >>")
        out = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
        offsets = []
        for i, o in enumerate(objs, 1):
            offsets.append(len(out))
            out += f"{i} 0 obj\n".encode() + o + b"\nendobj\n"
        xref = len(out)
        out += f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n".encode()
        for off in offsets:
            out += f"{off:010d} 00000 n \n".encode()
        out += f"trailer\n<< /Size {len(objs) + 1} /Root 1 0 R /Info {info} 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()
        return bytes(out)


class MockPdf(BuiltinPdf):
    name = "mock"

    def render(self, doc: PdfDoc) -> bytes:
        if not doc.title or len(doc.title) > 200 or len(doc.lines) > MAX_LINES:
            raise AdapterRefused("invalid_document")
        return super().render(PdfDoc(title="MOCK PDF (demo/test only)", lines=[("body", "This mock adapter does not render the document.")], watermark="MOCK"))


def make(name: str, env: str):
    return BuiltinPdf() if name == "builtin" else MockPdf()
