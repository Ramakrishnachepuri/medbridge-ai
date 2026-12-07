// Sentence splitting, the same rules as backend/medbridge/agent/writer.py.
const SENT = /(?<=[.!?])\s+(?=[A-Z0-9"(])/;
const ABBR = /\b(?:[A-Z]\.){2,}|\b(?:Dr|Mr|Mrs|Ms|e\.g|i\.e|vs|approx)\./g;

export function splitSentences(text: string): string[] {
  const protectedText = text.replace(ABBR, (m) => m.replaceAll(".", "\u2024"));
  const out: string[] = [];
  for (const para of protectedText.split("\n")) {
    const p = para.trim();
    if (!p) continue;
    for (const s of p.split(SENT)) if (s.trim()) out.push(s.trim().replaceAll("\u2024", "."));
  }
  return out;
}
