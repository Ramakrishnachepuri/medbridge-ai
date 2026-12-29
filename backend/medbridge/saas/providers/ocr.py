"""Service 2, OCR and handwriting: the ``OcrEngine`` interface.

``read(pages, langs, want)`` takes the pages of one document (PDF bytes or images) and returns per page the text,
lines with a confidence, and tables when the engine reads layout. Words an engine is unsure of are listed in
``uncertain`` so the screen asks the person to confirm them (never a guessed medicine name or dose).

Adapters (SAAS_OCR_ADAPTER, default ``tesseract_device``):
* ``tesseract_device`` working on the device: tesseract.js and pdf.js on the phone (today's path); the server
  answers with a directive. Printed text works; handwriting does not work well (Tesseract's own FAQ).
* ``pdf_text``         working on the server: the PDF's own text layer (pdfplumber, already a dependency); a page
  with no text layer is reported as ``needs_ocr`` so the caller falls back to the phone.
* ``mock``             mock: fixed synthetic text (tests)
* ``azure_di`` (Azure Document Intelligence, Central India), ``google_docai``, ``sarvam_parse``: needs paid
  activation (code), disabled stubs
"""

from __future__ import annotations

import io
from dataclasses import dataclass, field

from .base import NotActivated, ProviderError, RunsOnDevice

LANGS = ("en", "te", "hi")
TESS = {"en": "eng", "te": "tel", "hi": "hin"}


@dataclass(frozen=True)
class OcrLine:
    text: str
    confidence: float  # 0..1


@dataclass(frozen=True)
class OcrPage:
    text: str
    lines: tuple[OcrLine, ...] = ()
    tables: tuple = ()
    needs_ocr: bool = False


@dataclass(frozen=True)
class OcrResult:
    engine: str
    pages: tuple[OcrPage, ...]
    uncertain: tuple[str, ...] = field(default_factory=tuple)


def _langs(langs) -> list[str]:
    langs = list(langs or ["en"])
    if not langs or any(x not in LANGS for x in langs):
        raise ProviderError("unsupported_language")
    return langs


class TesseractDevice:
    name = "tesseract_device"

    def read(self, pages: list[bytes], langs=("en",), want: str = "text") -> OcrResult:
        raise RunsOnDevice("tesseract_device", {"engine": "tesseract.js", "langs": [TESS[x] for x in _langs(langs)], "pdf_text_first": True})


class PdfText:
    name = "pdf_text"
    MAX_PAGES = 50

    def read(self, pages: list[bytes], langs=("en",), want: str = "text") -> OcrResult:
        import pdfplumber

        _langs(langs)
        out: list[OcrPage] = []
        for doc in pages:
            if doc[:5] != b"%PDF-":
                out.append(OcrPage("", needs_ocr=True))
                continue
            try:
                with pdfplumber.open(io.BytesIO(doc)) as pdf:
                    if len(pdf.pages) > self.MAX_PAGES:
                        raise ProviderError("too_many_pages")
                    for p in pdf.pages:
                        t = (p.extract_text() or "").strip()
                        lines = tuple(OcrLine(x, 1.0) for x in t.splitlines() if x.strip())
                        tables = tuple(tuple(tuple(c or "" for c in row) for row in tb) for tb in (p.extract_tables() if want == "layout" else []))
                        out.append(OcrPage(t, lines, tables, needs_ocr=not t))
            except ProviderError:
                raise
            except Exception as e:  # noqa: BLE001 - a malformed PDF is a provider failure, not a crash
                raise ProviderError("unreadable_pdf", e.__class__.__name__) from None
        return OcrResult(self.name, tuple(out))


class MockOcr:
    name = "mock"
    TEXT = "SYNTHETIC LAB REPORT\nHaemoglobin 13.2 g/dL 13.0-17.0\nPlatelets 2.1 lakh/cumm 1.5-4.5"

    def read(self, pages: list[bytes], langs=("en",), want: str = "text") -> OcrResult:
        _langs(langs)
        if not pages:
            raise ProviderError("no_pages")
        lines = tuple(OcrLine(x, 0.9) for x in self.TEXT.splitlines())
        return OcrResult(self.name, tuple(OcrPage(self.TEXT, lines) for _ in pages), uncertain=("lakh/cumm",))


class StubOcr:
    def __init__(self, name: str):
        self.name = name

    def read(self, pages: list[bytes], langs=("en",), want: str = "text") -> OcrResult:
        raise NotActivated(self.name)


def make(name: str, env: str):
    if name == "tesseract_device":
        return TesseractDevice()
    if name == "pdf_text":
        return PdfText()
    if name == "mock":
        return MockOcr()
    return StubOcr(name)
