// M9 restore WP-M (feature rows 19-22): the v1.1.1 medicine list inside the SaaS patient and family
// workspaces. Add, edit and delete with every v1 field (name, strength, the doctor's instructions as
// written, times of day, start and end dates, notes); "What is this medicine?" (RxNorm, openFDA,
// MedlinePlus; only the name is looked up, dose sentences hidden, saved copy when the sites are down);
// "Add from a prescription photo" read on this device (app/lib/rxOcr.ts + rxImage.ts, never uploaded;
// unclear lines flagged and unticked, the person confirms every line); a calendar file per medicine and
// in-app MedBridge reminders. MedBridge never suggests, changes or checks a dose. The database functions
// (0019) decide who may see or change what; this screen only offers what they allow.
import { DsIcon } from "../ds";
import { useContext, useEffect, useRef, useState } from "react";
import { bDanger, bPrimary, bQuiet, bSecondary, input } from "../clinical/brand";
import { fmtDay } from "../shell/format";
import { hasStrengthUnit, parsePrescriptionLines, type RxCandidate } from "../../app/lib/meds";
import { noMedicineReason, readPrescriptionPhoto, RxError, type RxErrorCode } from "../../app/lib/rxOcr";
import { ui, uif } from "../../components/ui-strings";
import type { MedicineView } from "../../lib/types";
import type { Key } from "../../app/i18n/strings";
import { SpeakButton } from "../voice/voice";
import { deviceTz, icsName, infoQuery, medErrors, medIcs, rxToMedicines } from "./medLogic";
import { Box, ConfirmDialog, download, errText, Msg, RestoreCtx, useLoad } from "./restoreParts";
import { rt, v1 } from "./restoreText";
import type { MedicineIn, MedicineList, MedicineRow, RestoreApi } from "./restoreTypes";
import type { Lang } from "./types";
import { ApiError } from "../types";
import { reveal, REVEAL_MARGIN, useRevealOnMount } from "../ui/reveal";

const blank = (): MedicineIn => ({ name: "", strength: "", instructions: "", times: [], start_on: "", end_on: "", notes: "", origin: "typed" });
const RX_ERR: Record<RxErrorCode, Key> = {
  empty: "rx_err_empty", too_big: "rx_err_too_big", unsupported: "rx_err_unsupported", heic: "rx_err_heic", damaged: "rx_err_damaged",
  ocr_load: "rx_err_ocr_load", ocr_failed: "rx_err_ocr_failed", no_text: "rx_err_no_text", blurry: "rx_err_blurry", handwriting: "rx_err_handwriting", no_medicines: "rx_none",
};
type RxRow = RxCandidate & { key: string; on: boolean };
let rxKey = 0;
const rxRow = (c: RxCandidate): RxRow => ({ ...c, key: `rx${++rxKey}`, on: c.flags.length === 0 });

