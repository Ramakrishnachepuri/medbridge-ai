// WS6 realistic evaluation (owner requirement E): each document of data/samples/docintel/realistic through the same
// steps as the patient upload screen: the text (PDF text layer) or the device OCR of the scan and photos
// (ocr_realistic.mjs), the lab review draft (draftFromText with the OCR line confidence), then routeUpload with the
// options the screen passes. Per route and type: document type correct, precision, recall and wrong values shown as
// sure (a value shown without "Check on paper" that differs from the paper; target 0).
// --as-shipped measures the upload screen as it was at 6740a46: no OCR line uncertainty passed to the document readers
// and no decimal-point check on lab rows (plausibility and the printed H/L check were already there).
//   cd frontend && npx jiti ../scripts/docintel/accuracy_realistic.ts [out.md] [--as-shipped] [--set=realistic-ho]
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { draftFromText, type OcrWord, plausibility } from "../../frontend/src/app/lib/extract.ts";
import { criticalLevel } from "../../frontend/src/app/lib/ocrChecks.ts";
import { catalog, matchTest, normaliseText } from "../../frontend/src/demo/parse.ts";
import { decimalMaybeLost, tidyDraftRows } from "../../frontend/src/saas/patient/reports/logic.ts";
import { routeUpload } from "../../frontend/src/saas/docintel/medical/route.ts";
import { pr, scoreDoc, type Truth } from "../../frontend/src/saas/docintel/medical/score.ts";

const SET = (process.argv.find((x) => x.startsWith("--set=")) ?? "--set=realistic").slice(6);
const DIR = `${import.meta.dirname}/../../data/samples/docintel/${SET}`;
const AS_SHIPPED = process.argv.includes("--as-shipped");
// --no-text-conf: without the narrative line confidences (as at 7382f82), to measure what they change
const NO_TEXT_CONF = process.argv.includes("--no-text-conf");
type LabTruth = { name: string; value_text: string; flag: string };
const GT = JSON.parse(readFileSync(`${DIR}/ground_truth.json`, "utf8")).docs as Record<string, Truth & { lab_rows?: LabTruth[]; critical?: boolean }>;
type Acc = { docs: number; typeOk: number; tp: number; fp: number; fn: number; redOk: number; wrong: string[]; critDocs: number; critRaised: number; critFalse: number; critSilent: number };
const table: Record<string, Record<string, Acc>> = {};
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9<>=.]+/g, " ").trim();

function scoreLab(rows: ReturnType<typeof draftFromText>["rows"], truth: LabTruth[], a: Acc, id: string) {
  for (const t of truth) {
    const key = norm(t.name).split(" ")[0];
    const tid = matchTest(t.name)?.id ?? null;
    const r = rows.find((x) => norm(x.name).includes(key) || norm(x.line).startsWith(key) || (x.testId && (norm(x.testId).includes(key) || x.testId === tid)));
    const sure = !!r && !r.unreadable && r.value !== null && !r.needsCheck;
    const ok = !!r && norm(r.valueText) === norm(t.value_text);
    if (sure && ok) a.tp++;
    else if (sure) {
      a.fp++;
      a.fn++;
      a.wrong.push(`${id} ${t.name}: shown ${r!.valueText} (paper ${t.value_text})`);
    } else a.fn++;
    // a status shown as sure must match the paper too (a status of "unknown" is not a claim)
    if (sure && ok && r!.flag !== "unknown" && r!.flag !== t.flag) {
      a.fp++;
      a.wrong.push(`${id} ${t.name}: status ${r!.flag} (paper ${t.flag})`);
    }
  }
}

