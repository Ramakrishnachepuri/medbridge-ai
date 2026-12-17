// M10 Phase 2a: get a Google ID token for "Continue with Google" (FR-01). Google Identity Services
// (accounts.google.com/gsi/client) shows Google's own account chooser; the ID token it returns goes to
// POST /auth/google/signin, where the server checks it (signature, audience, nonce bound to this browser).
// The script is loaded only when the person presses the button, and only while the Google flag is on
// (GET /auth/options). Scopes: openid, email and profile; roles never come from Google.
// Note for the owner's setup (Phase 3 checklist): the site's Content-Security-Policy must allow
// https://accounts.google.com for script, frame and connect before the flag is turned on.

interface GisId {
  initialize(o: { client_id: string; nonce: string; callback: (r: { credential?: string }) => void; use_fedcm_for_prompt?: boolean; cancel_on_tap_outside?: boolean }): void;
  prompt(listener?: (n: { isNotDisplayed?: () => boolean; isSkippedMoment?: () => boolean; isDismissedMoment?: () => boolean }) => void): void;
}
type GoogleGlobal = { accounts?: { id?: GisId } };

const GIS_SRC = "https://accounts.google.com/gsi/client";

function gis(): GisId | undefined {
  return (globalThis as unknown as { google?: GoogleGlobal }).google?.accounts?.id;
}

function loadGis(): Promise<GisId> {
  const ready = gis();
  if (ready) return Promise.resolve(ready);
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = GIS_SRC;
    s.async = true;
    s.onload = () => (gis() ? resolve(gis()!) : reject(new Error("google_unavailable")));
    s.onerror = () => reject(new Error("google_unavailable"));
    document.head.appendChild(s);
  });
}

/** Resolves with the ID token the person chose in Google's own window; rejects when they close it. */
export async function googleCredential(clientId: string, nonce: string): Promise<string> {
  const id = await loadGis();
  return new Promise((resolve, reject) => {
    id.initialize({ client_id: clientId, nonce, use_fedcm_for_prompt: true, cancel_on_tap_outside: true, callback: (r) => (r.credential ? resolve(r.credential) : reject(new Error("google_cancelled"))) });
    id.prompt((n) => {
      if (n.isNotDisplayed?.() || n.isSkippedMoment?.() || n.isDismissedMoment?.()) reject(new Error("google_cancelled"));
    });
  });
}
