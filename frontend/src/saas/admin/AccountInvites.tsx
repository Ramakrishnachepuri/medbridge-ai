// M10 final, access track: the platform admin's "Account invitations" (POST /api/v2/admin/registration-invites).
// Creating an account on MedBridge is by invitation only. A platform admin invites a clinic admin or a doctor;
// the email link lets that person create their sign-in (password, then an authenticator app). The account has no
// role until their clinic's own invitation gives it one (Staff and invitations, then Invitations for you after
// sign-in). Patient and family invitations show only while the server allows them (real patient onboarding,
// GET /auth/options patient_onboarding); on production they stay closed until the owner's approvals.
// The section draws only where the server offers invitations (registration = invite).
import { useState } from "react";
import { ApiError } from "../types";
import { StepUpDialog } from "../clinical/DoctorClinical";
import type { ClinicalApi } from "../clinical/types";
import type { Lang, T3 } from "../shell/i18n";

export const INVITE_TEXT = Object.freeze({
  title: ["Account invitations", "ఖాతా ఆహ్వానాలు", "खाता निमंत्रण"],
  intro: [
    "New accounts are by invitation only. Invite a clinic admin or a doctor by email. After they create their sign-in, their clinic gives them their role from Staff and invitations.",
    "కొత్త ఖాతాలు ఆహ్వానంతో మాత్రమే. క్లినిక్ అడ్మిన్ లేదా డాక్టర్‌ను ఈమెయిల్ ద్వారా ఆహ్వానించండి. వారు సైన్ ఇన్ సిద్ధం చేసుకున్న తర్వాత, వారి క్లినిక్ సిబ్బంది మరియు ఆహ్వానాల నుండి వారికి పాత్ర ఇస్తుంది.",
    "नए खाते सिर्फ़ निमंत्रण से बनते हैं। किसी क्लिनिक एडमिन या डॉक्टर को ईमेल से निमंत्रण भेजें। साइन इन बनाने के बाद, उनका क्लिनिक स्टाफ़ और निमंत्रण से उन्हें उनकी भूमिका देता है।",
  ],
  email: ["Their email address", "వారి ఈమెయిల్ చిరునామా", "उनका ईमेल पता"],
  who: ["Who are they?", "వారు ఎవరు?", "वे कौन हैं?"],
  staff: ["Clinic admin or doctor", "క్లినిక్ అడ్మిన్ లేదా డాక్టర్", "क्लिनिक एडमिन या डॉक्टर"],
  patient: ["Patient or family member", "రోగి లేదా కుటుంబ సభ్యులు", "मरीज़ या परिवार का सदस्य"],
  patientClosed: [
    "Patient and family accounts are not open yet. Only clinic staff can be invited.",
    "రోగి, కుటుంబ ఖాతాలు ఇంకా తెరవలేదు. క్లినిక్ సిబ్బందిని మాత్రమే ఆహ్వానించవచ్చు.",
    "मरीज़ और परिवार के खाते अभी खुले नहीं हैं। सिर्फ़ क्लिनिक स्टाफ़ को निमंत्रण भेजा जा सकता है।",
  ],
  send: ["Send invitation", "ఆహ్వానం పంపండి", "निमंत्रण भेजें"],
  sending: ["Sending...", "పంపుతోంది...", "भेजा जा रहा है..."],
  badEmail: ["Please enter a valid email address.", "దయచేసి సరైన ఈమెయిల్ చిరునామా ఇవ్వండి.", "कृपया सही ईमेल पता लिखें।"],
  sent: ["Invitation sent to {email}. The link works for {days} days.", "{email} కు ఆహ్వానం పంపాము. లింక్ {days} రోజులు పని చేస్తుంది.", "{email} को निमंत्रण भेज दिया। लिंक {days} दिन काम करेगा।"],
  closed: ["Patient and family accounts are not open yet.", "రోగి, కుటుంబ ఖాతాలు ఇంకా తెరవలేదు.", "मरीज़ और परिवार के खाते अभी खुले नहीं हैं।"],
  busy: ["The invitation could not be sent right now. Please try again later.", "ఇప్పుడు ఆహ్వానం పంపలేకపోయాం. దయచేసి తర్వాత మళ్ళీ ప్రయత్నించండి.", "अभी निमंत्रण नहीं भेजा जा सका। कृपया बाद में फिर कोशिश करें।"],
  failed: ["Something did not work. Please try again.", "ఏదో పని చేయలేదు. దయచేసి మళ్ళీ ప్రయత్నించండి.", "कुछ काम नहीं किया। कृपया फिर से कोशिश करें।"],
} satisfies Record<string, T3>);
export type InviteKey = keyof typeof INVITE_TEXT;
export function ix(lang: Lang, k: InviteKey, vars?: Record<string, string | number>): string {
  let s: string = INVITE_TEXT[k][lang === "te" ? 1 : lang === "hi" ? 2 : 0];
  for (const [n, v] of Object.entries(vars ?? {})) s = s.split(`{${n}}`).join(String(v));
  return s;
}

