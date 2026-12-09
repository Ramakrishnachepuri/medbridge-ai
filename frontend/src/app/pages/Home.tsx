import { href } from "../lib/router";
import { useApp, useAsync } from "../state";
import { IconChart, IconChat, IconDoctor, IconFamily, IconPill, IconReport } from "../ui/icons";
import type { Key } from "../i18n/strings";

const ACTIONS: { to: string; title: Key; desc: Key; Icon: (p: { className?: string }) => React.ReactNode; id: string }[] = [
  { to: "/reports", title: "act_report", desc: "act_report_desc", Icon: IconReport, id: "report" },
  { to: "/medicines", title: "act_medicines", desc: "act_medicines_desc", Icon: IconPill, id: "medicines" },
  { to: "/ask", title: "act_ask", desc: "act_ask_desc", Icon: IconChat, id: "ask" },
  { to: "/timeline", title: "act_track", desc: "act_track_desc", Icon: IconChart, id: "track" },
  { to: "/family", title: "act_family", desc: "act_family_desc", Icon: IconFamily, id: "family" },
  { to: "/doctor", title: "act_doctor", desc: "act_doctor_desc", Icon: IconDoctor, id: "doctor" },
];

export default function Home() {
  const { t, active, db } = useApp();
  const counts = useAsync(async () => (active ? { r: (await db.listReports(active.id)).length, m: (await db.listMedicines(active.id)).length } : null), [active?.id, db]);
  return (
    <div>
      <h1 className="text-[24px] font-semibold leading-tight md:text-[26px]" data-testid="home-greeting">
        {active ? t("home_greeting", { name: active.name.split(" ")[0] }) : t("home_question")}
      </h1>
      {active ? <p className="mt-1 text-[17px] text-muted">{t("home_question")}</p> : null}
      {counts.data ? (
        <p className="mt-2 text-[16px] text-muted">
          {t("home_reports_count", { n: counts.data.r })} · {t("home_meds_count", { n: counts.data.m })}
        </p>
      ) : null}
      <ul className="mt-5 grid gap-3 sm:grid-cols-2" data-testid="home-actions">
        {ACTIONS.map(({ to, title, desc, Icon, id }) => (
          <li key={id}>
            <a href={href(to)} data-testid={`action-${id}`} className="flex h-full min-h-[96px] items-start gap-4 rounded-[14px] border border-line bg-white p-4 hover:border-accent hover:bg-accent-soft">
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent">
                <Icon />
              </span>
              <span>
                <span className="block text-[18px] font-semibold leading-snug text-ink">{t(title)}</span>
                <span className="mt-1 block text-[16px] leading-[1.5] text-muted">{t(desc)}</span>
              </span>
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}
