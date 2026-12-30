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
import { Notice } from "./ui/kit";
import { joinPage, pageJoinIntent } from "./auth/join";
import { applyHash } from "./shell/applyIntent";
import { HttpClient } from "./http";
import { DEST_TITLE, type Dest, destinationsFor, hrefFor, pageForApply } from "./signinRoutes";
import { rememberLang, storedLang } from "./shell/prefs";
import { destLabel, SIGNIN_LANGS, type SignInKey, type SignInLang, signInErrorText, signInProblems, st } from "./signinText";
import type { Me } from "./types";
import { SwitchableWorkspace } from "./WorkspaceView";
import { AccountSecurityCtx, httpAccountSecurity } from "./shell/accountSecurity";
import { httpAccounts, type SignInOptions } from "./auth/accountsApi";
import { AuthFlow, AuthLayout } from "./auth/AuthScreens";
import { pageInvite } from "./auth/authErrors";
import { StepUpHost } from "./auth/StepUp";
import { markWorkspaceVisit } from "./shell/historyGuard";
import { IntegrationsCtx } from "./auth/extrasLogic";
import { Button, Note, TextField } from "./ds/components";
import { OfflineAskPanel } from "./offline/OfflineAskPanel";
import { OfflineGate } from "./offline/OfflineGate";
import { wakeable, withWake } from "./wake";

/** M9 WP-O, UAT M1 to M3: the sign-in screens need the internet (offline: the notice, the form disabled, and a
 * general question from the built-in library). Only these screens: the opened workspace is never inside it. */
function SignInGate({ children }: { children: React.ReactNode }) {
  return (
    <>
      <OfflineGate notice="signin" testId="signin-offline-gate">{children}</OfflineGate>
      <OfflineAskPanel />
    </>
  );
}

type State = { kind: "checking" } | { kind: "form" } | { kind: "choose"; me: Me; dests: Dest[] } | { kind: "none"; me: Me } | { kind: "open"; me: Me; dest: Dest } | { kind: "joinSigned"; me: Me };

