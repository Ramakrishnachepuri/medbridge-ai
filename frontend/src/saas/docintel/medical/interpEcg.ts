// WS6 interpretive layer, ECG report text (area ECG, CA-1 gated for real accounts): printed intervals compared with
// standard adult limits (AHA/ACCF/HRS 2007 and 2009 standardization statements). The tracing is never interpreted.
// Thresholds and wording: data/medical/docintel/interp_ecg.json (DRAFT FOR CLINICIAN REVIEW).
import cfg from "../../../../../data/medical/docintel/interp_ecg.json";
import type { Field, Tri } from "./types";

type R = { hr_bpm: { low: number; high: number }; pr_ms: { short: number; long: number }; qrs_ms: { incomplete: number; wide: number }; qtc_ms: { long_male: number; long_female: number; long_unknown_sex: number; marked: number; short: number }; axis_deg: { left: number; right: number } };
export const ECG = cfg as unknown as { rules: R; text: Record<string, Tri> };

export interface EcgInterp {
  flags: string[];
  keys: string[];
  urgency: "routine" | "soon" | "today" | "emergency";
  adult: boolean | null;
}

/** redFlag: the document prints a red-flag finding (STEMI, VT, ...): the urgency is then emergency, never lower than the
 * urgent line (rules.urgency_floor, owner approved 2027-01-01). */
export function interpretEcg(fields: Field[], sex: "male" | "female" | null, age: number | null, redFlag = false): EcgInterp {
  const R = ECG.rules;
  const n = (k: string) => {
    const f = fields.find((x) => x.key === k);
    return f && f.status === "read" && typeof f.num === "number" ? f.num : null;
  };
  const flags: string[] = [];
  const hr = n("hr"), pr = n("pr"), qrs = n("qrs"), qtc = n("qtc"), axis = n("axis");
  if (hr !== null && hr < R.hr_bpm.low) flags.push("hr_low");
  if (hr !== null && hr > R.hr_bpm.high) flags.push("hr_high");
  if (pr !== null && pr > R.pr_ms.long) flags.push("pr_long");
  if (pr !== null && pr < R.pr_ms.short) flags.push("pr_short");
  if (qrs !== null && qrs >= R.qrs_ms.wide) flags.push("qrs_wide");
  else if (qrs !== null && qrs >= R.qrs_ms.incomplete) flags.push("qrs_incomplete");
  const qLimit = sex === "female" ? R.qtc_ms.long_female : sex === "male" ? R.qtc_ms.long_male : R.qtc_ms.long_unknown_sex;
  if (qtc !== null && qtc >= R.qtc_ms.marked) flags.push("qtc_marked");
  else if (qtc !== null && qtc >= qLimit) flags.push("qtc_long");
  if (qtc !== null && qtc <= R.qtc_ms.short) flags.push("qtc_short");
  if (axis !== null && axis < R.axis_deg.left && axis >= -180) flags.push("axis_left");
  if (axis !== null && axis > R.axis_deg.right) flags.push("axis_right");
  const adult = age === null ? null : age >= 18;
  const urgency = redFlag ? "emergency" : flags.includes("qtc_marked") ? "today" : flags.length ? "soon" : "routine";
  const keys = flags.length ? [...flags] : hr !== null || pr !== null || qrs !== null || qtc !== null ? ["within"] : [];
  return { flags, keys, urgency, adult };
}
