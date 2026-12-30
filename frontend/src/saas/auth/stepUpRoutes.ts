// M10 Phase 2a (FR-19, AUTH-REPORT section 9 item 3): the calls the server now refuses with 403
// step_up_required when the last identity check is older than 5 minutes. For these, and only these, the
// API client asks "Confirm it is you" and repeats the call once (auth/StepUp.tsx). The list is fixed in
// code: consent changes in both APIs (give, withdraw, family invite, scope change, revoke, doctor access
// revoke), the record export, and the account changes (password, email, passkeys, authenticator).
// Doctor and admin actions keep the confirm steps their own screens already draw (not listed here).
// Google linking is not listed: it needs a fresh password sign-in, not a confirm step.

const ID = "[^/?#]+";
const ROUTES: readonly [method: string, rx: RegExp][] = [
  // patient API (patient.py)
  ["POST", new RegExp(`^/patient/${ID}/consents$`)],
  ["POST", new RegExp(`^/patient/consents/${ID}/withdraw$`)],
  ["POST", new RegExp(`^/patient/grants/${ID}/revoke$`)],
  ["POST", new RegExp(`^/patient/${ID}/family/invite$`)],
  ["POST", new RegExp(`^/patient/family/${ID}/scopes$`)],
  ["POST", new RegExp(`^/patient/family/${ID}/revoke$`)],
  // M10 track RX (rxnotify.py): prescription email consent, and opening a prescription from the email link
  ["PUT", new RegExp(`^/patient/${ID}/rx-email$`)],
  ["POST", /^\/rx-links\/redeem$/],
  // Message a Doctor (messaging.py): sharing health records in a conversation (only a send with files asks)
  ["POST", new RegExp(`^/threads/${ID}/messages$`)],
  // M1 API (app.py)
  ["POST", /^\/consents$/],
  ["POST", new RegExp(`^/consents/${ID}/withdraw$`)],
  ["POST", /^\/family-links$/],
  ["POST", new RegExp(`^/family-links/${ID}/scopes$`)],
  ["POST", new RegExp(`^/family-links/${ID}/revoke$`)],
  ["POST", new RegExp(`^/grants/${ID}/revoke$`)],
  ["GET", new RegExp(`^/patients/${ID}/fhir$`)],
  // account changes (accounts.py, app.py)
  ["POST", /^\/auth\/password\/change$/],
  ["POST", /^\/auth\/email\/change\/(start|verify)$/],
  ["POST", /^\/auth\/mfa\/(enrol|remove)$/],
  ["POST", /^\/auth\/passkeys\/register\/options$/],
  ["POST", new RegExp(`^/auth/passkeys/${ID}/remove$`)],
  // M10 INTEG: where a doctor's patients join a video visit (the $0 room link)
  ["POST", /^\/doctor\/video-link$/],
  // P5.L records library (records.py): sharing files with a doctor, and deleting a file for good (the server asks
  // for the step only with ?permanent=1, so a plain move to the bin never meets it)
  ["POST", /^\/documents\/share$/],
  ["DELETE", new RegExp(`^/documents/${ID}$`)],
  // M12: a platform admin's decision on a Work with Us or Partner with Us application (applications.py)
  ["POST", new RegExp(`^/admin/applications/${ID}/decision$`)],
  // P3: a clinic owner adds themself as a doctor of their clinic (admin.py self_doctor)
  ["POST", /^\/admin\/members\/self-doctor$/],
];

/** True when a refused call with step_up_required may be confirmed and repeated once. */
export function isStepUpRoute(method: string, path: string): boolean {
  const p = path.split("?")[0];
  const m = method.toUpperCase();
  return ROUTES.some(([rm, rx]) => rm === m && rx.test(p));
}
