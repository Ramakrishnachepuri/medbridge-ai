// P5.C: the Platform Admin "Credits and pricing" screen (only while the server has credits on: GET /auth/options).
// The price lists with their state (draft, live, retired) and dates in plain words; a new draft starts from the live
// list (welcome credits, monthly credits, the low credit notice and the credits of each action; the never-blocked
// actions stay 0 and every price stays ₹0 in the pilot); a draft goes live only when a SECOND Platform Admin approves
// it. Saving and approving need a fresh authenticator code: a refusal with step_up_required opens the code dialog
// (StepUpDialog, as PilotAccounts does) and runs once more after a valid code.
import { useCallback, useEffect, useState } from "react";
import { ApiError } from "../types";
import { StepUpDialog } from "../clinical/DoctorClinical";
import type { ClinicalApi } from "../clinical/types";
import type { Lang } from "../shell/i18n";
import type { PricingApi, PricingVersion } from "./api";
import { actionText, type DraftEdit, draftFrom, editOf, plainDate } from "./logic";
import { type CrKey, ct } from "./text";

const BTN = "inline-flex min-h-11 items-center justify-center rounded-[12px] px-4 text-[15px] font-semibold disabled:opacity-60";
const PRIMARY = `${BTN} bg-[#800020] text-white`;
const SECONDARY = `${BTN} border border-[#800020] text-[#800020]`;
const INPUT = "min-h-11 w-28 rounded-[10px] border border-[#cfc6c9] px-3 text-[16px]";

type Pending = { kind: "save" } | { kind: "approve"; v: PricingVersion };

