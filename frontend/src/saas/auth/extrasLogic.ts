// M10 INTEG: what "Sign-in and calendar" (AccountExtras.tsx) may draw, read from the server's own answers.
import { createContext } from "react";
import { ApiError } from "../types";
import type { Requester, SessionTokens, SignInOptions } from "./accountsApi";
import { passkeysSupported } from "./authErrors";

/** The page's API client (HttpClient): requests, and taking the new tokens after a passkey is added. */
export interface IntegrationsClient extends Requester {
  adopt?(t: SessionTokens): void;
}
export const IntegrationsCtx = createContext<IntegrationsClient | null>(null);

export type Passkey = { id: string; label: string; created_at: string; last_used_at: string | null };
export type Cal = { connected: boolean; scopes: string[]; calendar_ready: boolean; needs_reconnect?: boolean };
export type Room = { saved: boolean; host: string | null };
export interface Available {
  passkeys: boolean;
  meet: boolean;
  calendar: Cal | null;
  room: Room | null;
}

const hidden = (e: unknown) => e instanceof ApiError && (e.status === 404 || e.status === 403 || e.status === 401);

/** What to draw: the switches from /auth/options, then the doctor-only sections from their own calls. */
export async function loadAvailable(h: Requester, tenantId?: string, canPasskey = passkeysSupported()): Promise<Available> {
  let opts: SignInOptions | null = null;
  try {
    opts = await h.request<SignInOptions>("GET", "/auth/options");
  } catch {
    opts = null;
  }
  const calendar = opts?.google_calendar ? await h.request<Cal>("GET", "/integrations/google-calendar", undefined, tenantId).catch((e) => (hidden(e) ? null : Promise.reject(e))) : null;
  const room = opts?.video_fallback === "doctor_link" ? await h.request<Room>("GET", "/doctor/video-link", undefined, tenantId).catch((e) => (hidden(e) ? null : Promise.reject(e))) : null;
  return { passkeys: !!opts?.passkeys?.enabled && canPasskey, meet: !!opts?.google_meet, calendar, room };
}

export const anything = (a: Available | null) => !!a && (a.passkeys || !!a.calendar || !!a.room);

/** Google's own consent page only (the calendar connect answer). */
export function consentPageOk(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && u.hostname === "accounts.google.com";
  } catch {
    return false;
  }
}

