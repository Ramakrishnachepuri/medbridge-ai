// The history sent to the AI server. It is built only from the asking person's saved conversation
// (read from IndexedDB at the moment of asking), never from what happens to be on screen.
import type { ChatTurnRecord } from "../data/db";

export type HistoryTurn = { role: "user" | "assistant"; content: string };
export const MAX_HISTORY = 6;
export const MAX_HISTORY_CHARS = 1000;

export function historyFromTurns(turns: ChatTurnRecord[]): HistoryTurn[] {
  return turns
    .flatMap((x) => {
      const r = x.reply as { answer?: unknown; sections?: { general?: unknown; from_your_data?: unknown } } | null;
      // An answer that has a "From your report" part (written from saved values) is sent back as its
      // general part only, so the user's own values never travel with a later question. The server
      // also treats any history that states the user's own values as private (answered without any AI model since v1.1.1).
      const ownData = typeof r?.sections?.from_your_data === "string" && r.sections.from_your_data.trim() !== "";
      const answer = ownData && typeof r?.sections?.general === "string" ? r.sections.general : r?.answer;
      return typeof answer === "string" ? [{ role: "user" as const, content: x.q.slice(0, MAX_HISTORY_CHARS) }, { role: "assistant" as const, content: answer.slice(0, MAX_HISTORY_CHARS) }] : [];
    })
    .slice(-MAX_HISTORY);
}
