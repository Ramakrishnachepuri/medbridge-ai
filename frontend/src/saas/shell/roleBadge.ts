// M7 role badge text: the workspace name and its one-line explanation. Solo practice owners also read
// that they manage the practice because they run it (owner finding on Dr Kiran, 13 Dec).
import type { Me } from "../types";
import { type Lang, pick, ts, WS_TEXT } from "./i18n";
import { isSoloPracticeOwner, type ShellWs } from "./workspaces";

export function roleBadgeText(me: Pick<Me, "memberships">, ws: ShellWs, tenantId?: string, lang: Lang = "en"): { name: string; info: string; solo: boolean } {
  const solo = (ws === "clinic_admin" || ws === "doctor") && isSoloPracticeOwner(me, tenantId);
  const purpose = pick(WS_TEXT[ws].purpose, lang);
  return { name: pick(WS_TEXT[ws].name, lang), info: solo ? `${purpose} ${ts(lang, "soloOwner")}` : purpose, solo };
}
