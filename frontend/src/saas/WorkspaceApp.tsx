// Standalone workspace app (patient.html, family.html, doctor.html, admin.html): sign-in with an
// email code, TOTP for doctor and admin roles, then the workspace. M7: a person with two or more
// authorised workspaces can switch between them here (the server checks every request).
// M9 DEC-7: a reload continues the session (HttpClient.resume: httpOnly refresh cookie + CSRF bootstrap);
// nothing is kept in browser storage. A session still at its authenticator step resumes at that step.
import { TotpQr } from "./auth/TotpQr";
import { useEffect, useRef, useState } from "react";
import { btnPrimary, Field, inputCls, Notice } from "./ui/kit";
import { HttpClient } from "./http";
import { ReviewSignIn } from "./ReviewSignIn";
import { LegalLinks } from "./legal/LegalView";
import { adminSectionFrom, DEST_TITLE, hrefFor, pageAfterGoogle, pageForApply } from "./signinRoutes";
import { ApiError, type Me, type Ws, WS_LABEL } from "./types";
import { NoAccess, SwitchableWorkspace } from "./WorkspaceView";
import { AccountSecurityCtx, httpAccountSecurity } from "./shell/accountSecurity";
import { PilotGate } from "./shell/PilotNotice";
import { OfflineAskPanel } from "./offline/OfflineAskPanel";
import { OfflineGate } from "./offline/OfflineGate";
import { clearOfflineData } from "./offline/register";
import { StepUpHost } from "./auth/StepUp";
import { IntegrationsCtx } from "./auth/extrasLogic";
import { httpAccounts, type JoinIntent, type SignInOptions } from "./auth/accountsApi";
import { applyHash } from "./shell/applyIntent";
import { AuthFlow } from "./auth/AuthScreens";
import { googleReturn, inviteFromHash, pageInvite } from "./auth/authErrors";
import { emailLinkFromHash } from "./auth/emailLink";
import { SetupAccount, setupTokenFrom } from "./auth/SetupAccount";
import { rememberLang, storedLang } from "./shell/prefs";
import type { Lang } from "./shell/i18n";
import { deviceOffline, wakeable, withWake } from "./wake";
import { st } from "./signinText";

type Step = "email" | "code" | "mfa" | "ready";

/**
 * M10 final, access track: the sign-in of a workspace page. Where the server offers password sign-in for
 * existing accounts (GET /auth/options password_sign_in: production always, and wherever registration is
 * on), the M10 sign-in (password, then the authenticator, a passkey or Google as the server allows) shows;
 * otherwise the dev sign-in below (email code). A one-time setup link (#/setup?t=, the first platform admin;
 * #/staff/reset?t=, a staff reset) first shows "Set your password". The token leaves the address bar at once.
 * So do the account email links (#/create?t= invitation, #/create/verify?t=, #/forgot/reset?t=, #/recovery/cancel?t=).
 * M10 final, Google return: Continue with Google (redirect flow) comes back to ONE fixed workspace page (the
 * SAAS_GOOGLE_SIGNIN_REDIRECT_URI, /patient.html; never the site root, the frozen v1.1.1 app on production) with
 * ?code&state. AuthFlow takes them out of the address at once and the server checks state, nonce and PKCE. Once
 * signed in, a person whose roles do not include this page opens their own page (pageAfterGoogle, allowlisted).
 */
