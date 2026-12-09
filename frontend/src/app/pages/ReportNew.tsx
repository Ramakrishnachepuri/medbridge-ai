import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { catalog, matchTest, testSearchNames } from "../../demo/parse";
import { DEMO_BASE } from "../../demo/data";
import { newId, nowIso, type LabResult, type Report } from "../data/model";
import { todayIso } from "../data/validate";
import type { Key } from "../i18n/strings";
import { emptyRow, ExtractError, extractFile, findDuplicate, manualDraft, plausibility, type Draft, type DraftRow } from "../lib/extract";
import { flagFor } from "../lib/labs";
import { href, navigate } from "../lib/router";
import { useApp } from "../state";
import { IconCamera, IconKeyboard, IconUpload } from "../ui/icons";
import { BackLink, btnPrimary, btnQuiet, btnSecondary, Confirm, FlagPill, inputCls, Notice, PageTitle, Spinner } from "../ui/kit";

const SAMPLES = ["sita-2026-11-22.pdf", "venkat-2026-11-18.png", "quality-issues-sample.pdf"];

export default function ReportNew({ method }: { method: "pdf" | "image" | "manual" | null }) {
  const { t, active, profiles } = useApp();
  const [draft, setDraft] = useState<Draft | null>(method === "manual" ? manualDraft() : null);
  useEffect(() => setDraft(method === "manual" ? manualDraft() : null), [method]);

  if (!active)
    return (
      <div>
        <PageTitle>{t("add_report")}</PageTitle>
        <p className="text-[17px]">{t("need_profile")}</p>
        <a className={`${btnPrimary} mt-4`} href={href("/family/new")}>{t("add_person")}</a>
      </div>
    );
  if (draft) return <Review draft={draft} onBack={() => (method === "manual" ? history.back() : setDraft(null))} />;
  if (!method)
    return (
      <div>
        <BackLink to="/reports" />
        <PageTitle sub={t("reports_for", { name: active.name })}>{t("how_add")}</PageTitle>
        <ul className="grid gap-3 sm:grid-cols-3">
          {([
            ["pdf", IconUpload, "add_pdf", "add_pdf_desc"],
            ["image", IconCamera, "add_photo", "add_photo_desc"],
            ["manual", IconKeyboard, "add_manual", "add_manual_desc"],
          ] as const).map(([m, Icon, title, desc]) => (
            <li key={m}>
              <a href={href(`/reports/new?method=${m}`)} data-testid={`method-${m}`} className="flex h-full min-h-[120px] flex-col gap-2 rounded-[14px] border border-line p-4 hover:border-accent hover:bg-accent-soft">
                <Icon className="h-8 w-8 text-accent" />
                <span className="text-[18px] font-semibold">{t(title)}</span>
                <span className="text-[16px] text-muted">{t(desc)}</span>
              </a>
            </li>
          ))}
        </ul>
        {profiles.length > 1 ? <p className="mt-4 text-[16px] text-muted">{t("viewing_for")}: <a className="font-semibold text-accent underline" href={href("/family")}>{active.name}</a></p> : null}
      </div>
    );
  return method === "manual" ? null : <Upload method={method} onDraft={setDraft} />;
}