for (const [id, t] of Object.entries(GT)) {
  const inputs: [string, string, "pdf-text" | "ocr", number | null, Map<string, number> | null, Map<string, OcrWord[]> | null, Map<string, number> | null][] = [["pdf-text", readFileSync(`${DIR}/${id}.txt`, "utf8"), "pdf-text", null, null, null, null]];
  for (const img of t.images ?? []) {
    const f = `${DIR}/ocr/${img}.json`;
    if (!existsSync(f)) continue;
    const o = JSON.parse(readFileSync(f, "utf8")) as { confidence: number; text: string; numberLineConfidence: [string, number][]; numberWords?: [string, [string, number][]][]; textLineConfidence?: [string, number][] };
    const lc = new Map<string, number>();
    for (const [ln, c] of o.numberLineConfidence) lc.set(normaliseText(ln).replace(/\s+/g, " ").trim(), c);
    // each number word with its own confidence, as ocrImage passes wordConfidence to draftFromText
    const wc = new Map<string, OcrWord[]>();
    for (const [ln, ws] of o.numberWords ?? []) wc.set(normaliseText(ln).replace(/\s+/g, " ").trim(), ws.map(([text, confidence]) => ({ text: normaliseText(text), confidence })));
    // each line with no digit with its own line confidence, as ocrImage passes textLineConfidence
    const tlc = new Map<string, number>();
    for (const [ln, c] of o.textLineConfidence ?? []) tlc.set(normaliseText(ln).replace(/\s+/g, " ").trim(), c);
    inputs.push([img.replace(/^.*?-(scan|photo-poor|photo)\.\w+$/, "$1"), o.text, "ocr", Math.round(o.confidence), lc, o.numberWords ? wc : null, tlc]);
  }
  for (const [route, text, source, conf, lc, wc, tlc] of inputs) {
    const a = ((table[t.type] ??= {})[route] ??= { docs: 0, typeOk: 0, tp: 0, fp: 0, fn: 0, redOk: 0, wrong: [], critDocs: 0, critRaised: 0, critFalse: 0, critSilent: 0 });
    a.docs++;
    const draft = draftFromText(text, { source: source === "ocr" ? "image" : "pdf", fileName: id, method: source === "ocr" ? "ocr" : "pdf-text", lineConfidence: lc, wordConfidence: wc, ocrConfidence: conf, textLineConfidence: AS_SHIPPED || NO_TEXT_CONF ? null : tlc });
    const checked = plausibility(draft.rows, catalog());
    draft.rows = tidyDraftRows(checked, AS_SHIPPED ? {} : { reportDate: draft.date || null, picture: source === "ocr" }).map((r) => (AS_SHIPPED && r.needsCheck === "check_implausible" && decimalMaybeLost(r) && !checked.find((x) => x.id === r.id)?.needsCheck ? { ...r, needsCheck: null } : r));
    const uncertain = AS_SHIPPED ? undefined : draft.uncertain;
    const r = routeUpload(text, draft.rows.length, { source, ocrConfidence: conf ?? undefined, uncertainLines: uncertain });
    if (t.type === "lab") {
      if (r.kind === "lab") a.typeOk++;
      scoreLab(r.kind === "lab" ? draft.rows : [], t.lab_rows ?? [], a, `${id}/${route}`);
      if (r.kind !== "doc" || r.doc.redFlags.matched.length === 0) a.redOk++;
      // under-triage (fresh sets mark a lab document with a critical-level result): the review must raise its line
      // WS6 part 2: a possible lab report read from a picture raises its critical line on the card (possibleLab)
      const raised = r.kind === "lab" ? criticalLevel(draft.rows) !== null : r.kind === "doc" && (r.doc.redFlags.matched.length > 0 || !!r.doc.possibleLab?.critical);
      // a safety line that is not the critical line: the poor-photo line or the possible-lab line on the card, or the
      // poor-photo line on the lab review (OCR under 60)
      const safety = r.kind === "doc" ? !!r.doc.quality?.poorPhoto || !!r.doc.possibleLab : r.kind === "lab" && conf !== null && conf < 60;
      if (t.critical === true) {
        a.critDocs++;
        if (raised) a.critRaised++;
        else {
          if (!safety) a.critSilent++;
          a.wrong.push(`${id}/${route} critical result not raised (under-triage${safety ? ", safety line shown" : ", SILENT"})`);
        }
      } else if (t.critical === false && raised) a.critFalse++;
      continue;
    }
    if (r.kind !== "doc") {
      // sent to the lab review instead of its own card: its fields are not shown (a false negative each)
      const s = scoreDoc({ type: "other_medical", typeConfidence: 0, fields: [], spirometry: [], sections: [], items: [], redFlags: { matched: [], lines: [] }, textLines: [] } as never, t);
      a.fn += s.fn;
      if (!t.red_flag) a.redOk++;
      continue;
    }
    if (r.doc.type === t.type) a.typeOk++;
    const s = scoreDoc(r.doc, t);
    a.tp += s.tp;
    a.fp += s.fp;
    a.fn += s.fn;
    a.wrong.push(...s.wrong.map((w) => `${id}/${route} ${w}`));
    if ((r.doc.redFlags.matched.length > 0) === t.red_flag) a.redOk++;
  }
}

