// M15 (owner, 2026-12-24): the one-time pilot notice. A pilot account (invite-only pilot on production) reads and
// accepts it before any workspace opens; the API records the version (backend pilot.py NOTICE_VERSION, the same
// value as PILOT_NOTICE_VERSION here) and refuses workspace calls until then (403 pilot_notice_required).
// Owner decision 12:08 CST: sample information only. Open pilot (2026-12-27): made-up information only, testing only.
import { useEffect, useState, type ReactNode } from "react";
import type { HttpClient } from "../http";
import { ts } from "./i18n";
import { storedLang } from "./prefs";
import { PILOT_NOTICE_VERSION, pilotText } from "./pilotText";

type L = "en" | "te" | "hi";

/** Shows the pilot notice to a pilot account that has not accepted this version; everyone else sees the children. */
export function PilotGate({ client, children, onSignOut }: { client: HttpClient; children: ReactNode; onSignOut?: () => void }) {
  const [state, setState] = useState<"checking" | "needed" | "ok">("checking");
  const [lang, setLang] = useState<L>(() => (storedLang() as L | null) ?? "en");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(false);
  useEffect(() => {
    let live = true;
    client
      .request<{ notice_required?: boolean }>("GET", "/me/pilot")
      .then((r) => live && setState(r.notice_required ? "needed" : "ok"))
      .catch(() => live && setState("ok")); // an older API without the pilot: nothing to show
    return () => {
      live = false;
    };
  }, [client]);
  if (state === "ok") return <>{children}</>;
  if (state === "checking") return null;
  const t = pilotText(lang);
  const accept = async () => {
    setBusy(true);
    setErr(false);
    try {
      await client.request("POST", "/me/pilot/accept", { version: PILOT_NOTICE_VERSION });
      setState("ok");
    } catch {
      setErr(true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <main className="mx-auto grid max-w-[560px] gap-4 p-4" data-testid="pilot-notice">
      <div className="flex gap-2" role="group" aria-label="Language">
        {(["en", "te", "hi"] as const).map((l) => (
          <button key={l} type="button" aria-pressed={lang === l} className={`min-h-11 rounded-[10px] border px-3 text-[15px] ${lang === l ? "border-[#800020] bg-[#800020] text-white" : "border-[#cfc6c9] bg-white text-[#1f1f22]"}`} onClick={() => setLang(l)}>
            {l === "en" ? "English" : l === "te" ? "తెలుగు" : "हिन्दी"}
          </button>
        ))}
      </div>
      <h1 className="m-0 text-[22px] font-bold text-[#800020]" lang={lang}>{t.title}</h1>
      <ul className="m-0 grid gap-2 pl-5 text-[16px] text-[#1f1f22]" lang={lang}>
        {t.points.map((x) => (
          <li key={x}>{x}</li>
        ))}
      </ul>
      {err ? <p className="m-0 text-[15px] text-[#b3261e]" role="alert">{t.failed}</p> : null}
      <button type="button" className="min-h-12 rounded-[12px] bg-[#800020] px-4 text-[16px] font-semibold text-white disabled:opacity-60" disabled={busy} onClick={() => void accept()} data-testid="pilot-accept">
        {t.agree}
      </button>
      {/* Pilot UAT-14 (2026-12-28): someone who does not agree can still sign out here (on a shared computer the
          session would otherwise stay open behind the notice) */}
      {onSignOut ? (
        <button type="button" className="min-h-12 rounded-[12px] border-2 border-[#800020] bg-white px-4 text-[16px] font-semibold text-[#800020] disabled:opacity-60" disabled={busy} onClick={onSignOut} lang={lang} data-testid="pilot-signout">
          {ts(lang, "signOut")}
        </button>
      ) : null}
    </main>
  );
}
