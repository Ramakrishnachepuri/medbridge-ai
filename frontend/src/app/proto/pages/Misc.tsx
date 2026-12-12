// About this prototype (with What's real, information sources and the code link), Notifications and Account (reached from the profile menu).
import { navigate, href } from "../../lib/router";
import { useApp } from "../../state";
import { btnPrimary, btnQuiet } from "../../ui/kit";
import { LanguageSelector } from "../../ui/Layout";
import { FEATURES } from "../features";
import { CONFIG, selectProvider, type ProviderKind } from "../providers";
import { ROLES, update, useProto } from "../store";
import { Badge, Card, LinkTile, ProtoTitle, SectionHead, STATUS_WORD, type Status } from "../ui";

export function WhatsReal() {
  const { t, lang } = useApp();
  const order: Status[] = ["functional", "simulated", "future"];
  return (
    <div data-testid="about-page">
      <ProtoTitle testId="whats-real-page" title="About this prototype" sub="MedBridge AI v2.0 is a private prototype by RSPRS AI. It costs nothing to run: paid services are mocks behind provider interfaces." badges={["functional", "simulated", "future"]} />
      <Card className="mb-4" testId="about-info">
        <SectionHead title="About" />
        <ul className="grid gap-1 text-[15px] leading-[1.55]">
          <li>Prototype screens use synthetic data. Your people, reports and medicines are kept on this device. Ask and medicine look-ups use online services, as explained on the Privacy page.</li>
          <li>The six doctor profiles are private drafts, pending verification. Slots, payments, emails and messages are simulated; no real payment is taken and nothing is sent.</li>
          <li>{t("disclaimer_short")} {t("emergency_line")}</li>
          {lang !== "en" ? <li>{t("ai_translation_note")}</li> : null}
        </ul>
      </Card>
      <Card className="mb-4" testId="about-sources">
        <SectionHead title="Information sources" />
        <p className="text-[15px] leading-[1.55]">{t("footer_credit")}</p>
        <p className="mt-2 text-[15px] font-semibold text-ink" data-testid="brand-line">MedBridge AI · Powered by RSPRS AI</p>
        <p className="mt-1">
          <a className="inline-flex min-h-11 items-center font-semibold text-accent underline" href="https://github.com/Ramakrishnachepuri/medbridge-ai" target="_blank" rel="noreferrer" data-testid="about-github">{t("github")}</a>
        </p>
      </Card>
      <h2 className="mb-3 text-[21px] font-semibold text-ink" id="whats-real" data-testid="whats-real-section">What's real</h2>
      <p className="mb-3 text-[15px] text-muted">Every feature, labelled Functional, Simulated or Requires future investment.</p>
      <Card className="mb-4">
        <SectionHead title="Legend" />
        <ul className="grid gap-2 text-[16px]">
          <li className="flex flex-wrap items-center gap-2"><Badge kind="functional" legend /> <strong>Functional</strong>: works today with your own data, on this device or with free public services.</li>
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
    </div>
  );
}

export function Account() {
  const { active, mode, setMode, t } = useApp();
  const s = useProto();
  return (
    <div>
      <ProtoTitle testId="account-page" title={t("nav_profile")} sub={active ? `${active.name}${mode === "demo" ? " (demo family)" : ""}` : undefined} badges={["functional"]} />
      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <SectionHead title="People" badge="functional" />
          <div className="grid gap-2">
            <LinkTile to="/family" title={t("nav_family")} desc="Switch person, edit details" badge="functional" testId="acct-family" />
            <LinkTile to="/family/new" title={t("add_person")} desc="Add a family member" badge="functional" testId="acct-add-person" />
          </div>
        </Card>
        <Card testId="acct-roles">
          <SectionHead title="Role dashboards" badge="simulated" />
          <p className="mb-2 text-[14px] text-muted">See each side of the workflow. Roles are simulated; there is no sign-in in the prototype.</p>
          <div className="grid grid-cols-2 gap-2" role="group" aria-label="Role">
            {ROLES.map((r) => (
              <a key={r.id} href={href(`/dashboard/${r.id}`)} onClick={() => update((x) => ({ ...x, role: r.id }))} aria-current={s.role === r.id ? "true" : undefined} className={`flex min-h-11 items-center justify-center rounded-[10px] border px-2 text-[15px] font-semibold ${s.role === r.id ? "border-accent bg-accent text-white" : "border-line text-ink hover:border-accent"}`} data-testid={`acct-role-${r.id}`}>
                {r.label}
              </a>
            ))}
          </div>
        </Card>
        <Card>
          <SectionHead title="Language" badge="functional" />
          <LanguageSelector />
        </Card>
        <Card>
          <SectionHead title="Privacy and information" />
          <div className="grid gap-2">
            <LinkTile to="/privacy" title={t("nav_privacy")} desc="How your data is handled" badge="functional" testId="acct-privacy" />
            <LinkTile to="/data" title={t("nav_data")} desc="Export, import or clear" badge="functional" testId="acct-data" />
            <LinkTile to="/about" title={t("nav_about")} desc="What's real: functional, simulated and future features" badge="functional" testId="acct-real" />
            <LinkTile to="/inbox" title="Inbox" desc="Simulated emails and messages" badge="simulated" testId="acct-inbox" />
          </div>
        </Card>
      </div>
      {mode === "demo" ? (
        <button type="button" className={`${btnPrimary} mt-4`} onClick={async () => (await setMode(null), navigate("/welcome", true))} data-testid="acct-exit-demo">{t("exit_demo")}</button>
      ) : null}
    </div>
  );
}
