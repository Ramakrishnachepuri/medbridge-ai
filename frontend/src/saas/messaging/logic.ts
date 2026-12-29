// Message a Doctor: small pure helpers shared by the patient and doctor screens (tested in messaging.test.ts).
import type { Lang } from "../shell/i18n";
import type { MsgMessage, MsgThread } from "./api";
import { mt } from "./text";

export const MAX_CHARS = 2000;

/** Who wrote a message, as the reader sees it: "Doctor reply" for the doctor (never AI), "You" for one's own. */
export function senderText(m: Pick<MsgMessage, "label" | "mine">, lang: Lang, viewer: "patient" | "doctor"): string {
  if (m.mine) return mt(lang, "you");
  if (m.label === "doctor_reply") return mt(lang, "doctorReply");
  if (viewer === "doctor") return m.label === "family" ? mt(lang, "family") : mt(lang, "patient");
  return m.label === "family" ? mt(lang, "family") : mt(lang, "patient");
}

export function replyText(days: number | null | undefined, lang: Lang): string {
  if (!days) return "";
  return days === 1 ? mt(lang, "replyDay") : mt(lang, "replyDays", { n: days });
}

/** What the person typed, checked before sending (the server checks again). */
export function draftProblem(text: string, lang: Lang): string | null {
  const t = text.trim();
  if (!t) return mt(lang, "empty");
  if ([...t].length > MAX_CHARS) return mt(lang, "tooLong");
  return null;
}

export function totalUnread(items: Pick<MsgThread, "unread">[]): number {
  return items.reduce((n, t) => n + (Number(t.unread) || 0), 0);
}

/** Date and time in the reader's own clock, short and plain ("29 Dec, 10:30"). */
export function when(iso: string | null | undefined, lang: Lang): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const loc = lang === "te" ? "te-IN" : lang === "hi" ? "hi-IN" : "en-IN";
  return d.toLocaleString(loc, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}
