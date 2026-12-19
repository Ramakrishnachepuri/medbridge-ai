// M10 batch, track RX: the email link https://<web>/patient.html#rx=<token>. The token is read once, when the
// page loads (before sign-in or any address change), and the fragment is removed from the address bar and the
// history at once, so it is not kept or shared by accident. The fragment never reaches a server log; the token
// goes to the API only in a POST body after sign-in (POST /rx-links/redeem).
const RX_HASH = /^#rx=([A-Za-z0-9_-]{43})$/;

export function readRxLinkToken(hash: string): string | null {
  const m = RX_HASH.exec(hash);
  return m ? m[1] : null;
}

let pending: string | null = (() => {
  try {
    const t = readRxLinkToken(window.location.hash);
    if (t) window.history.replaceState(null, "", window.location.pathname + window.location.search);
    return t;
  } catch {
    return null; // no window (tests)
  }
})();

/** The token from the address this page was opened with, once. */
export function takeRxLinkToken(): string | null {
  const t = pending;
  pending = null;
  return t;
}