function MedicineInfoPanel({ api, name, lang }: { api: RestoreApi; name: string; lang: Lang }) {
  const q = infoQuery(name);
  const [view, err] = useLoad<MedicineView | null>(() => (q.query ? api.medicineInfo(q.query) : Promise.resolve(null)), [api, q.query]);
  const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
  const said = view?.found ? (["uses", "side_effects", "warnings"] as const).flatMap((k) => (view.sections[k] ?? []).map((s) => s.text)).join(" ") : "";
  return (
    <div className="grid gap-2 rounded-[12px] bg-brand-50 p-3 text-[15px] leading-[1.55]" data-testid="med-info">
      {q.brand ? <p className="m-0 font-semibold" data-testid="med-brand-note">{v1(lang, "med_brand_note", { brand: cap(q.brand), generic: q.generic })}</p> : null}
      {q.usName ? <p className="m-0">{v1(lang, "med_us_note", { generic: q.generic, us: q.usName })}</p> : null}
      <p className="m-0 text-[13px] text-muted">{rt(lang, "info_name_only")}</p>
      {!q.query ? <p className="m-0" data-testid="med-not-found">{ui("med_not_found", lang)} {v1(lang, "med_us_sources")}</p> : null}
      {q.query && !view && !err ? <p className="m-0">{ui("med_loading", lang)}</p> : null}
      {err ? <p className="m-0 text-danger" role="alert" data-testid="med-error">{rt(lang, "info_unavailable")}</p> : null}
      {view && !view.found ? <p className="m-0" data-testid="med-not-found">{view.origin === "missing" ? v1(lang, "med_down_missing") : ui("med_not_found", lang)} {v1(lang, "med_us_sources")}</p> : null}
      {view?.found ? (
        <>
          <p className="m-0 text-[13px] text-muted" data-testid="med-origin" data-origin={view.origin}>{view.origin === "live" ? rt(lang, "info_live") : `${rt(lang, "info_saved_copy")} ${view.fetched_at ? fmtDay(view.fetched_at.slice(0, 10)) : ""}`}</p>
          {(["uses", "side_effects", "warnings"] as const).map((k) =>
            view.sections[k]?.length ? (
              <section key={k}>
                <h4 className="m-0 font-semibold">{ui(k, lang)}</h4>
                {lang !== "en" ? <p className="m-0 text-[13px] text-muted">{ui("fda_english", lang)}</p> : null}
                <ul className="m-0 list-disc pl-6" lang="en">{view.sections[k]!.map((s) => <li key={s.text}>{s.text}</li>)}</ul>
              </section>
            ) : null,
          )}
          {view.label_missing ? <p className="m-0">{ui("med_label_missing", lang)}</p> : null}
          {view.hidden_dose_sentences ? <p className="m-0 text-[13px] text-muted">{uif("med_hidden_dose", lang, { n: view.hidden_dose_sentences })}</p> : null}
          <p className="m-0">{ui("no_dosing", lang)}</p>
          <p className="m-0">
            {ui("sources", lang)}:{" "}
            {view.sources.map((s, i) => (
              <span key={s.url}>{i ? ", " : ""}<a className="text-brand-600 underline" href={s.url} target="_blank" rel="noreferrer">{s.name}</a></span>
            ))}
          </p>
          {said ? <SpeakButton text={said} lang={lang} testId="med-speak" /> : null}
        </>
      ) : null}
    </div>
  );
}