export default function CommonSignIn({ go }: { go?: (href: string) => void } = {}) {
  const [client] = useState(() => new HttpClient());
  // M9 DEC-7: Sign out on other devices, in every workspace header (shell/OtherDevices.tsx)
  const [security] = useState(() => httpAccountSecurity(client));
  // M10 Phase 2a: the new sign-in (mockups a-*) only when GET /auth/options turns it on. With every flag
  // off (the default, and review today), or when the call fails, the review sign-in stays as it is.
  const [accounts] = useState(() => httpAccounts(client));
  const [opts, setOpts] = useState<SignInOptions | null | undefined>(undefined);
  const [invite] = useState(pageInvite); // registration only, never a destination
  const passkeyConfirm = opts?.passkeys.enabled ? () => accounts.passkeyConfirm(async (o) => (await navigator.credentials.get({ publicKey: o })) as PublicKeyCredential) : undefined;
  // M10 Phase 1 (FUNC-16): one language from the landing page through sign-in to the workspace (stored on this device)
  const [lang, setLangState] = useState<SignInLang>(() => storedLang() ?? "en");
  const setLang = (l: SignInLang) => (rememberLang(l), setLangState(l));
  const [state, setState] = useState<State>({ kind: "checking" });
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  // P1 (2026-12-28, D9): GET /auth/options while the free API wakes: "waking" during the tries, "failed" after them
  const [wake, setWake] = useState<"no" | "waking" | "failed">("no");
  // M10 Phase 2b (owner acceptance, as the auth screens): Sign in stays filled and pressable; the form is
  // checked when it is pressed, each message sits under its field and the cursor goes to the first one.
  const [fe, setFe] = useState<Partial<Record<string, SignInKey>>>({});
  const fErr = (id: string) => { const k = fe[id]; return k ? st(lang, k) : null; };
  const clear = (id: string) => setFe((f) => (f[id] ? { ...f, [id]: undefined } : f));

  useEffect(() => {
    document.documentElement.lang = SIGNIN_LANGS.find((l) => l.id === lang)?.htmlLang ?? "en";
  }, [lang]);

  // P3 (assessment section 6 item 3): `apply` (doctor or clinic, from a Work with Us or Partner with Us journey) adds the
  // fixed fragment #apply-doctor or #apply-clinic to a workspace page that has no admin section (shell/applyIntent.ts)
  const open = (me: Me, dest: Dest, apply?: string) => {
    const href = hrefFor(dest) + (dest.section ? "" : applyHash(apply));
    // M12: outside the review build (/signin.html) the workspace has its own page; the session continues there
    // through the httpOnly refresh cookie. Always an allowlisted same-origin path (signinRoutes.ts).
    if (!__REVIEW_ENV__) return (go ?? ((u: string) => window.location.assign(u)))(href);
    markWorkspaceVisit(); // M17 UAT-07: a later back/forward restore of this page signs out and loads again
    window.history.replaceState(null, "", href);
    document.title = `MedBridge review: ${DEST_TITLE[dest.id]} workspace`;
    setState({ kind: "open", me, dest });
  };

  const land = (me: Me, apply?: string) => {
    const dests = destinationsFor(me);
    if (dests.length === 1) open(me, dests[0], apply);
    // M12: an account with no role yet (a staff account before it accepts its clinic's invitation) opens the
    // patient page outside review, whose "no access" screen lists the invitations for this address
    else if (dests.length === 0) {
      if (!__REVIEW_ENV__) (go ?? ((u: string) => window.location.assign(u)))(`/patient.html${applyHash(apply)}`);
      else setState({ kind: "none", me });
    }
    // GAPS (a), P3-5: a doctor or clinic journey by a person with two or more workspaces opens the application on
    // their first page without an admin section (no role chooser first); with admin pages only, the patient page
    else if ((apply === "doctor" || apply === "clinic") && !__REVIEW_ENV__) (go ?? ((u: string) => window.location.assign(u)))(`${pageForApply(me)}${applyHash(apply)}`);
    else if ((apply === "doctor" || apply === "clinic") && dests.some((d) => !d.section)) open(me, dests.find((d) => !d.section)!, apply);
    else setState({ kind: "choose", me, dests });
  };

  /** GET /auth/options. P1 (D9): outside review, a waking API (gateway page, no connection, no answer in time) is
   * tried again for about a minute (wake.ts) and then offers Try again; only a real answer that sign-in is not offered
   * (404, or options without the new sign-in) shows "not available". Review keeps its one try. */
  const askOptions = (live: () => boolean) =>
    (__REVIEW_ENV__ ? accounts.options() : withWake(() => accounts.options(), { live, onWaking: () => live() && setWake("waking") })).then(
      (r) => ({ ok: true as const, o: r && r.password_sign_in === true ? r : null }),
      (e: unknown) => ({ ok: false as const, waking: !__REVIEW_ENV__ && wakeable(e) }),
    );
  const showOptions = (res: Awaited<ReturnType<typeof askOptions>>) => {
    if (!res.ok && res.waking) {
      setWake("failed");
      setOpts(null);
    } else {
      setWake("no");
      setOpts(res.ok ? res.o : null); // not offered here (404) or not the new sign-in: the review sign-in
    }
    setState((s) => (s.kind === "checking" ? { kind: "form" } : s));
  };
  const retryOptions = async () => {
    setWake("waking");
    setState({ kind: "checking" });
    showOptions(await askOptions(() => true));
  };

  useEffect(() => {
    let live = true;
    // P1 (D9): the options are asked at the same time as the session is resumed (one wake wait, not two in a row)
    const optsAnswer = askOptions(() => live);
    (async () => {
      try {
        // review sessions are always past the authenticator (password + code together); anything else
        // shows the form
        if ((await client.resume()) && (client.mfaState === "done" || client.mfaState === "not_required")) {
          const me = client.takeMe?.() ?? (await client.me()); // login latency: /auth/resume already said who this is
          // M16 UAT-03: "Apply as a doctor / clinic" (?join=) opened while another account with a role is still
          // signed in on this browser: say so and offer Sign out, instead of opening that account's workspace
          if (live && pageJoinIntent() && me.memberships.length > 0) setState({ kind: "joinSigned", me });
          else if (live) land(me, pageJoinIntent()); // P3: an applicant account opens the application kind of this page
          return;
        }
      } catch {
        /* no session to continue */
      }
      const res = await optsAnswer;
      if (live) showOptions(res);
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const bad = signInProblems(email, password, code);
    setFe(Object.fromEntries(bad));
    if (bad.length) {
      setErr(null);
      requestAnimationFrame(() => {
        const el = document.querySelector<HTMLElement>(`[data-testid="${bad[0][0]}"]`);
        el?.focus({ preventScroll: true });
        el?.scrollIntoView?.({ block: "center" });
      });
      return;
    }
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
      (go ?? ((u: string) => window.location.assign(u)))(__REVIEW_ENV__ ? "/" : "/signin.html"); // fixed: back to this sign-in page
    }
  };

  // M16 UAT-03: sign out, then this same application page again (the ?join= value is re-checked on load)
  const joinSignOut = async () => {
    const j = pageJoinIntent();
    try {
      await client.signOut();
    } finally {
      (go ?? ((u: string) => window.location.assign(u)))(joinPage(j));
    }
  };

  if (state.kind === "open") {
    return (
      <AccountSecurityCtx.Provider value={security}>
        <StepUpHost target={client} security={security} passkeyConfirm={passkeyConfirm} />
        <IntegrationsCtx.Provider value={client}>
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
        </IntegrationsCtx.Provider>
      </AccountSecurityCtx.Provider>
    );
  }

  if (state.kind === "form" && opts) {
    return (
      <SignInGate>
        <AuthFlow
          api={accounts}
          session={{ adopt: (t) => client.adopt(t), mfaEnrol: () => client.mfaEnrol(), mfaVerify: async (c) => void (await client.mfaVerify(c)) }}
          options={opts}
          lang={lang}
          onLang={setLang}
          invite={invite}
          onSignedIn={async (apply) => land(client.takeMe?.() ?? (await client.me()), apply)}
        />
      </SignInGate>
    );
  }

  // The review sign-in (every flag off): one step, email + password + authenticator code (unchanged
  // behaviour), drawn in the redesign's sign-in style (mockup a-signin).
  const heading = state.kind === "choose" ? st(lang, "chooseTitle") : st(lang, "title");
  return (
    <SignInGate>
      <AuthLayout lang={lang} onLang={setLang} heading={heading} testId={__REVIEW_ENV__ ? "review-common-signin" : "common-signin"}>
        {state.kind === "checking" ? (
          <p className="m-0 text-center text-[15px] text-muted" role="status" aria-live="polite" data-testid="session-check">
            {st(lang, "checking")}
          </p>
        ) : null}
        {state.kind === "checking" && wake === "waking" ? (
          <p className="mb-0 mt-2 text-center text-[15px] text-muted" role="status" aria-live="polite" data-testid="signin-waking">
            {st(lang, "wakeUp")}
          </p>
        ) : null}
        {/* M12: outside review (/signin.html) the sign-in is always the AuthFlow above; this note shows only when the
            server answered that it is not offered (the review password + code form is never in a production bundle).
            P1 (D9): a server that did not answer yet (waking) gets Try again instead */}
        {!__REVIEW_ENV__ && state.kind === "form" && wake === "failed" ? (
          <div className="grid gap-3" data-testid="signin-wake-failed">
            <Note icon="alert">{st(lang, "wakeFailed")}</Note>
            <Button onClick={() => void retryOptions()} testId="signin-wake-retry">{st(lang, "wakeRetry")}</Button>
          </div>
        ) : null}
        {!__REVIEW_ENV__ && state.kind === "form" && wake !== "failed" ? <Note icon="alert" testId="signin-unavailable">{st(lang, "unavailable")}</Note> : null}
        {__REVIEW_ENV__ && state.kind === "form" ? (
          <>
            <p className="-mt-2 mb-4 text-center text-[15px] text-muted">{st(lang, "subtitle")}</p>
            {err ? (
              <div className="mb-3.5">
                <Notice kind="error" testId="review-signin-error">
                  <span role="alert">{signInErrorText(lang, err)}</span>
                </Notice>
              </div>
            ) : null}
            <form onSubmit={submit} noValidate>
              <TextField label={st(lang, "email")} type="email" autoComplete="username" required value={email} onChange={(e) => (setEmail(e.target.value), clear("review-email"))} lang={lang} error={fErr("review-email")} testId="review-email" />
              <TextField label={st(lang, "password")} type="password" autoComplete="current-password" required value={password} onChange={(e) => (setPassword(e.target.value), clear("review-password"))} lang={lang} error={fErr("review-password")} testId="review-password" />
              <TextField label={st(lang, "code")} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]*" maxLength={8} required value={code} onChange={(e) => (setCode(e.target.value), clear("review-code"))} lang={lang} error={fErr("review-code")} testId="review-code" />
              <Button type="submit" full busy={busy} testId="review-submit">
                {busy ? st(lang, "busy") : st(lang, "submit")}
              </Button>
              <p className="mb-0 mt-4 text-center text-[14px] text-muted">{st(lang, "invite")}</p>
            </form>
          </>
        ) : null}

        {state.kind === "choose" ? (
          <section className="grid gap-3" aria-label={st(lang, "chooseTitle")} data-testid="role-chooser">
            <p className="m-0 text-center text-[15px] text-muted">{st(lang, "chooseHelp")}</p>
            <ul className="m-0 grid list-none gap-2.5 p-0">
              {state.dests.map((d) => (
                <li key={d.id}>
                  <Button kind="secondary" full onClick={() => open(state.me, d)} testId={`choose-${d.id}`}>
                    {destLabel(lang, d.id)}
                  </Button>
                </li>
              ))}
            </ul>
            <Button kind="ghost" onClick={signOut} className="justify-self-center" testId="signin-signout">
              {st(lang, "signOut")}
            </Button>
          </section>
        ) : null}

        {state.kind === "joinSigned" ? (
          <div className="grid gap-3" data-testid="signin-join-signed-in">
            <Note icon="alert">{st(lang, "joinSignedIn")}</Note>
            {/* P3 (assessment section 6 item 3): apply with the same account; the workspace opens the application */}
            <Button onClick={() => land(state.me, pageJoinIntent())} testId="signin-join-apply">{st(lang, "joinApply")}</Button>
            <Button kind="secondary" onClick={() => void joinSignOut()} testId="signin-join-signout">{st(lang, "joinSignOut")}</Button>
            <Button kind="ghost" onClick={() => land(state.me)} testId="signin-join-stay">{st(lang, "joinStay")}</Button>
          </div>
        ) : null}

        {state.kind === "none" ? (
          <div className="grid gap-3" data-testid="signin-no-role">
            <Note icon="alert">{st(lang, "noRole")}</Note>
            <Button kind="secondary" onClick={signOut} testId="signin-signout">
              {st(lang, "signOut")}
            </Button>
          </div>
        ) : null}
        <p className="mb-0 mt-4 text-center">
          <a href={__ROOT_LANDING__ ? "/" : "/welcome.html"} className="inline-flex min-h-11 items-center text-[15px] font-semibold text-brand-600 underline" data-testid="signin-about">{st(lang, "about")}</a>
        </p>
      </AuthLayout>
    </SignInGate>
  );
}