function Upload({ method, onDraft }: { method: "pdf" | "image"; onDraft: (d: Draft) => void }) {
  const { t } = useApp();
  const [stage, setStage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const run = async (file: File) => {
    setError(null);
    setStage(t("stage_reading"));
    try {
      const d = await extractFile(file, (s, pct) => setStage(s === "ocr" ? t("stage_ocr", { pct: pct ?? 0 }) : t(`stage_${s}` as Key)));
      d.rows = plausibility(d.rows, catalog());
      onDraft(d);
    } catch (e) {
      setError(e instanceof ExtractError ? t(`err_${e.code}` as Key) : t("err_ocr_failed"));
    } finally {
      setStage(null);
    }
  };
  const sample = async (name: string) => {
    setError(null);
    setStage(t("stage_reading"));
    try {
      const r = await fetch(`${DEMO_BASE}/reports/${name}`);
      if (!r.ok) throw new Error();
      await run(new File([await r.blob()], name, { type: name.endsWith(".png") ? "image/png" : "application/pdf" }));
    } catch {
      setStage(null);
      setError(t("error_generic"));
    }
  };

  return (
    <div className="max-w-[640px]">
      <BackLink to="/reports/new" />
      <PageTitle sub={t("file_stays")}>{method === "pdf" ? t("add_pdf") : t("add_photo")}</PageTitle>
      <input
        ref={input}
        type="file"
        className="sr-only"
        data-testid="file-input"
        accept={method === "pdf" ? "application/pdf,.pdf" : "image/png,image/jpeg,image/webp"}
        {...(method === "image" ? { capture: undefined } : {})}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void run(f);
          e.target.value = "";
        }}
        aria-label={t("choose_file")}
      />
      <button type="button" className={btnPrimary} onClick={() => input.current?.click()} disabled={!!stage} data-testid="choose-file">
        <IconUpload className="h-6 w-6" /> {t("choose_file")}
      </button>
      {stage ? <Spinner label={stage} /> : null}
      {error ? (
        <div data-testid="extract-error">
          <Notice kind="error">{error}</Notice>
          <a className={btnSecondary} href={href("/reports/new?method=manual")}>{t("type_instead")}</a>
        </div>
      ) : null}
      <div className="mt-8 border-t border-line pt-4">
        <p className="mb-2 text-[16px] text-muted">{t("sample_files")}</p>
        <div className="flex flex-wrap gap-2">
          {SAMPLES.filter((s) => (method === "pdf" ? s.endsWith(".pdf") : s.endsWith(".png"))).map((s) => (
            <button key={s} type="button" className={btnQuiet} disabled={!!stage} onClick={() => sample(s)} data-testid={`sample-${s}`}>
              {s}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

const num = (s: string): number | null => {
  const x = s.trim().replace(",", ".");
  if (!/^[<>]?\s*-?\d+(\.\d+)?$/.test(x)) return null;
  return parseFloat(x.replace(/^[<>]\s*/, ""));
};
type RowEdit = DraftRow & { valueInput: string; lowInput: string; highInput: string };
const toEdit = (r: DraftRow): RowEdit => ({ ...r, valueInput: r.value === null ? "" : r.valueText || String(r.value), lowInput: r.refLow === null ? "" : String(r.refLow), highInput: r.refHigh === null ? "" : String(r.refHigh) });

function applyEdit(r: RowEdit): RowEdit {
  const v = num(r.valueInput);
  const cmp = /^\s*</.test(r.valueInput) ? "<" : /^\s*>/.test(r.valueInput) ? ">" : null;
  const lo = num(r.lowInput), hi = num(r.highInput);
  const rangeChanged = lo !== r.refLow || hi !== r.refHigh;
  const refText = lo === null && hi === null ? null : rangeChanged || !r.refText ? (lo !== null && hi !== null ? `${lo} - ${hi}` : hi !== null ? `<= ${hi}` : `>= ${lo}`) : r.refText;
  const next = { ...r, value: v, valueText: v === null ? r.valueText : r.valueInput.trim(), comparator: cmp as RowEdit["comparator"], refLow: lo, refHigh: hi, refText, unreadable: v === null && r.unreadable };
  return { ...next, flag: flagFor({ ...next, unreadable: v === null }) };
}

function Review({ draft, onBack }: { draft: Draft; onBack: () => void }) {
  const { t, active, profiles, db, bump, setActive, guard } = useApp();
  const [profileId, setProfileId] = useState(active!.id);
  const [date, setDate] = useState(draft.date);
  const [lab, setLab] = useState(draft.lab);
  const [patient, setPatient] = useState(draft.patientName);
  const [rows, setRows] = useState<RowEdit[]>(draft.rows.map(toEdit));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [dup, setDup] = useState<{ reportId: string; exact: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const person = profiles.find((p) => p.id === profileId)!;
  const catalogNames = testSearchNames();
  const nameMismatch = patient.trim() && person && !patient.toLowerCase().split(/\s+/).some((w) => w.length > 2 && person.name.toLowerCase().includes(w));

  const update = (id: string, patch: Partial<RowEdit>) => setRows((rs) => rs.map((r) => (r.id === id ? applyEdit({ ...r, ...patch }) : r)));

  const validate = (): boolean => {
    const e: Record<string, string> = {};
    if (!date) e.date = t("r_date_required");
    else if (date > todayIso()) e.date = t("r_date_future");
    if (!rows.length) e.rows = t("err_no_rows");
    for (const r of rows) {
      if (!r.name.trim()) e[`${r.id}-name`] = t("err_row_name");
      if (num(r.valueInput) === null) e[`${r.id}-value`] = t("err_row_value");
      const lo = num(r.lowInput), hi = num(r.highInput);
      if (lo !== null && hi !== null && lo >= hi) e[`${r.id}-range`] = t("err_row_range");
    }
    const bad = Object.keys(e).length > 0;
    // Errors are rendered and focus moves to the first wrong field within this event (no later frame
    // that could take focus from a field the person is already typing in; see ProfileForm).
    flushSync(() => {
      setErrors(e);
      setFormError(bad ? t("form_has_errors") : null);
    });
    if (bad) {
      (document.querySelector("[aria-invalid=true]") as HTMLElement | null)?.focus();
      return false;
    }
    return true;
  };

  const build = (): Report => {
    const id = newId();
    const results: LabResult[] = rows.map((r) => {
      const m = r.testId ? null : matchTest(r.name);
      const testId = r.testId ?? m?.id ?? null;
      const base = { id: newId(), profileId, reportId: id, testId, name: r.name.trim(), value: r.value, valueText: r.valueText, comparator: r.comparator, unit: r.unit.trim(), refLow: r.refLow, refHigh: r.refHigh, refText: r.refText, unreadable: false, flag: r.flag };
      return { ...base, flag: flagFor(base) };
    });
    return { id, profileId, date, lab: lab.trim(), patientName: patient.trim(), source: draft.source, fileName: draft.fileName, results, createdAt: nowIso() };
  };

  const save = async (force = false) => {
    if (!validate()) return;
    setBusy(true);
    try {
      const report = build();
      if (!force) {
        const d = findDuplicate(report.results, report.date, await db.listReports(profileId));
        if (d) {
          setDup(d);
          setBusy(false);
          return;
        }
      }
      await guard(async () => {
        await db.putReport(report);
        setActive(profileId);
        bump();
        navigate(`/reports/${report.id}?saved=1`, true);
      });
    } catch {
      setFormError(t("storage_unavailable"));
      setBusy(false);
    }
  };

  return (
    <div data-testid="review">
      <button type="button" onClick={onBack} className="mb-3 inline-flex min-h-11 items-center gap-1 text-[16px] font-medium text-accent hover:underline">
        <span aria-hidden="true">←</span> {t("back")}
      </button>
      <PageTitle sub={t("review_intro")}>{t("review_title")}</PageTitle>
      {draft.ocrConfidence !== null ? <Notice kind="warning" testId="ocr-note">{t("review_ocr_note", { conf: draft.ocrConfidence })}</Notice> : null}
      {formError ? <Notice kind="error">{formError}</Notice> : null}
      <div className="grid gap-x-4 sm:grid-cols-2">
        <label className="mb-4 block">
          <span className="mb-1 block text-[16px] font-semibold">{t("r_for_person")}</span>
          <select className={inputCls} value={profileId} onChange={(e) => setProfileId(e.target.value)} data-testid="r-person">
            {profiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        <label className="mb-4 block">
          <span className="mb-1 block text-[16px] font-semibold">{t("r_date")}</span>
          <input type="date" max={todayIso()} className={inputCls} value={date} onChange={(e) => setDate(e.target.value)} aria-invalid={!!errors.date} data-testid="r-date" />
          {draft.dateUncertain && draft.dateRaw ? <span className="mt-1 block text-[16px] text-[#5c4000]">{t("r_date_check", { raw: draft.dateRaw })}</span> : null}
          {errors.date ? <span role="alert" className="mt-1 block text-[16px] font-medium text-[#a3262a]">{errors.date}</span> : null}
        </label>
        <label className="mb-4 block">
          <span className="mb-1 block text-[16px] font-semibold">{t("r_lab")} <span className="font-normal text-muted">({t("optional")})</span></span>
          <input className={inputCls} value={lab} onChange={(e) => setLab(e.target.value)} maxLength={120} data-testid="r-lab" />
        </label>
        <label className="mb-4 block">
          <span className="mb-1 block text-[16px] font-semibold">{t("r_patient")} <span className="font-normal text-muted">({t("optional")})</span></span>
          <input className={inputCls} value={patient} onChange={(e) => setPatient(e.target.value)} maxLength={120} data-testid="r-patient" />
        </label>
      </div>
      {nameMismatch ? <Notice kind="warning" testId="name-mismatch">{t("r_patient_mismatch", { patient, name: person.name })}</Notice> : null}

      <datalist id="test-names">{catalogNames.map((n) => <option key={n} value={n} />)}</datalist>
      <ol className="mt-2 grid gap-3" data-testid="review-rows">
        {rows.map((r, i) => (
          <li key={r.id} className={`rounded-[14px] border p-4 ${r.unreadable && r.value === null ? "border-[#9a6b00] bg-[#fffbf0]" : "border-line"}`} data-testid="review-row">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[16px] text-muted">#{i + 1}</span>
              <FlagPill flag={r.flag} unreadable={r.value === null && r.unreadable} />
            </div>
            {r.unreadable && r.value === null ? (
              <p className="mt-2 text-[16px] text-[#5c4000]" data-testid="unreadable-note">
                {t("unreadable")} {r.valueText ? t("ocr_read_as", { text: r.valueText }) : null}
              </p>
            ) : null}
            {r.needsCheck ? <p className="mt-2 text-[16px] text-[#5c4000]" data-testid="check-note">{t(r.needsCheck as Key)}</p> : null}
            <div className="mt-2 grid gap-3 sm:grid-cols-[2fr_1fr_1fr]">
              <label className="block">
                <span className="mb-1 block text-[16px] font-semibold">{t("col_test")}</span>
                <input list="test-names" className={inputCls} value={r.name} aria-invalid={!!errors[`${r.id}-name`]} onChange={(e) => update(r.id, { name: e.target.value, testId: matchTest(e.target.value)?.id ?? null })} data-testid="row-name" />
                {errors[`${r.id}-name`] ? <span role="alert" className="text-[16px] text-[#a3262a]">{errors[`${r.id}-name`]}</span> : null}
              </label>
              <label className="block">
                <span className="mb-1 block text-[16px] font-semibold">{t("col_value")}</span>
                <input inputMode="decimal" className={inputCls} value={r.valueInput} aria-invalid={!!errors[`${r.id}-value`]} onChange={(e) => update(r.id, { valueInput: e.target.value })} data-testid="row-value" />
                {errors[`${r.id}-value`] ? <span role="alert" className="text-[16px] text-[#a3262a]">{errors[`${r.id}-value`]}</span> : null}
              </label>
              <label className="block">
                <span className="mb-1 block text-[16px] font-semibold">{t("col_unit")}</span>
                <input className={inputCls} value={r.unit} onChange={(e) => update(r.id, { unit: e.target.value })} data-testid="row-unit" />
              </label>
            </div>
            <fieldset className="mt-3">
              <legend className="mb-1 text-[16px] font-semibold">
                {t("col_range")} {r.lowInput === "" && r.highInput === "" ? <span className="font-normal text-[#5c4000]" data-testid="no-range">({t("range_not_on_report")})</span> : null}
              </legend>
              <div className="grid grid-cols-2 gap-3 sm:max-w-[420px]">
                <label className="block">
                  <span className="mb-1 block text-[16px] text-muted">{t("range_low")}</span>
                  <input inputMode="decimal" className={inputCls} value={r.lowInput} aria-invalid={!!errors[`${r.id}-range`]} onChange={(e) => update(r.id, { lowInput: e.target.value })} data-testid="row-low" />
                </label>
                <label className="block">
                  <span className="mb-1 block text-[16px] text-muted">{t("range_high")}</span>
                  <input inputMode="decimal" className={inputCls} value={r.highInput} onChange={(e) => update(r.id, { highInput: e.target.value })} data-testid="row-high" />
                </label>
              </div>
              {errors[`${r.id}-range`] ? <span role="alert" className="text-[16px] text-[#a3262a]">{errors[`${r.id}-range`]}</span> : null}
            </fieldset>
            <button type="button" className="mt-3 min-h-11 text-[16px] font-medium text-[#a3262a] underline" onClick={() => setRows((rs) => rs.filter((x) => x.id !== r.id))} data-testid="row-remove">
              {t("remove_row")}
            </button>
          </li>
        ))}
      </ol>
      {errors.rows ? <Notice kind="error">{errors.rows}</Notice> : null}
      <div className="mt-4 flex flex-wrap gap-3">
        <button type="button" className={btnQuiet} onClick={() => setRows((rs) => [...rs, toEdit(emptyRow())])} data-testid="add-row">
          + {t("add_row")}
        </button>
        <button type="button" className={btnPrimary} disabled={busy} onClick={() => save(false)} data-testid="save-report">
          {t("save_report")}
        </button>
      </div>
      <Confirm
        open={!!dup}
        danger={false}
        message={dup?.exact ? t("dup_exact") : t("dup_partial")}
        confirmLabel={t("dup_save_anyway")}
        onCancel={() => setDup(null)}
        onConfirm={() => {
          setDup(null);
          void save(true);
        }}
        extra={dup ? <a className={btnQuiet} href={href(`/reports/${dup.reportId}`)} data-testid="dup-open">{t("dup_open_saved")}</a> : null}
      />
    </div>
  );
}