function MedicineForm({ init, lang, onSave, onCancel }: { init: MedicineIn; lang: Lang; onSave: (m: MedicineIn) => Promise<boolean>; onCancel: () => void }) {
  const [f, setF] = useState<MedicineIn>(init);
  const [errs, setErrs] = useState<ReturnType<typeof medErrors>>({});
  const ref = useRevealOnMount<HTMLFormElement>({ focus: false });
  const lab = (k: Key, opt = true) => (
    <span className="text-[15px] font-semibold">{v1(lang, k)} {opt ? <span className="font-normal text-muted">({v1(lang, "optional")})</span> : null}</span>
  );
  return (
    <form
      ref={ref}
      className={`grid gap-3 rounded-[12px] border-2 border-brand-600 p-3 ${REVEAL_MARGIN}`}
      noValidate
      data-testid="med-form"
      onSubmit={async (e) => {
        e.preventDefault();
        const x = medErrors(f);
        setErrs(x);
        // M10 Phase 1 (FUNC-11): a missing value is shown at its field, and the first one is brought into view
        if (Object.keys(x).length) {
          const bad = (e.currentTarget as HTMLFormElement).querySelector<HTMLElement>(x.name ? "[data-testid=med-name]" : "[data-testid=med-start]");
          setTimeout(() => reveal(bad), 0);
        }
        if (!Object.keys(x).length) await onSave({ ...f, times: [...new Set(f.times.filter(Boolean))].sort() });
      }}
    >
      <label className="grid gap-1">{lab("med_name", false)}<input className={input} value={f.name} maxLength={120} aria-invalid={!!errs.name} onChange={(e) => setF({ ...f, name: e.target.value })} data-testid="med-name" />
        {errs.name ? <span role="alert" className="text-[15px] text-danger">{v1(lang, errs.name)}</span> : null}</label>
      <label className="grid gap-1">{lab("med_strength")}<input className={input} value={f.strength} maxLength={40} placeholder={v1(lang, "med_strength_ph")} onChange={(e) => setF({ ...f, strength: e.target.value })} data-testid="med-strength" /></label>
      <label className="grid gap-1">{lab("med_instructions")}<input className={input} value={f.instructions} maxLength={200} placeholder={v1(lang, "med_instructions_ph")} onChange={(e) => setF({ ...f, instructions: e.target.value })} data-testid="med-instructions" /></label>
      <fieldset className="grid gap-2">
        <legend className="mb-1">{lab("med_times")}</legend>
        {f.times.map((tm, i) => (
          <span key={i} className="flex items-center gap-2">
            <input type="time" className={`${input} max-w-[180px]`} value={tm} aria-label={`${v1(lang, "med_times")} ${i + 1}`} onChange={(e) => setF({ ...f, times: f.times.map((x, j) => (j === i ? e.target.value : x)) })} data-testid="med-time" />
            <button type="button" className="min-h-11 px-2 text-[15px] text-danger underline" onClick={() => setF({ ...f, times: f.times.filter((_, j) => j !== i) })}>{v1(lang, "med_remove_time")}</button>
          </span>
        ))}
        {f.times.length < 8 ? <button type="button" className={`${bQuiet} justify-self-start`} onClick={() => setF({ ...f, times: [...f.times, "08:00"] })} data-testid="med-add-time">+ {v1(lang, "med_add_time")}</button> : null}
      </fieldset>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1">{lab("med_start")}<input type="date" className={input} value={f.start_on} onChange={(e) => setF({ ...f, start_on: e.target.value })} data-testid="med-start" /></label>
        <label className="grid gap-1">{lab("med_end")}<input type="date" className={input} value={f.end_on} aria-invalid={!!errs.dates} onChange={(e) => setF({ ...f, end_on: e.target.value })} data-testid="med-end" /></label>
      </div>
      {errs.dates ? <p role="alert" className="m-0 text-[15px] text-danger">{v1(lang, errs.dates)}</p> : null}
      <label className="grid gap-1">{lab("f_notes")}<input className={input} value={f.notes} maxLength={300} onChange={(e) => setF({ ...f, notes: e.target.value })} data-testid="med-notes" /></label>
      <span className="flex flex-wrap gap-2">
        <button type="submit" className={bPrimary} data-testid="med-save">{v1(lang, "save")}</button>
        <button type="button" className={bQuiet} onClick={onCancel} data-testid="med-cancel">{v1(lang, "cancel")}</button>
      </span>
    </form>
  );
}