export type InviteKind = "staff" | "patient";
export interface AccountInvitesApi {
  /** What the server offers: invitations at all (registration = invite) and patient invitations (onboarding). */
  available(): Promise<{ invites: boolean; patients: boolean }>;
  send(t: string, email: string, kind: InviteKind): Promise<{ expires_in_days: number }>;
}

export const validInviteEmail = (e: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e.trim()) && e.trim().length <= 254;

/** A server refusal in the person's language (the server's own words for anything else). */
export function inviteError(lang: Lang, e: unknown): string {
  if (e instanceof ApiError) {
    if (e.code === "patient_onboarding_closed") return ix(lang, "closed");
    if (e.code === "email_busy") return ix(lang, "busy");
    if (e.code === "invalid_email" || e.code === "synthetic_only") return e.message || ix(lang, "badEmail");
    if (e.status === 403 && e.code === "step_up_required") return e.message;
  }
  return ix(lang, "failed");
}

export function AccountInvites({ api, t, lang, patients, onSent, stepApi }: { api: AccountInvitesApi; t: string; lang: Lang; patients: boolean; onSent?: () => void; stepApi?: Pick<ClinicalApi, "stepUp" | "stepUpHint"> }) {
  // M17 (UAT-06 audit): a send the server refuses with step_up_required opens the authenticator code dialog
  // (StepUpDialog, as the admin useAction does) and sends once more after a valid code.
  const [confirm, setConfirm] = useState(false);
  const [email, setEmail] = useState("");
  const [kind, setKind] = useState<InviteKind>("staff");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const inp = "min-h-11 w-full rounded-[10px] border border-[#cfc6c9] px-3 text-[16px] focus:border-[#800020] focus:outline-none";
  const primary = "inline-flex min-h-11 items-center justify-center rounded-[12px] bg-[#800020] px-4 text-[15px] font-semibold text-white disabled:opacity-60";
  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (busy) return;
    setOk(null);
    if (!validInviteEmail(email)) return setErr(ix(lang, "badEmail"));
    setErr(null);
    setBusy(true);
    try {
      const r = await api.send(t, email.trim(), patients ? kind : "staff");
      setOk(ix(lang, "sent", { email: email.trim(), days: r.expires_in_days }));
      setEmail("");
      onSent?.();
    } catch (x) {
      if (x instanceof ApiError && x.code === "step_up_required" && stepApi) setConfirm(true);
      else setErr(inviteError(lang, x));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="grid gap-3 rounded-[14px] border border-[#e4dfe1] bg-white p-4" aria-labelledby="acct-inv-title" data-testid="account-invites">
      <h3 id="acct-inv-title" className="m-0 text-[17px] font-bold text-[#800020]">{ix(lang, "title")}</h3>
      <p className="m-0 text-[15px] text-[#1f1f22]">{ix(lang, "intro")}</p>
      <form className="grid gap-3" onSubmit={submit} noValidate data-testid="account-invite-form">
        <label className="grid gap-1 text-[15px] font-semibold">
          {ix(lang, "email")}
          <input className={inp} type="email" autoComplete="off" maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} data-testid="account-invite-email" />
        </label>
        {patients ? (
          <fieldset className="m-0 grid gap-1 border-0 p-0">
            <legend className="mb-1 text-[15px] font-semibold">{ix(lang, "who")}</legend>
            {(["staff", "patient"] as const).map((k) => (
              <label key={k} className="flex min-h-11 items-center gap-2 text-[15px]">
                <input type="radio" name="account-invite-kind" className="h-5 w-5 accent-[#800020]" checked={kind === k} onChange={() => setKind(k)} data-testid={`account-invite-kind-${k}`} />
                {ix(lang, k)}
              </label>
            ))}
          </fieldset>
        ) : (
          <p className="m-0 text-[14px] text-[#5c5458]" data-testid="account-invite-staff-only">{ix(lang, "patientClosed")}</p>
        )}
        {err ? <p className="m-0 text-[15px] text-[#b3261e]" role="alert" data-testid="account-invite-error">{err}</p> : null}
        {ok ? <p className="m-0 text-[15px] text-[#1f1f22]" role="status" data-testid="account-invite-sent">{ok}</p> : null}
        <button type="submit" className={`${primary} justify-self-start`} disabled={busy} data-testid="account-invite-send">{busy ? ix(lang, "sending") : ix(lang, "send")}</button>
      </form>
      {confirm && stepApi ? (
        <StepUpDialog
          lang={lang}
          api={stepApi}
          onCancel={() => setConfirm(false)}
          onDone={() => {
            setConfirm(false);
            void submit();
          }}
        />
      ) : null}
    </section>
  );
}
