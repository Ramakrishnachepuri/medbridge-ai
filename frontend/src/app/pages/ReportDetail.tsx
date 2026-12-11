import { useEffect, useState } from "react";
import { explainResult, rangeText } from "../lib/explain";
import { href, navigate } from "../lib/router";
import { useApp, useAsync } from "../state";
import { SpeakButton } from "../ui/voice";
import { BackLink, btnDanger, btnQuiet, Confirm, FlagPill, fmtDate, Notice, PageTitle, Spinner } from "../ui/kit";
import { counts } from "./Reports";
import type { Key } from "../i18n/strings";
import { SafetyNote } from "../proto/ui";

export default function ReportDetail({ id }: { id: string }) {
  const { t, db, lang, profiles, bump, active, setActive, guard } = useApp();
  const saved = location.hash.includes("saved=1");
  const [confirm, setConfirm] = useState(false);
  const data = useAsync(async () => {
    const report = await db.getReport(id);
    if (!report) return null;
    return { report, all: await db.listReports(report.profileId) };
  }, [id, db]);
  const owner = data.data?.report.profileId;
  // Opening someone's report (for example from a link) makes them the selected person, so
  // "Back", the timeline and the doctor visit all show the same person.
  useEffect(() => {
    if (owner && active?.id !== owner) setActive(owner);
  }, [owner, active?.id, setActive]);
  if (data.loading && !data.data) return <Spinner label={t("loading")} />;
  if (!data.data)
    return (
      <div>
        <BackLink to="/reports" />
        <Notice kind="error">{t("report_not_found")}</Notice>
      </div>
    );
  const { report, all } = data.data;
  const person = profiles.find((p) => p.id === report.profileId);
  const c = counts(report);
  return (
    <div data-testid="report-detail">
      <BackLink to="/reports" />
      {saved ? <Notice kind="success" testId="saved-notice">{t("report_saved")}</Notice> : null}
      <PageTitle sub={[person?.name, report.lab, t(`source_${report.source}` as Key)].filter(Boolean).join(" · ")}>{t("report_of", { date: fmtDate(report.date, lang) })}</PageTitle>
      <p className="text-[17px] font-medium" data-testid="report-summary">{t("summary_counts", c)}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <a className={btnQuiet} href={href("/timeline")}>{t("view_timeline")}</a>
        <a className={btnQuiet} href={href("/doctor")}>{t("prepare_visit")}</a>
      </div>
      <ul className="mt-5 grid gap-4" data-testid="results">
        {report.results.map((r) => {
          const e = explainResult(r, report, all, person ?? { name: "", sex: null }, lang);
          const range = rangeText(r);
          const speak = [r.name, ...e.meaning, e.previous ?? ""].join(". ");
          return (
            <li key={r.id} className="rounded-[14px] border border-line p-4" data-testid="result-card" data-test-id={r.testId ?? ""}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <h2 className="text-[19px] font-semibold">{r.name}</h2>
                <FlagPill flag={r.flag} unreadable={r.unreadable} />
              </div>
              <p className="mt-1 text-[18px]">
                <span className="font-semibold" data-testid="result-value">{r.unreadable ? "?" : r.valueText || r.value}</span> {r.unit}
                <span className="ml-2 text-[16px] text-muted">
                  {t("col_range")}: {range ? `${range} ${r.unit}` : <span data-testid="no-range">{t("range_not_on_report")}</span>}
                </span>
              </p>
              <details className="mt-3 group" open={report.results.length <= 3}>
                <summary className="min-h-11 cursor-pointer py-2 text-[16px] font-semibold text-accent">{t("ex_meaning")}</summary>
                <div className="space-y-3 text-[17px] leading-[1.6]">
                  <div>
                    <h3 className="text-[16px] font-semibold">{t("ex_what")}</h3>
                    <p>{e.what ?? t("ex_not_in_list")}</p>
                    {e.source ? <a href={e.source} target="_blank" rel="noreferrer" className="text-[16px] text-accent underline">{t("ex_source")}</a> : null}
                  </div>
                  <div>
                    <h3 className="text-[16px] font-semibold">{t("ex_meaning")}</h3>
                    <p data-testid="meaning">{e.meaning.join(" ")}</p>
                  </div>
                  {e.previous ? (
                    <div>
                      <h3 className="text-[16px] font-semibold">{t("ex_previous")}</h3>
                      <p data-testid="previous">{e.previous}</p>
                    </div>
                  ) : null}
                  {e.questions.length ? (
                    <div>
                      <h3 className="text-[16px] font-semibold">{t("ex_questions")}</h3>
                      <ul className="list-disc pl-6">{e.questions.map((q) => <li key={q}>{q}</li>)}</ul>
                    </div>
                  ) : null}
                  <SpeakButton text={speak} />
                </div>
              </details>
            </li>
          );
        })}
      </ul>
      <button type="button" className={`${btnDanger} mt-6`} onClick={() => setConfirm(true)} data-testid="delete-report">
        {t("delete_report")}
      </button>
      <Confirm
        open={confirm}
        message={t("delete_report_q", { date: fmtDate(report.date, lang) })}
        confirmLabel={t("yes_delete")}
        onCancel={() => setConfirm(false)}
        onConfirm={async () => {
          await guard(async () => {
            await db.deleteReport(report.id);
            setConfirm(false);
            bump();
            navigate("/reports", true);
          });
        }}
      />
      <SafetyNote />
    </div>
  );
}
