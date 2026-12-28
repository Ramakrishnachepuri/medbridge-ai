// Open pilot (2026-12-27): the Cloudflare Turnstile check (free) on every screen whose step can create an account:
// the create screen and, since P1 (2026-12-28), the Work with Us / Partner with Us box (signin.html?join=). It shows
// only when the server asks for it (options.turnstile, SAAS_TURNSTILE_SECRET set) AND this web build has a site key
// (VITE_TURNSTILE_SITE_KEY, which also adds Cloudflare to the page CSP: src/build/csp.ts). With neither set,
// nothing loads and nothing changes. The token goes only with the steps that can create an account.
//
// P1 (D2, D3, owner-approved assessment 2026-12-28): a token is single use. The step that sends it spends it
// (accountsApi), and this box then resets the widget so a new token comes for the next press. Buttons wait for a
// token (useTurnstileToken). An expired token refreshes by itself; a widget error resets it once by itself, then
// says so with a Try again button; a script that does not load in 15 seconds says the same. Never stuck, never
// bypassed: without a token the server refuses the step (fail closed).
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { onTurnstileSpent, onTurnstileToken, setTurnstileToken, turnstileTokenNow } from "./accountsApi";

export const TURNSTILE_SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
/** P1: how long the Cloudflare script may take to load before the box says it did not load. */
export const TURNSTILE_LOAD_MS = 15_000;

type RenderOptions = {
  sitekey: string;
  language?: string;
  "refresh-expired"?: "auto" | "manual" | "never";
  callback(t: string): void;
  "expired-callback"(): void;
  "error-callback"(): void;
};
type TurnstileApi = { render(el: HTMLElement, o: RenderOptions): string; reset?(id: string): void; remove?(id: string): void };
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
  loading ??= new Promise<TurnstileApi>((ok, no) => {
    const s = document.createElement("script");
    s.src = TURNSTILE_SCRIPT;
    s.async = true;
    s.onload = () => (window.turnstile ? ok(window.turnstile) : no(new Error("turnstile")));
    s.onerror = () => no(new Error("turnstile"));
    document.head.appendChild(s);
  }).catch((e: unknown) => {
    loading = null; // Try again loads the script again
    throw e;
  });
  return loading;
}

/** The token the widget on screen holds now ("" while it is still checking, or after a step used it). */
export function useTurnstileToken(): string {
  return useSyncExternalStore(onTurnstileToken, turnstileTokenNow, turnstileTokenNow);
}

/** Is the check needed on this screen? (the server asks for it, the build has a key, not an invitation link) */
export function turnstileNeeded(asked: boolean, siteKey = turnstileSiteKey()): boolean {
  return asked && !!siteKey;
}

export interface TurnstileWords {
  label: string;
  checking: string;
  failed: string;
  tryAgain: string;
}

/** Renders the check when it is needed; otherwise nothing. */
export function TurnstileBox({ needed, lang, words, siteKey = turnstileSiteKey() }: { needed: boolean; lang: string; words: TurnstileWords; siteKey?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const on = needed && !!siteKey;
  const token = useTurnstileToken();
  const [failed, setFailed] = useState(false);
  const [round, setRound] = useState(0); // Try again: a fresh render (and a fresh script load if it failed)
  useEffect(() => {
    setTurnstileToken("");
    setFailed(false);
    if (!on || !box.current) return;
    let id: string | null = null;
    let live = true;
    let autoRetried = false;
    let api: TurnstileApi | null = null;
    const reset = () => {
      setTurnstileToken("");
      if (id && api?.reset) api.reset(id);
    };
    const timer = setTimeout(() => {
      if (live && !id) setFailed(true); // the script did not load in time (slow network, blocked)
    }, TURNSTILE_LOAD_MS);
    const offSpent = onTurnstileSpent(() => {
      if (live) reset(); // a step used the token: run the check again for the next press
    });
    void load()
      .then((a) => {
        if (!live || !box.current) return;
        api = a;
        id = a.render(box.current, {
          sitekey: siteKey,
          language: lang,
          "refresh-expired": "auto",
          callback: (t) => {
            if (!live) return;
            setFailed(false);
            setTurnstileToken(t);
          },
          "expired-callback": () => {
            if (live) reset(); // a token is good for a few minutes only: get a new one, nothing to press
          },
          "error-callback": () => {
            if (!live) return;
            setTurnstileToken("");
            if (!autoRetried) {
              autoRetried = true;
              if (id && api?.reset) api.reset(id);
            } else setFailed(true);
          },
        });
      })
      .catch(() => {
        if (!live) return;
        setTurnstileToken("");
        setFailed(true);
      });
    return () => {
      live = false;
      clearTimeout(timer);
      offSpent();
      setTurnstileToken("");
      if (id && window.turnstile?.remove) window.turnstile.remove(id);
    };
  }, [on, siteKey, lang, round]);
  if (!on) return null;
  return (
    <div className="mb-3.5">
      <div ref={box} aria-label={words.label} data-testid="auth-turnstile" data-ready={token ? "yes" : "no"} />
      {failed ? (
        <div className="mt-2 grid gap-2" role="alert" data-testid="auth-turnstile-failed">
          <p className="m-0 text-[15px] text-[#800020]">{words.failed}</p>
          <button type="button" className="inline-flex min-h-11 items-center justify-center rounded-[10px] border border-[#800020] px-4 text-[15px] font-semibold text-[#800020] hover:bg-[#f9eef1]" onClick={() => setRound((r) => r + 1)} data-testid="auth-turnstile-reload">
            {words.tryAgain}
          </button>
        </div>
      ) : !token ? (
        <p className="m-0 mt-1 text-[14px] text-[#5f6166]" role="status" aria-live="polite" data-testid="auth-turnstile-checking">
          {words.checking}
        </p>
      ) : null}
    </div>
  );
}
