import { useRef, useState } from "react";
import { newId, nowIso, type Medicine } from "../data/model";
import { buildIcs, hasStrengthUnit, parsePrescriptionLines, type RxCandidate } from "../lib/meds";
import { noMedicineReason, readPrescriptionPhoto, RxError, type RxErrorCode, type RxRead } from "../lib/rxOcr";
import { href } from "../lib/router";
import { useApp, useAsync } from "../state";
import { IconCamera } from "../ui/icons";
import { btnDanger, btnPrimary, btnQuiet, btnSecondary, Confirm, fmtDate, inputCls, Notice, PageTitle, Spinner } from "../ui/kit";
import MedicineInfo from "../ui/MedicineInfo";
import { SafetyNote } from "../proto/ui";

type Form = { id: string | null; name: string; strength: string; times: string[]; instructions: string; startDate: string; endDate: string; notes: string };
const blank = (): Form => ({ id: null, name: "", strength: "", times: [], instructions: "", startDate: "", endDate: "", notes: "" });

type RxRow = RxCandidate & { key: string; on: boolean };
type RxMeta = Pick<RxRead, "confidence" | "goodWords" | "rotation" | "ms" | "sharpness" | "blurred">;
/** strengthWarn: ticked rows with no strength (or no unit); askStrength: the add-anyway question is open. */
type RxState = { stage: string | null; error: RxErrorCode | null; found: RxRow[] | null; meta: RxMeta | null; formError: string | null; rowErrors: string[]; strengthWarn: string[]; askStrength: boolean };
const rxIdle = (): RxState => ({ stage: null, error: null, found: null, meta: null, formError: null, rowErrors: [], strengthWarn: [], askStrength: false });
const RX_ERR: Record<RxErrorCode, Parameters<ReturnType<typeof useApp>["t"]>[0]> = {
  empty: "rx_err_empty",
  too_big: "rx_err_too_big",
  unsupported: "rx_err_unsupported",
  heic: "rx_err_heic",
  damaged: "rx_err_damaged",
  ocr_load: "rx_err_ocr_load",
  ocr_failed: "rx_err_ocr_failed",
  no_text: "rx_err_no_text",
  blurry: "rx_err_blurry",
  handwriting: "rx_err_handwriting",
  no_medicines: "rx_none",
};
let rxKey = 0;
const rxRow = (c: RxCandidate): RxRow => ({ ...c, key: `rx${++rxKey}`, on: c.flags.length === 0 });
const metaAttrs = (m: RxMeta | null) => (m ? { "data-confidence": m.confidence, "data-rotation": m.rotation, "data-ms": m.ms, "data-sharpness": m.sharpness, "data-good": m.goodWords } : {});

