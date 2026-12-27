// Open pilot (2026-12-27): the OPTIONAL Cloudflare Turnstile check (free) on the create screen. It shows only when
// the server asks for it (options.turnstile, SAAS_TURNSTILE_SECRET set) AND this web build has a site key
// (VITE_TURNSTILE_SITE_KEY, which also adds Cloudflare to the page CSP: src/build/csp.ts). With neither set,
// nothing loads and nothing changes. The token goes only with the steps that can create an account.
import { useEffect, useRef } from "react";
import { setTurnstileToken } from "./accountsApi";

export const TURNSTILE_SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

type TurnstileApi = { render(el: HTMLElement, o: { sitekey: string; language?: string; callback(t: string): void; "expired-callback"(): void; "error-callback"(): void }): string; remove?(id: string): void };
declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

export function turnstileSiteKey(): string {
  return String((import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined) ?? "").trim();
}

let loading: Promise<TurnstileApi> | null = null;
function load(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  loading ??= new Promise((ok, no) => {
    const s = document.createElement("script");
    s.src = TURNSTILE_SCRIPT;
    s.async = true;
    s.onload = () => (window.turnstile ? ok(window.turnstile) : no(new Error("turnstile")));
    s.onerror = () => no(new Error("turnstile"));
    document.head.appendChild(s);
  });
  return loading;
}

/** Renders the check when it is needed; otherwise nothing. */
export function TurnstileBox({ needed, lang, label, siteKey = turnstileSiteKey() }: { needed: boolean; lang: string; label: string; siteKey?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const on = needed && !!siteKey;
  useEffect(() => {
    setTurnstileToken("");
    if (!on || !box.current) return;
    let id: string | null = null;
    let live = true;
    void load()
      .then((api) => {
        if (!live || !box.current) return;
        id = api.render(box.current, {
          sitekey: siteKey,
          language: lang,
          callback: (t) => setTurnstileToken(t),
          "expired-callback": () => setTurnstileToken(""),
          "error-callback": () => setTurnstileToken(""),
        });
      })
      .catch(() => setTurnstileToken(""));
    return () => {
      live = false;
      setTurnstileToken("");
      if (id && window.turnstile?.remove) window.turnstile.remove(id);
    };
  }, [on, siteKey, lang]);
  if (!on) return null;
  return <div ref={box} className="mb-3.5" aria-label={label} data-testid="auth-turnstile" />;
}
