// Demo environment only: the four SaaS workspaces with simulated sign-in (pick a persona),
// on the in-browser PostgreSQL with the real schema and RLS. Never part of the patient build.
import { useEffect, useMemo, useState } from "react";
import type { DemoDb } from "./db";
import { href } from "../app/lib/router";
import { Notice, Spinner } from "../app/ui/kit";
import { type Me, type Ws, WORKSPACES } from "../saas/types";

const DEMO_LABEL: Record<Ws, string> = { patient: "Patient", family: "Family", doctor: "Doctor", admin: "Admin" };
import { SwitchableWorkspace } from "../saas/WorkspaceView";
import { bootDemoDb } from "./boot";
import { PERSONAS, PgliteClient } from "./pglite";

export default function DemoWorkspace({ ws }: { ws: string }) {
  const [db, setDb] = useState<DemoDb | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const valid = (WORKSPACES as string[]).includes(ws);
  const [persona, setPersona] = useState(valid ? PERSONAS[ws as Ws][0].id : "");
  const [me, setMe] = useState<Me | null>(null);
  useEffect(() => {
    bootDemoDb().then(setDb, (e: unknown) => setErr(e instanceof Error ? e.message : String(e)));
  }, []);
  const p = valid ? PERSONAS[ws as Ws].find((x) => x.id === persona) : undefined;
  const client = useMemo(() => (db && p ? new PgliteClient(db, p.user_id) : null), [db, p]);
  useEffect(() => {
    setMe(null);
    if (client) client.me().then(setMe, (e: unknown) => setErr(String(e)));
  }, [client]);

  if (!valid) return <Notice kind="error">This page does not exist.</Notice>;
  return (
    <div className="grid" data-testid="demo-workspace">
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
        <p className="m-0 text-[12px] text-muted max-lg:basis-full sm:text-[13px] lg:ml-2" data-testid="demo-db-note">Demo: made-up people only. Closing this tab clears everything.</p>
      </div>
      {err ? <Notice kind="error">The demo could not start: {err}</Notice> : null}
      {!err && (!db || !me || me.user_id !== p?.user_id) ? <Spinner label="Starting the demo in your browser" /> : null}
      {/* Mount only once `me` belongs to the chosen persona: right after a switch, `client` is already the
          new persona's while `me` is still the previous one's, and the workspace would keep that tenant. */}
      {client && me && p && me.user_id === p.user_id ? <SwitchableWorkspace key={me.user_id} client={client} me={me} ws={ws as Ws} healthToolsHref={(w) => (w === "patient" ? href("/") : undefined)} /> : null}
    </div>
  );
}