function RxScan({ lang, onAdd }: { lang: Lang; onAdd: (ms: MedicineIn[]) => Promise<boolean> }) {
  const file = useRef<HTMLInputElement>(null);
  const [stage, setStage] = useState<string | null>(null);
  const [error, setError] = useState<RxErrorCode | null>(null);
  const [rows, setRows] = useState<RxRow[] | null>(null);
  const [meta, setMeta] = useState<{ confidence: number; rotation: number; ms: number } | null>(null);
  const [formErr, setFormErr] = useState<string | null>(null);
  const [askStrength, setAskStrength] = useState(false);
  const read = async (f: File) => {
    setError(null);
    setRows(null);
    setStage(v1(lang, "rx_stage_open"));
    try {
      const r = await readPrescriptionPhoto(f, (s, pct) => setStage(s === "ocr" ? v1(lang, "stage_ocr", { pct: pct ?? 0 }) : s === "rotating" ? v1(lang, "rx_stage_rotating", { pct: pct ?? 0 }) : s === "loading_ocr" ? v1(lang, "stage_loading_ocr") : v1(lang, "rx_stage_open")));
      setMeta({ confidence: r.confidence, rotation: r.rotation, ms: r.ms });
      const found = parsePrescriptionLines(r.lines).map(rxRow);
      if (!found.length) throw new RxError(noMedicineReason(r));
      setRows(found);
    } catch (e) {
      setError(e instanceof RxError ? e.code : "ocr_failed");
    } finally {
      setStage(null);
    }
  };
  const edit = (key: string, p: Partial<RxRow>) => (setFormErr(null), setRows((x) => x!.map((y) => (y.key === key ? { ...y, ...p } : y))));
  const add = async (withoutStrength = false) => {
    const chosen = (rows ?? []).filter((c) => c.on);
    if (!chosen.length) return setFormErr(v1(lang, "rx_err_none_ticked"));
    if (chosen.some((c) => !c.name.trim())) return setFormErr(v1(lang, "rx_err_row_name"));
    if (!withoutStrength && chosen.some((c) => !hasStrengthUnit(c.strength))) return setAskStrength(true);
    if (await onAdd(rxToMedicines(chosen))) setRows(null);
  };
  return (
    <div className="grid gap-2" data-testid="rx-box">
      <span className="flex flex-wrap gap-2">
        <button type="button" className={bQuiet} onClick={() => file.current?.click()} disabled={!!stage} data-testid="rx-photo">{v1(lang, "add_med_rx")}</button>
        <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" capture="environment" className="sr-only" aria-label={v1(lang, "add_med_rx")} data-testid="rx-file" onChange={(e) => { const f = e.target.files?.[0]; if (f) void read(f); e.target.value = ""; }} />
      </span>
      <p className="m-0 text-[14px] text-muted">{v1(lang, "rx_intro")}</p>
      {stage ? <p className="m-0" role="status" data-testid="rx-stage">{stage}</p> : null}
      {error ? <p className="m-0 rounded-[10px] bg-danger-soft p-2 text-danger" role="alert" data-testid="rx-error" data-code={error}>{v1(lang, RX_ERR[error])}</p> : null}
      {rows ? (
        <div className="grid gap-3 rounded-[12px] border-2 border-brand-600 p-3" data-testid="rx-review">
          <p className="m-0">{v1(lang, "rx_found")}</p>
          {rows.some((c) => c.flags.length) ? <p className="m-0 rounded-[10px] bg-[#fff4df] p-2 text-[#6b4600]" data-testid="rx-check-note">{v1(lang, "rx_check_note")}</p> : null}
          {meta && meta.confidence < 60 ? <p className="m-0 text-[#6b4600]" data-testid="rx-handwriting-note">{v1(lang, "rx_handwriting_note")}</p> : null}
          {meta?.rotation ? <p className="m-0 text-muted" data-testid="rx-rotated">{v1(lang, "rx_rotated", { deg: meta.rotation })}</p> : null}
          <ul className="m-0 grid list-none gap-2 p-0">
            {rows.map((c) => (
              <li key={c.key} className={`grid gap-2 rounded-[12px] p-3 ${c.flags.length ? "border-2 border-[#8a5a00] bg-[#fff8ec]" : "border border-brand-200"}`} data-testid="rx-candidate" data-uncertain={c.flags.length ? "true" : "false"}>
                {c.flags.length ? (
                  <div data-testid="rx-flag">
                    <p className="m-0 font-semibold text-[#6b4600]">{v1(lang, "rx_please_check")}</p>
                    <ul className="m-0 list-disc pl-5 text-[15px]">
                      {c.flags.map((f) => <li key={f}>{f === "similar" ? v1(lang, "rx_flag_similar", { read: c.name, name: c.suggestion ?? "" }) : f === "low_confidence" ? v1(lang, "rx_flag_low_confidence", { pct: c.confidence ?? 0 }) : f === "strength_unreadable" ? v1(lang, "rx_flag_strength_unreadable") : v1(lang, "rx_flag_not_listed")}</li>)}
                    </ul>
                    {c.suggestion && c.suggestion !== c.name ? <button type="button" className={`${bQuiet} mt-1`} onClick={() => edit(c.key, { name: c.suggestion!, suggestion: null, flags: c.flags.filter((f) => f !== "similar" && f !== "not_listed") })} data-testid="rx-suggest">{v1(lang, "rx_use_suggestion", { name: c.suggestion })}</button> : null}
                  </div>
                ) : null}
                <label className="flex min-h-11 items-center gap-3"><input type="checkbox" className="h-6 w-6 accent-brand-600" checked={c.on} onChange={(e) => edit(c.key, { on: e.target.checked })} data-testid="rx-on" />{v1(lang, "rx_tick")}<span className="sr-only">: {c.name}</span></label>
                <span className="grid gap-2 sm:grid-cols-3">
                  <input className={input} value={c.name} aria-label={v1(lang, "med_name")} maxLength={120} onChange={(e) => edit(c.key, { name: e.target.value })} data-testid="rx-name" />
                  <input className={input} value={c.strength} aria-label={v1(lang, "med_strength")} placeholder={v1(lang, "med_strength_ph")} maxLength={40} onChange={(e) => edit(c.key, { strength: e.target.value })} data-testid="rx-strength" />
                  <input className={input} value={c.instructions} aria-label={v1(lang, "med_instructions")} placeholder={v1(lang, "med_instructions_ph")} maxLength={200} onChange={(e) => edit(c.key, { instructions: e.target.value })} data-testid="rx-instructions" />
                </span>
                {c.line ? <p className="m-0 text-[14px] text-muted">{v1(lang, "rx_line", { line: c.line })}</p> : null}
                <button type="button" className="justify-self-start text-[15px] text-danger underline" onClick={() => setRows((x) => x!.filter((y) => y.key !== c.key))} data-testid="rx-remove">{v1(lang, "rx_remove")}</button>
              </li>
            ))}
          </ul>
          {meta ? <p className="m-0 text-[14px] text-muted" data-testid="rx-on-device">{v1(lang, "rx_on_device", { sec: Math.max(1, Math.round(meta.ms / 1000)) })}</p> : null}
          {formErr ? <p role="alert" className="m-0 text-danger" data-testid="rx-form-error">{formErr}</p> : null}
          <span className="flex flex-wrap gap-2">
            <button type="button" className={bPrimary} onClick={() => void add()} data-testid="rx-add">{v1(lang, "rx_add_selected")}</button>
            <button type="button" className={bQuiet} onClick={() => setRows(null)} data-testid="rx-cancel">{v1(lang, "cancel")}</button>
          </span>
        </div>
      ) : null}
      <ConfirmDialog
        open={askStrength}
        danger={false}
        message={v1(lang, "rx_confirm_no_strength", { names: (rows ?? []).filter((c) => c.on && !hasStrengthUnit(c.strength)).map((c) => c.name.trim()).join(", ") })}
        yes={v1(lang, "rx_add_without_strength")}
        no={v1(lang, "cancel")}
        onNo={() => setAskStrength(false)}
        onYes={() => (setAskStrength(false), void add(true))}
        testId="rx-confirm"
      />
    </div>
  );
}

