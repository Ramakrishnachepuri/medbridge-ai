// M9 restore WP-H (rows 34, 35): "Prepare for my doctor visit". The person ticks reports and medicines
// and types symptoms; questions and a visit summary are made from exactly that, in the browser with the
// v1.1.1 fixed sentences (visitPrep.ts). Print (or save as PDF), share (the phone's share sheet) or copy
// the summary. No AI, nothing is sent or saved. When there are no reports, it says what to do next.
import { useContext, useMemo, useState } from "react";
import { bPrimary, bQuiet, input } from "../clinical/brand";
import { fmtDay } from "../shell/format";
import { SpeakButton } from "../voice/voice";
import { Box, Msg, RestoreCtx, useLoad } from "./restoreParts";
import { v1 } from "./restoreText";
import type { MedicineRow, ProfileFull } from "./restoreTypes";
import type { Lang, PatientApi, Records } from "./types";
import { buildPrep, summaryText } from "./visitPrep";
import { dayIn, deviceZone } from "../shell/zone";

export function VisitPrepSection({ api, pid, lang, name, onAddReport }: { api: PatientApi; pid: string; lang: Lang; name: string; onAddReport?: () => void }) {
  const restore = useContext(RestoreCtx);
  const [data, err] = useLoad<{ rec: Records; meds: MedicineRow[]; prof: ProfileFull | null }>(
    async () => ({
      rec: await api.records(pid),
      meds: restore ? (await restore.medicines(pid).catch(() => null))?.items ?? [] : [],
      prof: restore ? await restore.profile(pid).catch(() => null) : null,
    }),
    [api, restore, pid],
  );
  // The ticks are the person's. Not touched yet (or ticked for another person) shows the default, the newest
  // report and every medicine, from the very first frame the list is drawn. The default used to arrive in an
  // effect after that frame, so a tap on the first frame was reversed by it (CI #167 iPad: a tick on the
  // newest report turned it off), and every reload of the data threw away what the person had ticked.
  const [selPicked, setSelPicked] = useState<{ pid: string; ids: Set<string> } | null>(null);
  const [medPicked, setMedPicked] = useState<{ pid: string; ids: Set<string> } | null>(null);
  const [symptoms, setSymptoms] = useState("");
  const [copy, setCopy] = useState<"ok" | "fail" | null>(null);
  const sel = useMemo(() => {
    if (selPicked?.pid === pid) return selPicked.ids;
    const reps = data?.rec.reports ?? [];
    return new Set(reps[0] ? [reps[0].id] : []); // the newest report (records come newest first)
  }, [selPicked, pid, data]);
  const medSel = useMemo(() => (medPicked?.pid === pid ? medPicked.ids : new Set((data?.meds ?? []).map((m) => m.id))), [medPicked, pid, data]);
  const reports = useMemo(() => (data?.rec.reports ?? []).filter((r) => sel.has(r.id)), [data, sel]);
  const meds = useMemo(() => (data?.meds ?? []).filter((m) => medSel.has(m.id)), [data, medSel]);
  const prep = useMemo(() => buildPrep(reports, meds, symptoms, lang), [reports, meds, symptoms, lang]);
  if (!data) return <p className="m-0" role={err ? "alert" : undefined}>{err ?? v1(lang, "loading")}</p>;
  const who = data.prof?.name || name;
  const age = data.prof?.age_shown ?? null;
  const conditions = data.prof?.conditions ?? "";
  const today = dayIn(new Date(), deviceZone()); // the patient's own day (M9-TZ)
  const text = summaryText({ name: who, age, conditions, reports, meds, symptoms, prep, lang, today });
  const toggle = (s: Set<string>, id: string, on: boolean) => {
    const n = new Set(s);
    if (on) n.add(id);
    else n.delete(id);
    return n;
  };
  const doCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopy("ok");
    } catch {
      setCopy("fail");
    }
  };
  const share = async () => {
    try {
      if (!navigator.share) throw new Error("no share");
      await navigator.share({ title: v1(lang, "doc_summary"), text });
    } catch (e) {
      if ((e as Error)?.name !== "AbortError") await doCopy();
    }
  };
  const allReports = data.rec.reports ?? [];
  return (
    <div className="grid gap-4" data-testid="visit-prep">
      <div className="grid gap-4 print:hidden">
        <Box title={v1(lang, "doctor_title")} testId="visit-choose">
          <p className="m-0 text-[15px]">{v1(lang, "doc_intro")}</p>
          <fieldset className="grid gap-1 rounded-[12px] border border-brand-200 p-3">
            <legend className="px-1 font-semibold">{v1(lang, "doc_reports")}</legend>
            {!allReports.length ? (
              <div className="grid gap-2" data-testid="doc-no-reports">
                <p className="m-0">{v1(lang, "doc_no_reports", { name: who })}</p>
                {onAddReport ? <button type="button" className={`${bPrimary} justify-self-start`} onClick={onAddReport} data-testid="doc-add-report">{v1(lang, "add_report")}</button> : null}
              </div>
            ) : (
              allReports.map((r) => (
                <label key={r.id} className="flex min-h-11 items-center gap-3">
                  <input type="checkbox" className="h-6 w-6 accent-brand-600" checked={sel.has(r.id)} onChange={(e) => setSelPicked({ pid, ids: toggle(sel, r.id, e.target.checked) })} data-testid="doc-report" />
                  {v1(lang, "report_of", { date: fmtDay(r.report_date) })}{r.lab_name ? `, ${r.lab_name}` : ""}, {v1(lang, "n_tests", { n: r.values.length })}
                </label>
              ))
            )}
          </fieldset>
          <fieldset className="grid gap-1 rounded-[12px] border border-brand-200 p-3">
            <legend className="px-1 font-semibold">{v1(lang, "doc_meds")}</legend>
            {!data.meds.length ? <p className="m-0 text-muted">{v1(lang, "doc_no_meds")}</p> : data.meds.map((m) => (
              <label key={m.id} className="flex min-h-11 items-center gap-3">
                <input type="checkbox" className="h-6 w-6 accent-brand-600" checked={medSel.has(m.id)} onChange={(e) => setMedPicked({ pid, ids: toggle(medSel, m.id, e.target.checked) })} data-testid="doc-med" />
                {[m.name, m.strength].filter(Boolean).join(" ")}
              </label>
            ))}
          </fieldset>
          <label className="grid gap-1">
            <span className="font-semibold">{v1(lang, "doc_symptoms")} <span className="font-normal text-muted">({v1(lang, "optional")})</span></span>
            <textarea className={`${input} min-h-24 py-2`} value={symptoms} maxLength={500} placeholder={v1(lang, "doc_symptoms_ph")} onChange={(e) => setSymptoms(e.target.value)} data-testid="doc-symptoms" />
          </label>
        </Box>
      </div>
      <section className="grid gap-2 rounded-[16px] border-2 border-brand-600 bg-white p-4 print:border-0 print:p-0" data-testid="doc-summary" aria-labelledby="doc-sum-h">
        <h2 id="doc-sum-h" className="m-0 text-[20px] font-semibold">{v1(lang, "doc_summary")}: {who}</h2>
        <p className="m-0 text-[15px] text-muted">{[age !== null ? v1(lang, "age_years", { n: age }) : "", conditions ? `${v1(lang, "doc_conditions")}: ${conditions}` : ""].filter(Boolean).join(", ")}</p>
        {reports.length ? (
          <>
            <h3 className="m-0 text-[17px] font-semibold">{v1(lang, "doc_outside")}</h3>
            {prep.outside.length ? (
              <ul className="m-0 list-disc pl-6" data-testid="doc-outside">
                {prep.outside.map((o, i) => <li key={i}>{fmtDay(o.date)}: {o.name} {o.value} {o.unit} ({o.range}), {v1(lang, o.flag === "high" ? "flag_high" : "flag_low")}</li>)}
              </ul>
            ) : <p className="m-0" data-testid="doc-none-outside">{v1(lang, "doc_none_outside")}</p>}
          </>
        ) : null}
        {meds.length ? <p className="m-0"><span className="font-semibold">{v1(lang, "doc_meds")}:</span> {meds.map((m) => [m.name, m.strength].filter(Boolean).join(" ")).join(", ")}</p> : null}
        {symptoms.trim() ? <p className="m-0"><span className="font-semibold">{v1(lang, "doc_symptoms")}:</span> {symptoms.trim()}</p> : null}
        <h3 className="m-0 text-[17px] font-semibold">{v1(lang, "doc_questions")}</h3>
        <ol className="m-0 grid list-decimal gap-1 pl-6" data-testid="doc-questions">{prep.questions.map((q) => <li key={q}>{q}</li>)}</ol>
        <p className="m-0 text-[14px] text-muted">{v1(lang, "doc_made_on", { date: fmtDay(today) })}</p>
      </section>
      <div className="flex flex-wrap gap-2 print:hidden">
        <button type="button" className={bPrimary} onClick={() => window.print()} data-testid="doc-print">{v1(lang, "doc_print")}</button>
        <button type="button" className={bQuiet} onClick={() => void share()} data-testid="doc-share">{v1(lang, "doc_share")}</button>
        <button type="button" className={bQuiet} onClick={() => void doCopy()} data-testid="doc-copy">{v1(lang, "doc_copy")}</button>
        <SpeakButton text={prep.questions.join(" ")} lang={lang} testId="doc-speak" />
      </div>
      <div className="print:hidden"><Msg ok={copy === "ok" ? v1(lang, "doc_copied") : null} err={copy === "fail" ? v1(lang, "doc_copy_failed") : null} /></div>
      <span hidden data-testid="doc-text">{text}</span>
    </div>
  );
}
