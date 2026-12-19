// M10 final, access track: "Set your password" from a one-time link. Two links open it, both on a workspace
// page (admin.html#/setup?t=..., or #/staff/reset?t=... from a clinic admin's staff reset email):
//   * the first platform admin's setup link, printed once to the owner's terminal by the production
//     bootstrap (backend/medbridge/saas/bootstrap.py);
//   * a staff sign-in reset by a clinic admin.
// The token leaves the address bar at once (kept in memory only), and the server checks it, uses it once and
// refuses a weak password before using it up. After this the person signs in with the new password and adds
// an authenticator app (staff always need the second step).
import { useState } from "react";
import { ApiError } from "../types";
import type { Lang, T3 } from "../shell/i18n";
import { AuthLayout } from "./AuthScreens";

type Requester = { request<T>(method: string, path: string, body?: unknown): Promise<T> };

export const SETUP_TEXT = Object.freeze({
  title: ["Set your password", "మీ పాస్‌వర్డ్ పెట్టుకోండి", "अपना पासवर्ड सेट करें"],
  intro: [
    "Choose a password for your MedBridge account. Then sign in and add your authenticator app.",
    "మీ MedBridge ఖాతాకు ఒక పాస్‌వర్డ్ ఎంచుకోండి. తర్వాత సైన్ ఇన్ చేసి మీ ఆథెంటికేటర్ యాప్ జోడించండి.",
    "अपने MedBridge खाते के लिए एक पासवर्ड चुनें। फिर साइन इन करें और अपना ऑथेंटिकेटर ऐप जोड़ें।",
  ],
  newPw: ["New password", "కొత్త పాస్‌వర్డ్", "नया पासवर्ड"],
  again: ["Type it again", "మళ్ళీ టైప్ చేయండి", "फिर से लिखें"],
  hint: ["At least 12 characters. A few words you will remember work well.", "కనీసం 12 అక్షరాలు. మీకు గుర్తుండే కొన్ని పదాలు బాగుంటాయి.", "कम से कम 12 अक्षर। याद रहने वाले कुछ शब्द अच्छे रहते हैं।"],
  save: ["Save password", "పాస్‌వర్డ్ సేవ్ చేయండి", "पासवर्ड सेव करें"],
  saving: ["Saving...", "సేవ్ అవుతోంది...", "सेव हो रहा है..."],
  mismatch: ["The two passwords are not the same.", "రెండు పాస్‌వర్డ్‌లు ఒకటి కావు.", "दोनों पासवर्ड एक जैसे नहीं हैं।"],
  short: ["Please use at least 12 characters.", "దయచేసి కనీసం 12 అక్షరాలు వాడండి.", "कृपया कम से कम 12 अक्षर इस्तेमाल करें।"],
  used: [
    "This link was already used or has expired. Ask the person who sent it for a new one.",
    "ఈ లింక్ ఇప్పటికే వాడారు లేదా గడువు ముగిసింది. పంపినవారిని కొత్తది అడగండి.",
    "यह लिंक पहले ही इस्तेमाल हो चुका है या इसकी समय-सीमा ख़त्म हो गई है। भेजने वाले से नया लिंक माँगें।",
  ],
  failed: ["Something did not work. Please try again.", "ఏదో పని చేయలేదు. దయచేసి మళ్ళీ ప్రయత్నించండి.", "कुछ काम नहीं किया। कृपया फिर से कोशिश करें।"],
  done: ["Your password is set. Sign in now, then add your authenticator app.", "మీ పాస్‌వర్డ్ సెట్ అయింది. ఇప్పుడు సైన్ ఇన్ చేసి, ఆథెంటికేటర్ యాప్ జోడించండి.", "आपका पासवर्ड सेट हो गया। अब साइन इन करें, फिर अपना ऑथेंटिकेटर ऐप जोड़ें।"],
  toSignIn: ["Go to sign in", "సైన్ ఇన్‌కు వెళ్ళండి", "साइन इन पर जाएँ"],
} satisfies Record<string, T3>);
export type SetupKey = keyof typeof SETUP_TEXT;
export const sx = (lang: Lang, k: SetupKey) => SETUP_TEXT[k][lang === "te" ? 1 : lang === "hi" ? 2 : 0];

/** The one-time token in a page hash: #/setup?t=... or #/staff/reset?t=... (nothing else is read). */
export function setupTokenFrom(hash: string): string | null {
  const m = /^#\/(setup|staff\/reset)\?t=([A-Za-z0-9_-]{20,100})$/.exec(hash);
  return m ? m[2] : null;
}

/** Client-side checks before the server's own password policy (the server decides). */
export function setupProblem(pw: string, again: string): SetupKey | null {
  if (pw.length < 12) return "short";
  if (pw !== again) return "mismatch";
  return null;
}

export function SetupAccount({ api, token, lang, onLang, onDone }: { api: Requester; token: string; lang: Lang; onLang?: (l: Lang) => void; onDone: () => void }) {
  const [pw, setPw] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const inp = "min-h-11 w-full rounded-[10px] border border-[#cfc6c9] px-3 text-[16px] focus:border-[#800020] focus:outline-none";
  const primary = "inline-flex min-h-11 w-full items-center justify-center rounded-[12px] bg-[#800020] px-4 text-[16px] font-semibold text-white disabled:opacity-60";
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const p = setupProblem(pw, again);
    if (p) return setErr(sx(lang, p));
    setErr(null);
    setBusy(true);
    try {
      await api.request("POST", "/auth/staff-reset/complete", { token, new_password: pw });
      setPw("");
      setAgain("");
      setDone(true);
    } catch (x) {
      if (x instanceof ApiError && x.code === "link_invalid") setErr(sx(lang, "used"));
      else if (x instanceof ApiError && x.code === "weak_password") setErr(x.message);
      else setErr(sx(lang, "failed"));
    } finally {
      setBusy(false);
    }
  };
  return (
    <AuthLayout lang={lang} onLang={onLang} heading={sx(lang, "title")} testId="setup-account">
      {done ? (
        <div className="grid gap-4">
          <p className="m-0 text-[15px] text-[#1f1f22]" role="status" data-testid="setup-done">{sx(lang, "done")}</p>
          <button type="button" className={primary} onClick={onDone} data-testid="setup-to-signin">{sx(lang, "toSignIn")}</button>
        </div>
      ) : (
        <form className="grid gap-3" onSubmit={submit} noValidate data-testid="setup-form">
          <p className="m-0 text-[15px] text-[#1f1f22]">{sx(lang, "intro")}</p>
          <label className="grid gap-1 text-[15px] font-semibold">
            {sx(lang, "newPw")}
            <input className={inp} type="password" autoComplete="new-password" maxLength={128} value={pw} onChange={(e) => setPw(e.target.value)} data-testid="setup-password" />
          </label>
          <label className="grid gap-1 text-[15px] font-semibold">
            {sx(lang, "again")}
            <input className={inp} type="password" autoComplete="new-password" maxLength={128} value={again} onChange={(e) => setAgain(e.target.value)} data-testid="setup-password2" />
          </label>
          <p className="m-0 text-[14px] text-[#5c5458]">{sx(lang, "hint")}</p>
          {err ? <p className="m-0 text-[15px] text-[#b3261e]" role="alert" data-testid="setup-error">{err}</p> : null}
          <button type="submit" className={primary} disabled={busy} data-testid="setup-save">{busy ? sx(lang, "saving") : sx(lang, "save")}</button>
        </form>
      )}
    </AuthLayout>
  );
}
