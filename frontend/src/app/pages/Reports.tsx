import type { Report } from "../data/model";
import type { Key } from "../i18n/strings";
import { href } from "../lib/router";
import { useApp, useAsync } from "../state";
import { btnPrimary, fmtDate, PageTitle, Spinner } from "../ui/kit";
import { SafetyNote } from "../proto/ui";

export function counts(r: Report) {
  const c = { high: 0, low: 0, normal: 0, unknown: 0 };
  for (const x of r.results) c[x.flag]++;
  return c;
}

export default function Reports() {
  const { t, active, db, lang } = useApp();
  const list = useAsync(async () => (active ? (await db.listReports(active.id)).reverse() : []), [active?.id, db]);
  if (!active)
    return (
      <div>
        <PageTitle>{t("reports_title")}</PageTitle>
        <p className="text-[17px]">{t("need_profile")}</p>
        <a className={`${btnPrimary} mt-4`} href={href("/family/new")}>{t("add_person")}</a>
      </div>
    );
  return (
    <div>
      <PageTitle sub={t("reports_for", { name: active.name })}>{t("reports_title")}</PageTitle>
      <a className={btnPrimary} href={href("/reports/new")} data-testid="add-report">+ {t("add_report")}</a>
      {list.loading && !list.data ? <Spinner label={t("loading")} /> : null}
      {list.data && !list.data.length ? <p className="mt-5 text-[17px]" data-testid="no-reports">{t("no_reports")}</p> : null}
      <ul className="mt-5 grid gap-3" data-testid="report-list">
        {list.data?.map((r) => {
          const c = counts(r);
          return (
            <li key={r.id}>
              <a href={href(`/reports/${r.id}`)} className="block rounded-[14px] border border-line p-4 hover:border-accent hover:bg-accent-soft" data-testid="report-item">
                <span className="block text-[18px] font-semibold">{t("report_of", { date: fmtDate(r.date, lang) })}</span>
                <span className="mt-1 block text-[16px] text-muted">
                  {t(`source_${r.source}` as Key)} · {t("n_tests", { n: r.results.length })}
                  {r.lab ? ` · ${r.lab}` : ""}
                </span>
                <span className="mt-1 block text-[16px]">{t("summary_counts", c)}</span>
              </a>
            </li>
          );
        })}
      </ul>
      <SafetyNote />
    </div>
  );
}
