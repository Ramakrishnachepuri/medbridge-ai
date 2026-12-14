// M7: which shell workspace a page opens, and the allowlisted page of a shell workspace.
import { type AdminSection as SignInSection, DESTINATIONS, type Dest } from "../signinRoutes";
import type { Me, Ws } from "../types";
import { authorisedWorkspaces, type ShellWs } from "./workspaces";

/** The shell workspace a page opens: the page itself, or for admin.html the clinic or platform side. */
export function shellWsFor(me: Pick<Me, "memberships" | "workspaces">, ws: Ws, section?: SignInSection): ShellWs {
  if (ws !== "admin") return ws;
  if (section === "platform") return "platform_admin";
  if (section === "clinic") return "clinic_admin";
  const mine = authorisedWorkspaces(me);
  return mine.includes("clinic_admin") ? "clinic_admin" : mine.includes("platform_admin") ? "platform_admin" : "clinic_admin";
}
/** The allowlisted page for a shell workspace (signinRoutes.DESTINATIONS; ids are the same words). */
export function destOf(w: ShellWs): Dest {
  return DESTINATIONS.find((d) => d.id === w)!;
}

