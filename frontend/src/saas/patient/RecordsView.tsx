// My health records (patient, and a family member's scoped view): reports with upload, on-device reading,
// review, corrections, trends and explanations (M9 reports, patient/reports/*), typed-in reports,
// medicines (a slot for the medicines package) and signed prescriptions. Moved out of
// PatientWorkspace.tsx in M9 so each restored feature lives in its own file.
import { useState } from "react";
import { bPrimary, bQuiet, bSecondary, input } from "../clinical/brand";
import { tp } from "./i18n";
import { istText } from "./logic";
import { useAction, useLoad } from "./hooks";
import { Loading, NotShared, Section } from "./parts";
import { todayIndia } from "./reports/logic";
import { ReportsPanel } from "./reports/ReportsPanel";
import type { Lang, PatientApi, Records, ReportValueIn } from "./types";

const blankValue = (): ReportValueIn => ({ name: "", value_text: "", unit: "", ref_low: null, ref_high: null, unreadable: false });

export function RecordsView({ api, pid, lang, family = false, canAddReport = true, canAddMedicine = true }: { api: PatientApi; pid: string; lang: Lang; family?: boolean; canAddReport?: boolean; canAddMedicine?: boolean }) {
  const [r, err, reload] = useLoad<Records>(() => api.records(pid), [api, pid]);
  const { run, banner } = useAction(reload);
  const [date, setDate] = useState("");
  const [lab, setLab] = useState("");
  const [vals, setVals] = useState<ReportValueIn[]>([blankValue()]);
  const [med, setMed] = useState({ name: "", schedule: "" });
  if (!r) return <Loading err={err} />;
  const setV = (i: number, p: Partial<ReportValueIn>) => setVals(vals.map((v, j) => (j === i ? { ...v, ...p } : v)));
  const num = (s: string) => (s.trim() === "" ? null : Number(s));
  return (
    <div className="grid gap-4" data-testid="pa-records">
      {banner}
      <Section title={tp(lang, "reports")} icon="clipboard" testId="pa-reports">
        {r.reports === null ? (
          <NotShared what={tp(lang, "reports")} testId="pa-reports-not-shared" />
        ) : r.reports.length === 0 ? (
          <p className="m-0 text-muted" data-testid="pa-reports-empty">{family ? "No reports yet." : "No reports yet. Add one from a PDF, a photo or the camera, or type the values."}</p>
        ) : null}
        {r.reports !== null ? <ReportsPanel api={api} pid={pid} lang={lang} reports={r.reports} canEdit={canAddReport} onChanged={reload} /> : null}
        {r.reports !== null && canAddReport ? (
          <details className="rounded-[12px] border border-brand-200 p-3" data-testid="pa-add-report">
            <summary className="cursor-pointer font-semibold text-brand-600">{tp(lang, "addReport")}</summary>
            <p className="my-2 text-[14px] text-muted">Type the values exactly as printed. If a value cannot be read, tick Unreadable: it is never guessed. To read a PDF or photo instead, use Add a report from a file or photo above.</p>
            <div className="grid gap-2 md:grid-cols-2">
              <label className="grid gap-1 text-[15px]">Date on the report<input type="date" max={todayIndia()} className={input} value={date} onChange={(e) => setDate(e.target.value)} data-testid="rep-date" /></label>
              <label className="grid gap-1 text-[15px]">Lab name (optional)<input className={input} value={lab} onChange={(e) => setLab(e.target.value)} data-testid="rep-lab" /></label>
            </div>
            {vals.map((v, i) => (
              <div key={i} className="mt-2 grid grid-cols-2 gap-2 md:grid-cols-6" data-testid="rep-row">
                <input aria-label="Test name" placeholder="Test name" className={`${input} col-span-2`} value={v.name} onChange={(e) => setV(i, { name: e.target.value })} data-testid="rep-name" />
                <input aria-label="Value" placeholder="Value" className={input} value={v.value_text} disabled={v.unreadable} onChange={(e) => setV(i, { value_text: e.target.value })} data-testid="rep-value" />
                <input aria-label="Unit" placeholder="Unit" className={input} value={v.unit} onChange={(e) => setV(i, { unit: e.target.value })} data-testid="rep-unit" />
                <input aria-label="Range low" placeholder="Low" inputMode="decimal" className={input} value={v.ref_low ?? ""} onChange={(e) => setV(i, { ref_low: num(e.target.value) })} data-testid="rep-low" />
                <input aria-label="Range high" placeholder="High" inputMode="decimal" className={input} value={v.ref_high ?? ""} onChange={(e) => setV(i, { ref_high: num(e.target.value) })} data-testid="rep-high" />
                <label className="col-span-2 flex items-center gap-2 text-[15px] md:col-span-6"><input type="checkbox" checked={v.unreadable} onChange={(e) => setV(i, { unreadable: e.target.checked, value_text: "" })} data-testid="rep-unreadable" /> Unreadable on the report</label>
              </div>
            ))}
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" className={bQuiet} onClick={() => setVals([...vals, blankValue()])} data-testid="rep-add-row">Add another value</button>
              <button
                type="button"
                className={bPrimary}
                data-testid="rep-save"
                onClick={async () => {
                  if (await run(() => api.addReport(pid, { report_date: date, lab_name: lab, values: vals }), "Report saved. Every value is as you confirmed it.")) {
                    setVals([blankValue()]);
                    setLab("");
                  }
                }}
              >
                {tp(lang, "save")}
              </button>
            </div>
          </details>
        ) : null}
      </Section>
      {/* Medicines slot: the medicines package (WP-M) moves this block to its own Medicines sub-tab in
          RecordsHub (WorkspaceView.tsx) and removes it here in one edit. Reports code above does not depend on it. */}
      <Section title={tp(lang, "medicines")} icon="pill" testId="pa-medicines">
        {r.medicines === null ? (
          <NotShared what={tp(lang, "medicines")} testId="pa-medicines-not-shared" />
        ) : r.medicines.length === 0 ? (
          <p>No medicines yet.</p>
        ) : (
          <ul className="grid gap-1 text-[15px]">
            {r.medicines.map((m) => (
              <li key={m.id} data-testid="pa-medicine"><span className="font-semibold">{m.name_as_written}</span>: {m.schedule_text} <span className="text-muted">(as written)</span></li>
            ))}
          </ul>
        )}
        {r.medicines !== null && canAddMedicine ? (
          <div className="grid gap-2 md:grid-cols-[1fr_1fr_auto]">
            <input aria-label="Medicine name" placeholder="Medicine name as on the strip" className={input} value={med.name} onChange={(e) => setMed({ ...med, name: e.target.value })} data-testid="med-name" />
            <input aria-label="When to take it" placeholder="When to take it, as written" className={input} value={med.schedule} onChange={(e) => setMed({ ...med, schedule: e.target.value })} data-testid="med-schedule" />
            <button type="button" className={bSecondary} data-testid="med-save" onClick={async () => (await run(() => api.addMedicine(pid, med.name, med.schedule), "Medicine added.")) && setMed({ name: "", schedule: "" })}>
              {tp(lang, "addMedicine")}
            </button>
          </div>
        ) : null}
      </Section>
      <Section title={tp(lang, "prescriptions")} icon="note" testId="pa-rx">
        {r.prescriptions === null ? (
          <NotShared what={tp(lang, "prescriptions")} testId="pa-rx-not-shared" />
        ) : r.prescriptions.length === 0 ? (
          <p>No signed prescriptions yet. Only prescriptions a doctor has signed appear here, never drafts.</p>
        ) : (
          <ul className="grid gap-1 text-[15px]">
            {r.prescriptions.map((x) => (
              <li key={x.id} data-testid="pa-rx-row">Signed by {x.doctor_name} (registration {x.registration}), {istText(x.signed_at)} India time, {x.items} medicine{x.items === 1 ? "" : "s"}</li>
            ))}
          </ul>
        )}
        {family ? null : <p className="m-0 text-[14px] text-muted">The full prescription and its PDF are under My Care Journey, above.</p>}
      </Section>
    </div>
  );
}
