// WS6 interpretive layer, discharge summaries and pathology reports (area NARRATIVE, CA-1 gated for real accounts):
// summarised only by quoting their own diagnosis and follow-up lines; pathology points to the treating doctor.
// Wording: data/medical/docintel/interp_narrative.json (DRAFT FOR CLINICIAN REVIEW).
import cfg from "../../../../../data/medical/docintel/interp_narrative.json";
import type { DocType, Section, Tri } from "./types";

export const NAR = cfg as unknown as { text: Record<string, Tri> };

export interface NarrInterp {
  keys: string[];
  quoted: string[];
  urgency: "follow" | "discuss" | "emergency";
}

/** redFlag: a red-flag finding is printed; the urgency is then emergency (rules.urgency_floor, owner approved 2027-01-01). */
export function interpretNarrative(type: DocType, secs: Section[], redFlag = false): NarrInterp {
  if (type === "pathology") {
    const d = secs.find((s) => s.key === "pathology_diagnosis");
    return { keys: ["pathology", "pathology_next"], quoted: d ? [d.text] : [], urgency: redFlag ? "emergency" : "discuss" };
  }
  const fu = secs.find((s) => s.key === "follow_up");
  const meds = secs.find((s) => s.key === "discharge_medications");
  const keys = ["discharge_summary", fu ? "discharge_follow_up" : "discharge_no_follow_up"];
  if (meds) keys.push("discharge_meds_check");
  return { keys, quoted: fu ? [fu.text] : [], urgency: redFlag ? "emergency" : "follow" };
}
