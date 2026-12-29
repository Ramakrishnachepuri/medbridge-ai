// P2 (owner-approved assessment 2026-12-28, section 2, decision 6): the home page says whether new accounts are open,
// read from the server's public GET /api/v2/auth/options (no secret, no address, no counts) instead of a fixed
// "invitation only" line. Four answers: open (the open pilot, until its end date in India time), open (public
// registration with no end date), by invitation, closed. While the answer is not in yet (the free API may be waking
// up) the line says it is checking; after the wake tries it says it could not check, and Get started still works.
// The same call starts waking the API before the person presses Get started or Sign in (assessment section 12).
import { READ_TIMEOUT_MS, safeFetch } from "../networkError";
import { ApiError } from "../types";
import { withWake } from "../wake";
import { pilotEndDate } from "../auth/pilotDate";

/** The part of GET /auth/options the home page reads (older servers may leave fields out). */
export interface PublicOptions {
  registration?: "off" | "invite" | "public";
  open_pilot?: boolean;
  open_pilot_until?: string | null;
  invite_pilot?: boolean;
  patient_signup_window?: boolean;
  professional_onboarding?: boolean;
  email_code_signin?: boolean;
  google?: { enabled?: boolean };
  applications?: { doctor?: boolean; clinic?: boolean };
}

export type RegStatus = { state: "checking" } | { state: "unknown" } | { state: "open"; until: string } | { state: "public" } | { state: "invite" } | { state: "closed" };

/** What the status line says for a server answer (null: the server answered that it has no options here). */
export function statusOf(o: PublicOptions | null): RegStatus {
  if (!o) return { state: "closed" };
  if (o.open_pilot === true) return { state: "open", until: pilotEndDate(o.open_pilot_until) };
  if (o.registration === "public") return { state: "public" };
  if (o.registration === "invite" || o.invite_pilot === true || o.patient_signup_window === true) return { state: "invite" };
  return { state: "closed" };
}

const API = ((import.meta.env.VITE_API_BASE as string | undefined) ?? "").trim().replace(/\/+$/, "");
type Fetch = (u: string, i?: RequestInit) => Promise<Response>;

/** One read of the public options. A gateway page, no connection or no answer in time throws (wake.ts tries again);
 * a 404 (a server without options) is a real answer: null. */
export async function readOptions(f?: Fetch): Promise<PublicOptions | null> {
  const get = f ?? ((u: string, i?: RequestInit) => safeFetch(u, i ?? {}, READ_TIMEOUT_MS));
  const r = await get(`${API}/api/v2/auth/options`, { credentials: "omit" });
  if (r.status >= 500) throw new ApiError(r.status, "unavailable", "");
  if (!r.ok) return null;
  try {
    return (await r.json()) as PublicOptions;
  } catch {
    throw new ApiError(r.status, "unavailable", ""); // a host page instead of MedBridge's answer: still waking
  }
}

/** The options with the wake tries (about a minute); throws after the last try. */
export function readOptionsAwake(live: () => boolean, f?: Fetch, sleep?: (ms: number) => Promise<void>): Promise<PublicOptions | null> {
  return withWake(() => readOptions(f), { live, sleep });
}
