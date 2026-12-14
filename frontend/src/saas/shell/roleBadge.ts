// M7 role badge text: the workspace name and its one-line explanation. Solo practice owners also read
// that they manage the practice because they run it (owner finding on Dr Kiran, 13 Dec).
import type { Me } from "../types";
import { SHELL, WS_NAME, WS_PURPOSE } from "./copy";
import { isSoloPracticeOwner, type ShellWs } from "./workspaces";

export function roleBadgeText(me: Pick<Me, "memberships">, ws: ShellWs, tenantId?: string): { name: string; info: string } {
  const solo = (ws === "clinic_admin" || ws === "doctor") && isSoloPracticeOwner(me, tenantId);
  return { name: WS_NAME[ws], info: solo ? `${WS_PURPOSE[ws]} ${SHELL.soloOwner}` : WS_PURPOSE[ws] };
}