export function WorkspaceSignIn({ client, ws, onDone, resumed = false, go }: { client: HttpClient; ws: Ws; onDone: (me: Me) => void; resumed?: boolean; go?: (href: string) => void }) {
  const [accounts] = useState(() => httpAccounts(client));
  const [opts, setOpts] = useState<SignInOptions | null | undefined>(undefined);
  const [lang, setLangState] = useState<Lang>(() => storedLang() ?? "en");
  const setLang = (l: Lang) => (rememberLang(l), setLangState(l));
  const [setup, setSetup] = useState<string | null>(() => {
    const t = setupTokenFrom(window.location.hash);
    if (t) window.history.replaceState(null, "", window.location.pathname + window.location.search);
    return t;
  });
  // CI #212: an invitation email opens this page at #/create?t=<token> (the site root is the frozen v1.1.1 app on
  // production); the token goes only into the registration body and leaves the address bar at once.
  const [invite] = useState(() => {
    const h = inviteFromHash(window.location.hash);
    if (h) window.history.replaceState(null, "", window.location.pathname + window.location.search);
    return pageInvite() ?? h;
  });
  // M10 final, links track: the confirmation, reset and recovery-cancel emails open this page at
  // #/create/verify?t=, #/forgot/reset?t= or #/recovery/cancel?t=; read once, cleared at once, sent only in a body.
  const [emailLink] = useState(() => {
    const l = emailLinkFromHash(window.location.hash);
    if (l) window.history.replaceState(null, "", window.location.pathname + window.location.search);
    return l;
  });
  // read before AuthFlow clears the query: this page was opened by Google's return
  const [fromGoogle] = useState(() => googleReturn(window.location.search) !== null);
  const signedIn = async (apply?: JoinIntent) => {
    const me = client.takeMe?.() ?? (await client.me()); // login latency: the sign-in answer already said who this is
    // GAPS (a), P3-5: back from Google with a doctor or clinic journey (answered back by the server): the application
    // opens by itself on this page or on the person's own page without an admin section (signinRoutes.pageForApply)
    if (fromGoogle && (apply === "doctor" || apply === "clinic")) {
      const page = pageForApply(me, ws);
      if (window.location.pathname.endsWith(page)) {
        window.history.replaceState(null, "", window.location.pathname + applyHash(apply)); // read once by the workspace
        return onDone(me);
      }
      return (go ?? ((u: string) => window.location.assign(u)))((__REVIEW_ENV__ ? page : `.${page}`) + applyHash(apply));
    }
    const href = fromGoogle ? pageAfterGoogle(me, ws) : undefined;
    if (href) return (go ?? ((u: string) => window.location.assign(u)))(__REVIEW_ENV__ ? href : `.${href}`); // the session continues there (refresh cookie)
    onDone(me);
  };
  // P2 (assessment sections 12 and 17, "wake on workspace pages"): as on the common sign-in page, a free API that is
  // still waking up (a gateway page, no connection, no answer in time) is asked again for about a minute while the page
  // says MedBridge is waking up, then Try again. Only a real answer decides which sign-in shows. Review: one try.
  const [wake, setWake] = useState<"no" | "waking" | "failed">("no");
  const [round, setRound] = useState(0);
  useEffect(() => {
    let live = true;
    const ask = __REVIEW_ENV__ ? accounts.options() : withWake(() => accounts.options(), { live: () => live, onWaking: () => live && setWake("waking") });
    ask.then(
      (o) => live && (setWake("no"), setOpts(o && o.password_sign_in === true ? o : null)),
      // offline (M9 WP-O): no wake and no Try again; the page draws its offline sign-in as before P2
      (e: unknown) => live && (!__REVIEW_ENV__ && wakeable(e) && !deviceOffline() ? setWake("failed") : (setWake("no"), setOpts(null))),
    );
    return () => {
      live = false;
    };
  }, [accounts, round]);
  if (opts === undefined && !resumed && wake === "failed") {
    return (
      <div className="mx-auto grid max-w-[460px] gap-3" data-testid="ws-wake-failed">
        <Notice kind="error">{st(lang, "wakeFailed")}</Notice>
        <button type="button" className={btnPrimary} onClick={() => (setWake("waking"), setRound((r) => r + 1))} data-testid="ws-wake-retry">{st(lang, "wakeRetry")}</button>
      </div>
    );
  }
  if (opts === undefined && !resumed) return <SessionCheck waking={wake === "waking" ? st(lang, "wakeUp") : undefined} />;
  if (setup && opts) return <SetupAccount api={client} token={setup} lang={lang} onLang={setLang} onDone={() => setSetup(null)} />;
  if (opts && !resumed) {
    return (
      <AuthFlow
        api={accounts}
        session={{ adopt: (t) => client.adopt(t), mfaEnrol: () => client.mfaEnrol(), mfaVerify: async (c) => void (await client.mfaVerify(c)) }}
        options={opts}
        lang={lang}
        onLang={setLang}
        invite={invite}
        emailLink={emailLink}
        onSignedIn={signedIn}
      />
    );
  }
  if (__REVIEW_ENV__) return <ReviewSignIn client={client} ws={ws} onDone={onDone} />;
  return <SignIn client={client} ws={ws} onDone={onDone} resumed={resumed} />;
}