export default function Medicines() {
  const { t, active, db, bump, lang, guard } = useApp();
  const meds = useAsync(async () => (active ? db.listMedicines(active.id) : []), [active?.id, db]);
  const [form, setForm] = useState<Form | null>(null);
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [open, setOpen] = useState<string | null>(null);
  const [del, setDel] = useState<Medicine | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [rx, setRx] = useState<RxState>(rxIdle);
  const [rxRun, setRxRun] = useState(0);
  const [rxDone, setRxDone] = useState(true);
  const file = useRef<HTMLInputElement>(null);

  if (!active)
    return (
      <div>
        <PageTitle>{t("meds_title")}</PageTitle>
        <p className="text-[17px]">{t("need_profile")}</p>
        <a className={`${btnPrimary} mt-4`} href={href("/family/new")}>{t("add_person")}</a>
      </div>
    );

  const save = async () => {
    if (!form) return;
    const e: Record<string, string> = {};
    if (!form.name.trim()) e.name = t("med_err_name");
    if (form.startDate && form.endDate && form.endDate < form.startDate) e.dates = t("med_err_dates");
    setErrs(e);
    if (Object.keys(e).length) return;
    const existing = meds.data?.find((m) => m.id === form.id);
    const times = form.times.filter(Boolean).sort();
    const m: Medicine = {
      id: form.id ?? newId(),
      profileId: active.id,
      name: form.name.trim(),
      strength: form.strength.trim(),
      schedule: times.length || form.instructions.trim() || form.startDate || form.endDate ? { times, instructions: form.instructions.trim(), startDate: form.startDate, endDate: form.endDate } : null,
      notes: form.notes.trim(),
      source: existing?.source ?? "manual",
      createdAt: existing?.createdAt ?? nowIso(),
    };
    await guard(async () => {
      await db.putMedicine(m);
      setForm(null);
      setMsg(t("med_saved"));
      bump();
    });
  };

  const readRx = async (f: File) => {
    setMsg(null);
    setRxRun((n) => n + 1);
    setRxDone(false);
    setRx({ ...rxIdle(), stage: t("rx_stage_open") });
    let meta: RxMeta | null = null;
    try {
      const r = await readPrescriptionPhoto(f, (s, pct) =>
        setRx((x) => ({ ...x, stage: s === "ocr" ? t("stage_ocr", { pct: pct ?? 0 }) : s === "rotating" ? t("rx_stage_rotating", { pct: pct ?? 0 }) : s === "loading_ocr" ? t("stage_loading_ocr") : t("rx_stage_open") })),
      );
      meta = { confidence: r.confidence, goodWords: r.goodWords, rotation: r.rotation, ms: r.ms, sharpness: r.sharpness, blurred: r.blurred };
      const found = parsePrescriptionLines(r.lines).map(rxRow);
      if (!found.length) throw new RxError(noMedicineReason(r));
      setRx({ ...rxIdle(), found, meta });
    } catch (e) {
      setRx({ ...rxIdle(), meta, error: e instanceof RxError ? e.code : "ocr_failed" });
    } finally {
      setRxDone(true);
    }
  };
  const editRow = (key: string, patch: Partial<RxRow>) => setRx((x) => ({ ...x, formError: null, rowErrors: x.rowErrors.filter((k) => k !== key), strengthWarn: x.strengthWarn.filter((k) => k !== key), found: x.found!.map((y) => (y.key === key ? { ...y, ...patch } : y)) }));
  /** withoutStrength: the person confirmed adding the ticked rows that have no strength with a unit. */
  const addRx = async (withoutStrength = false) => {
    const chosen = rx.found?.filter((c) => c.on) ?? [];
    if (!chosen.length) return setRx((x) => ({ ...x, formError: t("rx_err_none_ticked") }));
    const noName = chosen.filter((c) => !c.name.trim()).map((c) => c.key);
    if (noName.length) return setRx((x) => ({ ...x, rowErrors: noName }));
    const noStrength = chosen.filter((c) => !hasStrengthUnit(c.strength)).map((c) => c.key);
    if (noStrength.length && !withoutStrength) return setRx((x) => ({ ...x, strengthWarn: noStrength, askStrength: true }));
    await guard(async () => {
      for (const c of chosen)
        await db.putMedicine({ id: newId(), profileId: active.id, name: c.name.trim(), strength: c.strength.trim(), schedule: c.instructions.trim() ? { times: [], instructions: c.instructions.trim(), startDate: "", endDate: "" } : null, notes: "", source: "prescription", createdAt: nowIso() });
      setRx(rxIdle());
      setMsg(t("rx_added", { n: chosen.length }));
      bump();
    });
  };
  const downloadIcs = (m: Medicine) => {
    const blob = new Blob([buildIcs(m, active.name)], { type: "text/calendar" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${m.name.replace(/[^A-Za-z0-9]+/g, "-")}-reminders.ics`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  return (
    <div data-testid="medicines-page">
      <PageTitle sub={t("med_intro")}>{t("med_list_for", { name: active.name })}</PageTitle>
      <Notice kind="info">{t("med_never_dose")}</Notice>
      {msg ? <Notice kind="success">{msg}</Notice> : null}
      {meds.loading && !meds.data ? <Spinner label={t("loading")} /> : null}
      {meds.data && !meds.data.length && !form ? <p className="text-[17px]" data-testid="med-none">{t("med_none")}</p> : null}
      <ul className="grid gap-3" data-testid="med-list">
        {meds.data?.map((m) => (
          <li key={m.id} className="rounded-[14px] border border-line p-4" data-testid="med-card">
            <p className="text-[19px] font-semibold">{m.name} {m.strength ? <span className="font-normal text-muted">{m.strength}</span> : null}</p>
            {m.schedule ? (
              <p className="mt-1 text-[16px]">
                <span className="font-semibold">{t("med_schedule")}:</span> {[m.schedule.times.join(", "), m.schedule.instructions, m.schedule.startDate ? `${t("med_start")} ${fmtDate(m.schedule.startDate, lang)}` : "", m.schedule.endDate ? `${t("med_end")} ${fmtDate(m.schedule.endDate, lang)}` : ""].filter(Boolean).join(" · ")}
              </p>
            ) : null}
            {m.notes ? <p className="mt-1 text-[16px] text-muted">{m.notes}</p> : null}
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" className={btnSecondary} aria-expanded={open === m.id} onClick={() => setOpen(open === m.id ? null : m.id)} data-testid="med-learn">
                {open === m.id ? t("med_hide_info") : t("med_learn")}
              </button>
              {m.schedule?.times.length ? (
                <button type="button" className={btnQuiet} onClick={() => downloadIcs(m)} data-testid="med-ics">{t("med_calendar")}</button>
              ) : null}
              <button type="button" className={btnQuiet} data-testid="med-edit" onClick={() => setForm({ id: m.id, name: m.name, strength: m.strength, times: m.schedule?.times ?? [], instructions: m.schedule?.instructions ?? "", startDate: m.schedule?.startDate ?? "", endDate: m.schedule?.endDate ?? "", notes: m.notes })}>{t("edit")}</button>
              <button type="button" className={btnDanger} onClick={() => setDel(m)} data-testid="med-delete">{t("delete")}</button>
            </div>
            {m.schedule?.times.length ? <p className="mt-2 text-[16px] text-muted">{t("med_calendar_note")}</p> : null}
            {open === m.id ? <MedicineInfo name={m.name} /> : null}
          </li>
        ))}
      </ul>

      {form ? (
        <form className="mt-5 rounded-[14px] border-2 border-accent p-4" onSubmit={(e) => (e.preventDefault(), void save())} noValidate data-testid="med-form">
          <label className="mb-3 block">
            <span className="mb-1 block text-[16px] font-semibold">{t("med_name")}</span>
            <input className={inputCls} value={form.name} aria-invalid={!!errs.name} onChange={(e) => setForm({ ...form, name: e.target.value })} maxLength={80} data-testid="med-name" />
            {errs.name ? <span role="alert" className="text-[16px] text-[#a3262a]">{errs.name}</span> : null}
          </label>
          <label className="mb-3 block">
            <span className="mb-1 block text-[16px] font-semibold">{t("med_strength")} <span className="font-normal text-muted">({t("optional")})</span></span>
            <input className={inputCls} value={form.strength} placeholder={t("med_strength_ph")} onChange={(e) => setForm({ ...form, strength: e.target.value })} maxLength={40} data-testid="med-strength" />
          </label>
          <fieldset className="mb-3">
            <legend className="mb-1 text-[16px] font-semibold">{t("med_times")} <span className="font-normal text-muted">({t("optional")})</span></legend>
            {form.times.map((tm, i) => (
              <div key={i} className="mb-2 flex items-center gap-2">
                <input type="time" className={`${inputCls} max-w-[180px]`} value={tm} onChange={(e) => setForm({ ...form, times: form.times.map((x, j) => (j === i ? e.target.value : x)) })} aria-label={`${t("med_times")} ${i + 1}`} data-testid="med-time" />
                <button type="button" className="min-h-11 px-2 text-[16px] text-[#a3262a] underline" onClick={() => setForm({ ...form, times: form.times.filter((_, j) => j !== i) })}>{t("med_remove_time")}</button>
              </div>
            ))}
            <button type="button" className={btnQuiet} onClick={() => setForm({ ...form, times: [...form.times, "08:00"] })} data-testid="med-add-time">+ {t("med_add_time")}</button>
          </fieldset>
          <label className="mb-3 block">
            <span className="mb-1 block text-[16px] font-semibold">{t("med_instructions")} <span className="font-normal text-muted">({t("optional")})</span></span>
            <input className={inputCls} value={form.instructions} placeholder={t("med_instructions_ph")} onChange={(e) => setForm({ ...form, instructions: e.target.value })} maxLength={200} data-testid="med-instructions" />
          </label>
          <div className="grid gap-x-3 sm:grid-cols-2">
            <label className="mb-3 block">
              <span className="mb-1 block text-[16px] font-semibold">{t("med_start")} <span className="font-normal text-muted">({t("optional")})</span></span>
              <input type="date" className={inputCls} value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} data-testid="med-start" />
            </label>
            <label className="mb-3 block">
              <span className="mb-1 block text-[16px] font-semibold">{t("med_end")} <span className="font-normal text-muted">({t("optional")})</span></span>
              <input type="date" className={inputCls} value={form.endDate} aria-invalid={!!errs.dates} onChange={(e) => setForm({ ...form, endDate: e.target.value })} data-testid="med-end" />
            </label>
          </div>
          {errs.dates ? <p role="alert" className="mb-2 text-[16px] text-[#a3262a]">{errs.dates}</p> : null}
          <label className="mb-3 block">
            <span className="mb-1 block text-[16px] font-semibold">{t("f_notes")} <span className="font-normal text-muted">({t("optional")})</span></span>
            <input className={inputCls} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} maxLength={300} data-testid="med-notes" />
          </label>
          <div className="flex flex-wrap gap-3">
            <button type="submit" className={btnPrimary} data-testid="med-save">{t("save")}</button>
            <button type="button" className={btnQuiet} onClick={() => setForm(null)}>{t("cancel")}</button>
          </div>
        </form>
      ) : (
        <div className="mt-5 flex flex-wrap gap-3">
          <button type="button" className={btnPrimary} onClick={() => { setMsg(null); setErrs({}); setForm(blank()); }} data-testid="med-add">+ {t("add_med")}</button>
          <button type="button" className={btnQuiet} onClick={() => file.current?.click()} disabled={!!rx.stage} data-testid="rx-photo">
            <IconCamera className="h-6 w-6" /> {t("add_med_rx")}
          </button>
          <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" aria-label={t("add_med_rx")} data-testid="rx-file" onChange={(e) => { const f = e.target.files?.[0]; if (f) void readRx(f); e.target.value = ""; }} />
        </div>
      )}
      {!form ? <p className="mt-2 text-[16px] text-muted">{t("rx_intro")}</p> : null}
      {rx.stage ? <Spinner label={rx.stage} /> : null}
      {rx.error ? <Notice kind="error" testId="rx-error">{t(RX_ERR[rx.error])}</Notice> : null}
      {rx.error ? <span hidden data-testid="rx-error-meta" data-code={rx.error} {...metaAttrs(rx.meta)} /> : null}
      <span hidden data-testid="rx-status" data-run={rxRun} data-state={rxDone ? "done" : "busy"} />
      {rx.found ? (
        <div className="mt-4 rounded-[14px] border-2 border-accent p-4" data-testid="rx-review" {...metaAttrs(rx.meta)}>
          <p className="mb-3 text-[17px]">{t("rx_found")}</p>
          {rx.found.some((c) => c.flags.length) ? <Notice kind="warning" testId="rx-check-note">{t("rx_check_note")}</Notice> : null}
          {rx.meta && rx.meta.confidence < 60 ? <Notice kind="warning" testId="rx-handwriting-note">{t("rx_handwriting_note")}</Notice> : null}
          {rx.meta?.rotation ? <p className="mb-2 text-[16px] text-muted" data-testid="rx-rotated">{t("rx_rotated", { deg: rx.meta.rotation })}</p> : null}
          <ul className="grid gap-3">
            {rx.found.map((c) => {
              const unsure = c.flags.length > 0;
              const rowErr = rx.rowErrors.includes(c.key);
              const strengthWarn = rx.strengthWarn.includes(c.key);
              return (
                <li key={c.key} className={`rounded-[12px] p-3 ${unsure ? "border-2 border-[#a86400] bg-[#fff7e8]" : "border border-line"}`} data-testid="rx-candidate" data-uncertain={unsure ? "true" : "false"} data-flags={c.flags.join(" ")}>
                  {unsure ? (
                    <div className="mb-2" data-testid="rx-flag">
                      <p className="text-[16px] font-semibold text-[#7a4a00]">{t("rx_please_check")}</p>
                      <ul className="list-disc pl-5 text-[16px]">
                        {c.flags.map((f) => (
                          <li key={f} data-testid="rx-flag-msg">
                            {f === "similar" ? t("rx_flag_similar", { read: c.name, name: c.suggestion ?? "" }) : f === "low_confidence" ? t("rx_flag_low_confidence", { pct: c.confidence ?? 0 }) : f === "strength_unreadable" ? t("rx_flag_strength_unreadable") : t("rx_flag_not_listed")}
                          </li>
                        ))}
                      </ul>
                      {c.suggestion && c.suggestion !== c.name ? (
                        <button type="button" className={`${btnQuiet} mt-2`} onClick={() => editRow(c.key, { name: c.suggestion!, suggestion: null, flags: c.flags.filter((f) => f !== "similar" && f !== "not_listed") })} data-testid="rx-suggest">
                          {t("rx_use_suggestion", { name: c.suggestion })}
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                  <label className="flex min-h-11 items-center gap-3 text-[16px]">
                    <input type="checkbox" className="h-6 w-6 accent-[#873b46]" checked={c.on} onChange={(e) => editRow(c.key, { on: e.target.checked })} data-testid="rx-on" />
                    <span>{t("rx_tick")}<span className="sr-only">: {c.name}</span></span>
                  </label>
                  <div className="grid gap-2 sm:grid-cols-3">
                    <input className={inputCls} value={c.name} aria-label={t("med_name")} aria-invalid={rowErr} maxLength={80} onChange={(e) => editRow(c.key, { name: e.target.value })} data-testid="rx-name" />
                    <input className={inputCls} value={c.strength} aria-label={t("med_strength")} aria-invalid={strengthWarn} placeholder={t("med_strength_ph")} maxLength={40} onChange={(e) => editRow(c.key, { strength: e.target.value })} data-testid="rx-strength" />
                    <input className={inputCls} value={c.instructions} aria-label={t("med_instructions")} placeholder={t("med_instructions_ph")} maxLength={200} onChange={(e) => editRow(c.key, { instructions: e.target.value })} data-testid="rx-instructions" />
                  </div>
                  {rowErr ? <p role="alert" className="mt-1 text-[16px] text-[#a3262a]" data-testid="rx-row-error">{t("rx_err_row_name")}</p> : null}
                  {strengthWarn ? <p role="alert" className="mt-1 text-[16px] text-[#a3262a]" data-testid="rx-row-strength">{t("rx_warn_row_strength")}</p> : null}
                  {c.line ? <p className="mt-1 text-[16px] text-muted">{t("rx_line", { line: c.line })}</p> : null}
                  <button type="button" className="mt-1 min-h-11 px-1 text-[16px] text-[#a3262a] underline" onClick={() => setRx((x) => ({ ...x, found: x.found!.filter((y) => y.key !== c.key) }))} data-testid="rx-remove">{t("rx_remove")}</button>
                </li>
              );
            })}
          </ul>
          <button type="button" className={`${btnQuiet} mt-3`} onClick={() => setRx((x) => ({ ...x, formError: null, found: [...x.found!, { ...rxRow({ name: "", strength: "", instructions: "", line: "", confidence: null, suggestion: null, flags: [] }), on: true }] }))} data-testid="rx-add-row">+ {t("rx_add_row")}</button>
          {rx.meta ? <p className="mt-3 text-[16px] text-muted" data-testid="rx-on-device">{t("rx_on_device", { sec: Math.max(1, Math.round(rx.meta.ms / 1000)) })}</p> : null}
          {rx.formError ? <p role="alert" className="mt-2 text-[16px] text-[#a3262a]" data-testid="rx-form-error">{rx.formError}</p> : null}
          <div className="mt-3 flex flex-wrap gap-3">
            <button type="button" className={btnPrimary} onClick={() => void addRx()} data-testid="rx-add">{t("rx_add_selected")}</button>
            <button type="button" className={btnQuiet} onClick={() => setRx(rxIdle())} data-testid="rx-cancel">{t("cancel")}</button>
          </div>
        </div>
      ) : null}
      {/* one dialog for the page: delete a medicine, or add ticked lines that have no strength */}
      <Confirm
        open={!!del || rx.askStrength}
        message={del ? t("med_delete_q", { name: del.name }) : rx.askStrength ? t("rx_confirm_no_strength", { names: (rx.found ?? []).filter((c) => rx.strengthWarn.includes(c.key)).map((c) => c.name.trim()).join(", ") }) : ""}
        confirmLabel={del ? t("yes_delete") : t("rx_add_without_strength")}
        danger={!!del}
        onCancel={() => (del ? setDel(null) : setRx((x) => ({ ...x, askStrength: false })))}
        onConfirm={async () => {
          if (!del) {
            setRx((x) => ({ ...x, askStrength: false }));
            return void addRx(true);
          }
          await guard(async () => {
            await db.deleteMedicine(del.id);
            setDel(null);
            bump();
          });
        }}
      />
      <SafetyNote />
    </div>
  );
}
