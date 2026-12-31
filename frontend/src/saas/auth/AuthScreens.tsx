// M10 Phase 2a: the sign-in and account screens of the redesign (mockups a-signin, a-passkey, a-code,
// a-create, a-create-verify, a-create-passkey, a-forgot, a-forgot-sent, a-forgot-reset), wired to the
// Phase 3 API client (accountsApi.ts). They are drawn only when GET /auth/options turns the new sign-in
// on; with every flag off (the default, and review today) the page keeps its current sign-in.
// Rules kept here (the server enforces them too): the access token stays in memory (client.adopt);
// a refused first step never says whether an email has an account; doctors and admins always take an
// authenticator code or a passkey (the server never offers them an email code, so neither does this);
// "Create an account" shows only when registration is public, or with an invitation link in invite mode.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { LegalLinks } from "../legal/LegalView";
import { BrandMark as HomeBrandMark } from "../landing/HomeArt";
import { Button, Checkbox, CodeField, DsIcon, GoogleButton, LinkButton, Note, OrDivider, PasswordField, SuccessState, TextField } from "../ds/components";
import { type Lang } from "../shell/i18n";
import { SIGNIN_LANGS } from "../signinText";
import { ApiError } from "../types";
import { joinIntentFrom, joinWithEmailFrom, startFrom } from "./join";
import type { AccountsApi, FlowStarted, JoinIntent, RecoveryPending, SecondStep, SessionTokens, SignInOptions, SignInResult } from "./accountsApi";
import { authErrorText, passkeysSupported, retryable } from "./authErrors";
import { at, type AuthKey } from "./authText";
import { STILL_WORKING_MS, WARM_EVERY_MS } from "./latency";
import { googleCredential } from "./google";
import { TotpQr } from "./TotpQr";
import { totpQrModules } from "./totpQrCode";
import { TurnstileBox, turnstileNeeded, useTurnstileToken } from "./Turnstile";
import { HOME_HREF } from "./home";
import { goToGoogle, takeGoogleReturn } from "./googleRedirect";
import { answerFlow, askFlow, browserChannel, type ChannelFactory, type EmailLink, purposeOf } from "./emailLink";
import { pilotEndDate } from "./pilotDate";
import { mmss, useCountdown } from "./countdown";

/** The page around every sign-in screen: white on phones, a card on a soft background from 760 px. */
export function AuthLayout({ lang, onLang, heading, children, testId = "auth-screen" }: { lang: Lang; onLang?: (l: Lang) => void; heading: string; children: React.ReactNode; testId?: string }) {
  return (
    // M12 follow-up (demo d): the page fills the window (1440x900 had a white band under the card); only the
    // review build keeps 40 px for its banner above
    <main className={`flex ${__REVIEW_ENV__ ? "min-h-[calc(100vh-40px)]" : "min-h-screen"} flex-col bg-white md:items-center md:justify-center md:bg-[#faf7f8] md:py-8`} data-testid="auth-page">
      <div className="mx-auto w-full max-w-[460px] px-5 pb-8 pt-5 md:rounded-[18px] md:border md:border-[#e4dfe1] md:bg-white md:px-9 md:py-7" data-testid={testId}>
        <div className="-mt-1 mb-1 flex flex-wrap items-center justify-between gap-2 text-[14px]">
          {/* M12: every sign-in screen leads back to the MedBridge home page (the landing page) */}
          <a href={HOME_HREF} className="inline-flex min-h-11 items-center gap-1 rounded-[6px] font-semibold text-[#800020] hover:underline" data-testid="auth-back-home">
            <span aria-hidden="true">&larr;</span> {at(lang, "backHome")}
          </a>
        {onLang ? (
          <div className="flex justify-end gap-3" role="group" aria-label={at(lang, "language")} data-testid="signin-lang">
            {SIGNIN_LANGS.map((l) => (
              <button key={l.id} type="button" lang={l.htmlLang} aria-pressed={lang === l.id} onClick={() => onLang(l.id)} className={`min-h-11 rounded-[6px] px-1 ${lang === l.id ? "font-bold text-[#1f1f22]" : "text-[#800020] hover:underline"}`} data-testid={`signin-lang-${l.id}`}>
                {l.label}
              </button>
            ))}
          </div>
        ) : null}
        </div>
        <div className="grid justify-items-center">
          {/* WS2: the same MedBridge mark as the home page (landing/HomeArt.tsx) */}
          <HomeBrandMark size={56} />
          <div className="mt-2.5 text-center text-[28px] font-bold leading-tight text-[#800020]" data-testid="signin-brand">MedBridge</div>
        </div>
        <h1 id="auth-title" tabIndex={-1} className="mb-[18px] mt-4 text-center text-[22px] font-bold leading-tight text-[#1f1f22] outline-none">{heading}</h1>
        {children}
        {/* M10 final: the Terms of Use and the Privacy Notice under every sign-in screen */}
        <LegalLinks lang={lang} testId="signin-legal" className="mt-5 border-t border-[#efeaec] pt-3" />
      </div>
    </main>
  );
}

function ErrorLine({ text, testId = "auth-error" }: { text: string | null; testId?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (text) ref.current?.scrollIntoView?.({ block: "nearest" });
  }, [text]);
  if (!text) return null;
  return (
    <div ref={ref} className="mb-3.5 scroll-mb-[104px]" role="alert" data-testid={testId}>
      <Note icon="alert">{text}</Note>
    </div>
  );
}

const keyIcon = (
  <span className="mx-auto mb-3.5 mt-2 grid place-items-center text-[#800020]">
    <DsIcon name="key" size={56} stroke={1.5} />
  </span>
);

type Screen =
  | { s: "signin" }
  | { s: "passkey" }
  | { s: "code"; step: SecondStep; method: "totp" | "email_code" }
  | { s: "enrol"; secret: string; uri?: string }
  | { s: "create" }
  | { s: "start" }
  | { s: "apply"; intent: JoinIntent }
  | { s: "verify"; flow: FlowStarted; email: string; password: string; name: string }
  | { s: "addPasskey" }
  | { s: "forgot" }
  | { s: "sent"; flow: FlowStarted }
  | { s: "reset"; flow: FlowStarted; link?: string }
  | { s: "resetDone"; pending: boolean }
  | { s: "linkWait"; link: EmailLink }
  | { s: "linkElsewhere" }
  | { s: "recoveryCancel"; token: string }
  | { s: "recoveryCancelled" };

/** What the flow needs from the page's API client (HttpClient): take a session, enrol an authenticator. */
export interface AuthSession {
  adopt(t: SessionTokens): void;
  mfaEnrol(): Promise<{ secret: string; otpauth_uri?: string }>;
  mfaVerify(code: string): Promise<void>;
}

