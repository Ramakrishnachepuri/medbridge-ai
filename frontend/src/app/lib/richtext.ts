// Answer text -> blocks for display. The server writes short paragraphs (blank line between them),
// "- " bullets and at most a couple of "### " headings. Everything stays plain text: the blocks are
// rendered as React text nodes (escaped by React), never as HTML, so a "<script>" or "<b>" in an
// answer shows as those characters and can never run or change the page.

export type Block = { kind: "h"; text: string } | { kind: "p"; lines: string[] } | { kind: "ul"; items: string[] };

const HEAD = /^#{1,6}\s+(.+)$/;
const BULLET = /^(?:[-*•]|\d{1,2}[.)])\s+(.+)$/;
const plain = (s: string) => s.replace(/\*\*|__/g, "").trim();

export function toBlocks(text: string): Block[] {
  const out: Block[] = [];
  let para: string[] = [];
  let list: string[] = [];
  const flush = () => {
    if (para.length) out.push({ kind: "p", lines: para });
    if (list.length) out.push({ kind: "ul", items: list });
    para = [];
    list = [];
  };
  for (const raw of (text ?? "").replace(/\r/g, "").split("\n")) {
    const line = raw.trim();
    if (!line) {
      flush();
      continue;
    }
    const h = HEAD.exec(line);
    if (h) {
      flush();
      const t = plain(h[1]);
      if (t) out.push({ kind: "h", text: t });
      continue;
    }
    const b = BULLET.exec(line);
    if (b) {
      if (para.length) {
        out.push({ kind: "p", lines: para });
        para = [];
      }
      list.push(plain(b[1]));
      continue;
    }
    if (list.length) {
      out.push({ kind: "ul", items: list });
      list = [];
    }
    para.push(plain(line));
  }
  flush();
  return out;
}

/** The same text without formatting marks, for reading aloud and for copying. */
export function toSpeech(text: string): string {
  return toBlocks(text)
    .map((b) => (b.kind === "h" ? `${b.text}.` : b.kind === "p" ? b.lines.join(" ") : b.items.join(" ")))
    .join(" ")
    .replace(/\s*\[\d+(?:\s*[,;-]\s*\d+)*\]/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}
