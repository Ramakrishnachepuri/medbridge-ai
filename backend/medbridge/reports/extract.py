"""Read text out of an uploaded report: PDF text layer first, OCR for images and scanned PDFs.

Everything happens in memory. Nothing is written to disk.
"""

from __future__ import annotations

import io
from dataclasses import dataclass

from PIL import Image, ImageOps


class ExtractionError(ValueError):
    """The file could not be read. The message is safe to show to the user."""


@dataclass
class Extracted:
    text: str
    pages: list[str]
    method: str  # "pdf-text" | "ocr"
    ocr_confidence: float | None = None


def sniff(data: bytes) -> str:
    if data[:5] == b"%PDF-":
        return "pdf"
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "png"
    if data[:3] == b"\xff\xd8\xff":
        return "jpeg"
    if data[:4] in (b"RIFF",) and data[8:12] == b"WEBP":
        return "webp"
    return "unknown"


def _ocr_image(img: Image.Image) -> tuple[str, float]:
    import pytesseract

    img = ImageOps.exif_transpose(img).convert("L")
    if img.width < 1600:  # small photos OCR better when scaled up
        scale = 1600 / img.width
        img = img.resize((int(img.width * scale), int(img.height * scale)), Image.LANCZOS)
    config = "--psm 6"
    text = pytesseract.image_to_string(img, config=config)
    data = pytesseract.image_to_data(img, config=config, output_type=pytesseract.Output.DICT)
    confs = [float(c) for c, w in zip(data["conf"], data["text"]) if w.strip() and float(c) >= 0]
    conf = sum(confs) / len(confs) if confs else 0.0
    return text, round(conf, 1)


def extract(data: bytes, max_mb: int = 8) -> Extracted:
    if not data:
        raise ExtractionError("The file is empty.")
    if len(data) > max_mb * 1024 * 1024:
        raise ExtractionError(f"The file is larger than {max_mb} MB.")
    kind = sniff(data)
    if kind == "pdf":
        return _extract_pdf(data)
    if kind in ("png", "jpeg", "webp"):
        try:
            img = Image.open(io.BytesIO(data))
            img.load()
        except Exception as exc:  # noqa: BLE001
            raise ExtractionError("The image could not be opened. It may be damaged.") from exc
        text, conf = _ocr_image(img)
        return Extracted(text=text, pages=[text], method="ocr", ocr_confidence=conf)
    raise ExtractionError("Please upload a PDF, PNG or JPEG lab report.")


def _extract_pdf(data: bytes) -> Extracted:
    import pdfplumber

    try:
        pdf = pdfplumber.open(io.BytesIO(data))
    except Exception as exc:  # noqa: BLE001
        raise ExtractionError("The PDF could not be opened. It may be damaged or password protected.") from exc
    with pdf:
        if len(pdf.pages) > 20:
            raise ExtractionError("The PDF has more than 20 pages.")
        pages = [(p.extract_text() or "") for p in pdf.pages]
        if sum(len(p.strip()) for p in pages) >= 40:
            return Extracted(text="\n".join(pages), pages=pages, method="pdf-text")
        # Scanned PDF: no text layer, so render each page and OCR it.
        texts, confs = [], []
        for p in pdf.pages:
            img = p.to_image(resolution=300).original
            t, c = _ocr_image(img)
            texts.append(t)
            confs.append(c)
    return Extracted(text="\n".join(texts), pages=texts, method="ocr", ocr_confidence=round(sum(confs) / max(1, len(confs)), 1))
