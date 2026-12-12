// Hash routing (#/report/new). Works on GitHub Pages with refresh, deep links and the Back button,
// because the server only ever sees / (the site root).
import { useEffect, useState } from "react";

export type Route =
  | { name: "welcome" }
  | { name: "onboarding"; next: string }
  | { name: "home" }
  | { name: "family" }
  | { name: "profile-new" }
  | { name: "profile-edit"; id: string }
  | { name: "reports" }
  | { name: "report-new"; method: "pdf" | "image" | "manual" | null }
  | { name: "report"; id: string }
  | { name: "timeline" }
  | { name: "medicines" }
  | { name: "ask" }
  | { name: "doctor" }
  | { name: "privacy" }
  | { name: "data" }
  | { name: "proto"; page: ProtoPage; sub: string[]; params: Record<string, string> }
  | { name: "not-found" };

/** v2 prototype screens (src/app/proto). */
export const PROTO_PAGES = ["consult", "rx", "inbox", "my-medicines", "care-journey", "passport", "labs", "family-connect", "voice", "global", "dashboard", "whats-real", "about", "notifications", "account", "w"] as const;
export type ProtoPage = (typeof PROTO_PAGES)[number];

export function parseHash(hash: string): Route {
  const path = hash.replace(/^#/, "").replace(/\/+$/, "") || "/";
  const [p, q = ""] = path.split("?");
  const parts = p.split("/").filter(Boolean);
  const params = new URLSearchParams(q);
  switch (parts[0]) {
    case undefined:
      return { name: "home" };
    case "welcome":
      return { name: "welcome" };
    case "start": {
      // first profile (onboarding); `next` is the page the person was heading to
      const n = params.get("next") ?? "/";
      return parts.length === 1 ? { name: "onboarding", next: n.startsWith("/") && !n.startsWith("//") && !n.startsWith("/start") ? n : "/" } : { name: "not-found" };
    }
    case "family":
      if (parts[1] === "new") return { name: "profile-new" };
      if (parts[1] && parts[2] === "edit") return { name: "profile-edit", id: decodeURIComponent(parts[1]) };
      return parts.length === 1 ? { name: "family" } : { name: "not-found" };
    case "reports":
      if (parts[1] === "new") {
        const m = params.get("method");
        return { name: "report-new", method: m === "pdf" || m === "image" || m === "manual" ? m : null };
      }
      if (parts[1]) return { name: "report", id: decodeURIComponent(parts[1]) };
      return { name: "reports" };
    case "timeline":
    case "medicines":
    case "ask":
    case "doctor":
    case "privacy":
    case "data":
      return parts.length === 1 ? { name: parts[0] } : { name: "not-found" };
    default:
      if ((PROTO_PAGES as readonly string[]).includes(parts[0])) return { name: "proto", page: parts[0] as ProtoPage, sub: parts.slice(1).map(decodeURIComponent), params: Object.fromEntries(params.entries()) };
      return { name: "not-found" };
  }
}

export const href = (path: string) => `#${path}`;
export function navigate(path: string, replace = false) {
  // Absolute, from the document's own address: inside an about:srcdoc frame a bare "#/x" would
  // resolve against the parent page's address and load that page instead.
  const url = `${location.href.replace(/#.*$/, "")}#${path}`;
  try {
    if (replace) history.replaceState(null, "", url);
    else history.pushState(null, "", url);
  } catch {
    // Some sandboxed frames refuse the History API: a plain hash change still routes (and fires hashchange).
    try {
      location.hash = path;
    } catch {
      /* ignore */
    }
    return;
  }
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseHash(location.hash));
  useEffect(() => {
    const on = () => setRoute(parseHash(location.hash));
    window.addEventListener("hashchange", on);
    window.addEventListener("popstate", on);
    return () => {
      window.removeEventListener("hashchange", on);
      window.removeEventListener("popstate", on);
    };
  }, []);
  return route;
}
