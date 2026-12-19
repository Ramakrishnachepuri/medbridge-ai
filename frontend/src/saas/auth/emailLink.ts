// M10 final, links track: the links in the account emails open a SaaS workspace page (never the site root,
// which is the frozen v1.1.1 app on production):
//   <page>#/create/verify?t=<token>    confirm the email of a new account (POST /auth/register/verify)
//   <page>#/forgot/reset?t=<token>     set a new password (POST /auth/password/reset)
//   <page>#/recovery/cancel?t=<token>  cancel a waiting account recovery (POST /auth/recovery/cancel)
// The page (WorkspaceSignIn) reads the fragment once and clears it from the address bar at once; the token
// is sent only in a request body. The confirm and reset links also need the flow id that the asking page
// holds in memory (a forwarded link alone is useless; nothing is kept in browser storage), so the page the
// link opened asks the other MedBridge tabs of this browser for it over a same-origin BroadcastChannel, and
// only a tab showing that flow answers. Pure parsing and the channel live here; the screens are in
// AuthScreens.tsx.

export type EmailLinkKind = "verify" | "reset" | "recovery_cancel";
export interface EmailLink {
  kind: EmailLinkKind;
  token: string;
}

const PATHS: Readonly<Record<string, EmailLinkKind>> = Object.freeze({ "create/verify": "verify", "forgot/reset": "reset", "recovery/cancel": "recovery_cancel" });

/** The email link in a page fragment: one of the three fixed paths with a plausible token, nothing else. */
export function emailLinkFromHash(hash: string): EmailLink | undefined {
  const m = /^#\/(create\/verify|forgot\/reset|recovery\/cancel)\?t=([A-Za-z0-9_-]{16,200})$/.exec(hash);
  if (!m || !Object.prototype.hasOwnProperty.call(PATHS, m[1])) return undefined;
  return { kind: PATHS[m[1]], token: m[2] };
}

/** Which flow a link continues: an account being created, or a password being reset. */
export type FlowPurpose = "register" | "reset";
export const purposeOf = (k: EmailLinkKind): FlowPurpose | undefined => (k === "verify" ? "register" : k === "reset" ? "reset" : undefined);

export const CHANNEL = "medbridge-email-link";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NONCE = /^[A-Za-z0-9]{16,64}$/;

/** The part of BroadcastChannel this needs (tests pass a fake). */
export interface LinkChannel {
  postMessage(m: unknown): void;
  close(): void;
  onmessage: ((e: { data: unknown }) => void) | null;
}
export type ChannelFactory = () => LinkChannel | null;
export const browserChannel: ChannelFactory = () => (typeof BroadcastChannel === "function" ? (new BroadcastChannel(CHANNEL) as unknown as LinkChannel) : null);

const nonce = () => {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
};

/** Ask the other tabs for the flow id of this purpose; undefined when none answers in time. The token is never sent. */
export function askFlow(purpose: FlowPurpose, timeoutMs = 2500, open: ChannelFactory = browserChannel): Promise<string | undefined> {
  const ch = open();
  if (!ch) return Promise.resolve(undefined);
  const id = nonce();
  return new Promise((resolve) => {
    const done = (v: string | undefined) => {
      clearTimeout(timer);
      ch.onmessage = null;
      ch.close();
      resolve(v);
    };
    const timer = setTimeout(() => done(undefined), timeoutMs);
    ch.onmessage = (e) => {
      const d = e.data as { type?: unknown; purpose?: unknown; id?: unknown; flow_id?: unknown } | null;
      if (d && d.type === "flow" && d.purpose === purpose && d.id === id && typeof d.flow_id === "string" && UUID.test(d.flow_id)) done(d.flow_id);
    };
    ch.postMessage({ type: "ask", purpose, id });
  });
}

/** While a screen shows a flow, answer the tab a link opened; onAsked runs after each answer. Returns the stop function. */
export function answerFlow(purpose: FlowPurpose, flowId: string, onAsked: () => void, open: ChannelFactory = browserChannel): () => void {
  const ch = UUID.test(flowId) ? open() : null;
  if (!ch) return () => {};
  ch.onmessage = (e) => {
    const d = e.data as { type?: unknown; purpose?: unknown; id?: unknown } | null;
    if (!d || d.type !== "ask" || d.purpose !== purpose || typeof d.id !== "string" || !NONCE.test(d.id)) return;
    ch.postMessage({ type: "flow", purpose, id: d.id, flow_id: flowId });
    onAsked();
  };
  return () => {
    ch.onmessage = null;
    ch.close();
  };
}
