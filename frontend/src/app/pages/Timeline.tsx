import { useMemo, useState } from "react";
import type { Key } from "../i18n/strings";
import { catalog } from "../../demo/parse";
import { buildTrends, CATEGORIES, type Category, type Trend } from "../lib/labs";
import { href } from "../lib/router";
import { useApp, useAsync } from "../state";
import { btnPrimary, btnQuiet, FlagPill, fmtDate, inputCls, PageTitle, Spinner } from "../ui/kit";
import TrendChart from "../ui/TrendChart";

export function trendSentences(tr: Trend, t: ReturnType<typeof useApp>["t"], fd: (d: string) => string): string[] {
  const out: string[] = [];
  const pts = tr.points;
  if (!pts.length) return out;
  const last = pts[pts.length - 1];
  if (pts.length === 1) out.push(t("tl_single", { value: last.value, unit: tr.unit, date: fd(last.date) }));
  if (tr.latestChange) {
    const c = tr.latestChange;
    out.push(t(`tl_latest_${c.direction}` as Key, { to: c.to.value, unit: tr.unit, date2: fd(c.to.date), from: c.from.value, date1: fd(c.from.date) }));
  }
  if (tr.overallChange) out.push(t(`tl_overall_${tr.overallChange.direction}` as Key, { n: pts.length, date: fd(pts[0].date) }));
  out.push(t(`tl_latest_flag_${last.flag}` as Key));
  if (pts.length > 1) out.push(t("tl_change_note"));
  return out;
}

