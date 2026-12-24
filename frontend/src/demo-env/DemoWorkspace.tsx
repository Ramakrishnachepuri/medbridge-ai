// Demo environment only: the four SaaS workspaces with simulated sign-in (pick a persona),
// on the in-browser PostgreSQL with the real schema and RLS. Never part of the patient build.
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { DemoDb } from "./db";
import { href } from "../app/lib/router";
import { Notice, Spinner } from "../app/ui/kit";
import { type Me, type Ws, WORKSPACES } from "../saas/types";

const DEMO_LABEL: Record<Ws, string> = { patient: "Patient", family: "Family", doctor: "Doctor", admin: "Admin" };
import { SwitchableWorkspace } from "../saas/WorkspaceView";
import { storedLang } from "../saas/shell/prefs";
import { saasTitle } from "../saas/shell/copy";
import { bootDemoDb, bootPhase, restartDemoDb, subscribeBootPhase } from "./boot";
import { isStalled } from "./bootControl";
import { BOOT_LANGS, type BootLang, bt } from "./bootText";
import { PERSONAS, PgliteClient } from "./pglite";

/** `persona` picks the first persona (the public demo's chooser, for example the platform admin); `publicDemo`
 * (build:public-demo) leaves out the link to the v1.1.1 health tools and the second made-up data note (the
 * public demo shows one banner on every screen instead). */
export default function DemoWorkspace({ ws, persona: first, publicDemo = false, actions }: { ws: string; persona?: string; publicDemo?: boolean; actions?: React.ReactNode }) {
  const [db, setDb] = useState<DemoDb | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const valid = (WORKSPACES as string[]).includes(ws);
  const [persona, setPersona] = useState(valid ? (PERSONAS[ws as Ws].find((x) => x.id === first) ?? PERSONAS[ws as Ws][0]).id : "");
  const [me, setMe] = useState<Me | null>(null);
  // M9 final: the start stopped making progress (startup watchdog); "Start again" is the only way on.
  const [stalled, setStalled] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const live = useRef(true);
  const phase = useSyncExternalStore(subscribeBootPhase, bootPhase);
  const follow = useCallback((p: Promise<DemoDb>) => {
    p.then(
      (d) => {
        if (!live.current) return;
        setStalled(false);
        setRestarting(false);
        setDb(d);
      },
      (e: unknown) => {
        if (!live.current) return;
        setRestarting(false);
        if (isStalled(e)) setStalled(true);
        else setErr(e instanceof Error ? e.message : String(e));
      },
    );
  }, []);
  // M10 Phase 1 (BRAND-01): the workspace's page title is MedBridge alone, like every SaaS page (the outer
  // v1.1.1 demo shell sets its own title on load; src/app is frozen and replaced at M10)
  useEffect(() => {
    if (valid) document.title = saasTitle(`${DEMO_LABEL[ws as Ws]} workspace`);
  }, [valid, ws]);
  useEffect(() => {
    live.current = true;
    follow(bootDemoDb());
    return () => {
      live.current = false;
    };
  }, [follow]);
  const startAgain = () => {
    if (restarting) return;
    setRestarting(true);
    setStalled(false);
    follow(restartDemoDb());
  };
  const p = valid ? PERSONAS[ws as Ws].find((x) => x.id === persona) : undefined;
  const client = useMemo(() => (db && p ? new PgliteClient(db, p.user_id) : null), [db, p]);
  useEffect(() => {
    setMe(null);
    if (client) client.me().then(setMe, (e: unknown) => setErr(String(e)));
  }, [client]);

  if (!valid) return <Notice kind="error">This page does not exist.</Notice>;
  return (
    <div className="grid" data-testid="demo-workspace" data-demo-boot={phase}>
      {/* M9 UI-2: one slim bar (was two rows): who you are signed in as, and the made-up data note, still always shown */}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-brand-200 bg-brand-50 px-3 py-1 text-[14px]" data-testid="demo-ws-switcher">
        <span className="font-semibold text-brand-600">Demo<span className="max-sm:sr-only"> sign-in</span>:</span>
        {WORKSPACES.map((w) => (
          <a key={w} href={href(`/w/${w}`)} aria-current={w === ws ? "page" : undefined} className={`inline-flex min-h-9 items-center rounded-[10px] px-2 font-semibold sm:px-2.5 ${w === ws ? "bg-brand-600 text-white" : "text-ink hover:bg-white"}`} data-testid={`demo-ws-${w}`}>
            {DEMO_LABEL[w]}
          </a>
        ))}
        <label className="flex items-center gap-1 sm:ml-auto lg:order-1">
          <span className="text-muted">As</span>
          <select className="min-h-9 rounded-[10px] border border-ink/35 bg-white px-2 text-[14px]" value={persona} onChange={(e) => setPersona(e.target.value)} data-testid="demo-persona">
            {PERSONAS[ws as Ws].map((x) => (
              <option key={x.id} value={x.id}>{x.label}</option>
            ))}
          </select>
        </label>
        {publicDemo ? null : <p className="m-0 text-[14px] text-muted max-lg:basis-full lg:ml-2" data-testid="demo-db-note">Demo: made-up people only. Closing this tab clears everything.</p>}
        {actions ? <span className="flex items-center gap-1 lg:order-2">{actions}</span> : null}
      </div>
      {err ? <Notice kind="error">The demo could not start: {err}</Notice> : null}
      {stalled && !err ? <DemoStalled onStartAgain={startAgain} /> : null}
      {!err && !stalled && (!db || !me || me.user_id !== p?.user_id) ? <Spinner label="Starting the demo in your browser" /> : null}
      {/* Mount only once `me` belongs to the chosen persona: right after a switch, `client` is already the
          new persona's while `me` is still the previous one's, and the workspace would keep that tenant. */}
      {client && me && p && me.user_id === p.user_id ? <SwitchableWorkspace key={me.user_id} client={client} me={me} ws={ws as Ws} healthToolsHref={(w) => (w === "patient" && !publicDemo ? href("/") : undefined)} /> : null}
    </div>
  );
}

