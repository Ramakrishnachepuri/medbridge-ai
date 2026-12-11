// What's real, Notifications and Account (prototype screens reached from the header).
import { navigate, href } from "../../lib/router";
import { useApp } from "../../state";
import { btnPrimary, btnQuiet } from "../../ui/kit";
import { LanguageSelector } from "../../ui/Layout";
import { FEATURES } from "../features";
import { CONFIG, selectProvider, type ProviderKind } from "../providers";
import { update, useProto } from "../store";
import { Badge, Card, Disclaimer, LinkTile, ProtoTitle, SectionHead, STATUS_WORD, type Status } from "../ui";

export function WhatsReal() {
  const order: Status[] = ["functional", "simulated", "future"];
  return (
    <div>
      <ProtoTitle testId="whats-real-page" title="What's real" sub="Every feature in MedBridge AI v2.0, labelled Functional, Simulated or Requires future investment. The prototype costs nothing to run: paid services are mocks behind provider interfaces." badges={["functional", "simulated", "future"]} />
      <Card className="mb-4">
        <SectionHead title="Legend" />
        <ul className="grid gap-2 text-[16px]">
          <li className="flex flex-wrap items-center gap-2"><Badge kind="functional" /> <strong>Functional</strong>: works today with your own data, on this device or with free public services.</li>
          <li className="flex flex-wrap items-center gap-2"><Badge kind="simulated" /> <strong>Simulated</strong>: a clickable prototype with synthetic data. Nothing is charged, booked or sent.</li>
          <li className="flex flex-wrap items-center gap-2"><Badge kind="future" /> <strong>Requires future investment</strong>: needs a paid provider, a contract or regulatory work before it can be real.</li>
        </ul>
      </Card>
      {order.map((st) => (
        <Card key={st} className="mb-4" testId={`real-${st}`}>
          <SectionHead title={STATUS_WORD[st]} badge={st} />
          <ul className="grid gap-2">
            {FEATURES.filter((f) => f.status === st).map((f) => (
              <li key={f.feature} className="rounded-[12px] border border-line p-3" data-testid="feature-row" data-status={f.status}>
                <p className="text-[13px] font-semibold uppercase tracking-wide text-muted">{f.module}</p>
                <p className="text-[16px] font-semibold">{f.feature}</p>
                <p className="text-[15px] text-muted">{f.note}</p>
              </li>
            ))}
          </ul>
        </Card>
      ))}
      <Card testId="provider-config">
        <SectionHead title="Provider adapters" badge="simulated" />
        <p className="mb-2 text-[15px] text-muted">Selected at build time (VITE_PAYMENT_PROVIDER, VITE_VIDEO_PROVIDER, VITE_EMAIL_PROVIDER, VITE_MESSAGING_PROVIDER). Only mock providers are registered, so a real one can be added later without rebuilding the screens.</p>
        <ul className="grid gap-1 text-[16px]">
          {(Object.keys(CONFIG) as ProviderKind[]).map((k) => {
            const sel = selectProvider(k);
            return (
              <li key={k} data-testid="provider-row">
                <strong className="capitalize">{k}</strong>: {sel.provider.name}{sel.fellBack ? ` (requested "${sel.requested}" is not registered, using mock)` : ""}
              </li>
            );
          })}
        </ul>
      </Card>
      <Disclaimer />
    </div>
  );
}

export function Notifications() {
  const s = useProto();
  return (
    <div>
      <ProtoTitle testId="notifications-page" title="Notifications" sub="Booking confirmations, prescriptions and reminders. In-app only; no push notifications are sent." badges={["simulated"]} />
      <button type="button" className={`${btnQuiet} mb-3`} onClick={() => update((x) => ({ ...x, notifs: x.notifs.map((n) => ({ ...n, read: true })) }))} data-testid="notifs-read">Mark all as read</button>
      {!s.notifs.length ? <p className="text-[16px] text-muted" data-testid="notifs-empty">No notifications yet.</p> : null}
      <ul className="grid gap-2" data-testid="notif-list">
        {s.notifs.map((n) => (
          <li key={n.id} className={`rounded-[12px] border p-3 ${n.read ? "border-line" : "border-accent bg-accent-soft"}`} data-testid="notif-item">
            <p className="text-[16px]">{n.text}</p>
            <p className="text-[13px] text-muted">{new Date(n.at).toLocaleString("en-IN")}</p>
            {n.link ? <a className="inline-flex min-h-11 items-center text-[15px] font-semibold text-accent underline" href={href(n.link)} onClick={() => update((x) => ({ ...x, notifs: x.notifs.map((y) => (y.id === n.id ? { ...y, read: true } : y)) }))}>Open</a> : null}
          </li>
        ))}
      </ul>
      <Disclaimer />
    </div>
  );
}

export function Account() {
  const { active, mode, setMode, t } = useApp();
  const s = useProto();
  return (
    <div>
      <ProtoTitle testId="account-page" title="Account" sub={active ? `Showing for ${active.name}${mode === "demo" ? " (demo family)" : ""}.` : undefined} badges={["functional"]} />
      <Card className="mb-4">
        <SectionHead title="Language" badge="functional" />
        <LanguageSelector />
      </Card>
      <div className="grid gap-3 sm:grid-cols-2">
        <LinkTile to="/family" title={t("nav_family")} desc="People and switching person" badge="functional" testId="acct-family" />
        <LinkTile to={`/dashboard/${s.role}`} title="Dashboards" desc={`Current role: ${s.role} (simulated)`} badge="simulated" testId="acct-dash" />
        <LinkTile to="/privacy" title={t("nav_privacy")} desc="How your data is handled" badge="functional" testId="acct-privacy" />
        <LinkTile to="/data" title={t("nav_data")} desc="Export, import or clear" badge="functional" testId="acct-data" />
        <LinkTile to="/whats-real" title="What's real" desc="Functional, simulated and future features" badge="functional" testId="acct-real" />
        <LinkTile to="/inbox" title="Inbox" desc="Simulated emails and messages" badge="simulated" testId="acct-inbox" />
      </div>
      {mode === "demo" ? (
        <button type="button" className={`${btnPrimary} mt-4`} onClick={async () => (await setMode(null), navigate("/welcome", true))} data-testid="acct-exit-demo">{t("exit_demo")}</button>
      ) : null}
      <Disclaimer />
    </div>
  );
}
