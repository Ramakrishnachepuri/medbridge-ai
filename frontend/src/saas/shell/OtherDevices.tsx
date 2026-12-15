// M9 DEC-7: "Sign out on other devices" in the account area of every workspace header (next to Sign out).
// One button opens a small dialog. Its action ends every other session of this person; when the server
// asks for a fresh identity check (step_up_required: no code entered for this session in the last
// 5 minutes) the dialog shows the existing confirm step (authenticator code, or a new code sent to the
// account's email), then ends the other sessions. This device stays signed in. The server decides.
import { useContext, useEffect, useRef, useState } from "react";
import type { ReauthStart } from "../patient/restoreTypes";
import { ApiError } from "../types";
import { type AccountSecurityApi, AccountSecurityCtx } from "./accountSecurity";
import { DEVICES_TEXT, type Lang, pick } from "./i18n";
import { ShellIcon } from "./icons";

type Key = keyof typeof DEVICES_TEXT;
export const dt = (lang: Lang, k: Key, n?: number) => pick(DEVICES_TEXT[k], lang).replace("{n}", String(n ?? ""));

/** The words for an error from the confirm step or the sign-out call (never the server's English). */
export function devicesError(e: unknown): Key {
  const code = e instanceof ApiError ? e.code : "";
  if (code === "code_invalid" || code === "mfa_invalid") return "badCode";
  if (code === "code_expired" || code === "code_locked") return "oldCode";
  if (code === "rate_limited") return "tooMany";
  if (code === "reauth_unavailable") return "noApp";
  return "failed";
}

export function doneText(lang: Lang, n: number): string {
  return n === 0 ? dt(lang, "doneNone") : n === 1 ? dt(lang, "doneOne") : dt(lang, "doneMany", n);
}

const btn = "inline-flex min-h-11 items-center justify-center gap-1 rounded-[12px] px-3 text-[15px] font-semibold";
const primary = `${btn} bg-[#800020] text-white hover:bg-brand-700 disabled:opacity-60`;
const quiet = `${btn} border border-brand-200 bg-white text-ink hover:border-[#800020] hover:text-[#800020] disabled:opacity-60`;

export function OtherDevicesDialog({ api, lang, tenantId, onClose }: { api: AccountSecurityApi; lang: Lang; tenantId?: string; onClose: () => void }) {
  const [needCheck, setNeedCheck] = useState(false);
  const [start, setStart] = useState<ReauthStart | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Key | null>(null);
  const [done, setDone] = useState<number | null>(null);
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => first.current?.focus(), []);

  const run = async (fn: () => Promise<void>) => {
    setErr(null);
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      if (e instanceof ApiError && e.code === "step_up_required") {
        setNeedCheck(true);
        setStart(null);
        setCode("");
      } else setErr(devicesError(e));
    } finally {
      setBusy(false);
    }
  };
  const revoke = async () => setDone(await api.revokeOthers());

  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center bg-black/40 p-3 pt-[12vh]" onClick={(e) => e.target === e.currentTarget && onClose()} data-testid="ws-devices-backdrop">
      <div role="dialog" aria-modal="true" aria-labelledby="ws-devices-title" className="grid w-full max-w-[440px] gap-3 rounded-[16px] border border-brand-200 bg-white p-5 shadow-lg" onKeyDown={(e) => e.key === "Escape" && onClose()} data-testid="ws-devices-dialog">
        <h2 id="ws-devices-title" className="m-0 flex items-center gap-2 text-[20px] font-bold text-[#800020]">
          <ShellIcon name="shield" size={20} />
          {dt(lang, "title")}
        </h2>
        <p className="m-0 text-[15px] text-ink">{dt(lang, "explain")}</p>
        {done !== null ? (
          <>
            <p role="status" className="m-0 text-[15px] font-semibold text-[#1d6b3a]" data-testid="ws-devices-done">{doneText(lang, done)}</p>
            <button ref={first} type="button" className={`${quiet} justify-self-start`} onClick={onClose} data-testid="ws-devices-close">{dt(lang, "close")}</button>
          </>
        ) : needCheck ? (
          <section className="grid gap-2" data-testid="ws-devices-reauth">
            <p className="m-0 text-[15px] font-semibold">{dt(lang, "who")}</p>
            {!start ? (
              <button ref={first} type="button" className={`${quiet} justify-self-start`} disabled={busy} onClick={() => void run(async () => setStart(await api.reauthStart(tenantId)))} data-testid="ws-devices-reauth-send">{dt(lang, "send")}</button>
            ) : (
              <form className="grid gap-2" onSubmit={(e) => (e.preventDefault(), void run(async () => (await api.reauthVerify(start.challenge_id ?? "", code, tenantId), await revoke())))}>
                <p className="m-0 text-[15px]">{dt(lang, start.method === "authenticator" ? "codeApp" : "codeEmail")}</p>
                <label className="grid gap-1 text-[15px]">
                  {dt(lang, "codeLabel")}
                  <input autoFocus className="min-h-11 max-w-[200px] rounded-[10px] border border-brand-200 px-2" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value)} data-testid="ws-devices-reauth-code" />
                </label>
                <button type="submit" className={`${primary} justify-self-start`} disabled={busy || code.trim().length < 6} data-testid="ws-devices-reauth-check">{dt(lang, "check")}</button>
              </form>
            )}
          </section>
        ) : (
          <button ref={first} type="button" className={`${primary} justify-self-start`} disabled={busy} onClick={() => void run(revoke)} data-testid="ws-devices-go">{dt(lang, "go")}</button>
        )}
        {err ? <p role="alert" className="m-0 text-[15px] text-[#b42318]" data-testid="ws-devices-error">{dt(lang, err)}</p> : null}
        {done === null ? (
          <button type="button" className={`${quiet} justify-self-start`} onClick={onClose} data-testid="ws-devices-cancel">{dt(lang, "cancel")}</button>
        ) : null}
      </div>
    </div>
  );
}

/** The header button. Drawn only where the page provides the API (AccountSecurityCtx). */
/** Icon only, with its words for screen readers; the words show next to the icon on wide screens (xl). */
export function OtherDevicesButton({ lang, tenantId, wide }: { lang: Lang; tenantId?: string; wide: boolean }) {
  const api = useContext(AccountSecurityCtx);
  const [open, setOpen] = useState(false);
  if (!api) return null;
  return (
    <>
      <button type="button" className="inline-flex min-h-11 min-w-11 items-center justify-center gap-1 rounded-[12px] border border-brand-200 bg-white px-2 text-[15px] font-semibold text-ink hover:border-[#800020] hover:text-[#800020] md:px-3" aria-haspopup="dialog" aria-expanded={open} aria-label={dt(lang, "title")} title={dt(lang, "title")} onClick={() => setOpen(true)} data-testid="ws-devices">
        <ShellIcon name="shield" size={18} />
        <span className={wide ? "sr-only xl:not-sr-only" : "sr-only"}>{dt(lang, "open")}</span>
      </button>
      {open ? <OtherDevicesDialog api={api} lang={lang} tenantId={tenantId} onClose={() => setOpen(false)} /> : null}
    </>
  );
}
