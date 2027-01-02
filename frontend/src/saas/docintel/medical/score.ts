// WS6 accuracy scoring against the synthetic corpus ground truth (data/samples/docintel/ground_truth.json). Used by
// the vitest corpus test and by scripts/docintel/accuracy.ts for the report table. Not imported by the app.
//   true positive  an expected value read as "read" and equal to the truth
//   false positive a value read as "read" that differs from the truth (a wrong value shown as sure)
//   false negative an expected value not read, or read only as "uncertain" (withheld, shown as printed for checking)
import { sectionSure, type MedDoc } from "./types";

export interface Truth {
  type: string;
  fields?: Record<string, string | number | null>;
  spirometry?: Record<string, Record<string, number>>;
  sections?: Record<string, string>;
  items?: { name: string; strength: string; frequency: string }[];
  red_flag: boolean;
  handwritten?: boolean;
  interp?: Record<string, unknown>;
  images?: string[];
}
export interface Score {
  tp: number;
  fp: number;
  fn: number;
  wrong: string[];
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

export function scoreDoc(doc: MedDoc, t: Truth): Score {
  const s: Score = { tp: 0, fp: 0, fn: 0, wrong: [] };
  const hit = (ok: boolean, sure: boolean, what: string) => {
    if (sure && ok) s.tp++;
    else if (sure && !ok) {
      s.fp++;
      s.fn++;
      s.wrong.push(what);
    }
    else s.fn++;
  };
  for (const [k, v] of Object.entries(t.fields ?? {})) {
    const f = doc.fields.find((x) => x.key === k);
    if (v === null) {
      // the truth is "not printed": a sure value would be invented
      if (f && f.status === "read" && f.value) {
        s.fp++;
        s.wrong.push(`${k}=${f.value}`);
      }
      continue;
    }
    const sure = !!f && f.status === "read" && f.value !== null;
    const ok = !!f && f.value !== null && (typeof v === "number" ? f.num === v : norm(f.value).includes(norm(String(v))));
    hit(ok, sure, `${k}: ${f?.value} != ${v}`);
  }
  for (const [p, cols] of Object.entries(t.spirometry ?? {})) {
    const r = doc.spirometry.find((x) => x.param === p);
    for (const [col, v] of Object.entries(cols)) {
      const got = r?.values[col as keyof typeof r.values];
      hit(typeof got === "number" && Math.abs(got - v) < 1e-6, !!r && r.status === "read" && typeof got === "number", `${p}.${col}: ${got} != ${v}`);
    }
  }
  for (const [k, v] of Object.entries(t.sections ?? {})) {
    const sec = doc.sections.find((x) => x.key === k);
    // a section marked "Check on paper" (low confidence) is not shown as sure
    hit(!!sec && norm(sec.text).includes(norm(v)), !!sec && sectionSure(sec), `section ${k}`);
  }
  for (const it of t.items ?? []) {
    const got = doc.items.find((x) => x.name && norm(x.name).includes(norm(it.name)));
    const sure = !!got && got.status === "read";
    hit(!!got, sure, `item ${it.name}`);
    hit(!!got && norm(got.strength ?? "") === norm(it.strength), sure && !!got?.strength, `item ${it.name} strength ${got?.strength}`);
    hit(!!got && norm(got.frequency ?? "") === norm(it.frequency), sure && !!got?.frequency, `item ${it.name} frequency ${got?.frequency}`);
  }
  return s;
}

export function pr(s: { tp: number; fp: number; fn: number }): { precision: number | null; recall: number | null } {
  return { precision: s.tp + s.fp ? s.tp / (s.tp + s.fp) : null, recall: s.tp + s.fn ? s.tp / (s.tp + s.fn) : null };
}
