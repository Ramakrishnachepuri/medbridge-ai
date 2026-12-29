// My health records (patient, and a family member's scoped view): reports with upload, on-device reading,
// review, corrections, trends and explanations (M9 reports, patient/reports/*), typed-in reports,
// medicines (the slot renders MedicinesSection.tsx) and signed prescriptions. Moved out of
// PatientWorkspace.tsx in M9 so each restored feature lives in its own file. P5.5: the connected history
// (HistorySection.tsx) at the end, only while the server turns it on.
import { useState } from "react";
import { bPrimary, bQuiet, input } from "../clinical/brand";
import { tp } from "./i18n";
import { pt } from "./ptText";
import { istText } from "./logic";
import { useAction, useLoad } from "./hooks";
import { Loading, NotShared, Section } from "./parts";
import { todayIndia } from "./reports/logic";
import { ReportsPanel } from "./reports/ReportsPanel";
import { MedicinesSlot } from "./MedicinesSection";
import { HistorySection } from "./HistorySection";
import type { Lang, PatientApi, Records, ReportValueIn } from "./types";

const blankValue = (): ReportValueIn => ({ name: "", value_text: "", unit: "", ref_low: null, ref_high: null, unreadable: false });

export function RecordsView({ api, pid, lang, family = false, canAddReport = true, focusMedicines = false, focusUpload = false }: { api: PatientApi; pid: string; lang: Lang; family?: boolean; canAddReport?: boolean; canAddMedicine?: boolean; focusMedicines?: boolean; focusUpload?: boolean }) {
  const [r, err, reload] = useLoad<Records>(() => api.records(pid), [api, pid]);
  const { run, banner, here } = useAction(reload);
  const [date, setDate] = useState("");
  const [lab, setLab] = useState("");
  const [vals, setVals] = useState<ReportValueIn[]>([blankValue()]);
  if (!r) return <Loading err={err} lang={lang} />;
  const setV = (i: number, p: Partial<ReportValueIn>) => setVals(vals.map((v, j) => (j === i ? { ...v, ...p } : v)));
  const num = (s: string) => (s.trim() === "" ? null : Number(s));
  return (
    <div className="grid gap-4" data-testid="pa-records">
      {banner}
      <Section title={tp(lang, "reports")} icon="clipboard" testId="pa-reports">
        {r.reports === null ? (
          <NotShared what={tp(lang, "reports")} testId="pa-reports-not-shared" lang={lang} />
        ) : r.reports.length === 0 ? (
          <p className="m-0 text-muted" data-testid="pa-reports-empty">{pt(lang, family ? "noReportsFamily" : "noReportsOwn")}</p>
        ) : null}
        {r.reports !== null ? <ReportsPanel api={api} pid={pid} lang={lang} reports={r.reports} canEdit={canAddReport} onChanged={reload} focusUpload={focusUpload} /> : null}
        {r.reports !== null && canAddReport ? (
          <details className="rounded-[12px] border border-brand-200 p-3" data-testid="pa-add-report">
            <summary className="cursor-pointer font-semibold text-brand-600">{tp(lang, "addReport")}</summary>
            <p className="my-2 text-[14px] text-muted">{pt(lang, "typeExactly")}</p>
            <div className="grid gap-2 md:grid-cols-2">
              <label className="grid gap-1 text-[15px]">{pt(lang, "reportDate")}<input type="date" max={todayIndia()} className={input} value={date} onChange={(e) => setDate(e.target.value)} data-testid="rep-date" /></label>
              <label className="grid gap-1 text-[15px]">{pt(lang, "labName")}<input className={input} value={lab} onChange={(e) => setLab(e.target.value)} data-testid="rep-lab" /></label>
            </div>
            {vals.map((v, i) => (
              <div key={i} className="mt-2 grid grid-cols-2 gap-2 md:grid-cols-6" data-testid="rep-row">
                <input aria-label={pt(lang, "testName")} placeholder={pt(lang, "testName")} className={`${input} col-span-2`} value={v.name} onChange={(e) => setV(i, { name: e.target.value })} data-testid="rep-name" />
                <input aria-label={pt(lang, "value")} placeholder={pt(lang, "value")} className={input} value={v.value_text} disabled={v.unreadable} onChange={(e) => setV(i, { value_text: e.target.value })} data-testid="rep-value" />
                <input aria-label={pt(lang, "unit")} placeholder={pt(lang, "unit")} className={input} value={v.unit} onChange={(e) => setV(i, { unit: e.target.value })} data-testid="rep-unit" />
                <input aria-label={pt(lang, "rangeLow")} placeholder={pt(lang, "low")} inputMode="decimal" className={input} value={v.ref_low ?? ""} onChange={(e) => setV(i, { ref_low: num(e.target.value) })} data-testid="rep-low" />
                <input aria-label={pt(lang, "rangeHigh")} placeholder={pt(lang, "high")} inputMode="decimal" className={input} value={v.ref_high ?? ""} onChange={(e) => setV(i, { ref_high: num(e.target.value) })} data-testid="rep-high" />
                <label className="col-span-2 flex items-center gap-2 text-[15px] md:col-span-6"><input type="checkbox" checked={v.unreadable} onChange={(e) => setV(i, { unreadable: e.target.checked, value_text: "" })} data-testid="rep-unreadable" /> {pt(lang, "unreadableOn")}</label>
              </div>
            ))}
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" className={bQuiet} onClick={() => setVals([...vals, blankValue()])} data-testid="rep-add-row">{pt(lang, "addAnother")}</button>
              <button
                type="button"
                className={bPrimary}
                data-testid="rep-save"
                onClick={async () => {
                  if (await run(() => api.addReport(pid, { report_date: date, lab_name: lab, values: vals }), pt(lang, "reportSaved"), "typed")) {
                    setVals([blankValue()]);
                    setLab("");
                  }
                }}
              >
                {tp(lang, "save")}
              </button>
            </div>
            <div className="mt-2">{here("typed")}</div>
          </details>
        ) : null}
      </Section>
      {/* Medicines slot (M9 restore WP-M): the full medicine list, MedicinesSection.tsx; the database decides who may change it. */}
      <MedicinesSlot pid={pid} lang={lang} focus={focusMedicines} />
      <Section title={tp(lang, "prescriptions")} icon="note" testId="pa-rx">
        {r.prescriptions === null ? (
          <NotShared what={tp(lang, "prescriptions")} testId="pa-rx-not-shared" lang={lang} />
        ) : r.prescriptions.length === 0 ? (
          <p>{pt(lang, "noRx")}</p>
        ) : (
          <ul className="grid gap-1 text-[15px]">
            {r.prescriptions.map((x) => (
              <li key={x.id} data-testid="pa-rx-row">{pt(lang, x.items === 1 ? "rxSigned" : "rxSignedMany", { doctor: x.doctor_name, reg: x.registration, when: istText(x.signed_at), n: x.items })}</li>
            ))}
          </ul>
        )}
        {family ? null : <p className="m-0 text-[14px] text-muted">{pt(lang, "rxPdfWhere")}</p>}
      </Section>
      {/* P5.5 connected history: renders nothing unless GET /auth/options says connected_history (SAAS_FLAG_CONNECTED_HISTORY) */}
      <HistorySection api={api} pid={pid} lang={lang} family={family} version={r} />
    </div>
  );
}