/** M9 final: the startup watchdog's message, in the language this device chose (read only: picking a
 * language here changes this message only; mb.lang and mb.country are never written by the recovery). */
function DemoStalled({ onStartAgain }: { onStartAgain: () => void }) {
  const [lang, setLang] = useState<BootLang>(() => storedLang() ?? "en");
  return (
    <div role="alert" lang={lang} className="mx-3 my-3 grid max-w-[640px] gap-3 rounded-[14px] border border-[#a3262a]/40 bg-[#fbeaea] px-4 py-4 text-[#7a1c1f] sm:mx-auto sm:w-full" data-testid="demo-boot-stalled">
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label={bt(lang, "language")} data-testid="demo-boot-lang">
        <span className="text-[14px]">{bt(lang, "language")}:</span>
        {BOOT_LANGS.map((l) => (
          <button
            key={l.id}
            type="button"
            lang={l.id}
            aria-pressed={lang === l.id}
            onClick={() => setLang(l.id)}
            className={`min-h-11 rounded-full border px-3 text-[15px] font-semibold ${lang === l.id ? "border-brand-600 bg-brand-600 text-white" : "border-ink/25 bg-white text-ink"}`}
            data-testid={`demo-boot-lang-${l.id}`}
          >
            {l.label}
          </button>
        ))}
      </div>
      <h2 className="m-0 text-[19px] font-semibold leading-snug" data-testid="demo-boot-stalled-title">{bt(lang, "title")}</h2>
      <p className="m-0 text-[16px] leading-[1.55]" data-testid="demo-boot-stalled-body">{bt(lang, "body")}</p>
      <div>
        <button type="button" onClick={onStartAgain} className="min-h-11 rounded-[12px] bg-brand-600 px-5 text-[16px] font-semibold text-white hover:bg-brand-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600" data-testid="demo-boot-start-again">
          {bt(lang, "again")}
        </button>
      </div>
      {lang !== "en" ? <p className="m-0 text-[14px] text-[#7a1c1f]/85" data-testid="demo-boot-ai-note">{bt(lang, "aiNote")}</p> : null}
    </div>
  );
}
