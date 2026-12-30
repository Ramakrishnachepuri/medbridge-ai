"""Render a deploy document (markdown subset: headings, paragraphs, bullets, checkboxes, numbered items, tables,
`code`, fenced code blocks) to PDF with Noto Sans. Based on gaps/render_report.py plus the Noto set-up and column
widths of infra-plan/render.py. Usage: python render.py <in.md> <out.pdf> "<title>"."""
import os
import re
import sys
from pathlib import Path
from xml.sax.saxutils import escape

from reportlab.lib.colors import HexColor
from reportlab.lib.fonts import addMapping
from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.pdfmetrics import stringWidth
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import (
    Paragraph,
    Preformatted,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)

FD = os.environ.get("NOTO_DIR", "/usr/share/fonts/truetype/noto").rstrip("/") + "/"
for n, f in (("Noto", "Regular"), ("Noto-B", "Bold"), ("Noto-I", "Italic"), ("Noto-BI", "BoldItalic")):
    pdfmetrics.registerFont(TTFont(n, FD + f"NotoSans-{f}.ttf"))
pdfmetrics.registerFont(TTFont("NotoMono", FD + "NotoSansMono-Regular.ttf"))
pdfmetrics.registerFont(TTFont("NotoSym2", FD + "NotoSansSymbols2-Regular.ttf"))  # U+2610 ballot box (not in Noto Sans)
addMapping("Noto", 0, 0, "Noto"); addMapping("Noto", 1, 0, "Noto-B"); addMapping("Noto", 0, 1, "Noto-I"); addMapping("Noto", 1, 1, "Noto-BI")

SRC, OUT, TITLE = Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3]
BURG = HexColor("#800020")
PAGE = landscape(A4)
W = PAGE[0] - 30 * mm
H1 = ParagraphStyle("h1", fontName="Noto-B", fontSize=16, leading=20, textColor=BURG, spaceAfter=6)
H2 = ParagraphStyle("h2", fontName="Noto-B", fontSize=12.5, leading=16, textColor=BURG, spaceBefore=8, spaceAfter=4, keepWithNext=1)
H3 = ParagraphStyle("h3", fontName="Noto-B", fontSize=10.5, leading=13, textColor=BURG, spaceBefore=6, spaceAfter=3, keepWithNext=1)
B = ParagraphStyle("b", fontName="Noto", fontSize=8.8, leading=11.6, spaceAfter=3)
C = ParagraphStyle("c", fontName="Noto", fontSize=7, leading=8.6, splitLongWords=0)
CH = ParagraphStyle("ch", parent=C, fontName="Noto-B")
LI = ParagraphStyle("li", parent=B, leftIndent=12, bulletIndent=3, spaceAfter=1.5)
PRE = ParagraphStyle("pre", fontName="NotoMono", fontSize=6.8, leading=8.4, backColor=HexColor("#f5f5f5"), borderPadding=3, spaceBefore=3, spaceAfter=5)


def soft(code: str) -> str:
    """Long code tokens get a break opportunity (a space) after / and , so narrow cells wrap at a separator."""
    out = []
    for tok in code.split(" "):
        out.append(tok if len(tok) <= 28 else re.sub(r"(/|,)(?=.)", r"\1 ", tok))
    return " ".join(out)


def inline(t):
    t = escape(t)
    t = re.sub(r"`([^`]+)`", lambda m: '<font face="NotoMono">' + soft(m.group(1)) + "</font>", t)
    t = re.sub(r"\*\*([^*]+)\*\*", r"<b>\1</b>", t)
    return t