function MedCard({ m, api, lang, list, personName, onEdit, onDelete, onChanged }: { m: MedicineRow; api: RestoreApi; lang: Lang; list: MedicineList; personName: string; onEdit: () => void; onDelete: () => void; onChanged: (ok: string | null, err: string | null) => void }) {
  const [info, setInfo] = useState(false);
  const when = [m.times.join(", "), m.instructions, m.start_on ? `${v1(lang, "med_start")} ${fmtDay(m.start_on)}` : "", m.end_on ? `${v1(lang, "med_end")} ${fmtDay(m.end_on)}` : ""].filter(Boolean).join(", ");
  return (
    <li className="grid gap-2.5 rounded-[12px] border border-[#e4dfe1] bg-white p-3.5" data-testid="med-card">
      {/* M10 Phase 2b (p-medicines): the pill, the name and strength, how to take it, the times as chips */}
      <div className="flex items-start gap-3">
        <span className="mt-0.5 shrink-0 text-[#800020]"><DsIcon name="pill" /></span>
        <div className="grid min-w-0 flex-1 gap-1">
          <p className="m-0 text-[17px] font-semibold leading-snug text-[#1f1f22]"><span data-testid="med-card-name">{m.name}</span> {m.strength ? <span data-testid="med-card-strength">{m.strength}</span> : null}</p>
          {when ? (
            <p className="m-0 text-[15px] text-[#5f6166]" data-testid="med-card-schedule">
              <span className="sr-only">{v1(lang, "med_schedule")}: </span>
              {m.times.length ? <span className="mr-1 inline-flex flex-wrap gap-1.5 align-middle">{m.times.map((t) => <span key={t} className="inline-flex min-h-7 items-center rounded-full border border-[#d6cfd2] bg-white px-2.5 text-[14px] font-semibold text-[#1f1f22]">{t}</span>)}</span> : null}
              <span className="block">{[m.instructions, m.start_on ? `${v1(lang, "med_start")} ${fmtDay(m.start_on)}` : "", m.end_on ? `${v1(lang, "med_end")} ${fmtDay(m.end_on)}` : ""].filter(Boolean).join(", ")}</span>
            </p>
          ) : null}
          {m.notes ? <p className="m-0 text-[15px] text-[#5f6166]">{m.notes}</p> : null}
          {m.source === "prescription" ? <p className="m-0 text-[14px] text-[#5f6166]" data-testid="med-from-doctor">{rt(lang, "meds_from_doctor")}</p> : null}
          {m.provenance === "device_ocr" ? <p className="m-0 text-[14px] text-[#5f6166]">{rt(lang, "meds_read_on_phone")}</p> : null}
        </div>
      </div>
      <span className="flex flex-wrap gap-2">
        <button type="button" className={bSecondary} aria-expanded={info} onClick={() => setInfo(!info)} data-testid="med-learn">{info ? v1(lang, "med_hide_info") : v1(lang, "med_learn")}</button>
        {m.times.length ? <button type="button" className={bQuiet} onClick={() => download(icsName(m), medIcs(m, personName), "text/calendar")} data-testid="med-ics">{v1(lang, "med_calendar")}</button> : null}
        {m.times.length && list.can_remind ? (
          <button
            type="button"
            className={bQuiet}
            aria-pressed={m.reminder_on}
            data-testid="med-remind"
            onClick={async () => {
              try {
                await api.setReminder(m.id, !m.reminder_on, deviceTz());
                onChanged(rt(lang, m.reminder_on ? "rem_saved_off" : "rem_saved_on"), null);
              } catch (e) {
                onChanged(null, errText(e));
              }
            }}
          >
            {m.reminder_on ? rt(lang, "rem_off") : rt(lang, "rem_on")}
          </button>
        ) : null}
        {m.can_edit ? <button type="button" className={bQuiet} onClick={onEdit} data-testid="med-edit">{v1(lang, "edit")}</button> : null}
        {m.can_edit ? <button type="button" className={bDanger} onClick={onDelete} data-testid="med-delete">{v1(lang, "delete")}</button> : null}
      </span>
      {m.times.length ? <p className="m-0 text-[14px] text-muted">{v1(lang, "med_calendar_note")}</p> : null}
      {m.reminder_on ? <p className="m-0 text-[14px] text-[#245a3f]" data-testid="med-remind-on">{rt(lang, "rem_is_on")}</p> : null}
      {info ? <MedicineInfoPanel api={api} name={m.name} lang={lang} /> : null}
    </li>
  );
}

