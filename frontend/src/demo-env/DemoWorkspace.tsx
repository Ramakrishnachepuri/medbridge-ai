// Demo environment only: the four SaaS workspaces with simulated sign-in (pick a persona),
// on the in-browser PostgreSQL with the real schema and RLS. Never part of the patient build.
import { useEffect, useMemo, useState } from "react";
import type { PGlite } from "@electric-sql/pglite";
import { href } from "../app/lib/router";
import { Notice, Spinner } from "../app/ui/kit";
import { type Me, type Ws, WORKSPACES, WS_LABEL } from "../saas/types";
import { WorkspaceView } from "../saas/WorkspaceView";
import { bootDemoDb } from "./boot";
import { PERSONAS, PgliteClient } from "./pglite";

export default function DemoWorkspace({ ws }: { ws: string }) {
  const [db, setDb] = useState<PGlite | null>(null);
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
    <div className="grid gap-3" data-testid="demo-workspace">
      <div className="flex flex-wrap items-center gap-2 rounded-[12px] border border-line bg-accent-soft px-3 py-2 text-[15px]" data-testid="demo-ws-switcher">
        <span className="font-semibold text-accent">Demo sign-in (simulated):</span>
        {WORKSPACES.map((w) => (
          <a key={w} href={href(`/w/${w}`)} aria-current={w === ws ? "page" : undefined} className={`inline-flex min-h-11 items-center rounded-[10px] px-3 font-semibold ${w === ws ? "bg-accent text-white" : "text-ink hover:bg-white"}`} data-testid={`demo-ws-${w}`}>
            {WS_LABEL[w]}
          </a>
        ))}
        <label className="ml-auto flex items-center gap-1">
          <span className="text-muted">As</span>
          <select className="min-h-11 rounded-[10px] border border-ink/35 bg-white px-2" value={persona} onChange={(e) => setPersona(e.target.value)} data-testid="demo-persona">
            {PERSONAS[ws as Ws].map((x) => (
              <option key={x.id} value={x.id}>{x.label}</option>
            ))}
          </select>
        </label>
      </div>
      <p className="text-[14px] text-muted" data-testid="demo-db-note">Running on a PostgreSQL database inside this browser tab (PGlite) with the real MedBridge schema and row-level security. Synthetic people only. Closing the tab clears it.</p>
      {err ? <Notice kind="error">The demo database could not start: {err}</Notice> : null}
      {!err && (!db || !me || me.user_id !== p?.user_id) ? <Spinner label="Starting the demo database in your browser" /> : null}
      {/* Mount only once `me` belongs to the chosen persona: right after a switch, `client` is already the
          new persona's while `me` is still the previous one's, and the workspace would keep that tenant. */}
      {client && me && p && me.user_id === p.user_id ? <WorkspaceView key={me.user_id} client={client} me={me} ws={ws as Ws} healthToolsHref={ws === "patient" ? href("/") : undefined} /> : null}
    </div>
  );
}
