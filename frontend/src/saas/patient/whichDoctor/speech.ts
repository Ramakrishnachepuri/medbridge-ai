// P5.3 (8.5): the words the Which Doctor answer reads aloud (also the Voice Health Assistant answer). No em or en dashes.
import type { Lang } from "../types";
import { resultSpeech } from "../v2/resultsText";
import { wt } from "./text";
import type { WdCard } from "./types";

/** P5.3 (8.5): what the answer reads aloud, in its own order: emergency guidance first, then the doctor and
 * how soon, then the next steps; the foot line (information, not a diagnosis) is always said last. */
export function answerSpeech(card: WdCard, lang: Lang): string {
  const lines: string[] = [];
  if (card.emergency_guidance?.text) lines.push(`${wt(lang, "emTitle")}. ${card.emergency_guidance.text}`);
  if (card.specialty.label) lines.push(`${wt(lang, "suggested")}: ${card.specialty.label}`);
  if (card.urgency.text) lines.push(card.urgency.text);
  return [resultSpeech(lang, lines, card.next_steps), card.foot_line.trim()].filter(Boolean).join(". ");
}
