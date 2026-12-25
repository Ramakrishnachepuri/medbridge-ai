// M17 UAT-07 (owner, 2026-12-25): leaving a signed-in workspace with the browser Back (or Forward) button to a
// public page (the landing page, Work with Us, Partner with Us, the sign-in page) signs the person out: the
// existing sign-out (HttpClient.signOut: the server ends the session and clears its cookies), then the public page
// opens with nothing in memory. After that, Back or Forward never shows an earlier workspace page: a workspace page
// the browser restores from its back/forward cache (pageshow persisted) is hidden and loaded again, and a loaded
// workspace draws nothing until the server confirms a session (WorkspaceApp), so it shows the sign-in.
// Moving inside a workspace (its own sections, Back between them, another workspace of the same person) never
// signs out: only a public page reached through history does.
// The one value kept is a per-tab yes/no ("a workspace page was opened in this tab"), never a token or any data.
const VISITED = "mb.ws.visited";

/** The workspace pages (signinRoutes.ts). On the review site the sign-in page opens a workspace in its own
 * document and moves the address to one of these, so that document counts as a workspace page then. */
const WORKSPACE_PATH = /\/(patient|family|doctor|admin)\.html$/;
export const onWorkspacePath = (path: string = window.location.pathname) => WORKSPACE_PATH.test(path);

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const store = (): Store | null => {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
};

/** How this document was reached: "back_forward" when through the browser's history buttons. */
export function navigationType(): string {
  try {
    const e = performance.getEntriesByType?.("navigation")?.[0] as PerformanceNavigationTiming | undefined;
    return e?.type ?? "navigate";
  } catch {
    return "navigate";
  }
}

/** A workspace page calls this when it opens: this tab has had a workspace. */
export function markWorkspaceVisit(): void {
  try {
    store()?.setItem(VISITED, "1");
  } catch {
    /* storage off: nothing to mark */
  }
}

function takeVisit(): boolean {
  try {
    const s = store();
    if (s?.getItem(VISITED) !== "1") return false;
    s.removeItem(VISITED);
    return true;
  } catch {
    return false;
  }
}

/**
 * A public page, before it draws: when it was reached through history after a workspace in this tab, sign out
 * first (resolves once the server answered or could not be reached). When the browser later restores this public
 * page from its back/forward cache after a workspace, sign out and load it again (no earlier state stays shown).
 */
export async function guardPublicPage(signOut: () => Promise<void>, reload: () => void = () => window.location.reload()): Promise<boolean> {
  window.addEventListener("pageshow", (e) => {
    if (!e.persisted) return;
    if (onWorkspacePath()) {
      // the review sign-in page showing a workspace in this document: load it again, like a workspace page
      document.documentElement.style.visibility = "hidden";
      return reload();
    }
    if (!takeVisit()) return;
    document.documentElement.style.visibility = "hidden";
    void signOut().finally(reload);
  });
  if (navigationType() !== "back_forward" || onWorkspacePath() || !takeVisit()) return false;
  await signOut();
  return true;
}

/**
 * A workspace page: mark the visit, and when the browser restores this page from its back/forward cache, hide
 * it at once and load it again, so it shows only what the server allows now (the sign-in after a sign-out).
 */
export function guardWorkspacePage(reload: () => void = () => window.location.reload()): void {
  markWorkspaceVisit();
  window.addEventListener("pageshow", (e) => {
    if (!e.persisted) return;
    document.documentElement.style.visibility = "hidden";
    reload();
  });
}
