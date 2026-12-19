// M10 INTEG: the only two places the Continue with Google redirect flow touches the address bar, kept out of
// the sign-in screens (which never navigate, signinRoutes.test.ts). Neither one takes a target from the URL:
// goToGoogle opens only Google's own sign-in page (the auth_url the server answered, host checked here), and
// takeGoogleReturn drops the query (code and state) from the address, keeping the same path.
import { googlePageOk, googleReturn } from "./authErrors";

export type GoogleBack = { code: string; state: string } | { error: true };

/** Open Google's sign-in page in this tab; refuses (false) any other address. */
export function goToGoogle(authUrl: string, navigate?: (url: string) => void): boolean {
  if (!googlePageOk(authUrl)) return false;
  (navigate ?? ((u: string) => window.location.assign(u)))(authUrl);
  return true;
}

/** Back from Google's page: read ?code&state (or ?error), then take them out of the address at once (same
 *  path, no query). Nothing to do (null) and the address untouched when the page was not opened by Google. */
export function takeGoogleReturn(search?: string, replaceUrl?: (url: string) => void): GoogleBack | null {
  const back = googleReturn(search ?? (typeof window === "undefined" ? "" : window.location.search));
  if (!back) return null;
  (replaceUrl ?? ((u: string) => window.history.replaceState(null, "", u)))(typeof window === "undefined" ? "/" : window.location.pathname);
  return back;
}
