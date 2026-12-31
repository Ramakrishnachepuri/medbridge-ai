// WS6 interpretive layer, radiology written reports (area RADIOLOGY, CA-1 gated for real accounts): the impression
// summarised by quoting its own sentences, a specialist from the body part in the title, urgency never lower than the
// printed words. Rules and wording: data/medical/docintel/interp_radiology.json (DRAFT FOR CLINICIAN REVIEW).
import cfg from "../../../../../data/medical/docintel/interp_radiology.json";
import type { Section, Tri } from "./types";

type Cfg = { rules: { normal_words: string[]; specialist_by_body_part: { words: string[]; specialist: string }[] }; text: Record<string, Tri> };
export const RAD = cfg as unknown as Cfg;
const NORMAL = new RegExp(`(${RAD.rules.normal_words.join("|")})`, "i");

export interface RadInterp {
  impression: string[];
  normal: boolean | null;
  specialist: string;
  keys: string[];
  urgency: "routine" | "soon" | "emergency";
}

export function interpretRadiology(secs: Section[], title: string | null, redFlag: boolean): RadInterp {
  const imp = secs.find((s) => s.key === "impression");
  const sentences = imp ? imp.text.split(/(?<=[.])\s+|\n/).map((s) => s.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "").trim()).filter((s) => s.length > 2).slice(0, 5) : [];
  const normal = imp ? sentences.length > 0 && sentences.every((s) => NORMAL.test(s)) : null;
  const where = `${title ?? ""}`.toLowerCase();
  const sp = RAD.rules.specialist_by_body_part.find((x) => x.words.some((w) => where.includes(w)))?.specialist ?? "general";
  const keys: string[] = imp ? ["impression_intro", normal ? "normal" : "abnormal"] : ["no_impression"];
  const urgency = redFlag ? "emergency" : normal ? "routine" : "soon";
  return { impression: sentences, normal, specialist: sp, keys, urgency };
}
