import { useRef, useState } from "react";
import { newId, nowIso, type Medicine } from "../data/model";
import { ExtractError, ocrImage, sniff } from "../lib/extract";
import { buildIcs, parsePrescription, type RxCandidate } from "../lib/meds";
import { href } from "../lib/router";
import { useApp, useAsync } from "../state";
import { IconCamera } from "../ui/icons";
import { btnDanger, btnPrimary, btnQuiet, btnSecondary, Confirm, fmtDate, inputCls, Notice, PageTitle, Spinner } from "../ui/kit";
import MedicineInfo from "../ui/MedicineInfo";

type Form = { id: string | null; name: string; strength: string; times: string[]; instructions: string; startDate: string; endDate: string; notes: string };
const blank = (): Form => ({ id: null, name: "", strength: "", times: [], instructions: "", startDate: "", endDate: "", notes: "" });

export default function Medicines() {
  const { t, active, db, bump, lang, guard } = useApp();
  const meds = useAsync(async () => (active ? db.listMedicines(active.id) : []), [active?.id, db]);
  const [form, setForm] = useState<Form | null>(null);
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [open, setOpen] = useState<string | null>(null);
  const [del, setDel] = useState<Medicine | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [rx, setRx] = useState<{ stage: string | null; error: string | null; found: (RxCandidate & { on: boolean })[] | null }>({ stage: null, error: null, found: null });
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
    setRx({ stage: t("stage_reading"), error: null, found: null });
    try {
      const kind = sniff(new Uint8Array(await f.slice(0, 12).arrayBuffer()));
      if (kind === "unknown" || kind === "pdf") throw new ExtractError("unsupported");
      if (f.size > 10 * 1024 * 1024) throw new ExtractError("too_big");
      const r = await ocrImage(f, (s, pct) => setRx((x) => ({ ...x, stage: s === "ocr" ? t("stage_ocr", { pct: pct ?? 0 }) : t("stage_loading_ocr") })));
      const found = parsePrescription(r.text).map((c) => ({ ...c, on: true }));
      setRx({ stage: null, error: found.length ? null : t("rx_none"), found: found.length ? found : null });
    } catch (e) {
      setRx({ stage: null, error: e instanceof ExtractError ? t(`err_${e.code}` as Parameters<typeof t>[0]) : t("err_ocr_failed"), found: null });
    }
  };
  const addRx = async () => {
    const chosen = rx.found?.filter((c) => c.on && c.name.trim()) ?? [];
    await guard(async () => {
    for (const c of chosen)
      await db.putMedicine({ id: newId(), profileId: active.id, name: c.name.trim(), strength: c.strength.trim(), schedule: c.instructions ? { times: [], instructions: c.instructions, startDate: "", endDate: "" } : null, notes: "", source: "prescription", createdAt: nowIso() });
    setRx({ stage: null, error: null, found: null });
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
      {rx.error ? <Notice kind="error" testId="rx-error">{rx.error}</Notice> : null}
      {rx.found ? (
        <div className="mt-4 rounded-[14px] border-2 border-accent p-4" data-testid="rx-review">
          <p className="mb-3 text-[17px]">{t("rx_found")}</p>
          <ul className="grid gap-3">
            {rx.found.map((c, i) => (
              <li key={i} className="rounded-[12px] border border-line p-3" data-testid="rx-candidate">
                <label className="flex min-h-11 items-center gap-3">
                  <input type="checkbox" className="h-6 w-6 accent-[#873b46]" checked={c.on} onChange={(e) => setRx((x) => ({ ...x, found: x.found!.map((y, j) => (j === i ? { ...y, on: e.target.checked } : y)) }))} data-testid="rx-on" />
                  <span className="sr-only">{c.name}</span>
                </label>
                <div className="grid gap-2 sm:grid-cols-2">
                  <input className={inputCls} value={c.name} aria-label={t("med_name")} onChange={(e) => setRx((x) => ({ ...x, found: x.found!.map((y, j) => (j === i ? { ...y, name: e.target.value } : y)) }))} data-testid="rx-name" />
                  <input className={inputCls} value={c.strength} aria-label={t("med_strength")} onChange={(e) => setRx((x) => ({ ...x, found: x.found!.map((y, j) => (j === i ? { ...y, strength: e.target.value } : y)) }))} data-testid="rx-strength" />
                </div>
                {c.instructions ? <p className="mt-1 text-[16px]">{t("med_instructions")}: {c.instructions}</p> : null}
                <p className="mt-1 text-[16px] text-muted">{t("rx_line", { line: c.line })}</p>
              </li>
            ))}
          </ul>
          <div className="mt-3 flex flex-wrap gap-3">
            <button type="button" className={btnPrimary} onClick={addRx} data-testid="rx-add">{t("rx_add_selected")}</button>
            <button type="button" className={btnQuiet} onClick={() => setRx({ stage: null, error: null, found: null })}>{t("cancel")}</button>
          </div>
        </div>
      ) : null}
      <Confirm
        open={!!del}
        message={del ? t("med_delete_q", { name: del.name }) : ""}
        confirmLabel={t("yes_delete")}
        onCancel={() => setDel(null)}
        onConfirm={async () => {
          await guard(async () => {
            if (del) await db.deleteMedicine(del.id);
            setDel(null);
            bump();
          });
        }}
      />
    </div>
  );
}
