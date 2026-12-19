// Review sign-in (build:review only): email + password + 6-digit authenticator code in one step,
// POST /api/v2/auth/review/login. Both factors are checked together on the server, and this screen
// shows the same message for any wrong email, password or code (it never says which one).
import { useState } from "react";
import { btnPrimary, Field, inputCls, Notice } from "./ui/kit";
import type { HttpClient } from "./http";
import { reviewErrorText } from "./reviewText";
import { type Me, type Ws, WS_LABEL } from "./types";
import { LegalLinks } from "./legal/LegalView";
import { type SignInKey, type SignInLang, signInProblems, st } from "./signinText";


// M10 Phase 2b (owner acceptance, as the auth screens): Sign in stays filled and pressable; the form is
// checked when it is pressed, each message sits under its field (English, Telugu or Hindi) and the cursor
// goes to the first field to fix. The page itself stays in English (lang only picks the field messages).
export function ReviewSignIn({ client, ws, onDone, lang = "en" }: { client: HttpClient; ws: Ws; onDone: (me: Me) => void; lang?: SignInLang }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [fe, setFe] = useState<Partial<Record<string, SignInKey>>>({});
  const fErr = (id: string) => { const k = fe[id]; return k ? st(lang, k) : undefined; };
  const clear = (id: string) => setFe((f) => (f[id] ? { ...f, [id]: undefined } : f));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const bad = signInProblems(email, password, code);
    setFe(Object.fromEntries(bad));
    setErr(null);
    if (bad.length) {
      requestAnimationFrame(() => {
        const el = document.querySelector<HTMLElement>(`[data-testid="${bad[0][0]}"]`);
        el?.focus({ preventScroll: true });
        el?.scrollIntoView?.({ block: "center" });
      });
      return;
    }
    setBusy(true);
    try {
      await client.reviewLogin(email.trim(), password, code.replace(/\s+/g, ""));
      onDone(await client.me());
    } catch (x) {
      setErr(reviewErrorText(x));
      setCode("");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto grid max-w-[460px] gap-4 rounded-[16px] border border-brand-200 bg-white p-5" data-testid="review-signin">
      <div className="flex items-center gap-2">
        <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" className="shrink-0 text-brand-600">
          <path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3z" />
          <path d="M9 12l2 2 4-4" />
        </svg>
        <span className="text-[19px] font-semibold text-brand-600">MedBridge</span>
      </div>
      <h1 className="text-[24px] font-semibold text-ink">Sign in to the {WS_LABEL[ws]} workspace</h1>
      {err ? (
        <Notice kind="error" testId="review-signin-error">
          {err}
        </Notice>
      ) : null}
      <form className="grid gap-3" onSubmit={submit} noValidate>
        <Field label="Email" error={fErr("review-email")}>
          {(id, d) => <input id={id} className={inputCls} type="email" autoComplete="username" required aria-invalid={fe["review-email"] ? true : undefined} aria-describedby={d} value={email} onChange={(e) => (setEmail(e.target.value), clear("review-email"))} data-testid="review-email" />}
        </Field>
        <Field label="Password" error={fErr("review-password")}>
          {(id, d) => <input id={id} className={inputCls} type="password" autoComplete="current-password" required aria-invalid={fe["review-password"] ? true : undefined} aria-describedby={d} value={password} onChange={(e) => (setPassword(e.target.value), clear("review-password"))} data-testid="review-password" />}
        </Field>
        <Field label="6-digit code from your authenticator app" error={fErr("review-code")}>
          {(id, d) => (
            <input id={id} className={inputCls} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]*" maxLength={8} required aria-invalid={fe["review-code"] ? true : undefined} aria-describedby={d} value={code} onChange={(e) => (setCode(e.target.value), clear("review-code"))} data-testid="review-code" />
          )}
        </Field>
        <button type="submit" className={btnPrimary} disabled={busy} aria-busy={busy || undefined} data-testid="review-submit">
          {busy ? "Signing in..." : "Sign in"}
        </button>
        <p className="text-[14px] text-muted">Invite-only review. Accounts were set up by the project owner. Every sign-in needs the password and a fresh authenticator code.</p>
      </form>
      <LegalLinks lang={lang} testId="signin-legal" />
    </div>
  );
}
