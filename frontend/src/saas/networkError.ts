// M9 (booking "Failed to fetch" RCA): when the browser cannot reach the API at all (offline, DNS,
// TLS, or a CORS refusal, which browsers report only as a TypeError such as "Failed to fetch",
// "NetworkError when attempting to fetch resource." or "Load failed"), people see plain words in the
// language they chose, never the browser's raw text. The language is the page's <html lang>, which the
// sign-in page and the workspaces keep in step with their language picker.
import { ApiError } from "./types";

export const NETWORK_MESSAGES = {
  en: "We couldn't reach MedBridge. Check your connection and try again.",
  te: "MedBridge ను చేరుకోలేకపోయాము. మీ ఇంటర్నెట్ కనెక్షన్‌ను చూసి మళ్లీ ప్రయత్నించండి.",
  hi: "MedBridge से जुड़ नहीं पाए। अपना इंटरनेट कनेक्शन जाँचें और फिर से कोशिश करें।",
} as const;

export function pageLang(): keyof typeof NETWORK_MESSAGES {
  const l = (typeof document !== "undefined" ? document.documentElement.lang : "en").slice(0, 2).toLowerCase();
  return l === "te" || l === "hi" ? l : "en";
}

export function networkError(cause?: unknown): ApiError {
  const e = new ApiError(0, "network", NETWORK_MESSAGES[pageLang()]);
  (e as { cause?: unknown }).cause = cause;
  return e;
}

// M10 docfix (second hypothesis): the review API runs on a free instance that sleeps after 15 idle minutes
// and takes about a minute to wake, and a process that drops a request makes the host answer 502. Those
// answers are the host's own page, not MedBridge JSON, so before this they showed the generic "Something
// went wrong". A reply that is not MedBridge JSON (502/503/504, or any HTML page), a server error without
// a message, and a read that gets no answer in time now each say what happened in plain words.
export const UNAVAILABLE_MESSAGES = {
  en: "MedBridge is starting up or busy right now. Please wait a minute and try again.",
  te: "MedBridge ఇప్పుడు ప్రారంభమవుతోంది లేదా బిజీగా ఉంది. దయచేసి ఒక నిమిషం ఆగి మళ్లీ ప్రయత్నించండి.",
  hi: "MedBridge अभी शुरू हो रहा है या व्यस्त है। कृपया एक मिनट रुककर फिर से कोशिश करें।",
} as const;

export const SERVER_PROBLEM_MESSAGES = {
  en: "MedBridge could not finish this just now. Please try again in a minute.",
  te: "MedBridge ఇప్పుడు దీన్ని పూర్తి చేయలేకపోయింది. దయచేసి ఒక నిమిషం తర్వాత మళ్లీ ప్రయత్నించండి.",
  hi: "MedBridge अभी यह पूरा नहीं कर पाया। कृपया एक मिनट बाद फिर से कोशिश करें।",
} as const;

export const SLOW_MESSAGES = {
  en: "MedBridge is taking too long to answer. It may be starting up. Please wait a minute and try again.",
  te: "MedBridge సమాధానం ఇవ్వడానికి చాలా సమయం తీసుకుంటోంది. అది ప్రారంభమవుతూ ఉండవచ్చు. దయచేసి ఒక నిమిషం ఆగి మళ్లీ ప్రయత్నించండి.",
  hi: "MedBridge जवाब देने में बहुत समय ले रहा है। शायद यह शुरू हो रहा है। कृपया एक मिनट रुककर फिर से कोशिश करें।",
} as const;

export const GENERIC_MESSAGES = {
  en: "Something went wrong. Please try again.",
  te: "ఏదో తప్పు జరిగింది. దయచేసి మళ్లీ ప్రయత్నించండి.",
  hi: "कुछ गड़बड़ हो गई। कृपया फिर से कोशिश करें।",
} as const;

/** How long a read (GET) waits for an answer before it says so (a sleeping review API wakes in about a minute). */
export const READ_TIMEOUT_MS = 60_000;

/** fetch, but a request that never got a response becomes ApiError(0, "network", plain words), and with
 * timeoutMs one that gets no answer in that time becomes ApiError(0, "timeout", plain words). */
export async function safeFetch(url: string, init: RequestInit, timeoutMs?: number): Promise<Response> {
  const ctl = timeoutMs && !init.signal ? new AbortController() : null;
  let timedOut = false;
  const timer = ctl
    ? setTimeout(() => {
        timedOut = true;
        ctl.abort();
      }, timeoutMs)
    : null;
  try {
    return await fetch(url, ctl ? { ...init, signal: ctl.signal } : init);
  } catch (e) {
    if (timedOut) {
      const t = new ApiError(0, "timeout", SLOW_MESSAGES[pageLang()]);
      (t as { cause?: unknown }).cause = e;
      throw t;
    }
    if (e instanceof DOMException && e.name === "AbortError") throw e;
    throw networkError(e);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** The body of an API answer: MedBridge JSON, or null when the answer is not JSON (a host page, plain text, empty). */
export async function readJson(r: Response): Promise<Record<string, unknown> | null> {
  const type = r.headers?.get?.("content-type") ?? "";
  if (/text\/html/i.test(type)) return null;
  try {
    const d = (await r.json()) as unknown;
    return d && typeof d === "object" ? (d as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** The error for an answer that is not OK (or OK but not MedBridge JSON). Null when it is a normal answer. */
export function answerError(r: Response, data: Record<string, unknown> | null): ApiError | null {
  const lang = pageLang();
  const gateway = r.status === 502 || r.status === 503 || r.status === 504;
  if (data === null && (gateway || r.status === 0 || (r.ok && /text\/html/i.test(r.headers?.get?.("content-type") ?? "")))) {
    return new ApiError(r.status, "unavailable", UNAVAILABLE_MESSAGES[lang]);
  }
  if (r.ok) return null;
  // UAT QA D1: the API writes its messages in English; a server-side failure (5xx) in Telugu or Hindi says what
  // happened in the person's language instead of the server's English line (the error code is kept)
  if (r.status >= 500 && lang !== "en") return new ApiError(r.status, String(data?.error ?? (gateway ? "unavailable" : "server_error")), gateway ? UNAVAILABLE_MESSAGES[lang] : SERVER_PROBLEM_MESSAGES[lang]);
  if (typeof data?.message === "string" && data.message) return new ApiError(r.status, String(data.error ?? "error"), data.message);
  if (gateway) return new ApiError(r.status, String(data?.error ?? "unavailable"), UNAVAILABLE_MESSAGES[lang]);
  if (r.status >= 500) return new ApiError(r.status, String(data?.error ?? "server_error"), SERVER_PROBLEM_MESSAGES[lang]);
  return new ApiError(r.status, String(data?.error ?? "error"), GENERIC_MESSAGES[lang]);
}
