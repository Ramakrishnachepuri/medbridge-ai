// M9 reports: the saved reports with each value's range and result, a plain-language explanation of each
// value in English, Telugu or Hindi (v1 explain.ts: built only from the saved values and the MedlinePlus
// text cached in the lab catalog, no AI), a correction form for a misread value, and Remove report.
import { useState } from "react";
import { tr } from "../../../app/i18n/strings";
import { explainResult } from "../../../app/lib/explain";
import { bDanger, bPrimary, bQuiet, input } from "../../clinical/brand";
import { fmtDay } from "../../shell/format";
import type { Lang, PatientApi, Report, ReportValue, ValueFix } from "../types";
import { countsOf, explainSpeech, fixOf, plainDates, toLabResult, toV1 } from "./logic";
import { rt } from "./text";
import { emergencyEdu } from "../emergency";
import { useClaimSafetyNotice } from "../safetyNoticeClaim";
import { safetyText } from "../../safety/safetyText";
import { SpeakButton } from "../../voice/voice";
import { NextSteps, ReadResult } from "../v2/results";
import { REPORT_NEXT, resultSpeech, rst } from "../v2/resultsText";
import { REVEAL_MARGIN, useReveal } from "../../ui/reveal";
import { outOfRange } from "../whichDoctor/fromReport";
import { wt } from "../whichDoctor/text";