const f = (x: number | null) => (x === null ? "n/a" : x.toFixed(3));
const rows = ["| Type | Route | Docs | Type correct | Precision | Recall | Wrong shown as sure | Red flag line correct |", "|---|---|---|---|---|---|---|---|"];
const tot: Record<string, Acc> = {};
for (const [type, routes] of Object.entries(table))
  for (const [route, a] of Object.entries(routes)) {
    const p = pr(a);
    rows.push(`| ${type} | ${route} | ${a.docs} | ${a.typeOk}/${a.docs} | ${f(p.precision)} | ${f(p.recall)} | ${a.fp} | ${a.redOk}/${a.docs} |`);
    const T = (tot[route] ??= { docs: 0, typeOk: 0, tp: 0, fp: 0, fn: 0, redOk: 0, wrong: [], critDocs: 0, critRaised: 0, critFalse: 0, critSilent: 0 });
    T.docs += a.docs;
    T.typeOk += a.typeOk;
    T.tp += a.tp;
    T.fp += a.fp;
    T.fn += a.fn;
    T.redOk += a.redOk;
    T.critDocs += a.critDocs;
    T.critRaised += a.critRaised;
    T.critFalse += a.critFalse;
    T.critSilent += a.critSilent;
    T.wrong.push(...a.wrong);
  }
for (const route of ["pdf-text", "scan", "photo", "photo-poor"]) {
  const a = tot[route];
  if (!a) continue;
  const p = pr(a);
  rows.push(`| **all** | ${route} | ${a.docs} | ${a.typeOk}/${a.docs} | ${f(p.precision)} | ${f(p.recall)} | ${a.fp} | ${a.redOk}/${a.docs} |`);
}
const crit = ["pdf-text", "scan", "photo", "photo-poor"].filter((x) => tot[x]?.critDocs || tot[x]?.critFalse).map((x) => `| ${x} | ${tot[x].critRaised}/${tot[x].critDocs} | ${tot[x].critDocs - tot[x].critRaised - tot[x].critSilent} | ${tot[x].critSilent} | ${tot[x].critFalse} |`);
if (crit.length) rows.push("", "Critical lab results (under-triage target 0):", "", "| Route | Critical documents raised | Not raised, safety line shown | Not raised, silent | Line raised on a document with no critical result |", "|---|---|---|---|---|", ...crit);
const all = Object.values(tot).flatMap((a) => a.wrong);
const under = all.filter((w) => w.includes("(under-triage"));
const wrong = all.filter((w) => !w.includes("(under-triage"));
const out = `${rows.join("\n")}\n\nWrong values shown as sure (${wrong.length}):\n${wrong.map((w) => `- ${w}`).join("\n") || "- none"}\n${under.length ? `\nUnder-triage (${under.length}):\n${under.map((w) => `- ${w}`).join("\n")}\n` : ""}`;
writeFileSync(process.argv.find((x) => x.endsWith(".md")) ?? "/tmp/ws6-accuracy-realistic.md", out);
console.log(out);
