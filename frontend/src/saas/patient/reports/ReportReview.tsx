// M9 reports: check every value the device reader found before saving (v1 ReportNew Review). Values the
// reader was unsure about arrive empty and marked for the person to type; numbers that look unusual for
// the test get a "please check" note, never a silent correction. Only the confirmed values are sent.
import { useState } from "react";
import { REVEAL_MARGIN, useReveal, useRevealOnMount } from "../../ui/reveal";
import { testSearchNames } from "../../../demo/parse";
import { tr } from "../../../app/i18n/strings";
import { findDuplicate, type Draft } from "../../../app/lib/extract";
import { bDanger, bPrimary, bQuiet, input } from "../../clinical/brand";
import type { Lang, PatientApi, Report } from "../types";
import { applyEdit, newEditRow, savedForDuplicate, todayIndia, toEdit, toReportIn, validate, type EditRow, type RowErrors } from "./logic";
import { rt } from "./text";
import { criticalLevel, POOR_PHOTO_BELOW, READ_CHECKS } from "../../../app/lib/ocrChecks";

const FLAG_KEY = { high: "flag_high", low: "flag_low", normal: "flag_normal", unknown: "flag_unknown" } as const;

export function ReportReview({ api, pid, lang, draft, saved, onSaved, onCancel, approvals = {} }: { api: PatientApi; pid: string; lang: Lang; draft: Draft; saved: Report[]; onSaved: (msg: string) => void; onCancel: () => void; approvals?: Record<string, boolean> }) {
  const [date, setDate] = useState(draft.date);
  const [lab, setLab] = useState(draft.lab);
  const [rows, setRows] = useState<EditRow[]>(() => (draft.rows.length ? draft.rows.map(toEdit) : [newEditRow()]));
  const [errors, setErrors] = useState<RowErrors>({});
  // M10 Phase 1 (FUNC-10): the review opens at its heading; an error after Save is brought into view
  const [formErrS, setFormErrS] = useState<{ text: string; n: number } | null>(null);
  const formErr = formErrS?.text ?? null;
  const setFormErr = (x: string | null) => setFormErrS((o) => (x ? { text: x, n: (o?.n ?? 0) + 1 } : null));
  const top = useRevealOnMount<HTMLHeadingElement>({ block: "start" });
  const errRef = useReveal<HTMLParagraphElement>(formErrS ? formErrS.n : null);
  const [dup, setDup] = useState<{ exact: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const names = testSearchNames();
  // WS6 part 2: a critical value is never hidden: the line is worked out from the rows as read (report_rules.json
  // critical), so editing a row does not silence it before it is saved. WS6 fix 5: the thresholds still awaiting
  // clinician review (report_rules.json "draft": low potassium, unspecified glucose, low random and after-meal glucose)
  // count only for an account that may see area REPORTS (CA-1: synthetic accounts, or REPORTS signed off)
  const crit = criticalLevel(draft.rows, { drafts: approvals.REPORTS === true });
  const t = (k: Parameters<typeof tr>[0], v?: Record<string, string | number>) => tr(k, lang, v);
  const upd = (id: string, patch: Partial<EditRow>) => setRows((rs) => rs.map((r) => (r.id === id ? applyEdit(r, patch) : r)));

  const save = async (force: boolean) => {
    const e = validate(date, rows, todayIndia());
    setErrors(e);
    if (Object.keys(e).length) {
      setFormErr(t("form_has_errors"));
      return;
    }
    setFormErr(null);
    const body = toReportIn(draft, date, lab, rows);
    if (!force) {
      const d = findDuplicate(body.values.map((v) => ({ testId: v.test_id || null, name: v.name, value: v.unreadable ? null : Number(v.value_text.replace(/^[<>]\s*/, "")) })), date, savedForDuplicate(saved).map((s) => ({ id: s.id, date: s.date, results: s.results })));
      if (d) {
        setDup({ exact: d.exact });
        return;
      }
    }
    setBusy(true);
    try {
      await api.addReport(pid, body);
      onSaved(rt(lang, "savedOk"));
    } catch (x) {
      setFormErr(x instanceof Error ? x.message : t("error_generic"));
    } finally {
      setBusy(false);
    }
  };

  const err = (k: string) => (errors[k] ? <span role="alert" className="text-[15px] text-danger">{t(errors[k])}</span> : null);
  return (
    <div className="grid gap-3 rounded-[12px] border-2 border-brand-600 p-3" data-testid="rep-review">
      <h3 ref={top} tabIndex={-1} className={`m-0 text-[18px] font-semibold text-brand-600 outline-none ${REVEAL_MARGIN}`} data-testid="rep-review-title">{t("review_title")}</h3>
      <p className="m-0 text-[15px]">{t("review_intro")}</p>
      {draft.fileName ? <p className="m-0 text-[14px] text-muted" data-testid="rep-review-file">{draft.fileName}</p> : null}
      {crit ? (
        <div role="alert" className={`m-0 rounded-[10px] border-2 p-2 text-[15px] ${crit === "check_today" ? "border-[#8a5a00] bg-[#fff4df] text-[#6b4600]" : "border-danger bg-danger-soft text-danger"}`} data-testid="rv-critical" data-level={crit}>
          {rt(lang, crit === "emergency" ? "critEmergency" : crit === "doctor_today" ? "critToday" : "critCheck")}
        </div>
      ) : null}
      {draft.ocrConfidence !== null ? <p className="m-0 rounded-[10px] bg-[#fff4df] p-2 text-[15px] text-[#6b4600]" data-testid="rep-ocr-note">{t("review_ocr_note", { conf: draft.ocrConfidence })}</p> : null}
      {draft.pagesNotRead ? (
        <p className="m-0 rounded-[10px] bg-[#fff4df] p-2 text-[15px] text-[#6b4600]" role="status" data-testid="rep-pages-not-read">
          {rt(lang, "pagesNotRead").split("{total}").join(String(draft.pagesNotRead.total)).split("{read}").join(String(draft.pagesNotRead.read)).split("{next}").join(String(draft.pagesNotRead.read + 1))}
        </p>
      ) : null}
      {draft.ocrConfidence !== null && draft.ocrConfidence < POOR_PHOTO_BELOW ? (
        <p className="m-0 grid gap-1 rounded-[10px] bg-[#fff4df] p-2 text-[15px] text-[#6b4600]" data-testid="rv-poor-photo">
          <span>{rt(lang, "poorPhoto")}</span>
          <span data-testid="rv-retake">{rt(lang, "retakeTip")}</span>
        </p>
      ) : null}
      {formErr ? <p ref={errRef} tabIndex={-1} className={`m-0 rounded-[10px] bg-danger-soft p-2 text-[15px] text-danger outline-none ${REVEAL_MARGIN}`} role="alert" data-testid="rep-review-error">{formErr}</p> : null}
      <div className="grid gap-2 md:grid-cols-2">
        {/* Pilot UAT-13: content-start, so the date's check line or error never stretches the Lab box beside it */}
        <label className="grid content-start gap-1 text-[15px] font-semibold">
          {t("r_date")}
          <input type="date" max={todayIndia()} className={input} value={date} onChange={(e) => setDate(e.target.value)} aria-invalid={!!errors.date} data-testid="rv-date" />
          {draft.dateUncertain && draft.dateRaw ? <span className="font-normal text-[#6b4600]">{t("r_date_check", { raw: draft.dateRaw })}</span> : null}
          {err("date")}
        </label>
        <label className="grid content-start gap-1 text-[15px] font-semibold">
          {t("r_lab")} ({t("optional")})
          <input className={input} value={lab} maxLength={120} onChange={(e) => setLab(e.target.value)} data-testid="rv-lab" />
        </label>
      </div>
      <datalist id="rv-test-names">{names.map((n) => <option key={n} value={n} />)}</datalist>
      <ol className="m-0 grid list-none gap-2 p-0" data-testid="rv-rows">
        {rows.map((r, i) => {
          const empty = r.value === null && !r.markUnreadable;
          return (
            <li key={r.id} className={`grid gap-2 rounded-[12px] border p-3 ${empty && r.unreadable ? "border-[#8a5a00] bg-[#fffbf0]" : "border-brand-200"}`} data-testid="rv-row">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[14px]">
                <span className="text-muted">#{i + 1}</span>
                <span className="font-semibold" data-testid="rv-flag">{r.markUnreadable ? t("flag_unreadable") : t(FLAG_KEY[r.flag])}</span>
              </div>
              {r.unreadable && r.value === null && !r.markUnreadable ? <p className="m-0 text-[15px] text-[#6b4600]" data-testid="rv-unreadable-note">{t("unreadable")}</p> : null}
              {r.needsCheck && READ_CHECKS.includes(r.needsCheck) ? (
                <p className="m-0 grid gap-0.5 text-[15px] text-[#6b4600]" data-testid="rv-check-note" data-check={r.needsCheck}>
                  <span>{rt(lang, r.needsCheck === "check_lookalike" ? "checkName" : "checkRead")}</span>
                  <span className="break-words font-mono text-[14px]" data-testid="rv-check-line">{r.line}</span>
                </p>
              ) : r.needsCheck ? (
                <p className="m-0 text-[15px] text-[#6b4600]" data-testid="rv-check-note" data-check={r.needsCheck}>{r.needsCheck === "check_duplicate" ? rt(lang, "checkDuplicate") : r.needsCheck === "check_flag" ? rt(lang, "checkFlag") : t(r.needsCheck === "check_range" ? "check_range" : "check_implausible")}</p>
              ) : null}
              <div className="grid grid-cols-2 gap-2 md:grid-cols-[2fr_1fr_1fr_1fr_1fr]">
                <label className="col-span-2 grid gap-1 text-[14px] md:col-span-1">
                  {t("col_test")}
                  <input list="rv-test-names" className={input} value={r.name} aria-invalid={!!errors[`${r.id}-name`]} onChange={(e) => upd(r.id, { name: e.target.value })} data-testid="rv-name" />
                  {err(`${r.id}-name`)}
                </label>
                <label className="grid gap-1 text-[14px]">
                  {t("col_value")}
                  <input inputMode="decimal" className={input} value={r.valueInput} disabled={r.markUnreadable} aria-invalid={!!errors[`${r.id}-value`]} onChange={(e) => upd(r.id, { valueInput: e.target.value })} data-testid="rv-value" />
                  {err(`${r.id}-value`)}
                </label>
                <label className="grid gap-1 text-[14px]">
                  {t("col_unit")}
                  <input className={input} value={r.unit} onChange={(e) => upd(r.id, { unit: e.target.value })} data-testid="rv-unit" />
                </label>
                <label className="grid gap-1 text-[14px]">
                  {t("range_low")}
                  <input inputMode="decimal" className={input} value={r.lowInput} aria-invalid={!!errors[`${r.id}-range`]} onChange={(e) => upd(r.id, { lowInput: e.target.value })} data-testid="rv-low" />
                </label>
                <label className="grid gap-1 text-[14px]">
                  {t("range_high")}
                  <input inputMode="decimal" className={input} value={r.highInput} onChange={(e) => upd(r.id, { highInput: e.target.value })} data-testid="rv-high" />
                </label>
              </div>
              {err(`${r.id}-range`)}
              {r.lowInput === "" && r.highInput === "" ? <span className="text-[14px] text-[#6b4600]" data-testid="rv-no-range">{t("range_not_on_report")}</span> : null}
              <div className="flex flex-wrap items-center gap-3">
                <label className="flex min-h-11 items-center gap-2 text-[15px]">
                  <input type="checkbox" checked={r.markUnreadable} onChange={(e) => upd(r.id, { markUnreadable: e.target.checked, valueInput: e.target.checked ? "" : r.valueInput })} data-testid="rv-unreadable" />
                  {rt(lang, "unreadableBox")}
                </label>
                <button type="button" className="min-h-11 text-[15px] font-medium text-danger underline" onClick={() => setRows((rs) => rs.filter((x) => x.id !== r.id))} data-testid="rv-remove">{t("remove_row")}</button>
              </div>
            </li>
          );
        })}
      </ol>
      {err("rows")}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={bQuiet} onClick={() => setRows((rs) => [...rs, newEditRow()])} data-testid="rv-add-row">+ {t("add_row")}</button>
        <button type="button" className={bPrimary} disabled={busy} onClick={() => void save(false)} data-testid="rv-save">{t("save_report")}</button>
        <button type="button" className={bQuiet} disabled={busy} onClick={onCancel} data-testid="rv-cancel">{rt(lang, "cancelReview")}</button>
      </div>
      {dup ? (
        <div className="grid gap-2 rounded-[12px] border border-[#8a5a00] bg-[#fff4df] p-3" role="alertdialog" aria-label={t("dup_save_anyway")} data-testid="rv-dup">
          <p className="m-0 text-[15px]">{t(dup.exact ? "dup_exact" : "dup_partial")}</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={bDanger} onClick={() => (setDup(null), void save(true))} data-testid="rv-dup-save">{t("dup_save_anyway")}</button>
            <button type="button" className={bQuiet} onClick={() => setDup(null)} data-testid="rv-dup-cancel">{rt(lang, "cancel")}</button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
