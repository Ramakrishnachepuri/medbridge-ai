// M10 INTEG: "Sign-in and calendar" in the account area of every workspace header, next to "Sign out on
// other devices". One button opens a dialog with what this person's server offers, and nothing else:
//   * Passkeys (SAAS_FLAG_PASSKEYS): the list, add (the browser's own passkey prompt, user verification
//     required by the server) and remove. Adding or removing needs a fresh identity check: the API client
//     opens "Confirm it is you" (StepUp.tsx, stepUpRoutes.ts) and repeats the call once.
//   * Google Calendar for doctors (SAAS_FLAG_GOOGLE_CALENDAR): connected or not, Connect (Google's own
//     consent page, back at /gcal/callback/), Disconnect (the server revokes the token at Google).
//   * The doctor's own video room link (SAAS_VIDEO_FALLBACK=doctor_link, the $0 fallback when there is no
//     Meet link): its host only (the link is never sent back), save (fresh identity check) and remove.
// The server decides every answer: a section shows only when its call answers (404 = switched off,
// 403 = not this person's), so with every switch off the button is not drawn at all.
import { useContext, useEffect, useRef, useState } from "react";
import { ApiError } from "../types";
import type { Lang } from "../shell/i18n";
import { ShellIcon } from "../shell/icons";
import { httpAccounts } from "./accountsApi";
import { anything, type Available, type Cal, consentPageOk, IntegrationsCtx, type IntegrationsClient, loadAvailable, type Passkey, type Room } from "./extrasLogic";
import { it3, type IntegKey } from "./integText";

const btn = "inline-flex min-h-11 items-center justify-center gap-1 rounded-[12px] px-3 text-[15px] font-semibold";
const primary = `${btn} bg-[#800020] text-white hover:bg-brand-700 disabled:opacity-60`;
const quiet = `${btn} border border-brand-200 bg-white text-ink hover:border-[#800020] hover:text-[#800020] disabled:opacity-60`;
const isoDay = (s: string) => (/^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : s);

