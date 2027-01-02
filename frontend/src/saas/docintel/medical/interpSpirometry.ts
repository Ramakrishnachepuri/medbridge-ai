// WS6 interpretive layer, spirometry (area SPIROMETRY, CA-1 gated for real accounts). ATS/ERS 2022 interpretive
// strategy (Stanojevic et al., Eur Respir J 2022): z-scores when printed, otherwise the printed LLN; no fixed cut-offs.
// Thresholds and wording: data/medical/docintel/interp_spirometry.json (DRAFT FOR CLINICIAN REVIEW).
import cfg from "../../../../../data/medical/docintel/interp_spirometry.json";
import type { Field, MedDoc, SpiroParam, SpiroRow, Tri } from "./types";

type Cfg = { rules: { lln_z: number; severity_by_fev1_z: { below: number; level: string }[]; bdr_percent_of_predicted: number; usable_quality_grades: string[] }; text: Record<string, Tri> };
export const SPIRO = cfg as unknown as Cfg;

export type SpiroPattern = "normal" | "obstruction" | "mixed" | "prism" | "possible_restriction" | "not_classified";
export interface SpiroInterp {
  pattern: SpiroPattern;
  severity: "mild" | "moderate" | "severe" | null;
  bdr: "positive" | "negative" | null;
  qualityLimited: boolean;
  printedDiffers: boolean;
  keys: string[];
  urgency: "routine" | "soon" | "emergency";
}

/** Below the lower limit of normal: z-score first, then the printed LLN; null when neither is printed. */
export function belowLln(r: SpiroRow | undefined): boolean | null {
  if (!r || r.status !== "read") return null;
  const v = r.values;
  if (typeof v.z === "number") return v.z < SPIRO.rules.lln_z;
  if (typeof v.pre === "number" && typeof v.lln === "number") return v.pre < v.lln;
  return null;
}

function bdr(rows: Map<SpiroParam, SpiroRow>): "positive" | "negative" | null {
  let seen = false;
  for (const p of ["fev1", "fvc"] as const) {
    const r = rows.get(p);
    if (!r || r.status !== "read") continue;
    const { pre, post, pred } = r.values;
    if (typeof pre !== "number" || typeof post !== "number" || typeof pred !== "number" || pred <= 0) continue;
    seen = true;
    if (((post - pre) / pred) * 100 > SPIRO.rules.bdr_percent_of_predicted) return "positive";
  }
  return seen ? "negative" : null;
}

/** A printed red-flag finding (doc.redFlags) makes the urgency emergency, never lower than the urgent line
 * (rules.urgency_floor, owner approved 2027-01-01). */
export function interpretSpirometry(doc: Pick<MedDoc, "spirometry" | "fields"> & { redFlags?: MedDoc["redFlags"] }): SpiroInterp {
  const rows = new Map(doc.spirometry.map((r) => [r.param, r]));
  const ratioLow = belowLln(rows.get("fev1_fvc"));
  const fvcLow = belowLln(rows.get("fvc"));
  const fev1Low = belowLln(rows.get("fev1"));
  let pattern: SpiroPattern;
  if (ratioLow === null) pattern = "not_classified";
  else if (ratioLow) pattern = fvcLow ? "mixed" : "obstruction";
  else if (fvcLow) pattern = "possible_restriction";
  else if (fev1Low) pattern = "prism";
  else if (fvcLow === null || fev1Low === null) pattern = "not_classified";
  else pattern = "normal";
  let severity: SpiroInterp["severity"] = null;
  const z1 = rows.get("fev1")?.status === "read" ? rows.get("fev1")?.values.z : undefined;
  if ((pattern === "obstruction" || pattern === "mixed") && typeof z1 === "number") {
    severity = (SPIRO.rules.severity_by_fev1_z.find((s) => z1 < s.below)?.level as SpiroInterp["severity"]) ?? "mild";
  }
  const grade = doc.fields.find((f: Field) => f.key === "quality_grade");
  const qualityLimited = !!grade?.value && grade.value.split(/,\s*/).some((g) => !SPIRO.rules.usable_quality_grades.includes(g));
  const printed = (doc.fields.find((f) => f.key === "printed_interpretation")?.value ?? "").toLowerCase();
  const saysObs = /obstruct/.test(printed) && !/no (airway )?obstruct|without obstruct|non[- ]?obstruct/.test(printed);
  const saysRestr = /restrict/.test(printed) && !/no restrict|non[- ]?restrict/.test(printed);
  const saysNormal = /\bnormal (spirometry|study|lung function|pft)|within normal limits|\bnormal\b/.test(printed) && !saysObs && !saysRestr;
  let printedDiffers = false;
  if (printed && pattern !== "not_classified") {
    const ours = pattern === "obstruction" || pattern === "mixed" ? "obs" : pattern === "possible_restriction" ? "restr" : pattern === "normal" ? "normal" : "other";
    if ((saysObs && ours !== "obs") || (saysNormal && ours !== "normal") || (saysRestr && ours !== "restr" && ours !== "obs")) printedDiffers = true;
  }
  const b = bdr(rows);
  const keys: string[] = [pattern];
  if (pattern === "obstruction" || pattern === "mixed") {
    if (pattern === "mixed") keys.splice(0, 1, "obstruction", "mixed");
    keys.push(severity ? `severity_${severity}` : "severity_not_graded");
  }
  if (b) keys.push(`bdr_${b}`);
  if (qualityLimited) keys.push("quality_limited");
  if (printedDiffers) keys.push("printed_differs");
  const urgency = doc.redFlags?.matched.length ? "emergency" : pattern === "normal" || pattern === "not_classified" ? (printedDiffers || qualityLimited ? "soon" : "routine") : "soon";
  return { pattern, severity, bdr: b, qualityLimited, printedDiffers, keys, urgency };
}