export interface AuthFlowProps {
  api: AccountsApi;
  session: AuthSession;
  options: SignInOptions;
  lang: Lang;
  onLang: (l: Lang) => void;
  /** Called once a full session is in memory: the page reads /me and opens the workspace. */
  /** P3: `apply` is the doctor or clinic journey the person signed in from, if any (the page may open that application). */
  onSignedIn: (apply?: JoinIntent) => Promise<void> | void;
  /** An invitation token from the page address (?invite= or #/create?t=), used only for creating an account. */
  invite?: string;
  /** M10 final: the token of an account email link (#/create/verify, #/forgot/reset, #/recovery/cancel) that the
   * page read once from its address and already cleared; sent only in the request body (emailLink.ts). */
  emailLink?: EmailLink;
  /** Overridable for tests: the same-origin channel to the other MedBridge tabs, and how long to wait for one. */
  linkChannel?: ChannelFactory;
  linkWaitMs?: number;
  /** Overridable for tests: Google's account chooser and the browser's passkey prompts. */
  google?: (clientId: string, nonce: string) => Promise<string>;
  /** M10 INTEG redirect flow, overridable for tests: this page's query string (Google's code and state come
   * back here), going to Google's page, and taking the code out of the address bar. */
  search?: string;
  navigate?: (url: string) => void;
  replaceUrl?: (url: string) => void;
  credentials?: { get(o: PublicKeyCredentialRequestOptions): Promise<PublicKeyCredential>; create(o: PublicKeyCredentialCreationOptions): Promise<PublicKeyCredential> };
}

const browserCredentials = {
  get: async (o: PublicKeyCredentialRequestOptions) => (await navigator.credentials.get({ publicKey: o })) as PublicKeyCredential,
  create: async (o: PublicKeyCredentialCreationOptions) => (await navigator.credentials.create({ publicKey: o })) as PublicKeyCredential,
};

/** Moves the focus to the screen heading (#auth-title), unless the person is already in a field: focus is
 * never taken out of an input, text area, select or editable element. */
export function focusTitleUnlessTyping(doc: Document = document): void {
  const a = doc.activeElement as HTMLElement | null;
  if (a && a !== doc.body && (a.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName))) return;
  doc.getElementById("auth-title")?.focus({ preventScroll: true });
}

export { pilotEndDate };

/** Seconds between two emailed codes (the server's own pace; its resend_after wins when it sends one). */
const RESEND_S = 60;

/** P2: the step bar of a multi-step journey (filled segments up to the current step) with its words. */
function StepBar({ step, of, text, testId }: { step: number; of: number; text: string; testId: string }) {
  return (
    <div className="mb-3.5" data-testid={testId} data-step={step} data-of={of}>
      <div className="mb-2 flex gap-1.5" aria-hidden="true">
        {Array.from({ length: of }, (_, i) => (
          <span key={i} className={`h-1.5 flex-1 rounded-full ${i < step ? "bg-[#800020]" : "bg-[#ead7dc]"}`} />
        ))}
      </div>
      <p className="m-0 text-[15px] text-[#5f6166]">{text}</p>
    </div>
  );
}

/** P2: the small back link at the top of a journey screen ("Change role", "Back"). */
function BackLink({ label, onClick, testId }: { label: string; onClick: () => void; testId: string }) {
  return (
    <p className="-mt-2 mb-3 mt-0">
      <button type="button" onClick={onClick} className="inline-flex min-h-11 items-center gap-1 rounded-[6px] text-[15px] font-semibold text-[#800020] hover:underline" data-testid={testId}>
        <span aria-hidden="true">&larr;</span> {label}
      </button>
    </p>
  );
}

