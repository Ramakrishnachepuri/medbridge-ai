// Common sign-in page of the review site (build:review only; it is the site root, index.html).
// One screen: email + password + 6-digit authenticator code, POST /api/v2/auth/review/login (the
// same call, cookie and CSRF handling as the per-page review sign-in), then GET /api/v2/me for the
// roles the server says this user holds. One role: go straight to its workspace page. Several: a
// chooser that lists only this user's own roles. The page address changes to the workspace page
// (history.replaceState with an allowlisted same-origin path from signinRoutes.ts, never from the
// URL) and that workspace opens in this document. The server checks every request; this page only
// picks a page.
// M9 DEC-7: the access token and CSRF value stay in memory only (nothing goes to localStorage,
// sessionStorage or IndexedDB). A reload continues the session through the httpOnly refresh cookie
// (HttpClient.resume): the workspace page opens again signed in, and this root page sends a person who
// is still signed in to their workspace (or the chooser), exactly as after signing in.
import { useEffect, useState } from "react";
import { btnPrimary, btnSecondary, Field, inputCls, Notice } from "./ui/kit";
import { HttpClient } from "./http";
import { DEST_TITLE, type Dest, destinationsFor, hrefFor } from "./signinRoutes";
import { rememberLang, storedLang } from "./shell/prefs";
import { destLabel, SIGNIN_LANGS, type SignInLang, signInErrorText, st } from "./signinText";
import type { Me } from "./types";
import { type Lang } from "./shell/i18n";
import { ShellIcon } from "./shell/icons";
import { Waves } from "./shell/ui";
import { tl } from "./landing/landingText";
import { SwitchableWorkspace } from "./WorkspaceView";
import { AccountSecurityCtx, httpAccountSecurity } from "./shell/accountSecurity";

type State = { kind: "checking" } | { kind: "form" } | { kind: "choose"; me: Me; dests: Dest[] } | { kind: "none"; me: Me } | { kind: "open"; me: Me; dest: Dest };

function Brand() {
  return (
    <div className="flex flex-wrap items-center gap-2.5">
      <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-[13px] bg-gradient-to-br from-brand-500 to-brand-700 text-white">
        <ShellIcon name="heartPulse" size={26} />
      </span>
      <span className="flex flex-col leading-tight">
        <span className="text-[22px] font-bold text-brand-600" data-testid="signin-brand">MedBridge</span>
      </span>
    </div>
  );
}

/** M9: the burgundy welcome panel beside the sign-in form (wide screens only; shapes, no photos). */
function WelcomePanel({ lang }: { lang: SignInLang }) {
  const l: Lang = lang === "te" || lang === "hi" ? lang : "en";
  return (
    <aside className="relative hidden overflow-hidden rounded-[24px] bg-gradient-to-br from-brand-600 to-brand-800 p-8 text-white lg:flex lg:flex-col lg:justify-between" data-testid="signin-welcome">
      <Waves className="pointer-events-none absolute inset-0 h-full w-full opacity-30" />
      <div className="relative grid gap-3">
        <p className="m-0 text-[32px] font-bold leading-tight">{tl(l, "heroTitle")}</p>
        <p className="m-0 text-[16px] text-white">{tl(l, "heroNote")}</p>
      </div>
      <ul className="relative m-0 grid list-none gap-2 p-0 text-[15px]">
        {(["patientsLine", "doctorsLine", "clinicsLine", "familyLine"] as const).map((k) => (
          <li key={k} className="flex items-center gap-2"><span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-white/20"><ShellIcon name="check" size={14} /></span>{tl(l, k)}</li>
        ))}
      </ul>
    </aside>
  );
}

