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

/** fetch, but a request that never got a response becomes ApiError(0, "network", plain words). */
export async function safeFetch(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") throw e;
    throw networkError(e);
  }
}
