// The history sent to the AI server. It is built only from the asking person's saved conversation
// (read from IndexedDB at the moment of asking), never from what happens to be on screen.
import type { ChatTurnRecord } from "../data/db";

export type HistoryTurn = { role: "user" | "assistant"; content: string };
export const MAX_HISTORY = 6;
export const MAX_HISTORY_CHARS = 1000;

export function historyFromTurns(turns: ChatTurnRecord[]): HistoryTurn[] {
  return turns
    .flatMap((x) => {
      const answer = (x.reply as { answer?: unknown } | null)?.answer;
      return typeof answer === "string" ? [{ role: "user" as const, content: x.q.slice(0, MAX_HISTORY_CHARS) }, { role: "assistant" as const, content: answer.slice(0, MAX_HISTORY_CHARS) }] : [];
    })
    .slice(-MAX_HISTORY);
}