def table(rows):
    cells = [[c.strip() for c in r.strip().strip("|").split("|")] for r in rows if not re.match(r"^\|\s*:?-", r)]
    n = max(len(r) for r in cells)
    cells = [r + [""] * (n - len(r)) for r in cells]
    def words(s):
        return re.sub(r"[`*]", "", s).replace("/", "/ ").replace(",", ", ").split() or [""]
    minw = [min(max(stringWidth(w, "Noto-B", 7) for r in cells for w in words(r[i])) + 8, W / n * 1.6) for i in range(n)]
    vol = [sum(min(len(r[i]), 220) for r in cells) / len(cells) + 6 for i in range(n)]
    tot = sum(vol)
    widths = [max(minw[i], W * vol[i] / tot) for i in range(n)]
    s = sum(widths)
    if s > W:
        extra = s - W
        slack = [widths[i] - minw[i] for i in range(n)]
        ts = sum(slack) or 1
        widths = [widths[i] - extra * slack[i] / ts for i in range(n)]
    else:
        widths = [w * W / s for w in widths]
    data = [[Paragraph(inline(c), CH if ri == 0 else C) for c in r] for ri, r in enumerate(cells)]
    t = Table(data, colWidths=widths, repeatRows=1)
    t.setStyle(TableStyle([("GRID", (0, 0), (-1, -1), 0.3, HexColor("#999999")), ("BACKGROUND", (0, 0), (-1, 0), HexColor("#f3e6ea")),
                           ("VALIGN", (0, 0), (-1, -1), "TOP"), ("LEFTPADDING", (0, 0), (-1, -1), 3), ("RIGHTPADDING", (0, 0), (-1, -1), 3)]))
    return t


def wrap_pre(lines, width=165):
    out = []
    for ln in lines:
        while len(ln) > width:
            cut = ln.rfind(" ", 0, width)
            cut = cut if cut > 40 else width
            out.append(ln[:cut]); ln = "    " + ln[cut:].lstrip()
        out.append(ln)
    return "\n".join(out)


def flow():
    out, buf, pre, in_pre = [], [], [], False
    for ln in SRC.read_text().splitlines() + [""]:
        if ln.startswith("```"):
            if in_pre:
                out.append(Preformatted(wrap_pre(pre), PRE)); pre = []
            in_pre = not in_pre
            continue
        if in_pre:
            pre.append(ln); continue
        if ln.startswith("|"):
            buf.append(ln); continue
        if buf:
            out.append(table(buf)); out.append(Spacer(1, 4)); buf = []
        if not ln.strip():
            continue
        if ln.startswith("# "):
            out.append(Paragraph(inline(ln[2:]), H1))
        elif ln.startswith("## "):
            out.append(Paragraph(inline(ln[3:]), H2))
        elif ln.startswith("### "):
            out.append(Paragraph(inline(ln[4:]), H3))
        elif re.match(r"^\s*- ", ln):
            ind = len(ln) - len(ln.lstrip())
            box = ln.lstrip().startswith("- [ ]")
            st = ParagraphStyle("li2", parent=LI, leftIndent=14 + ind * 4, bulletIndent=3 + ind * 4,
                                bulletFontName="NotoSym2" if box else LI.fontName, bulletFontSize=11 if box else LI.fontSize)
            txt = re.sub(r"^\s*- (\[ \] )?", "", ln)
            out.append(Paragraph(inline(txt), st, bulletText="\u2610" if box else "\u2022"))
        elif re.match(r"^\d+\. ", ln):
            m = re.match(r"^(\d+)\. (.*)", ln)
            out.append(Paragraph(inline(m.group(2)), LI, bulletText=m.group(1) + "."))
        else:
            out.append(Paragraph(inline(ln), B))
    return out


def footer(c, d):
    c.saveState(); c.setFont("Noto", 7); c.setFillColor(HexColor("#666666"))
    c.drawString(15 * mm, 8 * mm, f"MedBridge deployment package: {TITLE}. Documentation and local rehearsal only; nothing in production was changed.")
    c.drawRightString(PAGE[0] - 15 * mm, 8 * mm, f"Page {d.page}"); c.restoreState()


doc = SimpleDocTemplate(str(OUT), pagesize=PAGE, leftMargin=15 * mm, rightMargin=15 * mm, topMargin=12 * mm, bottomMargin=14 * mm,
                        title=f"MedBridge {TITLE}", author="RSPRS AI")
doc.build(flow(), onFirstPage=footer, onLaterPages=footer)
print("pdf ok", OUT)