export function PricingAdmin({ api, t, lang, stepApi }: { api: PricingApi; t: string; lang: Lang; stepApi?: Pick<ClinicalApi, "stepUp" | "stepUpHint"> }) {
  const [on, setOn] = useState(false);
  const [rows, setRows] = useState<PricingVersion[] | null>(null);
  const [loadErr, setLoadErr] = useState(false);
  const [edit, setEdit] = useState<DraftEdit | null>(null);
  const [note, setNote] = useState("");
  const [bad, setBad] = useState<string[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<Pending | null>(null);
  useEffect(() => {
    let live = true;
    api.available().then((x) => live && setOn(x), () => undefined);
    return () => {
      live = false;
    };
  }, [api]);
  const load = useCallback(
    () =>
      api.versions(t).then(
        (r) => (setRows(r), setLoadErr(false)),
        () => (setRows(null), setLoadErr(true)),
      ),
    [api, t],
  );
  useEffect(() => {
    if (on) void load();
  }, [on, load]);
  if (!on) return null; // credits off: nothing drawn and nothing asked
  const liveV = rows?.find((r) => r.status === "live") ?? null;

  const run = async (p: Pending) => {
    if (busy) return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      if (p.kind === "save") {
        if (!liveV || !edit) return;
        const d = draftFrom(liveV.config, edit);
        setBad(d.bad);
        if (d.bad.length) return;
        const r = await api.create(t, d.config, note.trim());
        setEdit(null);
        setNote("");
        setMsg(ct(lang, "admSaved", { n: r.version }));
      } else {
        const r = await api.approve(t, p.v.id);
        setMsg(ct(lang, "admApprovedNow", { n: r.version }));
      }
      await load();
    } catch (x) {
      if (x instanceof ApiError && x.code === "step_up_required" && stepApi) setConfirm(p);
      else setErr(x instanceof ApiError && x.message ? x.message : ct(lang, "failed"));
    } finally {
      setBusy(false);
    }
  };

  const field = (id: string, label: string, value: string, max: number, set: (v: string) => void) => (
    <label key={id} className="flex flex-wrap items-center justify-between gap-2 text-[15px]" data-testid={`prc-field-${id}`}>
      <span>{label}</span>
      <input className={INPUT} inputMode="numeric" value={value} onChange={(e) => set(e.target.value)} aria-invalid={bad.includes(id) || undefined} data-testid={`prc-input-${id}`} />
      {bad.includes(id) ? (
        <span className="basis-full text-[14px] text-[#b3261e]" role="alert">
          {ct(lang, "admBadNumber", { max })}
        </span>
      ) : null}
    </label>
  );

  return (
    <section className="grid gap-3 rounded-[14px] border border-[#e4dfe1] bg-white p-4" aria-labelledby="prc-title" data-testid="prc-admin">
      <h3 id="prc-title" className="m-0 text-[17px] font-bold text-[#800020]">{ct(lang, "admTitle")}</h3>
      <p className="m-0 text-[15px]">{ct(lang, "admLead")}</p>
      <p className="m-0 rounded-[12px] bg-[#faf3f5] p-3 text-[15px]" data-testid="prc-pilot">{ct(lang, "admPilot")}</p>
      {loadErr ? (
        <p className="m-0 text-[15px] text-[#b3261e]" role="alert" data-testid="prc-load-error">{ct(lang, "admLoadFailed")}</p>
      ) : null}
      {msg ? <p className="m-0 text-[15px]" role="status" data-testid="prc-msg">{msg}</p> : null}
      {err ? <p className="m-0 text-[15px] text-[#b3261e]" role="alert" data-testid="prc-error">{err}</p> : null}
      {rows ? (
        <ul className="m-0 grid list-none gap-2 p-0">
          {rows.map((v) => (
            <li key={v.id} className="grid gap-1 rounded-[12px] border border-[#e4dfe1] p-3 text-[15px]" data-testid={`prc-v-${v.version}`} data-status={v.status}>
              <span className="flex flex-wrap items-center gap-2">
                <strong>{ct(lang, "admVersion", { n: v.version })}</strong>
                <span className="rounded-full bg-[#f1ecee] px-2 text-[14px]" data-testid={`prc-status-${v.version}`}>{ct(lang, `s_${v.status}` as CrKey)}</span>
              </span>
              {v.note ? <span className="break-words">{v.note}</span> : null}
              <span className="text-[#5f6166]">
                {ct(lang, "admMade", { d: plainDate(v.created_at, lang) })}
                {v.approved_at ? ` · ${ct(lang, "admApproved", { d: plainDate(v.approved_at, lang) })}` : ""}
              </span>
              {v.status === "draft" && v.mine ? <span data-testid={`prc-waiting-${v.version}`}>{ct(lang, "admWaiting")}</span> : null}
              {v.status === "draft" && !v.mine ? (
                <button type="button" className={PRIMARY} disabled={busy} onClick={() => void run({ kind: "approve", v })} data-testid={`prc-approve-${v.version}`}>
                  {ct(lang, "admApprove")}
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {liveV && !edit ? (
        <button type="button" className={SECONDARY} onClick={() => (setEdit(editOf(liveV.config)), setBad([]), setMsg(null))} data-testid="prc-new">
          {ct(lang, "admNew")}
        </button>
      ) : null}
      {liveV && edit ? (
        <form
          className="grid gap-3 rounded-[12px] border border-[#e4dfe1] p-3"
          data-testid="prc-form"
          onSubmit={(e) => {
            e.preventDefault();
            void run({ kind: "save" });
          }}
        >
          {field("registration_credits", ct(lang, "admRegistration"), edit.registration_credits, 100000, (v) => setEdit({ ...edit, registration_credits: v }))}
          {field("monthly_allowance", ct(lang, "admMonthly"), edit.monthly_allowance, 100000, (v) => setEdit({ ...edit, monthly_allowance: v }))}
          {field("low_credit_threshold", ct(lang, "admLowAt"), edit.low_credit_threshold, 100000, (v) => setEdit({ ...edit, low_credit_threshold: v }))}
          {Object.keys(edit.actions)
            .sort()
            .map((a) => field(`action:${a}`, ct(lang, "admActionCost", { a: actionText(a, lang) }), edit.actions[a], 1000, (v) => setEdit({ ...edit, actions: { ...edit.actions, [a]: v } })))}
          <p className="m-0 text-[14.5px] text-[#5f6166]">{ct(lang, "admNeverFixed")}</p>
          <label className="grid gap-1 text-[15px]">
            <span>{ct(lang, "admNote")}</span>
            <input className="min-h-11 rounded-[10px] border border-[#cfc6c9] px-3 text-[16px]" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} data-testid="prc-note" />
          </label>
          <span className="flex flex-wrap gap-2">
            <button type="submit" className={PRIMARY} disabled={busy} data-testid="prc-save">
              {ct(lang, "admSave")}
            </button>
            <button type="button" className={SECONDARY} onClick={() => (setEdit(null), setBad([]))} data-testid="prc-cancel">
              {ct(lang, "admCancel")}
            </button>
          </span>
        </form>
      ) : null}
      {confirm && stepApi ? (
        <StepUpDialog
          lang={lang}
          api={stepApi}
          onCancel={() => setConfirm(null)}
          onDone={() => {
            const p = confirm;
            setConfirm(null);
            void run(p);
          }}
        />
      ) : null}
    </section>
  );
}