/** The Medicines part of My health records (patient) or of a person a family member cares for. */
export function MedicinesSection({ api, pid, lang, personName = "", focus = false }: { api: RestoreApi; pid: string; lang: Lang; personName?: string; focus?: boolean }) {
  const [list, err, reload] = useLoad<MedicineList | "not_shared">(() => api.medicines(pid).catch((e) => (e instanceof ApiError && e.status === 403 ? ("not_shared" as const) : Promise.reject(e))), [api, pid]);
  const [form, setForm] = useState<{ id?: string; init: MedicineIn } | null>(null);
  const [del, setDel] = useState<MedicineRow | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [fail, setFail] = useState<string | null>(null);
  const act = async (f: () => Promise<unknown>, done: string) => {
    setOk(null);
    setFail(null);
    try {
      await f();
      setOk(done);
      reload();
      return true;
    } catch (e) {
      setFail(errText(e));
      return false;
    }
  };
  const box = useRef<HTMLDivElement>(null);
  const loaded = list !== null;
  useEffect(() => {
    if (focus && loaded) reveal(box.current, { block: "start" });
  }, [focus, loaded]);
  if (list === "not_shared") return <p className="m-0 rounded-[10px] bg-brand-50 p-2 text-[15px] text-muted" data-testid="pa-medicines-not-shared">{rt(lang, "meds_not_shared")}</p>;
  if (!list) return <p className="m-0" role={err ? "alert" : undefined} data-testid={err ? "rs-error" : "rs-loading"}>{err ?? v1(lang, "loading")}</p>;
  return (
    <div ref={box} tabIndex={-1} className={`outline-none ${REVEAL_MARGIN}`}>
    <Box title={rt(lang, "meds_title")} testId="pa-medicines">
      <p className="m-0 rounded-[10px] bg-brand-50 p-2 text-[15px]" data-testid="med-never-dose">{v1(lang, "med_never_dose")}</p>
      {lang !== "en" ? <p className="m-0 text-[13px] text-muted">{rt(lang, "lang_note")}</p> : null}
      <Msg ok={ok} err={fail} />
      {list.items.length === 0 && !form ? <p className="m-0" data-testid="med-none">{v1(lang, "med_none")}</p> : null}
      <ul className="m-0 grid list-none gap-2 p-0" data-testid="med-list">
        {list.items.map((m) => (
          <MedCard key={m.id} m={m} api={api} lang={lang} list={list} personName={personName} onEdit={() => setForm({ id: m.id, init: { name: m.name, strength: m.strength, instructions: m.instructions, times: m.times, start_on: m.start_on ?? "", end_on: m.end_on ?? "", notes: m.notes } })} onDelete={() => setDel(m)} onChanged={(a, b) => (setOk(a), setFail(b), reload())} />
        ))}
      </ul>
      {list.items.some((m) => m.times.length) && list.can_remind ? <p className="m-0 text-[13px] text-muted">{rt(lang, "rem_note")}</p> : null}
      {list.can_edit ? (
        form ? (
          <MedicineForm key={form.id ?? "new"} init={form.init} lang={lang} onCancel={() => setForm(null)} onSave={async (m) => (await act(() => api.saveMedicine(pid, m, form.id), v1(lang, "med_saved"))) && (setForm(null), true)} />
        ) : (
          <>
            <button type="button" className={`${bPrimary} justify-self-start`} onClick={() => (setOk(null), setForm({ init: blank() }))} data-testid="med-add">+ {v1(lang, "add_med")}</button>
            <RxScan lang={lang} onAdd={async (ms) => act(async () => { for (const m of ms) await api.saveMedicine(pid, m); }, v1(lang, "rx_added", { n: ms.length }))} />
          </>
        )
      ) : null}
      <ConfirmDialog
        open={!!del}
        message={del ? v1(lang, "med_delete_q", { name: del.name }) : ""}
        yes={v1(lang, "yes_delete")}
        no={v1(lang, "cancel")}
        onNo={() => setDel(null)}
        onYes={() => {
          const m = del!;
          setDel(null);
          void act(() => api.deleteMedicine(m.id), rt(lang, "meds_deleted"));
        }}
        testId="med-delete-confirm"
      />
    </Box>
    </div>
  );
}

/** The Medicines slot of RecordsView (patient and family): one render line there, the client from context. */
export function MedicinesSlot({ pid, lang, focus = false }: { pid: string; lang: Lang; focus?: boolean }) {
  const api = useContext(RestoreCtx);
  return api ? <MedicinesSection api={api} pid={pid} lang={lang} focus={focus} /> : null;
}
