// M12: the "Work with Us" (doctor, #work-with-us) and "Partner with Us" (clinic, #partner-with-us) forms of the
// landing page. The page first asks the server whether the form is open (GET /api/v2/auth/options, applications);
// both are off by default, and then only the "not open yet" note shows. Sending stores a pending application
// (POST /api/v2/applications/doctor or /clinic); a MedBridge platform admin decides it, and nothing opens until
// then. No cookie, no token, nothing kept on this device. Fields are checked only when Send is pressed: each
// message under its field, the cursor on the first one to fix.
import { useEffect, useState } from "react";
import { BrandMark, Button, Checkbox, Note, SuccessState, TextField } from "../ds/components";
import { INPUT, LABEL } from "../ds/tokens";
import { type Lang } from "../shell/i18n";
import { LegalLinks } from "../legal/LegalView";
import { READ_TIMEOUT_MS, safeFetch } from "../networkError";
import { ApiError } from "../types";
import { withWake } from "../wake";
import { type ApplyKey, type ApplyKind, CLINIC_FIELDS, DOCTOR_FIELDS, FIELD_LABEL, OPTIONAL, ap, applyBody, applyErrorKey, applyProblems } from "./applyText";

const API = ((import.meta.env.VITE_API_BASE as string | undefined) ?? "").trim().replace(/\/+$/, "");
type Fetch = typeof fetch;