export function AccountExtrasDialog({ client, lang, tenantId, start, onClose, credentials, navigate }: {
  client: IntegrationsClient;
  lang: Lang;
  tenantId?: string;
  start: Available;
  onClose: () => void;
  credentials?: { create(o: PublicKeyCredentialCreationOptions): Promise<PublicKeyCredential> };
  navigate?: (url: string) => void;
}) {
  const t = (k: IntegKey, v?: Record<string, string>) => it3(lang, k, v);
  const api = httpAccounts(client);
  const [keys, setKeys] = useState<Passkey[] | null>(null);
  const [cal, setCal] = useState<Cal | null>(start.calendar);
  const [room, setRoom] = useState<Room | null>(start.room);
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ k: IntegKey; ok: boolean } | null>(null);
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => first.current?.focus(), []);
  useEffect(() => {
    if (start.passkeys) void api.passkeys().then(setKeys, () => setKeys([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the dialog opens
  }, []);
  const run = async (f: () => Promise<void>, onError: (e: unknown) => IntegKey = () => "failed") => {
    setMsg(null);
    setBusy(true);
    try {
      await f();
    } catch (e) {
      setMsg({ k: onError(e), ok: false });
    } finally {
      setBusy(false);
    }
  };
  const create = credentials?.create ?? (async (o: PublicKeyCredentialCreationOptions) => (await navigator.credentials.create({ publicKey: o })) as PublicKeyCredential);
  const go = navigate ?? ((u: string) => window.location.assign(u));

  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto bg-black/40 p-3 pt-[8vh]" onClick={(e) => e.target === e.currentTarget && onClose()} data-testid="ws-extras-backdrop">
      <div role="dialog" aria-modal="true" aria-labelledby="ws-extras-title" className="grid w-full max-w-[480px] gap-4 rounded-[16px] border border-brand-200 bg-white p-5 shadow-lg" onKeyDown={(e) => e.key === "Escape" && onClose()} data-testid="ws-extras-dialog">
        <h2 id="ws-extras-title" className="m-0 flex items-center gap-2 text-[20px] font-bold text-[#800020]">
          <ShellIcon name="settings" size={20} />
          {t("title")}
        </h2>
        {msg ? (
          <p role={msg.ok ? "status" : "alert"} className={`m-0 text-[15px] font-semibold ${msg.ok ? "text-[#1d6b3a]" : "text-[#b42318]"}`} data-testid="ws-extras-msg">
            {t(msg.k)}
          </p>
        ) : null}

        {start.passkeys ? (
          <section className="grid gap-2" aria-labelledby="ws-pk-title" data-testid="ws-passkeys">
            <h3 id="ws-pk-title" className="m-0 text-[17px] font-bold">{t("pkTitle")}</h3>
            <p className="m-0 text-[15px] text-ink">{t("pkExplain")}</p>
            {keys === null ? <p className="m-0 text-[15px]">{t("loading")}</p> : keys.length === 0 ? <p className="m-0 text-[15px]" data-testid="ws-pk-none">{t("pkNone")}</p> : (
              <ul className="m-0 grid list-none gap-2 p-0">
                {keys.map((k) => (
                  <li key={k.id} className="flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-brand-200 px-3 py-2" data-testid="ws-pk-item">
                    <span className="text-[15px]"><b>{k.label}</b> <span className="text-[14px] text-[#5f6166]">{t("pkAddedOn", { date: isoDay(k.created_at) })}</span></span>
                    <button type="button" className={quiet} disabled={busy} onClick={() => void run(async () => {
                      await api.passkeyRemove(k.id);
                      setKeys(await api.passkeys());
                      setMsg({ k: "pkRemoved", ok: true });
                    }, (e) => (e instanceof ApiError && (e.code === "last_factor" || e.status === 409) ? "pkLast" : "failed"))} data-testid="ws-pk-remove">{t("pkRemove")}</button>
                  </li>
                ))}
              </ul>
            )}
            <button ref={first} type="button" className={`${primary} justify-self-start`} disabled={busy} onClick={() => void run(async () => {
              const tokens = await api.passkeyAdd(create, t("pkLabel"));
              if (tokens?.access_token) client.adopt?.(tokens);
              setKeys(await api.passkeys());
              setMsg({ k: "pkAdded", ok: true });
            }, (e) => (e instanceof DOMException ? "pkCancelled" : "failed"))} data-testid="ws-pk-add">{t("pkAdd")}</button>
          </section>
        ) : null}

        {cal ? (
          <section className="grid gap-2" aria-labelledby="ws-cal-title" data-testid="ws-calendar">
            <h3 id="ws-cal-title" className="m-0 text-[17px] font-bold">{t("calTitle")}</h3>
            <p className="m-0 text-[15px] text-ink">{t("calExplain")}</p>
            <p className="m-0 text-[15px] font-semibold" data-testid="ws-cal-state">{t(cal.connected ? "calConnected" : "calNot")}</p>
            {cal.connected && start.meet && !cal.needs_reconnect ? <p className="m-0 text-[15px]">{t("calMeetOn")}</p> : null}
            {cal.needs_reconnect ? (
              <>
                <p className="m-0 rounded-[10px] border border-[#800020] bg-white p-3 text-[15px] font-semibold text-[#800020]" role="alert" data-testid="ws-cal-reconnect-needed">{t("calReconnectNeeded")}</p>
                <button type="button" className={`${primary} justify-self-start`} disabled={busy} onClick={() => void run(async () => {
                  const r = await client.request<{ auth_url: string }>("POST", "/integrations/google-calendar/connect", undefined, tenantId);
                  if (!consentPageOk(r.auth_url)) throw new Error("not_google");
                  go(r.auth_url);
                })} data-testid="ws-cal-reconnect">{t("calReconnect")}</button>
              </>
            ) : null}
            {cal.connected ? (
              <button type="button" className={`${quiet} justify-self-start`} disabled={busy} onClick={() => void run(async () => {
                setCal(await client.request<Cal>("POST", "/integrations/google-calendar/disconnect", undefined, tenantId).then((r) => ({ ...r, scopes: [], calendar_ready: false })));
                setMsg({ k: "calDisconnected", ok: true });
              })} data-testid="ws-cal-disconnect">{t("calDisconnect")}</button>
            ) : (
              <button ref={start.passkeys ? undefined : first} type="button" className={`${primary} justify-self-start`} disabled={busy} onClick={() => void run(async () => {
                const r = await client.request<{ auth_url: string }>("POST", "/integrations/google-calendar/connect", undefined, tenantId);
                if (!consentPageOk(r.auth_url)) throw new Error("not_google");
                go(r.auth_url);
              })} data-testid="ws-cal-connect">{t("calConnect")}</button>
            )}
          </section>
        ) : null}

        {room ? (
          <section className="grid gap-2" aria-labelledby="ws-room-title" data-testid="ws-room">
            <h3 id="ws-room-title" className="m-0 text-[17px] font-bold">{t("roomTitle")}</h3>
            <p className="m-0 text-[15px] text-ink">{t("roomExplain")}</p>
            <p className="m-0 text-[15px] font-semibold" data-testid="ws-room-state">{room.saved && room.host ? t("roomSaved", { host: room.host }) : t("roomNone")}</p>
            <form className="grid gap-2" onSubmit={(e) => (e.preventDefault(), void run(async () => {
              const r = await client.request<Room>("POST", "/doctor/video-link", { url: link.trim() }, tenantId);
              setRoom(r);
              setLink("");
              setMsg({ k: "roomNote", ok: true });
            }, (er) => (er instanceof ApiError && er.code === "link_invalid" ? "roomBad" : "failed")))}>
              <label className="grid gap-1 text-[15px]">
                {t("roomField")}
                <input type="url" inputMode="url" autoComplete="off" spellCheck={false} className="min-h-11 rounded-[10px] border border-brand-200 px-2 text-[15px]" value={link} maxLength={500} onChange={(e) => setLink(e.target.value)} data-testid="ws-room-input" />
              </label>
              <div className="flex flex-wrap gap-2">
                <button type="submit" className={primary} disabled={busy || link.trim().length < 12} data-testid="ws-room-save">{t("roomSave")}</button>
                {room.saved ? (
                  <button type="button" className={quiet} disabled={busy} onClick={() => void run(async () => setRoom(await client.request<Room>("POST", "/doctor/video-link/remove", undefined, tenantId)))} data-testid="ws-room-remove">{t("roomRemove")}</button>
                ) : null}
              </div>
            </form>
          </section>
        ) : null}

        <button type="button" className={`${quiet} justify-self-start`} onClick={onClose} data-testid="ws-extras-close">{t("close")}</button>
      </div>
    </div>
  );
}

/** The header button: drawn only where the page provides the API and the server offers something. */
export function AccountExtrasButton({ lang, tenantId, wide }: { lang: Lang; tenantId?: string; wide: boolean }) {
  const client = useContext(IntegrationsCtx);
  const [avail, setAvail] = useState<Available | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!client) return;
    let live = true;
    void loadAvailable(client, tenantId).then((a) => live && setAvail(a), () => undefined);
    return () => {
      live = false;
    };
  }, [client, tenantId]);
  if (!client || !anything(avail)) return null;
  return (
    <>
      <button type="button" className="inline-flex min-h-11 min-w-11 items-center justify-center gap-1 rounded-[12px] border border-brand-200 bg-white px-2 text-[15px] font-semibold text-ink hover:border-[#800020] hover:text-[#800020] md:px-3" aria-haspopup="dialog" aria-expanded={open} aria-label={it3(lang, "title")} title={it3(lang, "title")} onClick={() => setOpen(true)} data-testid="ws-extras">
        <ShellIcon name="settings" size={18} />
        <span className={wide ? "sr-only xl:not-sr-only" : "sr-only"}>{it3(lang, "open")}</span>
      </button>
      {open && avail ? <AccountExtrasDialog client={client} lang={lang} tenantId={tenantId} start={avail} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

/** The doctor's Today screen: a clear prompt when Google refused MedBridge's calendar access (the token
 * refresh failed with invalid_grant, so the server marked the connection needs_reconnect). Draws nothing
 * when Google Calendar is off, not connected, or working. */
export function CalendarReconnectNotice({ lang, tenantId, navigate }: { lang: Lang; tenantId?: string; navigate?: (url: string) => void }) {
  const client = useContext(IntegrationsCtx);
  const t = (k: IntegKey) => it3(lang, k);
  const [need, setNeed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!client) return;
    let live = true;
    loadAvailable(client, tenantId, false).then((a) => live && setNeed(!!a.calendar?.needs_reconnect), () => undefined);
    return () => {
      live = false;
    };
  }, [client, tenantId]);
  if (!client || !need) return null;
  const go = navigate ?? ((u: string) => window.location.assign(u));
  return (
    <section className="grid gap-2 rounded-[14px] border border-[#800020] bg-white p-4" role="alert" data-testid="dr-cal-reconnect">
      <p className="m-0 text-[15px] font-semibold text-[#800020]">{t("calReconnectNeeded")}</p>
      {failed ? <p className="m-0 text-[15px] text-ink">{t("failed")}</p> : null}
      <button type="button" className={`${primary} justify-self-start`} disabled={busy} onClick={() => {
        setBusy(true);
        setFailed(false);
        client.request<{ auth_url: string }>("POST", "/integrations/google-calendar/connect", undefined, tenantId).then((r) => {
          if (!consentPageOk(r.auth_url)) throw new Error("not_google");
          go(r.auth_url);
        }).catch(() => setFailed(true)).finally(() => setBusy(false));
      }} data-testid="dr-cal-reconnect-go">{t("calReconnect")}</button>
    </section>
  );
}
