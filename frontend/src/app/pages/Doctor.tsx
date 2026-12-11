import { useEffect, useMemo, useState } from "react";
import type { Report } from "../data/model";
import { displayAge } from "../data/validate";
import type { Key } from "../i18n/strings";
import { explainResult, rangeText } from "../lib/explain";
import { href } from "../lib/router";
import { useApp, useAsync } from "../state";
import { btnPrimary, btnQuiet, fmtDate, inputCls, Notice, PageTitle, Spinner } from "../ui/kit";
import { SafetyNote } from "../proto/ui";

export default function Doctor() {
  const { t, active, profiles, setActive, db, lang } = useApp();
  const data = useAsync(async () => (active ? { reports: await db.listReports(active.id), meds: await db.listMedicines(active.id) } : null), [active?.id, db]);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [medSel, setMedSel] = useState<Set<string>>(new Set());
  const [symptoms, setSymptoms] = useState("");
  const [copy, setCopy] = useState<"ok" | "fail" | null>(null);

  useEffect(() => {
    if (!data.data) return;
    const latest = data.data.reports[data.data.reports.length - 1];
    setSel(new Set(latest ? [latest.id] : []));
    setMedSel(new Set(data.data.meds.map((m) => m.id)));
  }, [data.data]);

  const chosen: Report[] = useMemo(() => (data.data?.reports ?? []).filter((r) => sel.has(r.id)), [data.data, sel]);
  const meds = (data.data?.meds ?? []).filter((m) => medSel.has(m.id));
  const { questions, outside } = useMemo(() => {
    const qs: string[] = [];
    const out: { date: string; name: string; value: string; unit: string; range: string; flag: string }[] = [];
    if (!active || !data.data) return { questions: qs, outside: out };
    for (const r of chosen)
      for (const x of r.results) {
        if (x.flag === "high" || x.flag === "low") out.push({ date: r.date, name: x.name, value: x.valueText || String(x.value), unit: x.unit, range: rangeText(x) ?? "", flag: x.flag });
        const e = explainResult(x, r, data.data.reports, active, lang);
        for (const q of e.questions) if (!q.includes(t("q_in_range", { test: x.name })) && !qs.includes(q)) qs.push(q);
      }
    if (symptoms.trim()) qs.push(t("q_symptoms", { symptoms: symptoms.trim().replace(/[.\s]+$/, "") }));
    for (const m of meds) qs.push(t("q_med", { medicine: [m.name, m.strength].filter(Boolean).join(" ") }));
    qs.push(t("q_gen_1"), t("q_gen_2"), t("q_gen_3"));
    return { questions: qs, outside: out };
  }, [active, data.data, chosen, symptoms, meds, lang, t]);

  if (!active)
    return (
      <div>
        <PageTitle>{t("doctor_title")}</PageTitle>
        <p className="text-[17px]">{t("need_profile")}</p>
        <a className={`${btnPrimary} mt-4`} href={href("/family/new")}>{t("add_person")}</a>
      </div>
    );
  if (!data.data) return <Spinner label={t("loading")} />;
  const age = displayAge(active);
  const today = new Date().toISOString().slice(0, 10);
  const text = [
    `${t("doc_summary")}: ${active.name}${age !== null ? `, ${t("age_years", { n: age })}` : ""}`,
    active.conditions ? `${t("doc_conditions")}: ${active.conditions}` : "",
    chosen.length ? `${t("doc_reports")}: ${chosen.map((r) => fmtDate(r.date, lang)).join(", ")}` : "",
    outside.length ? `${t("doc_outside")}:\n${outside.map((o) => `- ${fmtDate(o.date, lang)} ${o.name}: ${o.value} ${o.unit} (${o.range}) ${t(`flag_${o.flag}` as Key)}`).join("\n")}` : "",
    meds.length ? `${t("doc_meds")}: ${meds.map((m) => [m.name, m.strength].filter(Boolean).join(" ")).join(", ")}` : "",
    symptoms.trim() ? `${t("doc_symptoms")}: ${symptoms.trim()}` : "",
    `${t("doc_questions")}:\n${questions.map((q, i) => `${i + 1}. ${q}`).join("\n")}`,
    t("doc_made_on", { date: fmtDate(today, lang) }),
  ].filter(Boolean).join("\n\n");

  const share = async () => {
    try {
      if (navigator.share) await navigator.share({ title: t("doc_summary"), text });
      else throw new Error("no share");
    } catch (e) {
      if ((e as Error)?.name !== "AbortError") await doCopy();
    }
  };
  const doCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopy("ok");
    } catch {
      setCopy("fail");
    }
  };

  return (
    <div data-testid="doctor-page">
      <div className="print:hidden">
        <PageTitle sub={t("doc_intro")}>{t("doctor_title")}</PageTitle>
        {profiles.length > 1 ? (
          <label className="mb-4 block max-w-[420px]">
            <span className="mb-1 block text-[16px] font-semibold">{t("viewing_for")}</span>
            <select className={inputCls} value={active.id} onChange={(e) => setActive(e.target.value)} data-testid="doc-person">
              {profiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
        ) : null}
        <fieldset className="mb-5 rounded-[14px] border border-line p-4">
          <legend className="px-1 text-[17px] font-semibold">{t("doc_reports")}</legend>
          {!data.data.reports.length ? (
            <div data-testid="doc-no-reports">
              <p className="text-[17px]">{t("doc_no_reports", { name: active.name })}</p>
              <a className={`${btnPrimary} mt-3`} href={href("/reports/new")} data-testid="doc-add-report">{t("add_report")}</a>
            </div>
          ) : (
            <ul className="grid gap-1">
              {[...data.data.reports].reverse().map((r) => (
                <li key={r.id}>
                  <label className="flex min-h-11 items-center gap-3 text-[17px]">
                    <input type="checkbox" className="h-6 w-6 accent-[#873b46]" checked={sel.has(r.id)} onChange={(e) => setSel((s) => { const n = new Set(s); if (e.target.checked) n.add(r.id); else n.delete(r.id); return n; })} data-testid="doc-report" />
                    {t("report_of", { date: fmtDate(r.date, lang) })} · {t("n_tests", { n: r.results.length })}
                  </label>
                </li>
              ))}
            </ul>
          )}
        </fieldset>
        <fieldset className="mb-5 rounded-[14px] border border-line p-4">
          <legend className="px-1 text-[17px] font-semibold">{t("doc_meds")}</legend>
          {!data.data.meds.length ? <p className="text-[16px] text-muted">{t("doc_no_meds")}</p> : (
            <ul className="grid gap-1">
              {data.data.meds.map((m) => (
                <li key={m.id}>
                  <label className="flex min-h-11 items-center gap-3 text-[17px]">
                    <input type="checkbox" className="h-6 w-6 accent-[#873b46]" checked={medSel.has(m.id)} onChange={(e) => setMedSel((s) => { const n = new Set(s); if (e.target.checked) n.add(m.id); else n.delete(m.id); return n; })} data-testid="doc-med" />
                    {[m.name, m.strength].filter(Boolean).join(" ")}
                  </label>
                </li>
              ))}
            </ul>
          )}
        </fieldset>
        <label className="mb-5 block">
          <span className="mb-1 block text-[17px] font-semibold">{t("doc_symptoms")} <span className="font-normal text-muted">({t("optional")})</span></span>
          <textarea className={`${inputCls} min-h-24 py-2`} value={symptoms} placeholder={t("doc_symptoms_ph")} onChange={(e) => setSymptoms(e.target.value)} maxLength={500} data-testid="doc-symptoms" />
        </label>
      </div>

      <section className="rounded-[14px] border-2 border-accent p-5 print:border-0 print:p-0" data-testid="doc-summary" aria-labelledby="doc-sum-h">
        <h2 id="doc-sum-h" className="text-[21px] font-semibold">{t("doc_summary")}: {active.name}</h2>
        <p className="text-[16px] text-muted">
          {[t(`rel_${active.relationship}` as Key), age !== null ? t("age_years", { n: age }) : "", active.conditions ? `${t("doc_conditions")}: ${active.conditions}` : ""].filter(Boolean).join(" · ")}
        </p>
        {chosen.length ? (
          <>
            <h3 className="mt-4 text-[18px] font-semibold">{t("doc_outside")}</h3>
            {outside.length ? (
              <ul className="mt-1 list-disc pl-6 text-[17px]" data-testid="doc-outside">
                {outside.map((o, i) => <li key={i}>{fmtDate(o.date, lang)}: {o.name} {o.value} {o.unit} ({o.range}), {t(`flag_${o.flag}` as Key)}</li>)}
              </ul>
            ) : <p className="text-[17px]">{t("doc_none_outside")}</p>}
          </>
        ) : null}
        {meds.length ? <p className="mt-3 text-[17px]"><span className="font-semibold">{t("doc_meds")}:</span> {meds.map((m) => [m.name, m.strength].filter(Boolean).join(" ")).join(", ")}</p> : null}
        {symptoms.trim() ? <p className="mt-3 text-[17px]"><span className="font-semibold">{t("doc_symptoms")}:</span> {symptoms.trim()}</p> : null}
        <h3 className="mt-4 text-[18px] font-semibold">{t("doc_questions")}</h3>
        <ol className="mt-1 list-decimal space-y-2 pl-6 text-[17px] leading-[1.55]" data-testid="doc-questions">
          {questions.map((q) => <li key={q}>{q}</li>)}
        </ol>
        <p className="mt-4 text-[16px] text-muted">{t("doc_made_on", { date: fmtDate(today, lang) })}</p>
      </section>
      <div className="mt-4 flex flex-wrap gap-3 print:hidden">
        <button type="button" className={btnPrimary} onClick={() => window.print()} data-testid="doc-print">{t("doc_print")}</button>
        <button type="button" className={btnQuiet} onClick={share} data-testid="doc-share">{t("doc_share")}</button>
        <button type="button" className={btnQuiet} onClick={doCopy} data-testid="doc-copy">{t("doc_copy")}</button>
      </div>
      {copy === "ok" ? <Notice kind="success">{t("doc_copied")}</Notice> : copy === "fail" ? <Notice kind="error">{t("doc_copy_failed")}</Notice> : null}
      <SafetyNote />
    </div>
  );
}