export function AuthFlow(p: AuthFlowProps) {
  const { api, options, lang } = p;
  const creds = p.credentials ?? browserCredentials;
  const passkeysOn = options.passkeys.enabled && (!!p.credentials || passkeysSupported());
  const canCreate = options.registration === "public" || (options.registration === "invite" && !!p.invite) || options.patient_signup_window === true || options.invite_pilot === true || options.open_pilot === true || !!p.invite;
  const search = p.search ?? (typeof window !== "undefined" ? window.location.search : "");
  // M13: signin.html?join=doctor|clinic, only while the server offers doctor and clinic onboarding. The intent only
  // decides that a new account is made with no role (the server keeps it with the one-time state).
  const join = joinIntentFrom(search);
  // P2: doctor and clinic applications are offered here (so the role chooser has more than one journey)
  const joinAllowed = !!options.professional_onboarding && options.google.enabled && !p.invite;
  const joinOn = !!join && joinAllowed;
  const start = startFrom(search);
  const [screen, setScreen] = useState<Screen>(() =>
    p.emailLink?.kind === "recovery_cancel"
      ? { s: "recoveryCancel", token: p.emailLink.token }
      : p.emailLink
        ? { s: "linkWait", link: p.emailLink }
        : canCreate && p.invite
          ? { s: "create" }
          : joinOn && joinWithEmailFrom(search)
            ? { s: "create" } // M16 UAT-03: the applicant chose Apply with email (the create screen keeps the intent)
            : joinOn && join
              ? { s: "apply", intent: join } // P2: the dedicated doctor or clinic first step (no sign-in form on it)
              : (start === "doctor" || start === "clinic") && joinAllowed
                ? { s: "apply", intent: start }
                : start === "patient" || (start === "chooser" && !joinAllowed && canCreate)
                  ? { s: "create" }
                  : start === "chooser" && joinAllowed
                    ? { s: "start" }
                    : { s: "signin" },
  );
  // P2: the journey chosen (the role chooser, ?join= or ?start=): a doctor or clinic application, or none (patient)
  const [intent, setIntent] = useState<JoinIntent | undefined>(() => (joinOn ? join : (start === "doctor" || start === "clinic") && joinAllowed ? start : undefined));
  const [pick, setPick] = useState<"patient" | JoinIntent>(() => intent ?? "patient");
  const channel = p.linkChannel ?? browserChannel;
  const [openedElsewhere, setOpenedElsewhere] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [password2, setPassword2] = useState("");
  const [name, setName] = useState("");
  const [terms, setTerms] = useState(false);
  const [code, setCode] = useState("");
  const [totp, setTotp] = useState("");
  const [lostFactor, setLostFactor] = useState(false);
  const [needFactor, setNeedFactor] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [linkTicket, setLinkTicket] = useState<string | null>(null);
  // P1 (2026-12-28, D1 to D6): the Turnstile check on every screen whose step can create an account (the create
  // screen and the Work with Us / Partner with Us box); buttons wait for its token; a refused check offers Try again
  // (the widget has already run again by then). The email sign-up code screen re-sends without a new check.
  const tsAsked = !!options.open_pilot && !!options.turnstile && !p.invite;
  const tsToken = useTurnstileToken();
  const tsWait = turnstileNeeded(tsAsked) && !tsToken;
  const [tsRetry, setTsRetry] = useState<(() => void) | null>(null);
  const [codeNotSent, setCodeNotSent] = useState(false); // the first code email of a sign-in did not go out
  const [flowGone, setFlowGone] = useState(false); // the email sign-up is older than its 15 minutes
  // M10 Phase 2b (owner acceptance): primary buttons stay filled and pressable; a form is checked when its
  // button is pressed, each message sits under its field, and the cursor goes to the first field to fix.
  const [fe, setFe] = useState<Partial<Record<string, AuthKey>>>({});
  const fieldOk = (checks: [string, AuthKey | false][]) => {
    const bad = checks.filter((c): c is [string, AuthKey] => Boolean(c[1]));
    setFe(Object.fromEntries(bad));
    if (!bad.length) return true;
    requestAnimationFrame(() => {
      const el = document.querySelector<HTMLElement>(`[data-testid="${bad[0][0]}"]`);
      el?.focus({ preventScroll: true });
      el?.scrollIntoView?.({ block: "center" });
    });
    return false;
  };
  const fErr = (id: string) => { const k = fe[id]; return k ? at(lang, k) : null; };
  const clear = (id: string) => setFe((f) => (f[id] ? { ...f, [id]: undefined } : f));
  const [cd, startCd] = useCountdown();
  const go = (s: Screen) => {
    startCd(0);
    setFe({});
    setErr(null);
    setInfo(null);
    setTsRetry(null);
    setCodeNotSent(false);
    setFlowGone(false);
    setCode("");
    setScreen(s);
    window.scrollTo({ top: 0 });
    titleFocus.current = true;
  };
  // M12 (CI #254 iPhone): the new screen's heading takes the focus in the same commit that draws it. It used
  // to move one animation frame later, so a person (or autofill) already in the new screen's first field lost
  // the focus and the letters typed in that frame (the reset form then went off with an empty email).
  const titleFocus = useRef(false);
  useLayoutEffect(() => {
    if (!titleFocus.current) return;
    titleFocus.current = false;
    focusTitleUnlessTyping();
  }, [screen]);
  // Login latency (2026-12-27): one sign-in call at a time (a second press or Enter while one is in flight does
  // nothing), and after a successful sign-in the buttons stay disabled until the next page opens (leaving), so a
  // second press can never send the used flow again ("Please sign in again"). A call that got no answer in time
  // (75 s) or no connection offers Try again, which runs the same step once more.
  const t = (k: AuthKey, v?: Record<string, string>) => at(lang, k, v);
  const inFlight = useRef(false);
  const leaving = useRef(false);
  // GAPS (a), P3-5: after Google's redirect the page has no ?join= any more; the server answers back the application
  // the sign-in started from (one of two fixed values), so the workspace opens it as after the email sign-in
  const applyBack = useRef<JoinIntent | undefined>(undefined);
  const [retry, setRetry] = useState<(() => void) | null>(null);
  const run = async (f: () => Promise<void>, fallback: AuthKey = "failed") => {
    if (inFlight.current || leaving.current) return;
    inFlight.current = true;
    setErr(null);
    setInfo(null);
    setRetry(null);
    setTsRetry(null);
    setBusy(true);
    try {
      await f();
    } catch (e) {
      leaving.current = false;
      if (e instanceof ApiError && e.code === "factor_required") setNeedFactor(true);
      setErr(authErrorText(lang, e, fallback));
      if (retryable(e)) setRetry(() => () => void run(f, fallback));
      if (e instanceof ApiError && e.code === "turnstile_failed") setTsRetry(() => () => void run(f, fallback));
      setCode("");
      setTotp("");
    } finally {
      inFlight.current = false;
      if (!leaving.current) setBusy(false);
    }
  };
  // which call is in flight on the code screen: a code being sent, or the code being checked
  const [sendingNow, setSendingNow] = useState(false);
  const sending = async (f: () => Promise<void>) => {
    if (inFlight.current || leaving.current) return;
    setSendingNow(true);
    try {
      await f();
    } finally {
      setSendingNow(false);
    }
  };
  // "Still working" after 5 seconds of one call (a sleeping service wakes in about a minute)
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!busy) return setSlow(false);
    const tm = setTimeout(() => setSlow(true), STILL_WORKING_MS);
    return () => clearTimeout(tm);
  }, [busy]);
  // Warm-up (login latency): one light call when the sign-in opens (wakes the API and its database while the person
  // types), then one every 4 minutes only while the code screen is on view. Never awaited, nothing shown.
  const warmed = useRef(false);
  useEffect(() => {
    if (warmed.current || !api.warm) return;
    warmed.current = true;
    void api.warm();
  }, [api]);
  const onCode = screen.s === "code";
  useEffect(() => {
    if (!onCode || !api.warm) return;
    const id = setInterval(() => {
      if (typeof document === "undefined" || document.visibilityState === "visible") void api.warm?.();
    }, WARM_EVERY_MS);
    return () => clearInterval(id);
  }, [onCode, api]);
  /** A full session (or a staff account that still has to enrol its authenticator). */
  const session = async (t: SessionTokens) => {
    p.session.adopt(t);
    setPassword("");
    setPassword2("");
    // M12 follow-up (demo f): a staff account with no authenticator yet cannot link Google (the server needs
    // the password AND the authenticator code; it refuses an enrol-only session). Nothing is sent then, and the
    // enrol screen says plainly to set up the authenticator first and use Continue with Google again.
    const enrolFirst = t.mfa === "enrol_required";
    let linkAfterEnrol = false;
    if (linkTicket) {
      // Continue with Google found this account's address: the person has now signed in with the account's
      // own password (and second step), so Google is linked (the server checks that sign-in again).
      const ticket = linkTicket;
      setLinkTicket(null);
      if (enrolFirst) linkAfterEnrol = true;
      else {
        try {
          await api.googleLink(ticket);
          setInfo(at(lang, "googleLinked"));
        } catch {
          /* the sign-in itself stands; linking can be tried again with Continue with Google */
        }
      }
    }
    if (enrolFirst) {
      const e = await p.session.mfaEnrol();
      go({ s: "enrol", secret: e.secret, uri: e.otpauth_uri });
      if (linkAfterEnrol) setInfo(at(lang, "googleLinkAfterEnrol"));
      return;
    }
    leaving.current = true; // the buttons stay disabled until the workspace opens
    await signedIn();
  };
  /** Ask for an emailed code. Already sent under a minute ago: no new email, and the person is told so. */
  const sendCode = async (flowId: string, sentInfo: AuthKey | null) => {
    const r = await api.sendEmailCode(flowId);
    setCodeNotSent(false);
    startCd(r?.resend_after ?? RESEND_S); // P2: the countdown on Send a new code
    if (r && r.already_sent) setInfo(t("codeAlreadySent"));
    else if (sentInfo) setInfo(t(sentInfo));
  };
  const result = async (r: SignInResult) => {
    if (r.apply) applyBack.current = r.apply; // GAPS (a): kept for the rest of this sign-in (second step, link)
    if (r.kind === "session") return session(r.tokens);
    if (r.kind === "second_step") {
      const m = r.step.methods.includes("totp") ? "totp" : r.step.methods.includes("email_code") ? "email_code" : "totp";
      let wait: number | undefined;
      if (m === "email_code" && !r.step.methods.includes("totp")) {
        try {
          wait = (await api.sendEmailCode(r.step.flow_id))?.resend_after ?? RESEND_S;
        } catch (e) {
          // the code email did not go out (or no answer): show the code screen with the reason and Send a new code,
          // so the person can ask again at once without typing the password again; a spent budget stays here
          if (!(e instanceof ApiError && (e.code === "code_send_failed" || e.code === "email_busy" || retryable(e)))) throw e;
          go({ s: "code", step: r.step, method: m });
          setCodeNotSent(true); // P1 (D4): the screen does not say "we sent a code" when it did not go out
          setErr(e instanceof ApiError && !retryable(e) ? t("codeSendFailed") : authErrorText(lang, e));
          return;
        }
      }
      go({ s: "code", step: r.step, method: m });
      if (wait) startCd(wait); // P2: the first code just went out: Send a new code waits its minute
      return;
    }
    setLinkTicket(r.link.link_ticket || null);
    if (screen.s !== "signin") go({ s: "signin" });
    setInfo(at(lang, "googleLinkFirst"));
  };
  const passkeySignIn = (flowId?: string) => run(async () => session(await api.passkeySignIn((o) => creds.get(o), flowId)), "passkeyFailed");
  // acceptTerms: the create screen's tick box (a new account needs it); the sign-in screen sends false, so a
  // person without an account is asked to agree on the create screen first (terms_required).
  const google = (acceptTerms = false, intent?: JoinIntent) =>
    run(async () => {
      if (options.google.mode === "redirect") {
        // OpenID Connect code flow: Google's own page, then back to this page with a one-time code (below)
        const { auth_url } = intent ? await api.googleStart(acceptTerms, p.invite ?? "", intent) : await api.googleStart(acceptTerms, p.invite ?? "");
        if (!goToGoogle(auth_url, p.navigate)) throw new ApiError(400, "google_invalid", "");
        return;
      }
      const n = await api.googleNonce();
      const credential = await (p.google ?? googleCredential)(options.google.client_id ?? n.client_id, n.nonce);
      await result(intent ? await api.googleSignIn(credential, p.invite ?? "", acceptTerms, intent) : await api.googleSignIn(credential, p.invite ?? "", acceptTerms));
    }, "googleFailed");
  // M16 UAT-03: the email path of the same application (an account with no role, never a patient account)
  const joinIntent = joinAllowed ? intent : undefined;
  // P3 (assessment section 6 item 3): signed in from a doctor or clinic journey (a new applicant, or an account that
  // already has a role): the workspace page that opens next opens that application (shell/applyIntent.ts).
  const signedIn = async () => {
    await p.onSignedIn(joinIntent ?? applyBack.current);
  };
  // Back from Google's page (redirect flow): take the code out of the address at once, then finish on the server.
  const returned = useRef(false);
  useEffect(() => {
    if (returned.current || options.google.mode !== "redirect") return;
    const back = takeGoogleReturn(p.search, p.replaceUrl);
    if (!back) return;
    returned.current = true;
    if ("error" in back) {
      setInfo(at(lang, "googleCancelled"));
      return;
    }
    setInfo(at(lang, "googleWorking"));
    void run(async () => result(await api.googleCallback(back.code, back.state)), "googleFailed");
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the page opens
  }, []);

  // M10 final: a confirm or reset link opened this page. Its flow id lives only in the tab that asked, so ask the
  // other MedBridge tabs of this browser for it (the token itself never leaves this page except in the body).
  const linked = useRef(false);
  useEffect(() => {
    if (linked.current || screen.s !== "linkWait") return;
    linked.current = true;
    const { kind, token } = screen.link;
    const purpose = purposeOf(kind);
    if (!purpose) return;
    void (async () => {
      const flowId = await askFlow(purpose, p.linkWaitMs, channel);
      if (!flowId) return go({ s: "linkElsewhere" });
      if (purpose === "reset") {
        go({ s: "reset", flow: { flow_id: flowId, expires_in: 0, message: "" }, link: token });
        return setInfo(at(lang, "linkReady"));
      }
      setBusy(true);
      try {
        p.session.adopt(await api.registerVerify(flowId, { link: token }));
        if (passkeysOn) go({ s: "addPasskey" });
        else await signedIn();
      } catch (e) {
        go({ s: "signin" });
        setErr(authErrorText(lang, e, "failed"));
      } finally {
        setBusy(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the page opens with a link
  }, []);
  // ...and the tab that asked answers while it shows that flow (the confirm code screen, or the reset screens)
  const answering = screen.s === "verify" ? { purpose: "register" as const, flowId: screen.flow.flow_id } : (screen.s === "sent" || (screen.s === "reset" && !screen.link)) ? { purpose: "reset" as const, flowId: screen.flow.flow_id } : null;
  useEffect(() => {
    if (!answering) return;
    return answerFlow(answering.purpose, answering.flowId, () => setOpenedElsewhere(true), channel);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the flow shown decides
  }, [answering?.purpose, answering?.flowId]);
  const elsewhereNote = openedElsewhere ? <div className="mb-3.5" role="status" data-testid="auth-link-elsewhere"><Note>{at(lang, "linkOpenedElsewhere")}</Note></div> : null;

  const tsWords = { label: t("turnstileLabel"), checking: t("turnstileChecking"), failed: t("turnstileLoadFailed"), tryAgain: t("tryAgain") };
  const tsRetryButton =
    tsRetry && !busy ? (
      <div className="mb-3.5">
        <Button kind="secondary" full disabled={tsWait} onClick={tsRetry} testId="auth-turnstile-retry">{t("tryAgain")}</Button>
      </div>
    ) : null;

  const layout = (heading: AuthKey, body: React.ReactNode, testId: string, langs = false) => (
    <AuthLayout lang={lang} onLang={langs ? p.onLang : undefined} heading={t(heading)} testId={testId}>
      {body}
      {/* login latency: progress words for screen readers too, and Try again after no answer */}
      <p className="mb-0 mt-3 text-center text-[15px] text-[#5f6166]" role="status" aria-live="polite" data-testid="auth-still-working">
        {busy && slow ? t("stillWorking") : ""}
      </p>
      {retry && !busy ? (
        <div className="mt-3">
          <Button kind="secondary" full onClick={retry} testId="auth-try-again">{t("tryAgain")}</Button>
        </div>
      ) : null}
    </AuthLayout>
  );

  switch (screen.s) {
    case "signin":
      // P2 (assessment section 9, mockup 03): one sign-in for every workspace. Google or email and password, then the
      // emailed code, then the workspace (a chooser only for several). No application box here any more: doctors and
      // clinics apply on their own screen (Get started, ?join=), so this screen has one primary button.
      return layout(
        "signInTitle",
        <>
          {options.google.enabled ? (
            <>
              <GoogleButton label={t("google")} onClick={() => void google()} disabled={busy} />
              <OrDivider>{t("orEmail")}</OrDivider>
            </>
          ) : null}
          <ErrorLine text={err} testId="auth-signin-error" />
          {info ? <div className="mb-3.5" role="status" data-testid="auth-info"><Note>{info}</Note></div> : null}
          <form noValidate onSubmit={(e) => (e.preventDefault(), fieldOk([["auth-email", !email.trim() && "needEmail"], ["auth-password", !password && "needPassword"]]) && void run(async () => result(await api.passwordSignIn(email, password)), "badLogin"))}>
            <TextField label={t("email")} placeholder={t("emailPh")} type="email" autoComplete="username" value={email} onChange={(e) => (setEmail(e.target.value), clear("auth-email"))} lang={lang} error={fErr("auth-email")} testId="auth-email" />
            <PasswordField label={t("password")} placeholder={t("passwordPh")} autoComplete="current-password" value={password} onChange={(e) => (setPassword(e.target.value), clear("auth-password"))} lang={lang} error={fErr("auth-password")} testId="auth-password" />
            {options.password_reset ? (
              <div className="-mt-1 mb-3.5 flex justify-end">
                <LinkButton onClick={() => go({ s: "forgot" })} testId="auth-forgot">{t("forgot")}</LinkButton>
              </div>
            ) : null}
            <Button type="submit" full busy={busy} testId="auth-submit">
              {busy ? t("signingIn") : t("signIn")}
            </Button>
          </form>
          {passkeysOn ? (
            <div className="mt-4">
              <Button kind="secondary" full icon="key" onClick={() => go({ s: "passkey" })} testId="auth-passkey">
                {t("passkey")}
              </Button>
            </div>
          ) : null}
          {options.email_code_signin ? (
            <p className="mb-0 mt-3 text-center text-[15px] text-[#5f6166]" data-testid="auth-signin-next">{t("signInNext")}</p>
          ) : (
            <p className="mb-0 mt-3 flex items-center justify-center gap-1.5 text-[14px] text-[#5f6166]">
              <DsIcon name="shieldok" size={18} />
              {t("secure")}
            </p>
          )}
          {canCreate ? (
            <p className="mb-0 mt-3 text-center text-[16px]">
              {/* P2: Get started opens the role chooser when doctors and clinics can apply too, else the patient sign-up
                  (shown, as before, only while new accounts can be made here) */}
              {t("newHere")} <LinkButton onClick={() => (setIntent(undefined), go(joinAllowed ? { s: "start" } : { s: "create" }))} testId="auth-create">{t("getStarted")}</LinkButton>
            </p>
          ) : null}
        </>,
        "auth-signin",
        true,
      );
    case "passkey":
      return layout(
        "passkeyTitle",
        <>
          {keyIcon}
          <p className="mb-3.5 mt-0 text-center">{t("passkeyBody")}</p>
          <ErrorLine text={err} />
          <Button full busy={busy} onClick={() => void passkeySignIn()} testId="auth-passkey-go">{t("continue")}</Button>
          <div className="mt-4">
            <Button kind="ghost" full onClick={() => go({ s: "signin" })} testId="auth-use-email">{t("useEmail")}</Button>
          </div>
        </>,
        "auth-passkey-screen",
      );
    case "code": {
      const { step, method } = screen;
      const staff = step.reasons.includes("staff_mfa");
      return layout(
        "codeTitle",
        <>
          {method === "email_code" && codeNotSent ? null : (
            <p className="mb-1 mt-0 text-center text-[#5f6166]" data-testid="auth-code-lead">{method === "totp" ? t("codeTotp") : step.email_hint ? t("codeEmailGoogle", { email: step.email_hint }) : t("codeEmail")}</p>
          )}
          <p className="mb-3 mt-0 text-center text-[14px] text-[#5f6166]" data-testid="auth-code-why">{t(step.reasons.includes("email_code_signin") ? "codePilot" : staff ? "codeStaff" : "codeWhy")}</p>
          {info ? <p className="mb-3 mt-0 text-center text-[15px] text-[#1d6b3a]" role="status" data-testid="auth-code-resent">{info}</p> : null}
          <ErrorLine text={err} />
          <form noValidate onSubmit={(e) => (e.preventDefault(), fieldOk([["auth-code", code.length < 6 && "needCode"]]) && void run(async () => session(await api.verifySecondStep(step.flow_id, method, code))))}>
            <CodeField value={code} onChange={(v) => (setCode(v), clear("auth-code"))} lang={lang} autoFocus error={fErr("auth-code")} testId="auth-code" />
            <div className="mt-4">
              <Button type="submit" full busy={busy} testId="auth-verify">{busy ? t(sendingNow ? "sendingCode" : "verifying") : t("verify")}</Button>
            </div>
          </form>
          {step.methods.includes("passkey") && passkeysOn ? (
            <div className="mt-4">
              <Button kind="secondary" full icon="key" onClick={() => void passkeySignIn(step.flow_id)} testId="auth-code-passkey">{t("usePasskeyInstead")}</Button>
            </div>
          ) : null}
          {method === "totp" && step.methods.includes("email_code") && !staff ? (
            <div className="mt-2 text-center">
              <LinkButton disabled={busy} onClick={() => void sending(() => run(async () => (await sendCode(step.flow_id, null), go({ s: "code", step, method: "email_code" }))))} testId="auth-email-code">{busy && sendingNow ? t("sendingCode") : t("emailMeCode")}</LinkButton>
            </div>
          ) : null}
          {method === "email_code" && step.reasons.includes("email_code_signin") ? (
            <div className="mt-2 text-center">
              {/* P2: a 60 s countdown after each code that went out; none after a code that did not go out */}
              <LinkButton disabled={busy || cd > 0} onClick={() => void sending(() => run(async () => sendCode(step.flow_id, "codeResent")))} testId="auth-code-resend">{busy && sendingNow ? t("sendingCode") : cd > 0 ? t("resendIn", { time: mmss(cd) }) : t("resend")}</LinkButton>
            </div>
          ) : null}
          {method === "email_code" ? <p className="mb-0 mt-2 text-center text-[14px] text-[#5f6166]" data-testid="auth-code-tips">{t("codeLife")} {t("newestOnly")} {t("spamTip")}</p> : null}
          {method === "email_code" && step.methods.includes("totp") ? (
            <div className="mt-2 text-center">
              <LinkButton onClick={() => go({ s: "code", step, method: "totp" })} testId="auth-app-code">{t("useAppInstead")}</LinkButton>
            </div>
          ) : null}
          {method === "totp" ? (
            <details className="mt-3 text-center" data-testid="auth-lost">
              <summary className="inline-flex min-h-11 cursor-pointer items-center font-semibold text-[#800020]">{t("lost")}</summary>
              <p className="m-0 text-left text-[14px] text-[#1f1f22]" data-testid="auth-lost-text">{t(staff ? "lostStaff" : "lostPatient")}</p>
            </details>
          ) : null}
        </>,
        "auth-code-screen",
      );
    }
    case "enrol":
      return layout(
        "enrolTitle",
        <>
          {info ? <div className="mb-3.5" role="status" data-testid="auth-google-enrol-first"><Note>{info}</Note></div> : null}
          <p className="mb-2 mt-0 text-[15px]">{t("enrolBody")}</p>
          {totpQrModules(screen.uri) ? (
            <>
              <p className="mb-2 mt-0 text-[15px] font-semibold" data-testid="auth-enrol-scan">{t("enrolScan")}</p>
              <TotpQr uri={screen.uri} label={t("enrolQrLabel")} testId="auth-enrol-qr" />
              <p className="mb-1 mt-0 text-[14px] text-[#5f6166]">{t("enrolTyped")}</p>
            </>
          ) : null}
          <p className="mb-3.5 mt-0 select-all break-all rounded-[10px] bg-[#faf3f5] p-3 font-mono text-[15px] font-semibold" data-testid="auth-enrol-secret">{screen.secret}</p>
          <ErrorLine text={err} />
          <form noValidate onSubmit={(e) => (e.preventDefault(), fieldOk([["auth-enrol-code", code.length < 6 && "needCode"]]) && void run(async () => (await p.session.mfaVerify(code), await signedIn())))}>
            <CodeField label={t("appCode")} value={code} onChange={(v) => (setCode(v), clear("auth-enrol-code"))} lang={lang} error={fErr("auth-enrol-code")} testId="auth-enrol-code" />
            <div className="mt-4"><Button type="submit" full busy={busy} testId="auth-enrol-verify">{t("verify")}</Button></div>
          </form>
        </>,
        "auth-enrol-screen",
      );
    case "create": {
      // P2 (mockup 04): the patient sign-up as step 1 of 3 (account, confirm email, pilot notice): the agreement first
      // (Google needs it too), the automatic check, Google, or email. A doctor's or clinic's email application has its
      // own step bar and no second Google button (Google was on the step before, which Back returns to).
      const back = joinIntent ? (
        <BackLink label={t("back")} onClick={() => go({ s: "apply", intent: joinIntent })} testId="auth-back-apply" />
      ) : joinAllowed ? (
        <BackLink label={t("changeRole")} onClick={() => go({ s: "start" })} testId="auth-change-role" />
      ) : null;
      if (!canCreate && !joinIntent)
        return layout(
          "createTitle",
          <>
            {back}
            <Note testId="auth-invite-only">{t("inviteOnly")}</Note>
            {/* P2: never a dead end (the patient journey of the home page can land here while sign-up is closed) */}
            <p className="mb-0 mt-4 text-center">
              {t("haveAccount")} <LinkButton onClick={() => go({ s: "signin" })} testId="auth-to-signin">{t("signIn")}</LinkButton>
            </p>
          </>,
          "auth-create-screen",
        );
      const patient = !joinIntent && !p.invite;
      return layout(
        joinIntent ? (joinIntent === "doctor" ? "joinDoctor" : "joinClinic") : patient ? "patientCreateTitle" : "createTitle",
        <>
          {back}
          {joinIntent ? (
            <StepBar step={1} of={4} text={t("applyEmailSteps")} testId="auth-create-steps" />
          ) : patient ? (
            <StepBar step={1} of={options.open_pilot ? 3 : 2} text={t(options.open_pilot ? "patientSteps3" : "patientSteps2")} testId="auth-create-steps" />
          ) : null}
          {joinIntent ? <p className="mb-3 mt-0 text-[15px] text-[#5f6166]" data-testid="auth-join-email-lead" data-join={joinIntent}>{t(options.email_code_signin ? "joinEmailLeadPilot" : "joinEmailLead")}</p> : null}
          {options.open_pilot && !p.invite ? <div className="mb-3.5" data-testid="auth-open-pilot"><Note>{t("openPilotNote", { date: pilotEndDate(options.open_pilot_until) })}</Note></div> : null}
          <Checkbox checked={terms} onChange={setTerms} testId="auth-terms">{t(joinIntent === "clinic" ? "joinTermsClinic" : "agree")}</Checkbox>
          <TurnstileBox needed={tsAsked} lang={lang} words={tsWords} />
          {options.google.enabled && !joinIntent ? (
            <>
              <GoogleButton label={t("google")} onClick={() => (terms ? void google(true) : setErr(t("termsNeeded")))} disabled={busy || tsWait} />
              <OrDivider>{t("orWithEmail")}</OrDivider>
            </>
          ) : null}
          <ErrorLine text={err} />
          {tsRetryButton}
          <form noValidate onSubmit={(e) => (e.preventDefault(), fieldOk([["auth-create-email", !email.trim() && "needEmail"], ["auth-create-password", password.length < 10 && "shortPassword"]]) && void run(async () => {
            if (!terms) throw new ApiError(400, "terms_required", "");
            let flow: FlowStarted;
            try {
              flow = joinIntent ? await api.registerStart(email, password, name.trim(), "", terms, joinIntent) : await api.registerStart(email, password, name.trim(), p.invite ?? "", terms);
            } catch (e) {
              // P1 (D4): the email did not go out; the person stays here to check the address and press again
              if (e instanceof ApiError && e.code === "code_send_failed") throw new ApiError(e.status, "reg_send_failed", "");
              throw e;
            }
            go({ s: "verify", flow, email: email.trim(), password, name: name.trim() });
            startCd(RESEND_S); // P2: the code just went out; Send a new code waits its minute
          }))}>
            <TextField label={t("fullName")} placeholder={t("fullNamePh")} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} lang={lang} testId="auth-name" />
            <TextField label={t("email")} placeholder={t("emailPh")} type="email" autoComplete="email" value={email} onChange={(e) => (setEmail(e.target.value), clear("auth-create-email"))} lang={lang} error={fErr("auth-create-email")} testId="auth-create-email" />
            <PasswordField label={t("password")} placeholder={t("newPasswordPh")} autoComplete="new-password" minLength={10} value={password} onChange={(e) => (setPassword(e.target.value), clear("auth-create-password"))} lang={lang} error={fErr("auth-create-password")} testId="auth-create-password" />
            <div className="mt-4"><Button type="submit" full busy={busy} disabled={tsWait} testId="auth-create-submit">{t("createBtn")}</Button></div>
          </form>
          {/* P1: not on a doctor's or clinic's own application screen (it contradicted Work with Us); P2: not while
              doctors and clinics can apply here (Change role above leads to their journeys) */}
          {joinIntent || joinAllowed ? null : <p className="mb-0 mt-4 text-center text-[14px] text-[#5f6166]">{t("staffInvite")}</p>}
          <p className="mb-0 mt-3 text-center">
            {t("haveAccount")} <LinkButton onClick={() => go({ s: "signin" })} testId="auth-to-signin">{t("signIn")}</LinkButton>
          </p>
        </>,
        "auth-create-screen",
      );
    }
    case "start":
      // P2 (mockup 02): Get started, the role chooser. Patient and family, doctor, clinic; one primary button.
      return layout(
        "startTitle",
        <>
          <p className="-mt-2 mb-4 mt-0 text-center text-[16px] text-[#5f6166]">{t("startLead")}</p>
          <div role="radiogroup" aria-labelledby="auth-title" className="grid gap-2.5" data-testid="auth-start-options">
            {([["patient", "P", "startPatient", "startPatientSub"], ["doctor", "D", "startDoctor", "startDoctorSub"], ["clinic", "C", "startClinic", "startClinicSub"]] as const).map(([k, letter, title, sub]) => (
              <button key={k} type="button" role="radio" aria-checked={pick === k} onClick={() => setPick(k)} className={`flex min-h-[72px] w-full items-start gap-3 rounded-[14px] border bg-white p-3.5 text-left ${pick === k ? "border-2 border-[#800020] bg-[#fdf8f9]" : "border-[#d9d2d5] hover:border-[#800020]"}`} data-testid={`auth-start-${k}`}>
                <span aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded-[10px] bg-[#f8edf0] text-[17px] font-bold text-[#800020]">{letter}</span>
                <span className="grid gap-0.5">
                  <span className="text-[17px] font-bold leading-snug text-[#1f1f22]">{t(title)}</span>
                  <span className="text-[15px] leading-snug text-[#5f6166]">{t(sub)}</span>
                </span>
              </button>
            ))}
          </div>
          <div className="mt-4">
            <Button full onClick={() => (pick === "patient" ? (setIntent(undefined), go({ s: "create" })) : (setIntent(pick), go({ s: "apply", intent: pick })))} testId="auth-start-continue">{t("continue")}</Button>
          </div>
          <p className="mb-0 mt-4 text-center text-[16px]">
            {t("haveAccount")} <LinkButton onClick={() => go({ s: "signin" })} testId="auth-start-signin">{t("signIn")}</LinkButton>
          </p>
          <p className="mb-0 mt-2 text-center text-[14px] text-[#5f6166]" data-testid="auth-start-family">{t("startFamilyNote")}</p>
        </>,
        "auth-start-screen",
        true,
      );
    case "apply": {
      // P2 (mockups 05 and 06, owner sections 4 and 5): the doctor's or clinic's own first step. Only the agreement, the
      // automatic check, Continue with Google and Apply with email instead; no password sign-in, no Forgot password, no
      // patient sign-up on it. Professional details come after the email is confirmed (saved drafts, as today).
      const k = screen.intent;
      return layout(
        k === "doctor" ? "joinDoctor" : "joinClinic",
        <>
          <BackLink label={t("changeRole")} onClick={() => go({ s: "start" })} testId="auth-change-role" />
          <section data-testid="auth-join" data-join={k}>
            <div className="mb-2 flex gap-1.5" aria-hidden="true">
              {[0, 1, 2, 3].map((i) => <span key={i} className={`h-1.5 flex-1 rounded-full ${i < 1 ? "bg-[#800020]" : "bg-[#ead7dc]"}`} />)}
            </div>
            <ol className="mb-3 mt-0 grid gap-1 pl-5 text-[15px] text-[#5f6166]" data-testid="auth-apply-steps">
              <li className="font-semibold text-[#1f1f22]">{t("applyStepAccount")}</li>
              <li>{t("applyStepConfirm")}</li>
              <li>{t(k === "doctor" ? "applyStepDoctor" : "applyStepClinic")}</li>
              <li>{t(k === "doctor" ? "applyStepSendDoctor" : "applyStepSendClinic")}</li>
            </ol>
            <p className="mb-3 mt-0 text-[15px] text-[#5f6166]" data-testid="auth-join-lead">{t(options.email_code_signin ? "joinLeadAnyPilot" : "joinLeadAny")}</p>
            {options.open_pilot ? <div className="mb-3.5" data-testid="auth-open-pilot"><Note>{t("openPilotNote", { date: pilotEndDate(options.open_pilot_until) })}</Note></div> : null}
            <Checkbox checked={terms} onChange={setTerms} testId="auth-join-terms">{t(k === "clinic" ? "joinTermsClinic" : "joinTerms")}</Checkbox>
            {/* P1 (D7, D8): the Google button here makes an applicant account, so it carries the check like the create screen */}
            <TurnstileBox needed={tsAsked} lang={lang} words={tsWords} />
            <GoogleButton label={t("google")} onClick={() => (terms ? void google(true, k) : setErr(t("termsNeeded")))} disabled={busy || tsWait} />
            <OrDivider>{t("or")}</OrDivider>
            <Button kind="secondary" full onClick={() => (setIntent(k), go({ s: "create" }))} testId="auth-join-email">{t("joinEmailInstead")}</Button>
          </section>
          <div className="mt-3.5">
            <ErrorLine text={err} testId="auth-signin-error" />
            {tsRetryButton}
            {info ? <div className="mb-3.5" role="status" data-testid="auth-info"><Note>{info}</Note></div> : null}
          </div>
          <p className="mb-0 mt-1 text-center text-[16px]" data-testid="auth-apply-signin">
            {t("appliedAlready")} <LinkButton onClick={() => go({ s: "signin" })} testId="auth-apply-signin-link">{t("signInStatus")}</LinkButton>
          </p>
        </>,
        "auth-apply-screen",
        true,
      );
    }
    case "verify":
      return layout(
        "checkEmail",
        <>
          {/* P1 (D4, D5): the full address just typed on this device (a typo is visible), neutral words, Change it */}
          <p className="mb-1 mt-0 break-words text-center text-[#5f6166]" data-testid="auth-sent-to">{t("regSentTo", { email: screen.email })}</p>
          <p className="mb-1 mt-0 text-center text-[14px] text-[#5f6166]" data-testid="auth-code-life">{t("codeLife")} {t("newestOnly")} {t("codeLimit")}</p>
          <p className="mb-2 mt-0 text-center text-[14px] text-[#5f6166]" data-testid="auth-reg-tips">{t("spamTip")} {t("regExistsTip")}</p>
          <p className="mb-3 mt-0 text-center"><LinkButton onClick={() => go({ s: "create" })} testId="auth-change-address">{t("changeAddress")}</LinkButton></p>
          {elsewhereNote}
          <ErrorLine text={err} />
          {info ? <p className="mb-3 mt-0 text-center text-[15px] text-[#1d6b3a]" role="status" data-testid="auth-resent">{info}</p> : null}
          <form noValidate onSubmit={(e) => (e.preventDefault(), fieldOk([["auth-verify-code", code.length < 6 && "needCode"]]) && void run(async () => {
            await p.session.adopt(await api.registerVerify(screen.flow.flow_id, { code }));
            if (passkeysOn) go({ s: "addPasskey" });
            else await signedIn();
          }))}>
            <CodeField value={code} onChange={(v) => (setCode(v), clear("auth-verify-code"))} lang={lang} autoFocus error={fErr("auth-verify-code")} testId="auth-verify-code" />
            <div className="mt-4"><Button type="submit" full busy={busy} testId="auth-verify-submit">{t("confirm")}</Button></div>
          </form>
          {flowGone ? (
            <div className="mt-4"><Button kind="secondary" full onClick={() => go({ s: "create" })} testId="auth-start-again">{t("startAgain")}</Button></div>
          ) : (
            <p className="mb-0 mt-4 text-center">
              {/* P1 (D1): a new code for THIS sign-up (POST /auth/register/resend). It used to start the sign-up again
                  (register/start), which asks Turnstile again with no widget on this screen: always refused. */}
              {/* P2: a 60 s countdown first ("Send a new code in 0:42"), from the server's resend_after after a resend */}
              <LinkButton disabled={busy || cd > 0} onClick={() => void run(async () => {
                try {
                  const r = await api.registerResend(screen.flow.flow_id, screen.email);
                  startCd(r.resend_after ?? RESEND_S);
                  setInfo(t(r.already_sent ? "codeAlreadySent" : "regResent"));
                } catch (e) {
                  if (e instanceof ApiError && e.code === "flow_invalid") {
                    setFlowGone(true);
                    throw new ApiError(e.status, "reg_flow_old", "");
                  }
                  throw e;
                }
              })} testId="auth-resend">{cd > 0 ? t("resendIn", { time: mmss(cd) }) : t("resend")}</LinkButton>
            </p>
          )}
        </>,
        "auth-verify-screen",
      );
    case "addPasskey":
      return layout(
        "easierTitle",
        <>
          {keyIcon}
          <p className="mb-2 mt-0 text-center">{t("easierBody")}</p>
          <p className="mb-3.5 mt-0 text-center text-[14px] text-[#5f6166]">{t("passkeyShared")}</p>
          <ErrorLine text={err} />
          <Button full busy={busy} onClick={() => void run(async () => (p.session.adopt(await api.passkeyAdd((o) => creds.create(o), "MedBridge passkey")), await signedIn()), "passkeyFailed")} testId="auth-add-passkey">{t("addPasskey")}</Button>
          <div className="mt-4"><Button kind="ghost" full onClick={() => void signedIn()} testId="auth-not-now">{t("notNow")}</Button></div>
        </>,
        "auth-add-passkey-screen",
      );
    case "forgot":
      return layout(
        "resetTitle",
        <>
          <p className="mb-3.5 mt-0 text-center text-[#5f6166]">{t("resetBody")}</p>
          <ErrorLine text={err} />
          <form noValidate onSubmit={(e) => (e.preventDefault(), fieldOk([["auth-forgot-email", !email.trim() && "needEmail"]]) && void run(async () => go({ s: "sent", flow: await api.forgot(email, lang) })))}>
            <TextField label={t("email")} placeholder={t("emailPh")} type="email" autoComplete="email" value={email} onChange={(e) => (setEmail(e.target.value), clear("auth-forgot-email"))} lang={lang} error={fErr("auth-forgot-email")} testId="auth-forgot-email" />
            <Button type="submit" full busy={busy} testId="auth-forgot-submit">{t("sendLink")}</Button>
          </form>
          <p className="mb-0 mt-4 text-center"><LinkButton onClick={() => go({ s: "signin" })} testId="auth-back">{t("backToSignIn")}</LinkButton></p>
        </>,
        "auth-forgot-screen",
      );
    case "sent":
      return layout(
        "checkEmail",
        <>
          <span className="mx-auto mb-3 mt-1 grid place-items-center text-[#800020]"><DsIcon name="mail" size={52} stroke={1.5} /></span>
          <p className="mb-2 mt-0 text-center" role="status" data-testid="auth-sent">{t("sentBody")}</p>
          <p className="mb-2 mt-0 text-center text-[14px] text-[#5f6166]" data-testid="auth-sent-staff">{t("sentStaff")}</p>
          {options.google.enabled ? <p className="mb-3.5 mt-0 text-center text-[14px] text-[#5f6166]" data-testid="auth-sent-google">{t("sentGoogle")}</p> : <div className="mb-1.5" />}
          {elsewhereNote}
          <Button full kind="secondary" onClick={() => go({ s: "reset", flow: screen.flow })} testId="auth-have-code">{t("haveCode")}</Button>
          <p className="mb-0 mt-4 text-center"><LinkButton onClick={() => go({ s: "signin" })} testId="auth-back">{t("backToSignIn")}</LinkButton></p>
        </>,
        "auth-sent-screen",
      );
    case "reset":
      return layout(
        "newPwTitle",
        <>
          {screen.link ? null : elsewhereNote}
          {info ? <div className="mb-3.5" role="status" data-testid="auth-info"><Note>{info}</Note></div> : null}
          <ErrorLine text={err} />
          <form noValidate onSubmit={(e) => (e.preventDefault(), fieldOk([["auth-reset-code", !screen.link && code.length < 6 && "needCode"], ["auth-new-password", password.length < 10 && "shortPassword"], ["auth-new-password2", password !== password2 && "mismatch"]]) && void run(async () => {
            const r = await api.reset(screen.flow.flow_id, screen.link ? { link: screen.link } : { code }, password, needFactor ? (lostFactor ? { lost_factor: true } : { totp_code: totp }) : {});
            setPassword("");
            setPassword2("");
            go({ s: "resetDone", pending: (r as RecoveryPending).status === "recovery_pending" });
          }))}>
            {screen.link ? null : <TextField label={t("emailCode")} inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => (setCode(e.target.value.replace(/\D/g, "").slice(0, 6)), clear("auth-reset-code"))} lang={lang} error={fErr("auth-reset-code")} testId="auth-reset-code" />}
            <PasswordField label={t("newPassword")} placeholder={t("newPasswordPh")} autoComplete="new-password" value={password} onChange={(e) => (setPassword(e.target.value), clear("auth-new-password"))} lang={lang} error={fErr("auth-new-password")} testId="auth-new-password" />
            <PasswordField label={t("again")} placeholder={t("againPh")} autoComplete="new-password" value={password2} onChange={(e) => (setPassword2(e.target.value), clear("auth-new-password2"))} lang={lang} error={fErr("auth-new-password2") ?? (password2 && password !== password2 ? t("mismatch") : null)} testId="auth-new-password2" />
            {needFactor ? (
              <div className="mb-3 grid gap-2" data-testid="auth-reset-factor">
                {!lostFactor ? <CodeField label={t("appCode")} value={totp} onChange={setTotp} lang={lang} testId="auth-reset-totp" /> : null}
                <Checkbox checked={lostFactor} onChange={setLostFactor} testId="auth-reset-lost">{t("lostIt")}</Checkbox>
                {lostFactor ? <Note testId="auth-reset-wait">{t("lostWait")}</Note> : null}
              </div>
            ) : null}
            <p className="mb-1 mt-0 text-[14px] text-[#5f6166]">{t("resetNote")}</p>
            <p className="mb-0 mt-0 text-[14px] text-[#5f6166]" data-testid="auth-reset-staff">{t("resetStaff")}</p>
            <div className="mt-4"><Button type="submit" full busy={busy} testId="auth-reset-submit">{t("savePassword")}</Button></div>
          </form>
        </>,
        "auth-reset-screen",
      );
    case "resetDone":
      return layout(
        "newPwTitle",
        <>
          <SuccessState title={t(screen.pending ? "checkEmail" : "savedShort")} text={t(screen.pending ? "pending" : "saved")} testId="auth-reset-done" />
          <div className="mt-5"><Button full onClick={() => go({ s: "signin" })} testId="auth-back">{t("backToSignIn")}</Button></div>
        </>,
        "auth-reset-done-screen",
      );
    case "linkWait":
      return layout("checking", <p className="m-0 text-center text-[16px]" role="status" aria-live="polite" data-testid="auth-link-wait">{t("linkOpening")}</p>, "auth-link-wait-screen");
    case "linkElsewhere":
      return layout(
        "linkElsewhereTitle",
        <>
          <span className="mx-auto mb-3 mt-1 grid place-items-center text-[#800020]"><DsIcon name="mail" size={52} stroke={1.5} /></span>
          <p className="mb-3.5 mt-0 text-center" data-testid="auth-link-elsewhere-body">{t("linkElsewhere")}</p>
          <Button full kind="secondary" onClick={() => go({ s: "signin" })} testId="auth-back">{t("backToSignIn")}</Button>
        </>,
        "auth-link-elsewhere-screen",
      );
    case "recoveryCancel":
      return layout(
        "recCancelTitle",
        <>
          <p className="mb-3.5 mt-0 text-center" data-testid="auth-rec-cancel-body">{t("recCancelBody")}</p>
          <ErrorLine text={err} />
          <Button full busy={busy} onClick={() => void run(async () => (await api.recoveryCancel(screen.token), go({ s: "recoveryCancelled" })))} testId="auth-rec-cancel">{t("recCancelBtn")}</Button>
          <p className="mb-0 mt-4 text-center"><LinkButton onClick={() => go({ s: "signin" })} testId="auth-back">{t("backToSignIn")}</LinkButton></p>
        </>,
        "auth-rec-cancel-screen",
      );
    case "recoveryCancelled":
      return layout(
        "recCancelTitle",
        <>
          <SuccessState title={t("recCancelledShort")} text={t("recCancelled")} testId="auth-rec-cancelled" />
          <div className="mt-5"><Button full onClick={() => go({ s: "signin" })} testId="auth-back">{t("backToSignIn")}</Button></div>
        </>,
        "auth-rec-cancelled-screen",
      );
  }
}
