// WS6: text helpers shared by the classifier and the extractors (no I/O).

/** One line per printed line: unicode minus and dashes to "-", non-breaking spaces to spaces, runs of spaces to one. */
export function normLines(text: string): string[] {
  return text
    .replace(/\r/g, "")
    .replace(/[\u2212\u2012\u2013\u2014\u2015]/g, "-")
    .replace(/[\u00a0\u2007\u202f\t]/g, " ")
    .split("\n")
    .map((l) => l.replace(/ {2,}/g, "  ").trim());
}

/** A line with single spaces (column gaps collapsed), for matching. */
export const flat = (l: string) => l.replace(/\s+/g, " ").trim();

/** Numbers in a string, in order ("02.24" is 2.24, "-1.8" is -1.8). */
export function numbers(s: string): number[] {
  const out: number[] = [];
  for (const m of s.matchAll(/(?<![\w.])[-+]?\d+(?:\.\d+)?(?![\w.])/g)) out.push(parseFloat(m[0]));
  return out;
}

/** One printed number cell of a table row, as printed ("2.0" stays "2.0"; "<0.70", "> 60", "<=5", "≥ 90" and
 * "less than 1.0" keep their operator). op is "<", "<=", ">", ">=" or null; a cell with an operator is a bound, not a
 * measured number, so it is shown as printed and never used as the number (WS6, owner 2027-01-01). */
export interface Cell {
  text: string;
  num: number;
  op: "<" | "<=" | ">" | ">=" | null;
}
const CELL_RE = /(?<![\w.])(?:(<=|>=|≤|≥|<|>|less than|more than|greater than)\s?)?([-+]?\d+(?:\.\d+)?)(?![\w.])/gi;
export function cells(s: string): Cell[] {
  const out: Cell[] = [];
  for (const m of s.matchAll(CELL_RE)) {
    const w = (m[1] ?? "").toLowerCase();
    const op = !w ? null : w === "≤" ? "<=" : w === "≥" ? ">=" : w === "less than" ? "<" : w === "more than" || w === "greater than" ? ">" : (w as Cell["op"]);
    // the decimals stay as printed ("2.0"); zero padding of the whole part ("02.24", "059") is a printer's column fill
    const n = m[2].replace(/^([-+]?)0+(?=\d)/, "$1");
    out.push({ text: m[1] ? `${/^[<>≤≥]/.test(m[1]) ? m[1] : `${m[1]} `}${n}` : n, num: parseFloat(m[2]), op });
  }
  return out;
}

export function rx(src: string, flags = "i"): RegExp {
  return new RegExp(src, flags);
}

export function round(n: number, d = 3): number {
  const f = 10 ** d;
  return Math.round(n * f) / f;
}

/** The base confidence of a value read from this source (0 to 1). */
export function baseConfidence(source: string | undefined, ocr: number | null | undefined): number {
  if (source === "pdf-text" || source === "server") return 0.95;
  const c = typeof ocr === "number" ? Math.max(0, Math.min(100, ocr)) / 100 : 0.7;
  return round(Math.min(0.9, c * 0.95), 2);
}

export function isUnsure(line: string, unsure: Set<string>): boolean {
  if (!unsure.size) return false;
  return unsure.has(flat(line));
}