export default function Timeline() {
  const { t, active, db, lang, profiles, setActive } = useApp();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [cat, setCat] = useState<Category | "all">("all");
  const reports = useAsync(async () => (active ? db.listReports(active.id) : []), [active?.id, db]);
  const fd = (d: string) => fmtDate(d, lang);
  const trends = useMemo(() => {
    const reps = (reports.data ?? []).filter((r) => (!from || r.date >= from) && (!to || r.date <= to));
    return buildTrends(reps).filter((x) => cat === "all" || x.category === cat);
  }, [reports.data, from, to, cat]);
  const cats = useMemo(() => new Set(buildTrends(reports.data ?? []).map((x) => x.category)), [reports.data]);

  if (!active)
    return (
      <div>
        <PageTitle>{t("timeline_title")}</PageTitle>
        <p className="text-[17px]">{t("need_profile")}</p>
        <a className={`${btnPrimary} mt-4`} href={href("/family/new")}>{t("add_person")}</a>
      </div>
    );
  return (
    <div>
      <PageTitle>{t("timeline_title")}</PageTitle>
      {profiles.length > 1 ? (
        <label className="mb-4 block max-w-[420px]">
          <span className="mb-1 block text-[16px] font-semibold">{t("viewing_for")}</span>
          <select className={inputCls} value={active.id} onChange={(e) => setActive(e.target.value)} data-testid="tl-person">
            {profiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
      ) : null}
      {reports.loading && !reports.data ? <Spinner label={t("loading")} /> : null}
      {reports.data && !reports.data.length ? (
        <div data-testid="tl-empty">
          <p className="text-[17px]">{t("tl_empty", { name: active.name })}</p>
          <a className={`${btnPrimary} mt-4`} href={href("/reports/new")}>{t("add_report")}</a>
        </div>
      ) : null}
      {reports.data?.length ? (
        <>
          <div className="grid gap-3 rounded-[14px] border border-line p-4 sm:grid-cols-3">
            <label className="block">
              <span className="mb-1 block text-[16px] font-semibold">{t("filter_from")}</span>
              <input type="date" className={inputCls} value={from} onChange={(e) => setFrom(e.target.value)} data-testid="tl-from" />
            </label>
            <label className="block">
              <span className="mb-1 block text-[16px] font-semibold">{t("filter_to")}</span>
              <input type="date" className={inputCls} value={to} onChange={(e) => setTo(e.target.value)} data-testid="tl-to" />
            </label>
            <label className="block">
              <span className="mb-1 block text-[16px] font-semibold">{t("filter_category")}</span>
              <select className={inputCls} value={cat} onChange={(e) => setCat(e.target.value as Category | "all")} data-testid="tl-category">
                <option value="all">{t("filter_all")}</option>
                {CATEGORIES.filter((c) => cats.has(c)).map((c) => <option key={c} value={c}>{t(`cat_${c}` as Key)}</option>)}
              </select>
            </label>
            {from || to || cat !== "all" ? (
              <button type="button" className={`${btnQuiet} sm:col-span-3 sm:justify-self-start`} onClick={() => { setFrom(""); setTo(""); setCat("all"); }}>
                {t("filter_clear")}
              </button>
            ) : null}
          </div>
          <p className="mt-3 text-[16px] text-muted">{t("tl_band")}</p>
          {!trends.length ? <p className="mt-4 text-[17px]" data-testid="tl-no-match">{t("tl_no_match")}</p> : null}
          <ul className="mt-4 grid gap-5" data-testid="trends">
            {trends.map((tr) => {
              const sentences = trendSentences(tr, t, fd);
              const anyConverted = tr.points.some((p) => p.converted);
              return (
                <li key={tr.key} className="rounded-[14px] border border-line p-4" data-testid="trend" data-key={tr.key}>
                  <h2 className="text-[19px] font-semibold">
                    {tr.name} <span className="text-[16px] font-normal text-muted">({tr.unit || "-"}) · {t(`cat_${tr.category}` as Key)}</span>
                  </h2>
                  {tr.testId && catalog()[tr.testId] ? (
                    <p className="mt-1 text-[16px] leading-[1.55] text-muted" data-testid="trend-about">
                      {catalog()[tr.testId].about[lang] ?? catalog()[tr.testId].about.en}{" "}
                      <a className="text-accent underline" href={catalog()[tr.testId].source} target="_blank" rel="noreferrer" data-testid="trend-source">{t("ex_source")}</a>
                    </p>
                  ) : null}
                  {tr.points.length ? (
                    <div className="mt-2">
                      <TrendChart points={tr.points} fmtDate={fd} label={`${tr.name}: ${tr.points.map((p) => `${fd(p.date)} ${p.value} ${tr.unit}`).join("; ")}`} />
                    </div>
                  ) : null}
                  <div className="mt-2 space-y-1 text-[17px] leading-[1.6]" data-testid="trend-text">
                    {sentences.map((s) => <p key={s}>{s}</p>)}
                    {anyConverted ? <p className="text-[16px] text-muted">{t("tl_converted", { unit: tr.unit })}</p> : null}
                    {tr.skippedUnreadable ? <p className="text-[16px] text-[#5c4000]">{t("tl_skipped_unreadable", { n: tr.skippedUnreadable })}</p> : null}
                    {tr.skippedUnits.map((s) => <p key={s.unit} className="text-[16px] text-[#5c4000]" data-testid="skipped-units">{t("tl_skipped_units", { n: s.count, unit: s.unit, target: tr.unit })}</p>)}
                    {tr.duplicatesMerged ? <p className="text-[16px] text-muted">{t("tl_duplicates", { n: tr.duplicatesMerged })}</p> : null}
                    {tr.sameDateConflicts.length ? <p className="text-[16px] text-[#5c4000]" data-testid="conflict">{t("tl_conflict", { dates: tr.sameDateConflicts.map(fd).join(", ") })}</p> : null}
                  </div>
                  <table className="mt-3 w-full table-fixed border-collapse text-left text-[16px]" data-testid="trend-table">
                    <thead>
                      <tr className="border-b border-line text-muted">
                        <th className="w-[30%] py-2 pr-2 font-semibold">{t("col_date")}</th>
                        <th className="w-[22%] py-2 pr-2 font-semibold">{t("col_value")}</th>
                        <th className="w-[22%] py-2 pr-2 font-semibold">{t("col_range")}</th>
                        <th className="py-2 font-semibold">{t("col_status")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {tr.points.map((p, i) => (
                        <tr key={`${p.date}-${i}`} className="border-b border-line align-top">
                          <td className="py-2 pr-2 break-words"><a className="text-accent underline" href={href(`/reports/${p.reportId}`)}>{fd(p.date)}</a></td>
                          <td className="py-2 pr-2 break-words">
                            {p.value} {tr.unit}
                            {p.converted ? <span className="block text-[16px] text-muted">({p.originalValue} {p.originalUnit})</span> : null}
                          </td>
                          <td className="py-2 pr-2 break-words">{p.refLow === null && p.refHigh === null ? t("range_not_on_report") : p.converted || !p.refText ? (p.refLow !== null && p.refHigh !== null ? `${p.refLow} - ${p.refHigh}` : p.refHigh !== null ? `<= ${p.refHigh}` : `>= ${p.refLow}`) : p.refText}</td>
                          <td className="py-2"><FlagPill flag={p.flag} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </li>
              );
            })}
          </ul>
        </>
      ) : null}
    </div>
  );
}