export function ApplyForm({ kind, lang, fetcher }: { kind: ApplyKind; lang: Lang; fetcher?: Fetch }) {
  const f = fetcher ?? ((u: Parameters<Fetch>[0], i?: RequestInit) => safeFetch(String(u), i ?? {}, READ_TIMEOUT_MS));
  const t = (k: ApplyKey) => ap(lang, k);
  const [open, setOpen] = useState<boolean | null>(null);
  const [withGoogle, setWithGoogle] = useState(false); // M13: doctor and clinic onboarding with Google is on
  const [v, setV] = useState<Record<string, string>>({});
  const [consult, setConsult] = useState("both");
  const [terms, setTerms] = useState(false);
  const [fe, setFe] = useState<Partial<Record<string, ApplyKey>>>({});
  const [err, setErr] = useState<ApplyKey | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  // P1 (2026-12-28, D10): while the free API wakes, its first answer may be a gateway page, no connection or no answer
  // in time. That used to read as "applications are closed" (and hid Apply with Google and with email). Now the page
  // says MedBridge is waking up and tries again (wake.ts, about a minute), then offers Try again. Only a real answer
  // (JSON options, or a 404 for a server without them) decides open or closed.
  const [wake, setWake] = useState<"no" | "waking" | "failed">("no");
  const [round, setRound] = useState(0);
  useEffect(() => {
    let live = true;
    type Opts = { applications?: Record<string, boolean>; professional_onboarding?: boolean; google?: { enabled?: boolean } } | null;
    const ask = async (): Promise<Opts> => {
      const r = await f(`${API}/api/v2/auth/options`, { credentials: "omit" });
      if (r.status >= 500) throw new ApiError(r.status, "unavailable", "");
      if (!r.ok) return null; // the server answered: not offered here
      try {
        return (await r.json()) as Opts;
      } catch {
        throw new ApiError(r.status, "unavailable", ""); // a host page instead of MedBridge's answer: still waking
      }
    };
    withWake(ask, { live: () => live, onWaking: () => live && setWake("waking") })
      .then((o) => {
        if (!live) return;
        setWake("no");
        setWithGoogle(o?.professional_onboarding === true && o?.google?.enabled === true);
        setOpen(o?.applications?.[kind] === true);
      })
      .catch(() => live && setWake("failed"));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per form (and per Try again)
  }, [kind, round]);
  useEffect(() => {
    document.title = `MedBridge: ${ap("en", kind === "doctor" ? "workTitle" : "partnerTitle")}`;
    window.scrollTo({ top: 0 });
  }, [kind]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const bad = applyProblems(kind, v, terms);
    setFe(Object.fromEntries(bad));
    setErr(null);
    if (bad.length) {
      requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-testid="apply-${bad[0][0]}"]`)?.focus());
      return;
    }
    setBusy(true);
    try {
      const r = await f(`${API}/api/v2/applications/${kind}`, { method: "POST", credentials: "omit", headers: { "Content-Type": "application/json" }, body: JSON.stringify(applyBody(kind, v, consult, terms)) });
      if (r.status === 202) setDone(true);
      else {
        const j = (await r.json().catch(() => null)) as { error?: string } | null;
        setErr(applyErrorKey(r.status, j?.error));
      }
    } catch {
      setErr("failed");
    } finally {
      setBusy(false);
    }
  };

  const fields = kind === "doctor" ? DOCTOR_FIELDS : CLINIC_FIELDS;
  const type = (k: string) => (k === "email" ? "email" : k === "mobile" ? "tel" : "text");
  const auto: Record<string, string> = { full_name: "name", contact_person: "name", email: "email", mobile: "tel", city: "address-level2", country: "country-name", address: "street-address", clinic_name: "organization", practice_name: "organization" };
  return (
    <main className="min-h-screen bg-white md:bg-[#faf7f8] md:py-8" data-testid={`apply-${kind}`}>
      <div className="mx-auto w-full max-w-[560px] px-5 pb-8 pt-4 md:rounded-[18px] md:border md:border-[#e4dfe1] md:bg-white md:px-9 md:py-7">
        <a href="#top" className="inline-flex min-h-11 items-center gap-1 rounded-[6px] text-[14px] font-semibold text-[#800020] hover:underline" data-testid="apply-back-home">
          <span aria-hidden="true">&larr;</span> {t("backHome")}
        </a>
        <div className="mt-1 grid justify-items-center">
          <BrandMark size={52} />
          <div className="mt-2 text-[24px] font-bold text-[#800020]">MedBridge</div>
        </div>
        <h1 className="mb-2 mt-3 text-center text-[24px] font-bold text-[#1f1f22]" data-testid="apply-title">{t(kind === "doctor" ? "workTitle" : "partnerTitle")}</h1>
        <p className="mb-4 mt-0 text-center text-[15.5px] text-[#5f6166]">{t(kind === "doctor" ? "workIntro" : "partnerIntro")}</p>
        {open === null && wake !== "failed" ? <p className="m-0 text-center text-[15px] text-[#5f6166]" role="status" data-testid="apply-checking">{t("checking")}</p> : null}
        {open === null && wake === "waking" ? <p className="mb-0 mt-2 text-center text-[15px] text-[#5f6166]" role="status" aria-live="polite" data-testid="apply-waking">{t("wakeUp")}</p> : null}
        {open === null && wake === "failed" ? (
          <div className="grid gap-3" data-testid="apply-wake-failed">
            <Note icon="alert">{t("wakeFailed")}</Note>
            <Button onClick={() => (setWake("waking"), setRound((x) => x + 1))} testId="apply-wake-retry">{t("wakeRetry")}</Button>
          </div>
        ) : null}
        {withGoogle && !done ? (
          <div className="mb-4 grid gap-2 rounded-[12px] border border-[#e4dfe1] p-4" data-testid="apply-google">
            <p className="m-0 text-[15px] text-[#5f6166]">{t("googleLead")}</p>
            <a href={`/signin.html?join=${kind}`} className="inline-flex min-h-11 items-center justify-center rounded-[10px] bg-[#800020] px-4 text-[15px] font-semibold text-white hover:bg-[#6a001a]" data-testid="apply-google-link">{t("googleApply")}</a>
            <a href={`/signin.html?join=${kind}&with=email`} className="inline-flex min-h-11 items-center justify-center rounded-[10px] border border-[#800020] px-4 text-[15px] font-semibold text-[#800020] hover:bg-[#f9eef1]" data-testid="apply-email-link">{t("emailApply")}</a>
            {/* M17 UAT-08: someone already registered signs in with the existing sign-in (its own role routing) */}
            <p className="m-0 mt-1 text-center text-[15px] text-[#5f6166]" data-testid="apply-signin">
              {t("alreadyRegistered")}{" "}
              <a href="/signin.html" className="inline-flex min-h-11 items-center rounded-[6px] font-semibold text-[#800020] underline-offset-2 hover:underline" data-testid="apply-signin-link">{t("signInLink")}</a>
            </p>
          </div>
        ) : null}
        {open === false && !withGoogle ? <Note testId="apply-closed">{t("closed")}</Note> : null}
        {open && done ? <SuccessState title={t("doneTitle")} text={t("done")} testId="apply-done" /> : null}
        {open && !done ? (
          <form noValidate onSubmit={(e) => void submit(e)} data-testid="apply-form">
            {err ? (
              <div className="mb-3.5" role="alert" data-testid="apply-error">
                <Note icon="alert">{t(err)}</Note>
              </div>
            ) : null}
            {fields.map((k) =>
              k === "message" ? (
                <div key={k} className="mb-3.5">
                  <label htmlFor="apply-message-input" className={LABEL}>{t("message")} ({t("optional")})</label>
                  <textarea id="apply-message-input" className={`${INPUT} min-h-24`} maxLength={500} value={v[k] ?? ""} onChange={(e) => setV({ ...v, [k]: e.target.value })} data-testid="apply-message" />
                </div>
              ) : (
                <TextField
                  key={k}
                  label={OPTIONAL.has(k) ? `${t(FIELD_LABEL[k])} (${t("optional")})` : t(FIELD_LABEL[k])}
                  type={type(k)}
                  inputMode={k === "years_experience" || k === "doctors_count" ? "numeric" : undefined}
                  autoComplete={auto[k] ?? "off"}
                  maxLength={k === "email" ? 254 : 160}
                  value={v[k] ?? ""}
                  onChange={(e) => (setV({ ...v, [k]: e.target.value }), fe[k] && setFe({ ...fe, [k]: undefined }))}
                  lang={lang}
                  error={fe[k] ? t(fe[k]!) : null}
                  testId={`apply-${k}`}
                />
              ),
            )}
            {kind === "doctor" ? (
              <fieldset className="mb-3.5 border-0 p-0" data-testid="apply-consult">
                <legend className={LABEL}>{t("consult")}</legend>
                <div className="flex flex-wrap gap-2">
                  {(["online", "in_person", "both"] as const).map((c) => (
                    <label key={c} className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-[12px] border px-3.5 text-[15px] ${consult === c ? "border-[#800020] bg-[#faf3f5] font-semibold text-[#800020]" : "border-[#cdc6c9]"}`}>
                      <input type="radio" name="consult" value={c} checked={consult === c} onChange={() => setConsult(c)} className="accent-[#800020]" data-testid={`apply-consult-${c}`} />
                      {t(c === "online" ? "online" : c === "in_person" ? "inPerson" : "both")}
                    </label>
                  ))}
                </div>
              </fieldset>
            ) : null}
            <Checkbox checked={terms} onChange={(x) => (setTerms(x), fe.terms && setFe({ ...fe, terms: undefined }))} testId="apply-terms">
              {t("terms")}
            </Checkbox>
            {fe.terms ? <p className="-mt-1 mb-3 text-[14px] font-semibold text-[#800020]" role="alert" data-testid="apply-terms-error">{t(fe.terms)}</p> : null}
            <div className="mt-3">
              <Button type="submit" full busy={busy} testId="apply-send">{busy ? t("sending") : t(kind === "doctor" ? "send" : "sendEnquiry")}</Button>
            </div>
          </form>
        ) : null}
        <LegalLinks lang={lang} testId="apply-legal" className="mt-5 border-t border-[#efeaec] pt-3" />
      </div>
    </main>
  );
}
