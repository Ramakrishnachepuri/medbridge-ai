// WS6 document type classifier: from the document's own words and layout, with a confidence. Rules live in
// data/medical/docintel/classifier.json (strong patterns score 3, weak 1, title lines count double, plus layout
// evidence such as a spirometry table header or ECG interval lines). Below min_score the type is other_medical,
// whose readable sections are still shown (never a bare "unsupported").
import cfg from "../../../../../data/medical/docintel/classifier.json";
import { flat, normLines, round } from "./text";
import type { DocType } from "./types";

type Cfg = { min_score: number; types: Record<string, { strong: string[]; weak: string[] }> };
const C = cfg as unknown as Cfg;
const COMPILED: Record<string, { strong: RegExp[]; weak: RegExp[] }> = Object.fromEntries(
  Object.entries(C.types).map(([k, v]) => [k, { strong: v.strong.map((s) => new RegExp(s, "im")), weak: v.weak.map((s) => new RegExp(s, "im")) }]),
);

export interface TypeGuess {
  type: DocType;
  confidence: number;
  scores: Record<string, number>;
  alternatives: { type: DocType; score: number }[];
}

/** Layout evidence that words alone miss (counted once per kind). */
function layout(lines: string[]): Record<string, number> {
  const add: Record<string, number> = {};
  const bump = (k: string, n: number) => (add[k] = (add[k] ?? 0) + n);
  const rows = lines.map(flat);
  const spiroRows = rows.filter((l) => /^(fvc|fev\s?[1i]|fev1\s?[/%]\s?fvc|pefr?|fef\s?25)\b/i.test(l) && /\d/.test(l)).length;
  if (spiroRows >= 2) bump("spirometry", 3 + Math.min(3, spiroRows - 2));
  const ecgRows = rows.filter((l) => /\b(pr|qrsd?|qt|qtc[bfh]?|vent\.? rate|rate)\b[^0-9]{0,20}\d{2,3}\s*(ms|bpm)?/i.test(l)).length;
  if (ecgRows >= 3) bump("ecg", 4);
  const sectioned = rows.filter((l) => /^(findings|impression|conclusion|technique|clinical (history|details|indication))\b\s*[:\-]?/i.test(l)).length;
  if (sectioned >= 2) bump("radiology", 2);
  const labRows = rows.filter((l) => /\d+(\.\d+)?\s*(g\/dl|mg\/dl|mmol\/l|iu\/l|u\/l|%|cells|\/cumm|x10)/i.test(l) && /\d+(\.\d+)?\s*-\s*\d+(\.\d+)?/.test(l)).length;
  if (labRows >= 3) bump("lab", 4 + Math.min(4, labRows - 3));
  const rxRows = rows.filter((l) => /^(\d+[.)]\s*)?(tab|tablet|cap|capsule|syp|syrup|inj|injection)\.?\s+\S/i.test(l)).length;
  if (rxRows >= 2) bump("prescription", 3);
  return add;
}

export function classify(text: string): TypeGuess {
  const lines = normLines(text).filter((l) => l.length);
  const head = lines.slice(0, 8).join("\n");
  const body = lines.join("\n");
  const scores: Record<string, number> = {};
  for (const [k, pats] of Object.entries(COMPILED)) {
    let s = 0;
    for (const p of pats.strong) if (p.test(body)) s += p.test(head) ? 4.5 : 3;
    for (const p of pats.weak) if (p.test(body)) s += 1;
    scores[k] = s;
  }
  for (const [k, n] of Object.entries(layout(lines))) scores[k] = (scores[k] ?? 0) + n;
  // a discharge summary carries medicines and lab values of its own: its title words decide
  if (/discharge summary/i.test(head)) scores.discharge_summary += 6;
  if (/histopatholog|cytology|biopsy report/i.test(head)) scores.pathology += 4;
  const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1]);
  const [top, s1] = ranked[0];
  const s2 = ranked[1]?.[1] ?? 0;
  const alternatives = ranked.slice(1, 4).filter(([, s]) => s > 0).map(([t, s]) => ({ type: t as DocType, score: s }));
  if (s1 < C.min_score) return { type: "other_medical", confidence: round(Math.min(0.5, s1 / (C.min_score * 2)), 2), scores, alternatives: ranked.slice(0, 3).filter(([, s]) => s > 0).map(([t, s]) => ({ type: t as DocType, score: s })) };
  // confidence: how clearly the winner leads, and how much evidence it has
  const lead = (s1 - s2) / (s1 + 1);
  const amount = Math.min(1, s1 / 12);
  return { type: top as DocType, confidence: round(Math.max(0.35, Math.min(0.99, 0.45 * lead + 0.55 * amount)), 2), scores, alternatives };
}