export function SignIn({ client, ws, onDone, resumed = false }: { client: HttpClient; ws: Ws; onDone: (me: Me) => void; resumed?: boolean }) {
  const [step, setStep] = useState<Step>("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [challenge, setChallenge] = useState("");
  const [secret, setSecret] = useState<string | null>(null);
  const [otpUri, setOtpUri] = useState<string | null>(null); // M12 item 7: drawn as a QR code in this page
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = (fn: () => Promise<void>) => async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      await fn();
    } catch (x) {
      setErr(x instanceof ApiError ? x.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  };
  const after = async () => {
    if (client.mfaState === "enrol_required") {
      const e = await client.mfaEnrol();
      setSecret(e.secret);
      setOtpUri(e.otpauth_uri ?? null);
      setCode("");
      setStep("mfa");
    } else if (client.mfaState === "verify_required") {
      setSecret(null);
      setCode("");
      setStep("mfa");
    } else onDone(await client.me());
  };

  const resumeOnce = useRef(false);
  useEffect(() => {
    // a reloaded page whose session still needs its authenticator step goes straight to that step (once)
    if (!resumed || resumeOnce.current) return;
    resumeOnce.current = true;
    setBusy(true);
    after()
      .catch((x) => setErr(x instanceof ApiError ? x.message : "Something went wrong. Please try again."))
      .finally(() => setBusy(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resumed]);

  return (
    <div className="mx-auto grid max-w-[460px] gap-4 rounded-[16px] border border-line bg-white p-5" data-testid="signin">
      <h1 className="text-[24px] font-semibold text-ink">Sign in to the {WS_LABEL[ws]} workspace</h1>
      {err ? <Notice kind="error" testId="signin-error">{err}</Notice> : null}
      {step === "email" ? (
        <form className="grid gap-3" onSubmit={run(async () => (setChallenge((await client.startOtp(email)).challenge_id), setStep("code")))}>
          <Field label="Email">
            {(id) => <input id={id} className={inputCls} type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} data-testid="signin-email" />}
          </Field>
          <button className={btnPrimary} disabled={busy} data-testid="signin-send">Send me a code</button>
          <p className="text-[14px] text-muted">Test environment: only @example.test addresses work, and codes go to a test mailbox.</p>
        </form>
      ) : null}
      {step === "code" ? (
        <form className="grid gap-3" onSubmit={run(async () => (await client.verifyOtp(challenge, code.trim()), await after()))}>
          <Field label="6-digit code from your email">
            {(id) => <input id={id} className={inputCls} inputMode="numeric" autoComplete="one-time-code" maxLength={6} required value={code} onChange={(e) => setCode(e.target.value)} data-testid="signin-code" />}
          </Field>
          <button className={btnPrimary} disabled={busy} data-testid="signin-verify">Sign in</button>
        </form>
      ) : null}
      {step === "mfa" ? (
        <form className="grid gap-3" onSubmit={run(async () => (await client.mfaVerify(code.trim()), onDone(await client.me())))} data-testid="signin-mfa">
          {secret ? (
            <Notice kind="info">
              <TotpQr uri={otpUri} label="QR code of your authenticator key" testId="mfa-qr" />
              {otpUri ? <span className="mb-1 block font-semibold" data-testid="mfa-scan">Scan this QR code with your authenticator app, or type the key.</span> : null}
              Doctors and admins need two-step sign-in. Add this key to an authenticator app, then enter the code it shows: <span className="select-all break-all font-mono font-semibold" data-testid="mfa-secret">{secret}</span>
            </Notice>
          ) : (
            <p>Enter the code from your authenticator app.</p>
          )}
          <Field label="Authenticator code">
            {(id) => <input id={id} className={inputCls} inputMode="numeric" maxLength={6} required value={code} onChange={(e) => setCode(e.target.value)} data-testid="mfa-code" />}
          </Field>
          <button className={btnPrimary} disabled={busy} data-testid="mfa-verify">Continue</button>
        </form>
      ) : null}
      <LegalLinks lang="en" testId="signin-legal" />
    </div>
  );
}

/** While the page checks for a session to continue (one or two quick calls after a load). */
export function SessionCheck({ waking }: { waking?: string } = {}) {
  return (
    <>
      <p className="mx-auto max-w-[460px] text-[15px] text-muted" role="status" aria-live="polite" data-testid="session-check">
        Checking your sign-in...
      </p>
      {waking ? <p className="mx-auto mt-2 max-w-[460px] text-[15px] text-muted" role="status" aria-live="polite" data-testid="ws-waking">{waking}</p> : null}
    </>
  );
}

export default function WorkspaceApp({ ws }: { ws: Ws }) {
  const [client] = useState(() => new HttpClient());
  // M9 DEC-7: Sign out on other devices, in every workspace header (shell/OtherDevices.tsx)
  const [security] = useState(() => httpAccountSecurity(client));
  const [me, setMe] = useState<Me | null>(null);
  const [checking, setChecking] = useState(true);
  const [atMfa, setAtMfa] = useState(false);
  // M10 final: Google's return (?code&state) on this page; on the review build it opens the M10 sign-in here too
  const [googleBack] = useState(() => googleReturn(window.location.search) !== null);
  useEffect(() => {
    let live = true;
    (async () => {
      try {
        if (await client.resume()) {
          if (client.mfaState === "enrol_required" || client.mfaState === "verify_required") {
            if (live) setAtMfa(true);
          } else {
            const m = client.takeMe?.() ?? (await client.me()); // login latency: /auth/resume already said who this is
            if (live) setMe(m);
          }
        }
      } catch {
        /* no session to continue: the sign-in shows */
      } finally {
        if (live) setChecking(false);
      }
    })();
    return () => {
      live = false;
    };
  }, [client]);
  // M9 WP-O: sign-out also works offline (the in-memory token is dropped even when the logout call cannot reach
  // the API) and clears every Cache Storage entry and the offline memory. Pilot UAT-14: also from the pilot notice.
  const signOut = async () => {
    try {
      await client.signOut();
    } catch {
      /* offline: signed out on this device */
    } finally {
      await clearOfflineData();
      setAtMfa(false);
      setMe(null);
    }
  };
  // admin.html#clinic or #platform (fixed values only) opens that admin section first.
  const [section] = useState(() => (ws === "admin" ? adminSectionFrom(window.location.hash) : undefined));
  if (me && me.workspaces.includes(ws)) {
    // M7: the shell draws its own header and main region; Switch workspace stays in this page and
    // moves the address to the allowlisted page of the chosen workspace (same session, nothing stored).
    return (
      <PilotGate client={client} onSignOut={() => void signOut()}>
      <AccountSecurityCtx.Provider value={security}>
        {/* M10 Phase 2a (FR-19): consent changes, export and account changes ask "Confirm it is you", then retry */}
        <StepUpHost target={client} security={security} />
        <IntegrationsCtx.Provider value={client}>
        <SwitchableWorkspace
          client={client}
          me={me}
          ws={ws}
          section={section}
          healthToolsHref={(w) => (w === "patient" && !__REVIEW_ENV__ ? (__ROOT_LANDING__ ? "./records/#/" : "./index.html#/") : undefined)} // D1 (2026-12-20): in the production build the v1.1.1 tools are at /records/
          updateUrl={(d) => {
            window.history.replaceState(null, "", __REVIEW_ENV__ ? hrefFor(d) : `.${hrefFor(d)}`);
            if (__REVIEW_ENV__) document.title = `MedBridge review: ${DEST_TITLE[d.id]} workspace`;
          }}
          onSignOut={signOut}
        />
        </IntegrationsCtx.Provider>
      </AccountSecurityCtx.Provider>
      </PilotGate>
    );
  }
  // M12 follow-up (demo d): a full sign-in screen (AuthLayout) fills the window here too, as on signin.html;
  // the page frame (width, padding) stays for everything else
  const fill = "has-[[data-testid=auth-page]]:max-w-none has-[[data-testid=auth-page]]:p-0";
  return (
    <main className={`mx-auto w-full max-w-[1040px] px-4 py-6 ${fill}`}>
      {checking ? (
        <SessionCheck />
      ) : !me ? (
        <>
          {/* M9 WP-O: signing in needs the internet; offline, a general question from the built-in library */}
          <OfflineGate notice="signin" testId="signin-offline-gate">
            {/* the review build keeps its one-step sign-in on these pages, except on Google's return (WorkspaceSignIn) */}
            {__REVIEW_ENV__ && !googleBack ? <ReviewSignIn client={client} ws={ws} onDone={setMe} /> : <WorkspaceSignIn client={client} ws={ws} onDone={setMe} resumed={atMfa} />}
          </OfflineGate>
          <OfflineAskPanel />
        </>
      ) : (
        // open pilot (2026-12-27): a role-less pilot account (a doctor or clinic applicant) reads and accepts the
        // pilot notice before its application opens too, as a workspace does (the API refuses /me/invitations first)
        <PilotGate client={client} onSignOut={() => void signOut()}>
          <NoAccess ws={ws} client={client} me={me} onSignOut={() => void signOut()} />
        </PilotGate>
      )}
    </main>
  );
}