export default function CommonSignIn() {
  const [client] = useState(() => new HttpClient());
  // M9 DEC-7: Sign out on other devices, in every workspace header (shell/OtherDevices.tsx)
  const [security] = useState(() => httpAccountSecurity(client));
  // M10 Phase 1 (FUNC-16): one language from the landing page through sign-in to the workspace (stored on this device)
  const [lang, setLangState] = useState<SignInLang>(() => storedLang() ?? "en");
  const setLang = (l: SignInLang) => (rememberLang(l), setLangState(l));
  const [state, setState] = useState<State>({ kind: "checking" });
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    document.documentElement.lang = SIGNIN_LANGS.find((l) => l.id === lang)?.htmlLang ?? "en";
  }, [lang]);

  const open = (me: Me, dest: Dest) => {
    window.history.replaceState(null, "", hrefFor(dest));
    document.title = `MedBridge review: ${DEST_TITLE[dest.id]} workspace`;
    setState({ kind: "open", me, dest });
  };

  const land = (me: Me) => {
    const dests = destinationsFor(me);
    if (dests.length === 1) open(me, dests[0]);
    else if (dests.length === 0) setState({ kind: "none", me });
    else setState({ kind: "choose", me, dests });
  };

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        // review sessions are always past the authenticator (password + code together); anything else
        // shows the form
        if ((await client.resume()) && (client.mfaState === "done" || client.mfaState === "not_required")) {
          const me = await client.me();
          if (live) land(me);
          return;
        }
      } catch {
        /* no session to continue */
      }
      if (live) setState((s) => (s.kind === "checking" ? { kind: "form" } : s));
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      await client.reviewLogin(email.trim(), password, code.replace(/\s+/g, ""));
      const me = await client.me();
      setPassword("");
      setCode("");
      land(me);
    } catch (x) {
      setErr(x ?? new Error("failed"));
      setCode("");
    } finally {
      setBusy(false);
    }
  };

  const signOut = async () => {
    try {
      await client.signOut();
    } finally {
      window.location.assign("/"); // fixed: back to this sign-in page
    }
  };

  if (state.kind === "open") {
    return (
      <AccountSecurityCtx.Provider value={security}>
        <SwitchableWorkspace
          client={client}
          me={state.me}
          ws={state.dest.ws}
          section={state.dest.section}
          onSignOut={signOut}
          updateUrl={(d) => {
            window.history.replaceState(null, "", hrefFor(d));
            document.title = `MedBridge review: ${DEST_TITLE[d.id]} workspace`;
          }}
        />
      </AccountSecurityCtx.Provider>
    );
  }

  return (
    <main className="min-h-[calc(100vh-40px)] bg-gradient-to-br from-brand-50 via-white to-brand-100 px-3 py-6 sm:px-4 lg:py-10">
      <div className="mx-auto grid max-w-[1040px] gap-6 lg:grid-cols-[minmax(0,1fr)_460px]">
      <WelcomePanel lang={lang} />
      <div className="mx-auto grid w-full max-w-[460px] content-start gap-4 rounded-[22px] border border-brand-200 bg-white p-4 shadow-[0_24px_48px_-28px_rgba(128,0,32,0.55)] sm:p-6" data-testid="review-common-signin">
        <Brand />
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label={st(lang, "language")} data-testid="signin-lang">
          <span className="text-[14px] text-muted">{st(lang, "language")}:</span>
          {SIGNIN_LANGS.map((l) => (
            <button
              key={l.id}
              type="button"
              lang={l.htmlLang}
              aria-pressed={lang === l.id}
              onClick={() => setLang(l.id)}
              className={`min-h-11 rounded-full border px-3 text-[15px] font-semibold ${lang === l.id ? "border-accent bg-accent text-white" : "border-ink/25 bg-white text-ink"}`}
              data-testid={`signin-lang-${l.id}`}
            >
              {l.label}
            </button>
          ))}
        </div>
        {lang !== "en" ? (
          <p className="text-[13px] text-muted" data-testid="signin-ai-note">{st(lang, "aiNote")}</p>
        ) : null}

        {state.kind === "checking" ? (
          <p className="m-0 text-[15px] text-muted" role="status" aria-live="polite" data-testid="session-check">
            {st(lang, "checking")}
          </p>
        ) : null}
        {state.kind === "form" ? (
          <>
            <h1 className="text-[24px] font-semibold text-ink">{st(lang, "title")}</h1>
            <p className="text-[15px] text-muted">{st(lang, "subtitle")}</p>
            {err ? (
              <Notice kind="error" testId="review-signin-error">
                <span role="alert">{signInErrorText(lang, err)}</span>
              </Notice>
            ) : null}
            <form className="grid gap-3" onSubmit={submit} noValidate>
              <Field label={st(lang, "email")}>
                {(id) => <input id={id} className={inputCls} type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} data-testid="review-email" />}
              </Field>
              <Field label={st(lang, "password")}>
                {(id) => <input id={id} className={inputCls} type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} data-testid="review-password" />}
              </Field>
              <Field label={st(lang, "code")}>
                {(id) => (
                  <input id={id} className={inputCls} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]*" maxLength={8} required value={code} onChange={(e) => setCode(e.target.value)} data-testid="review-code" />
                )}
              </Field>
              <button className={btnPrimary} disabled={busy || !email || !password || !code} data-testid="review-submit">
                {busy ? st(lang, "busy") : st(lang, "submit")}
              </button>
              <p className="text-[14px] text-muted">{st(lang, "invite")}</p>
            </form>
          </>
        ) : null}

        {state.kind === "choose" ? (
          <section className="grid gap-3" aria-labelledby="choose-title" data-testid="role-chooser">
            <h1 id="choose-title" className="text-[24px] font-semibold text-ink">{st(lang, "chooseTitle")}</h1>
            <p className="text-[15px] text-muted">{st(lang, "chooseHelp")}</p>
            <ul className="grid gap-2">
              {state.dests.map((d) => (
                <li key={d.id}>
                  <button type="button" className={`${btnSecondary} w-full`} onClick={() => open(state.me, d)} data-testid={`choose-${d.id}`}>
                    {destLabel(lang, d.id)}
                  </button>
                </li>
              ))}
            </ul>
            <button type="button" className="justify-self-start text-[15px] font-semibold text-accent underline" onClick={signOut} data-testid="signin-signout">
              {st(lang, "signOut")}
            </button>
          </section>
        ) : null}

        {state.kind === "none" ? (
          <div className="grid gap-3" data-testid="signin-no-role">
            <Notice kind="warning">{st(lang, "noRole")}</Notice>
            <button type="button" className={btnSecondary} onClick={signOut} data-testid="signin-signout">
              {st(lang, "signOut")}
            </button>
          </div>
        ) : null}
        <a href="/welcome.html" className="justify-self-start text-[15px] font-semibold text-brand-600 underline" data-testid="signin-about">{st(lang, "about")}</a>
      </div>
      </div>
    </main>
  );
}
