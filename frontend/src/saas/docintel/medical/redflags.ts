// WS6 red-flag safety lines: printed words that can mean an emergency always show the urgent-care message, for every
// account and before any clinical approval (emergency guidance is never gated). A phrase does not count after a
// negation in the same sentence ("No pneumothorax"), unless a pseudo-negation such as "no change in" or "cannot be
// excluded" is there. When unsure, the message is shown.
import cfg from "../../../../../data/medical/docintel/redflags.json";
import { flat } from "./text";
import type { DocType, Lang, RedFlags, Tri } from "./types";

type Cfg = { negations: string[]; pseudo_negations: string[]; negation_window_words: number; phrases: Record<string, string[]>; message: Tri; matched_label: Tri };
const C = cfg as unknown as Cfg;
const NEG = new RegExp(`\\b(${C.negations.join("|")})\\b`, "i");
const PSEUDO = new RegExp(`(${C.pseudo_negations.join("|")})`, "i");

export function redFlagsFor(type: DocType, lines: string[]): RedFlags {
  // WS6 part 2 (WS4 handoff item 5): a document whose type could not be recognised (a damaged or missing title gives
  // "other") is checked against every type's phrases, so a printed red flag such as "compressing the spinal cord" still
  // raises the emergency line; the negation rule is the same ("No cord compression is seen." does not)
  const list = type === "other_medical" ? [...new Set(Object.values(C.phrases).flat())] : [...(C.phrases[type] ?? []), ...(C.phrases.other_medical ?? [])];
  const matched: string[] = [];
  const hitLines: string[] = [];
  if (!list.length) return { matched, lines: hitLines };
  const res = list.map((p) => new RegExp(p, "gi"));
  for (const raw of lines) {
    const l = flat(raw);
    if (!l) continue;
    for (const sentence of l.split(/(?<=[.;])\s+|\s+\|\s+/)) {
      for (const re of res) {
        re.lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = re.exec(sentence))) {
          const before = sentence.slice(0, m.index).split(/\s+/).filter(Boolean).slice(-C.negation_window_words).join(" ");
          const negated = NEG.test(before) && !PSEUDO.test(sentence.slice(Math.max(0, m.index - 60), m.index + m[0].length + 40));
          if (!negated) {
            const word = m[0].toLowerCase().replace(/\s+/g, " ").replace(/^\*+\s*/, "");
            if (!matched.includes(word)) matched.push(word);
            if (!hitLines.includes(l)) hitLines.push(l);
          }
          if (!m[0].length) re.lastIndex++;
        }
      }
    }
  }
  return { matched, lines: hitLines };
}

export function emergencyMessage(lang: Lang): string {
  return C.message[lang] ?? C.message.en;
}
export function matchedLabel(lang: Lang): string {
  return C.matched_label[lang] ?? C.matched_label.en;
}
