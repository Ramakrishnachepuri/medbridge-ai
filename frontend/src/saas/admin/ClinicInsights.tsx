// M9 clinic dashboard (owner design direction, 14 Dec 2026): "Visits this week" (in clinic and online,
// per day, India time) and "Today at the clinic" (each visit's time, doctor and where it stands), drawn
// from the same front desk queue the clinic already sees (adm_queue: times, doctors and status only, no
// patient names). Shown only to the roles that may open the queue. Nothing here is made up: a day with
// no visits is a zero, and a quiet day says so.
import { useEffect, useState } from "react";
import { fmtTime } from "../shell/format";
import { td } from "../shell/dashText";
import { ShellIcon } from "../shell/icons";
import { isOnline, weekBars, weekOf } from "../shell/chart";
import { BarChart, Card, ModeChip } from "../shell/ui";
import { lowData, tu, weekLine } from "../shell/ui2Text";
import type { Lang } from "./i18n";
import { type AdminApi, todayIst, type QueueItem } from "./types";

const DAY_NAME: Record<Lang, string[]> = {
  en: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
  te: ["సోమ", "మంగళ", "బుధ", "గురు", "శుక్ర", "శని", "ఆది"],
  hi: ["सोम", "मंगल", "बुध", "गुरु", "शुक्र", "शनि", "रवि"],
};

const STATE_KEY: Record<string, "checkedIn" | "booked" | "noShow" | "completed" | "cancelled"> = { checked_in: "checkedIn", in_progress: "checkedIn", confirmed: "booked", pending_payment: "booked", no_show: "noShow", completed: "completed", cancelled_by_patient: "cancelled", cancelled_by_clinic: "cancelled", refunded: "cancelled" };

export function ClinicInsights({ api, tenant, lang }: { api: AdminApi; tenant: string; lang: Lang }) {
  const [byDay, setByDay] = useState<Record<string, QueueItem[]> | null>(null);
  const [today] = useState(() => todayIst());
  useEffect(() => {
    let live = true;
    const days = weekOf(today);
    Promise.all(days.map((d) => api.queue(tenant, d).then((q) => [d, q.items] as const, () => [d, [] as QueueItem[]] as const))).then((rows) => live && setByDay(Object.fromEntries(rows)));
    return () => {
      live = false;
    };
  }, [api, tenant, today]);
  if (!byDay) return null;
  const days = weekOf(today);
  const bars = weekBars(days, byDay, DAY_NAME[lang]);
  const inClinic = bars.reduce((n, d) => n + d.a, 0);
  const online = bars.reduce((n, d) => n + d.b, 0);
  const low = lowData(Math.max(0, ...bars.map((d) => Math.max(d.a, d.b))));
  const todayIdx = days.indexOf(today);
  const list = [...(byDay[today] ?? [])].sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  const modeLabel = (m: string) => (isOnline(m) ? td(lang, "video") : td(lang, "inClinic"));
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]" data-testid="adm-insights">
      <Card title={td(lang, "visitsThisWeek")} icon="chart" testId="adm-week-chart">
        {/* M9 UI-2: the week's real totals in words first; an empty week says so instead of drawing empty axes,
            and a quiet week (busiest day 3 or fewer) writes each bar's number and marks today. */}
        <p className="m-0 text-[15px] font-semibold text-ink" data-testid="adm-week-total">{weekLine(lang, inClinic, online)}</p>
        {inClinic + online ? (
          <>
            <BarChart data={bars} aLabel={td(lang, "inClinic")} bLabel={td(lang, "video")} caption={td(lang, "visitsThisWeek")} testId="adm-week-bars" highlight={todayIdx} highlightLabel={tu(lang, "today")} values={low} />
            {low ? <p className="m-0 text-[13px] text-muted" data-testid="adm-week-low">{tu(lang, "weekLow")}</p> : null}
          </>
        ) : (
          <div className="grid justify-items-center gap-2 rounded-[14px] border border-dashed border-brand-200 bg-brand-50 px-4 py-8 text-center" data-testid="adm-week-empty">
            <span className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-white text-brand-600"><ShellIcon name="chart" size={24} /></span>
          </div>
        )}
        <p className="m-0 text-[13px] text-muted">{td(lang, "visitsChartHelp")}</p>
      </Card>
      <Card title={td(lang, "todayActivity")} icon="activity" testId="adm-activity">
        {list.length ? (
          <ul className="m-0 grid list-none gap-0 p-0">
            {list.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-brand-100 py-2.5 last:border-0" data-testid="adm-activity-row">
                <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-100 text-brand-600"><ShellIcon name={a.status === "checked_in" ? "check" : "calendar"} size={18} /></span>
                <span className="grid min-w-0 flex-1 leading-snug">
                  <span className="font-semibold">{fmtTime(a.starts_at)}, {a.doctor_name}</span>
                  <span className="text-[14px] text-muted">{td(lang, STATE_KEY[a.status] ?? "booked")}{a.token ? `, ${a.token}` : ""}</span>
                </span>
                <ModeChip mode={a.mode} label={modeLabel(a.mode)} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="m-0 text-[15px] text-muted" data-testid="adm-activity-empty">{td(lang, "activityEmpty")}</p>
        )}
      </Card>
    </div>
  );
}
