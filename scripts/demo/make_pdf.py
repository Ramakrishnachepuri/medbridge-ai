"""Assemble the local end-to-end demo PDF (M12 follow-up): one page per step, its title and its screenshot,
then a short verification report (scripts/demo/verification.txt or --report). Plain ASCII titles, no em or en
dashes. Needs reportlab (backend venv).

    python scripts/demo/make_pdf.py --shots /path/to/demo --out /path/to/demo/M12-END-TO-END-DEMO.pdf [--report file]
"""

from __future__ import annotations

import argparse
import re
import textwrap
from pathlib import Path

from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen import canvas

WORDS = {"qr": "QR", "signin": "sign-in", "mfa": "MFA", "pdf": "PDF", "admin": "admin"}
BURGUNDY = (0x80 / 255, 0, 0x20 / 255)


def title_of(stem: str) -> str:
    m = re.match(r"^(\d+[a-z]?)-(.*)$", stem)
    num, rest = (m.group(1), m.group(2)) if m else ("", stem)
    words = [WORDS.get(w, w) for w in rest.split("-")]
    text = " ".join(words)
    text = text[:1].upper() + text[1:]
    return f"Step {num.lstrip('0') or '0'}: {text}" if num else text


def parts_of(p: Path, box_w: float, box_h: float) -> list:
    """A normal screenshot is one part. A tall full-page shot is cut top to bottom: a desktop page into slices
    of the page's shape (one a page), a phone page into screen-high slices shown three side by side."""
    from PIL import Image

    im = Image.open(p)
    iw, ih = im.size
    if ih <= iw * box_h / box_w * 1.15:
        return [im]
    phone = iw < 1000
    sh = int(iw * 844 / 390) if phone else int(iw * box_h / box_w)
    slices = []
    for y in range(0, ih, sh):
        piece = im.crop((0, y, iw, min(ih, y + sh)))
        if piece.size[1] < sh:  # the last, shorter slice keeps the scale of the others, top-aligned on white
            full = Image.new(piece.mode, (iw, sh), "white")
            full.paste(piece, (0, 0))
            piece = full
        slices.append(piece)
    if not phone:
        return slices
    return [slices[i : i + 3] for i in range(0, len(slices), 3)]


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--shots", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--report", default="")
    ap.add_argument("--heading", default="MedBridge M13: end-to-end demo on the local stack (synthetic data only)")
    a = ap.parse_args()
    shots = sorted(Path(a.shots).glob("*.png"), key=lambda p: (int(re.match(r"^(\d+)", p.stem).group(1)) if re.match(r"^\d+", p.stem) else 999, p.stem))
    W, H = landscape(A4)
    c = canvas.Canvas(a.out, pagesize=(W, H))
    c.setTitle("MedBridge end-to-end demo")
    # cover
    c.setFillColorRGB(*BURGUNDY)
    c.rect(0, H - 70, W, 70, fill=1, stroke=0)
    c.setFillColorRGB(1, 1, 1)
    c.setFont("Helvetica-Bold", 20)
    c.drawString(36, H - 45, "MedBridge")
    c.setFillColorRGB(0.12, 0.12, 0.13)
    c.setFont("Helvetica-Bold", 16)
    c.drawString(36, H - 110, a.heading)
    c.setFont("Helvetica", 11)
    y = H - 140
    for line in [f"{len(shots)} screenshots, each a real Playwright capture with an assertion on what it shows.", "Desktop 1440x900; phone 390x844 for the landing and sign-in pages. Full-page landing shots are cut into parts, top to bottom.", "Contents:"]:
        c.drawString(36, y, line)
        y -= 16
    for p in shots:
        if y < 40:
            c.showPage()
            y = H - 40
            c.setFont("Helvetica", 11)
        c.drawString(52, y, title_of(p.stem))
        y -= 14
    c.showPage()
    for p in shots:
        c.setFillColorRGB(*BURGUNDY)
        c.setFont("Helvetica-Bold", 14)
        c.drawString(30, H - 32, title_of(p.stem))
        c.setFillColorRGB(0.37, 0.38, 0.4)
        c.setFont("Helvetica", 9)
        c.drawString(30, H - 46, p.name)
        box_w, box_h = W - 60, H - 80
        for k, part in enumerate(parts_of(p, box_w, box_h)):
            if k:
                c.setFillColorRGB(*BURGUNDY)
                c.setFont("Helvetica-Bold", 14)
                c.drawString(30, H - 32, f"{title_of(p.stem)} (continued)")
            cols = part if isinstance(part, list) else [part]
            gap = 12
            n = 3 if isinstance(part, list) else 1  # phone slices: always three columns, so every slice has one scale
            cw = (box_w - gap * (n - 1)) / n
            for j, im in enumerate(cols):
                img = ImageReader(im)
                iw, ih = img.getSize()
                s = min(cw / iw, box_h / ih)
                dw, dh = iw * s, ih * s
                x = 30 + j * (cw + gap) + (cw - dw) / 2
                c.drawImage(img, x, 20 + (box_h - dh) / 2, dw, dh)
                c.setStrokeColorRGB(0.89, 0.87, 0.88)
                c.rect(x, 20 + (box_h - dh) / 2, dw, dh, fill=0)
            c.showPage()
    if a.report and Path(a.report).exists():
        lines = Path(a.report).read_text(encoding="utf-8").splitlines()
        y = H - 40
        for i, line in enumerate(lines):
            if y < 30:
                c.showPage()
                y = H - 40
            if line.startswith("# "):
                c.setFillColorRGB(*BURGUNDY)
                c.setFont("Helvetica-Bold", 15)
                c.drawString(30, y, line[2:])
                y -= 22
                continue
            if line.startswith("## "):
                c.setFillColorRGB(0.12, 0.12, 0.13)
                c.setFont("Helvetica-Bold", 12)
                y -= 4
                c.drawString(30, y, line[3:])
                y -= 17
                continue
            c.setFillColorRGB(0.12, 0.12, 0.13)
            c.setFont("Helvetica", 9.5)
            indent = len(line) - len(line.lstrip())
            for k, part in enumerate(textwrap.wrap(line, 150, subsequent_indent=" " * (indent + 2)) or [""]):
                if y < 30:
                    c.showPage()
                    y = H - 40
                    c.setFont("Helvetica", 9.5)
                c.drawString(30, y, part)
                y -= 13
        c.showPage()
    c.save()
    for t in [title_of(p.stem) for p in shots] + (Path(a.report).read_text(encoding="utf-8").splitlines() if a.report and Path(a.report).exists() else []):
        assert "\u2013" not in t and "\u2014" not in t, t
    print(f"wrote {a.out}: {len(shots)} steps")


if __name__ == "__main__":
    main()