const FLAG_EN: Record<string, string> = { high: "High", low: "Low", normal: "In range", unknown: "No range" };
const FLAG_KEY = { high: "flag_high", low: "flag_low", normal: "flag_normal", unknown: "flag_unknown" } as const;
const tone = (f: string, unreadable: boolean) => (unreadable ? "warn" : f === "high" || f === "low" ? "warn" : f === "normal" ? "ok" : "muted");
const CHIP = { ok: "border-[#2f6f4f] bg-[#eaf5ef] text-[#245a3f]", warn: "border-[#8a5a00] bg-[#fff4df] text-[#6b4600]", muted: "border-ink/20 bg-white text-muted" } as const;
function Chip({ children, t, testId }: { children: React.ReactNode; t: keyof typeof CHIP; testId?: string }) {
  return <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[14px] font-semibold ${CHIP[t]}`} data-testid={testId}>{children}</span>;
}

const labelText = (label: string, lang: Lang) => rt(lang, label === "sample_data" ? "sample" : label === "patient_entered" ? "typed" : "read");

export function SavedReports({ api, lang, reports, person, canEdit, onChanged, here, onWhichDoctor }: { api: PatientApi; lang: Lang; reports: Report[]; person: { name: string; sex: "female" | "male" | "other" | null }; canEdit: boolean; onChanged: (msg: string, at?: string) => void; here?: (at: string) => React.ReactNode; onWhichDoctor?: (rep: Report) => void }) {
  const [removing, setRemoving] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const all = toV1(reports);
  return (
    <>
      {err ? <p className="m-0 rounded-[10px] bg-danger-soft p-2 text-[15px] text-danger" role="alert" data-testid="pa-error">{err}</p> : null}
      <ul className="m-0 grid list-none gap-3 p-0">
        {reports.map((rep) => (
          <li key={rep.id} className="grid gap-2 rounded-[12px] border border-brand-200 p-3" data-testid="pa-report" data-date={rep.report_date}>
            <span className="flex flex-wrap items-center gap-2 font-semibold">
              {fmtDay(rep.report_date)}
              {rep.lab_name ? `, ${rep.lab_name}` : ""}
              <Chip t={rep.label === "sample_data" ? "warn" : "muted"} testId="pa-report-label">{labelText(rep.label, lang)}</Chip>
            </span>
            <ReportSummary lang={lang} rep={rep} />
            <details open className="grid gap-2" data-testid="pa-report-detail">
              <summary className="min-h-11 cursor-pointer py-2 text-[15px] font-semibold text-brand-600">{rt(lang, "results")}</summary>
              {/* WS3 (N8.1, N8.2): every result shows its meaning without a click, normal results too */}
              <p className="m-0 text-[14px] text-muted" data-testid="pa-report-explain-note">{rt(lang, "explainEach")}</p>
              <ul className="m-0 grid list-none gap-2 p-0">
                {rep.values.map((v, i) => (
                  <ValueRow key={v.id ?? i} api={api} lang={lang} v={v} rep={rep} i={i} all={all} person={person} canEdit={canEdit && !!v.id} onFixed={() => onChanged(rt(lang, "fixedOk"), `value:${v.id}`)} result={v.id ? here?.(`value:${v.id}`) : null} />
                ))}
              </ul>
            </details>
            {/* P5.3 (8.5, 8.6): the report's result read aloud on the device, and plain next steps */}
            <NextSteps lang={lang} items={REPORT_NEXT.map((k) => rst(lang, k))} testId="pa-report-next" />
            <span className="justify-self-start"><ReadResult lang={lang} text={resultSpeech(lang, [`${fmtDay(rep.report_date)}${rep.lab_name ? `, ${rep.lab_name}` : ""}`, tr("summary_counts", lang, countsOf(rep))], REPORT_NEXT.map((k) => rst(lang, k)))} testId="pa-report-speak" /></span>
            {onWhichDoctor ? <WhichDoctorCard lang={lang} rep={rep} onOpen={() => onWhichDoctor(rep)} /> : null}
            {canEdit ? (
              removing === rep.id ? (
                <span className="flex flex-wrap items-center gap-2" role="alertdialog" aria-label={rt(lang, "removeReport")} data-testid="pa-report-remove-confirm">
                  <span className="text-[15px]">{rt(lang, "removeQ")}</span>
                  <button
                    type="button"
                    className={bDanger}
                    data-testid="pa-report-remove-yes"
                    onClick={async () => {
                      setErr(null);
                      try {
                        await api.deleteReport(rep.id);
                        setRemoving(null);
                        onChanged(rt(lang, "removedOk"));
                      } catch (e) {
                        setErr(e instanceof Error ? e.message : tr("error_generic", lang));
                      }
                    }}
                  >
                    {rt(lang, "removeYes")}
                  </button>
                  <button type="button" className={bQuiet} onClick={() => setRemoving(null)} data-testid="pa-report-remove-no">{rt(lang, "cancel")}</button>
                </span>
              ) : (
                <button type="button" className="min-h-11 justify-self-start text-[15px] font-medium text-danger underline" onClick={() => setRemoving(rep.id)} data-testid="pa-report-remove">{rt(lang, "removeReport")}</button>
              )
            ) : null}
          </li>
        ))}
      </ul>
    </>
  );
}

/** wire-ux 5.7: "Which doctor to consult?" on a saved report; the button opens Which Doctor with the values outside
 * their range filled in, and the person still answers the warning-signs checklist there. */
function WhichDoctorCard({ lang, rep, onOpen }: { lang: Lang; rep: Report; onOpen: () => void }) {
  const n = outOfRange(rep).length;
  return (
    <div className="grid gap-2 rounded-[10px] border border-brand-200 bg-brand-50 p-3" data-testid="pa-report-wd" data-out={n}>
      <p className="m-0 text-[15px] font-semibold">{wt(lang, "fromReportTitle")}</p>
      <p className="m-0 text-[15px]" data-testid="pa-report-wd-lead">{n === 0 ? wt(lang, "fromReportNone") : n === 1 ? wt(lang, "fromReportOne") : wt(lang, "fromReportSome", { n })}</p>
      <button type="button" className={`${bPrimary} justify-self-start`} onClick={onOpen} data-testid="pa-report-wd-open">{wt(lang, "fromReportButton")}</button>
    </div>
  );
}

/** WS3 (N8.1): the report's summary, from the saved values and existing words only: the counts (v1 summary_counts),
 * the values outside the range printed on the report with their status words and the values to check. No new clinical
 * sentence. rc2 integration (WS2 N1.4 owner decision): no safety lines here; the results screen carries exactly one
 * safety notice, at its foot (ReportsPanel). */
function ReportSummary({ lang, rep }: { lang: Lang; rep: Report }) {
  const out = rep.values.filter((v) => !v.unreadable && (v.flag === "high" || v.flag === "low"));
  const check = rep.values.filter((v) => v.unreadable);
  const word = (f: "high" | "low") => (lang === "en" ? FLAG_EN[f] : tr(FLAG_KEY[f], lang));
  return (
    <section className="grid gap-2 rounded-[10px] border border-brand-200 bg-white p-3" aria-label={rt(lang, "summaryTitle")} data-testid="pa-report-overview">
      <h4 className="m-0 text-[16px] font-semibold">{rt(lang, "summaryTitle")}</h4>
      <p className="m-0 text-[15px]" data-testid="pa-report-summary">{tr("summary_counts", lang, countsOf(rep))}</p>
      {out.length ? (
        <div data-testid="pa-report-outside">
          <p className="m-0 text-[15px] font-semibold">{rt(lang, "summaryOutside")}</p>
          <ul className="m-0 list-disc pl-5 text-[15px]">
            {out.map((v, i) => (
              <li key={v.id ?? i} data-testid="pa-report-outside-item">{`${v.name}: ${`${v.value_text} ${v.unit}`.trim()}, ${word(v.flag as "high" | "low")}`}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {check.length ? (
        <div data-testid="pa-report-check">
          <p className="m-0 text-[15px] font-semibold">{rt(lang, "summaryCheck")}</p>
          <ul className="m-0 list-disc pl-5 text-[15px]">
            {check.map((v, i) => (
              <li key={v.id ?? i}>{`${v.name}: ${rt(lang, "unreadableNotGuessed")}`}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

function rangeOf(v: ReportValue): string {
  if (v.ref_low !== null || v.ref_high !== null) return `${v.ref_low ?? ""} to ${v.ref_high ?? ""} ${v.unit}`.trim();
  return v.ref_text ?? "";
}

function ValueRow({ api, lang, v, rep, i, all, person, canEdit, onFixed, result }: { api: PatientApi; lang: Lang; v: ReportValue; rep: Report; i: number; all: ReturnType<typeof toV1>; person: { name: string; sex: "female" | "male" | "other" | null }; canEdit: boolean; onFixed: () => void; result?: React.ReactNode }) {
  const [open, setOpen] = useState<"fix" | null>(null);
  // M10 Phase 1 (FUNC-20): the explanation or the correction form opens in view
  const [opened, setOpened] = useState(0);
  const panelRef = useReveal<HTMLDivElement>(open ? `${open}:${opened}` : null, { focus: false });
  const toggle = (w: "fix") => (setOpen(open === w ? null : w), setOpened((n) => n + 1));
  const [fix, setFix] = useState<ValueFix>(() => fixOf(v));
  const [err, setErr] = useState<string | null>(null);
  const t = (k: Parameters<typeof tr>[0], x?: Record<string, string | number>) => tr(k, lang, x);
  const flagText = v.unreadable ? (lang === "en" ? "Unreadable" : t("flag_unreadable")) : lang === "en" ? FLAG_EN[v.flag] : t(FLAG_KEY[v.flag]);
  const range = rangeOf(v);
  // WS3 (N8.1, N8.2): the existing v1 explanation (wording unchanged) for every value, shown without a click
  const raw = !v.unreadable ? explainResult(toLabResult(v, rep.id, i), { id: rep.id, date: rep.report_date }, all.map((r) => ({ ...r, profileId: "", lab: "", patientName: "", source: "manual", fileName: "", createdAt: "" })), person, lang) : null;
  const pd = (x: string) => plainDates(x, lang);
  const ex = raw ? { ...raw, meaning: raw.meaning.map(pd), previous: raw.previous ? pd(raw.previous) : null, questions: raw.questions.map(pd) } : null;
  const num = (s: string) => (s.trim() === "" ? null : Number(s));
  return (
    <li className="grid gap-2 border-t border-brand-100 pt-2" data-testid="pa-value">
      <div className="grid grid-cols-[1fr_auto] items-start gap-2 text-[15px] sm:grid-cols-[2fr_1fr_1.5fr_auto]">
        <span className="font-semibold" data-testid="pa-value-name">{v.name}{v.corrected ? <span className="ml-2 text-[14px] font-normal text-muted" data-testid="pa-value-corrected">({rt(lang, "corrected")})</span> : null}</span>
        <span data-testid="pa-value-result">{v.unreadable ? <Chip t="warn">{rt(lang, "unreadableNotGuessed")}</Chip> : `${v.value_text} ${v.unit}`.trim()}</span>
        <span className="text-muted" data-testid="pa-value-range">{range || rt(lang, "notOnReport")}</span>
        <span data-testid="pa-flag"><Chip t={tone(v.flag, v.unreadable)}>{flagText}</Chip></span>
      </div>
      <div className="flex flex-wrap gap-2">
        {canEdit ? <button type="button" className={`${bQuiet} min-h-11 px-3 text-[15px]`} aria-expanded={open === "fix"} onClick={() => (setFix(fixOf(v)), setErr(null), toggle("fix"))} data-testid="pa-value-correct">{rt(lang, "correct")}</button> : null}
      </div>
      {result}
      {ex ? (
        <div className="grid gap-2 rounded-[10px] bg-brand-50 p-3 text-[15px] leading-[1.55]" lang={lang} data-testid="pa-explain">
          <div>
            <h4 className="m-0 text-[15px] font-semibold">{t("ex_what")}</h4>
            <p className="m-0" data-testid="pa-explain-what">{ex.what ?? t("ex_not_in_list")}</p>
            {ex.source ? <a href={ex.source} target="_blank" rel="noreferrer" className="text-brand-600 underline">{t("ex_source")}</a> : null}
          </div>
          <div>
            <h4 className="m-0 text-[15px] font-semibold">{t("ex_meaning")}</h4>
            <p className="m-0" data-testid="pa-explain-meaning">{ex.meaning.join(" ")}</p>
          </div>
          {ex.previous ? (
            <div>
              <h4 className="m-0 text-[15px] font-semibold">{t("ex_previous")}</h4>
              <p className="m-0" data-testid="pa-explain-previous">{ex.previous}</p>
            </div>
          ) : null}
          {ex.questions.length ? (
            <div>
              <h4 className="m-0 text-[15px] font-semibold">{t("ex_questions")}</h4>
              <ul className="m-0 list-disc pl-5">{ex.questions.map((q) => <li key={q}>{q}</li>)}</ul>
            </div>
          ) : null}
          {/* M9 parity #33: read the explanation aloud in the chosen language (v1.1.1 ReportDetail) */}
          <SpeakButton text={explainSpeech(v.name, ex, t)} lang={lang} testId="pa-explain-speak" />
          {/* WS2 (N1.4): no safety block inside each explanation any more; the results screen keeps exactly one,
              with the disclaimer and the confirmed country's emergency line, at its foot (ReportsPanel) */}
        </div>
      ) : null}
      {open === "fix" ? (
        <div ref={panelRef} className={`grid gap-2 rounded-[10px] border border-brand-200 p-3 ${REVEAL_MARGIN}`} data-testid="pa-fix">
          <p className="m-0 font-semibold">{rt(lang, "correctTitle")}</p>
          {err ? <p className="m-0 rounded-[10px] bg-danger-soft p-2 text-[15px] text-danger" role="alert" data-testid="pa-fix-error">{err}</p> : null}
          <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
            <label className="col-span-2 grid gap-1 text-[14px] md:col-span-1">{t("col_test")}<input className={input} value={fix.name} onChange={(e) => setFix({ ...fix, name: e.target.value })} data-testid="fix-name" /></label>
            <label className="grid gap-1 text-[14px]">{t("col_value")}<input inputMode="decimal" className={input} value={fix.value_text} disabled={fix.unreadable} onChange={(e) => setFix({ ...fix, value_text: e.target.value })} data-testid="fix-value" /></label>
            <label className="grid gap-1 text-[14px]">{t("col_unit")}<input className={input} value={fix.unit} onChange={(e) => setFix({ ...fix, unit: e.target.value })} data-testid="fix-unit" /></label>
            <label className="grid gap-1 text-[14px]">{t("range_low")}<input inputMode="decimal" className={input} value={fix.ref_low ?? ""} onChange={(e) => setFix({ ...fix, ref_low: num(e.target.value) })} data-testid="fix-low" /></label>
            <label className="grid gap-1 text-[14px]">{t("range_high")}<input inputMode="decimal" className={input} value={fix.ref_high ?? ""} onChange={(e) => setFix({ ...fix, ref_high: num(e.target.value) })} data-testid="fix-high" /></label>
          </div>
          <label className="flex min-h-11 items-center gap-2 text-[15px]"><input type="checkbox" checked={fix.unreadable} onChange={(e) => setFix({ ...fix, unreadable: e.target.checked, value_text: e.target.checked ? "" : fix.value_text })} data-testid="fix-unreadable" /> {rt(lang, "unreadableBox")}</label>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={bPrimary}
              data-testid="fix-save"
              onClick={async () => {
                setErr(null);
                try {
                  await api.correctValue(v.id!, fix);
                  setOpen(null);
                  onFixed();
                } catch (e) {
                  setErr(e instanceof Error ? e.message : t("error_generic"));
                }
              }}
            >
              {rt(lang, "saveFix")}
            </button>
            <button type="button" className={bQuiet} onClick={() => setOpen(null)} data-testid="fix-cancel">{rt(lang, "cancel")}</button>
          </div>
        </div>
      ) : null}
    </li>
  );
}

/** WS2 (owner UAT 2026-12-31, N1.4; CI #529 fix): the one safety notice of a results screen, drawn once at its foot
 * (ReportsPanel), never inside each explanation. It keeps the patient-safety wording: the one safety line and that
 * MedBridge does not diagnose or set doses (pa-disclaimer), the emergency line with the confirmed country's numbers
 * (pa-emergency-line, data-country; no country: no number, the same country as Ask MedBridge), and (Telugu, Hindi)
 * that the language was written with AI help. */
export function ReportSafety({ lang, country }: { lang: Lang; country: string | null }) {
  useClaimSafetyNotice(); // rc2: the workspace footer leaves its own safety line out while this notice is shown
  return (
    <p className="m-0 grid gap-1 text-[14px] leading-[1.5] text-muted" role="note" data-testid="pa-report-safety" data-country={country ?? "unknown"}>
      <span data-testid="pa-disclaimer">{safetyText(lang)} {rt(lang, "noDiagnosis")}</span>
      <span className="font-semibold text-brand-600" data-testid="pa-emergency-line" data-country={country ?? "unknown"}>{emergencyEdu(country, lang)}</span>
      {lang !== "en" ? <span data-testid="pa-ai-language-note">{rt(lang, "langNote")}</span> : null}
    </p>
  );
}
