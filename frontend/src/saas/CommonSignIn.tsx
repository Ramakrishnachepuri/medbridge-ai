// Common sign-in page of the review site (build:review only; it is the site root, index.html).
// One screen: email + password + 6-digit authenticator code, POST /api/v2/auth/review/login (the
// same call, cookie and CSRF handling as the per-page review sign-in), then GET /api/v2/me for the
// roles the server says this user holds. One role: go straight to its workspace page. Several: a
// chooser that lists only this user's own roles. The page address changes to the workspace page
// (history.replaceState with an allowlisted same-origin path from signinRoutes.ts, never from the
// URL) and that workspace opens in this document, so the session stays in memory exactly as on the
// per-page sign-in (nothing goes to localStorage or sessionStorage). Reloading that page shows its
// own per-page sign-in, as before. The server checks every request; this page only picks a page.
import { useEffect, useState } from "react";
import { btnPrimary, btnSecondary, Field, inputCls, Notice } from "../app/ui/kit";
import { HttpClient } from "./http";
import { DEST_TITLE, type Dest, destinationsFor, hrefFor } from "./signinRoutes";
import { destLabel, SIGNIN_LANGS, type SignInLang, signInErrorText, st } from "./signinText";
import type { Me } from "./types";
import { SwitchableWorkspace } from "./WorkspaceView";

type State = { kind: "form" } | { kind: "choose"; me: Me; dests: Dest[] } | { kind: "none"; me: Me } | { kind: "open"; me: Me; dest: Dest };

function Brand() {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" className="shrink-0 text-brand-600">
        <path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3z" />
        <path d="M9 12l2 2 4-4" />
      </svg>
      <span className="text-[19px] font-semibold text-brand-600" data-testid="signin-brand">MedBridge</span>
      <span className="text-[13px] text-muted">Powered by RSPRS AI</span>
    </div>
  );
}

export default function CommonSignIn() {
  const [client] = useState(() => new HttpClient());
  const [lang, setLang] = useState<SignInLang>("en");
  const [state, setState] = useState<State>({ kind: "form" });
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
    document.documentElement.lang = "en";
    setState({ kind: "open", me, dest });
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      await client.reviewLogin(email.trim(), password, code.replace(/\s+/g, ""));
      const me = await client.me();
      const dests = destinationsFor(me);
      setPassword("");
      setCode("");
      if (dests.length === 1) open(me, dests[0]);
      else if (dests.length === 0) setState({ kind: "none", me });
      else setState({ kind: "choose", me, dests });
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
    );
  }

  return (
    <main className="mx-auto w-full max-w-[1040px] px-3 py-6 sm:px-4">
      <div className="mx-auto grid max-w-[460px] gap-4 rounded-[16px] border border-brand-200 bg-white p-4 sm:p-5" data-testid="review-common-signin">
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
      </div>
    </main>
  );
}
