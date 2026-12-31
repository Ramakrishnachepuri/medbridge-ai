// WS4 (7.12, 7.13, 7.7 admin side): the Platform Admin screens the credits backend already had routes for, shown
// beside "Credits and pricing" only while the server has credits on (GET /auth/options). Patient plans and what each
// includes (every price stays ₹0 in the pilot), promo codes (add, stop, start again; invite rewards stay off), and
// adding or removing credits for one person found by email (reason, Idempotency-Key). Every change asks for a fresh
// authenticator code: a step_up_required answer opens the code dialog and runs the change once more.
import { useCallback, useEffect, useState } from "react";
import { useStepUpRun, type StepApi } from "../admin/stepUpRun";
import type { Lang } from "../shell/i18n";
import { ADJUST_REASONS, type AdjustReason, type AdminPlan, type AdminPromo, type CreditsAdminApi } from "./api";
import { adjustAmount, featureText, plainDate, wholeNumber } from "./logic";
import { type CrKey, ct } from "./text";

const BTN = "inline-flex min-h-11 items-center justify-center rounded-[12px] px-4 text-[15px] font-semibold disabled:opacity-60";
const PRIMARY = `${BTN} bg-[#800020] text-white`;
const SECONDARY = `${BTN} border border-[#800020] text-[#800020]`;
const INPUT = "min-h-11 w-full rounded-[10px] border border-[#cfc6c9] px-3 text-[16px]";
const CARD = "grid gap-3 rounded-[14px] border border-[#e4dfe1] bg-white p-4";
const H3 = "m-0 text-[17px] font-bold text-[#800020]";
const ERR = "m-0 text-[15px] text-[#b3261e]";
const FEATURES = ["ai_credits", "family_pool", "messaging_paid"] as const;

/** A person found by the Platform Admin account search (id and email only). */
export interface FoundPerson {
  id: string;
  email: string;
}

export function CreditsAdmin({ api, t, lang, stepApi, findPeople }: { api: CreditsAdminApi; t: string; lang: Lang; stepApi?: StepApi; findPeople?: (q: string) => Promise<FoundPerson[]> }) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let live = true;
    api.available().then((x) => live && setOn(x), () => undefined);
    return () => {
      live = false;
    };
  }, [api]);
  if (!on) return null; // credits off: nothing drawn and nothing asked
  return (
    <>
      <PlansAdmin api={api} t={t} lang={lang} stepApi={stepApi} />
      <PromosAdmin api={api} t={t} lang={lang} stepApi={stepApi} />
      {findPeople ? <AdjustAdmin api={api} t={t} lang={lang} stepApi={stepApi} findPeople={findPeople} /> : null}
    </>
  );
}

type FeatEdit = Record<string, { enabled: boolean; limit: string }>;
interface PlanEdit {
  code: string;
  name: string;
  is_public: boolean;
  features: FeatEdit;
  isNew: boolean;
}
const editOfPlan = (p: AdminPlan | null): PlanEdit => ({
  code: p?.code ?? "b2c_",
  name: p?.name ?? "",
  is_public: p?.is_public ?? false,
  features: Object.fromEntries(FEATURES.map((k) => [k, { enabled: p?.features[k]?.enabled ?? k === "ai_credits", limit: p?.features[k]?.limit == null ? "" : String(p.features[k].limit) }])),
  isNew: p === null,
});

function PlansAdmin({ api, t, lang, stepApi }: { api: CreditsAdminApi; t: string; lang: Lang; stepApi?: StepApi }) {
  const [rows, setRows] = useState<AdminPlan[] | null>(null);
  const [loadErr, setLoadErr] = useState(false);
  const [edit, setEdit] = useState<PlanEdit | null>(null);
  const [bad, setBad] = useState<string[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { run, dialog } = useStepUpRun(stepApi, lang);
  const load = useCallback(() => api.plans(t).then((r) => (setRows(r), setLoadErr(false)), () => setLoadErr(true)), [api, t]);
  useEffect(() => void load(), [load]);
  const save = async () => {
    if (!edit || busy) return;
    const wrong: string[] = [];
    if (!/^b2c_[a-z0-9_]{2,30}$/.test(edit.code)) wrong.push("code");
    if (edit.name.trim().length < 2 || edit.name.trim().length > 60) wrong.push("name");
    const features: Record<string, { enabled: boolean; limit: number | null }> = {};
    for (const k of FEATURES) {
      const f = edit.features[k];
      const lim = f.limit.trim() === "" ? null : wholeNumber(f.limit, 1000000);
      if (f.limit.trim() !== "" && lim === null) wrong.push(`limit:${k}`);
      features[k] = { enabled: f.enabled, limit: lim };
    }
    setBad(wrong);
    if (wrong.length) return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    await run(
      async () => {
        const r = await api.setPlan(t, { code: edit.code, name: edit.name.trim(), is_public: edit.is_public, price_paise: 0, features });
        setEdit(null);
        setMsg(ct(lang, "plnSaved", { c: r?.code ?? edit.code }));
        await load();
      },
      (m) => setErr(m || ct(lang, "failed")),
    );
    setBusy(false);
  };
  return (
    <section className={CARD} aria-labelledby="pln-title" data-testid="pln-admin">
      <h3 id="pln-title" className={H3}>{ct(lang, "plnTitle")}</h3>
      <p className="m-0 text-[15px]">{ct(lang, "plnLead")}</p>
      {loadErr ? <p className={ERR} role="alert" data-testid="pln-load-error">{ct(lang, "failed")}</p> : null}
      {msg ? <p className="m-0 text-[15px]" role="status" data-testid="pln-msg">{msg}</p> : null}
      {err ? <p className={ERR} role="alert" data-testid="pln-error">{err}</p> : null}
      {rows ? (
        <ul className="m-0 grid list-none gap-2 p-0">
          {rows.map((p) => (
            <li key={p.code} className="grid gap-1 rounded-[12px] border border-[#e4dfe1] p-3 text-[15px]" data-testid="pln-row" data-plan={p.code}>
              <span className="flex flex-wrap items-center gap-2">
                <strong>{p.name}</strong>
                <code className="text-[14px] text-[#5f6166]">{p.code}</code>
              </span>
              <span className="text-[#5f6166]">
                {ct(lang, p.is_public ? "plnPublic" : "plnHidden")} · {ct(lang, p.in_live_price_list ? "plnInList" : "plnNotInList")} · {ct(lang, "price", { n: 0 })}
              </span>
              <ul className="m-0 grid list-disc gap-0.5 pl-5">
                {FEATURES.filter((k) => p.features[k]).map((k) => (
                  <li key={k} data-testid="pln-feature" data-feature={k}>
                    {featureText(k, p.features[k], lang)}
                  </li>
                ))}
              </ul>
              {!edit ? (
                <button type="button" className={SECONDARY} onClick={() => (setEdit(editOfPlan(p)), setBad([]), setMsg(null))} data-testid={`pln-edit-${p.code}`} aria-label={`${ct(lang, "plnEdit")} ${p.name}`}>
                  {ct(lang, "plnEdit")}
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {!edit ? (
        <button type="button" className={SECONDARY} onClick={() => (setEdit(editOfPlan(null)), setBad([]), setMsg(null))} data-testid="pln-new">
          {ct(lang, "plnNew")}
        </button>
      ) : (
        <form
          className="grid gap-3 rounded-[12px] border border-[#e4dfe1] p-3"
          data-testid="pln-form"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <label className="grid gap-1 text-[15px]">
            <span>{ct(lang, "plnCode")}</span>
            <input className={INPUT} value={edit.code} readOnly={!edit.isNew} onChange={(e) => setEdit({ ...edit, code: e.target.value.trim().toLowerCase() })} aria-invalid={bad.includes("code") || undefined} data-testid="pln-code" />
            {bad.includes("code") ? <span className={ERR} role="alert">{ct(lang, "plnBadCode")}</span> : null}
          </label>
          <label className="grid gap-1 text-[15px]">
            <span>{ct(lang, "plnName")}</span>
            <input className={INPUT} maxLength={60} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} aria-invalid={bad.includes("name") || undefined} data-testid="pln-name" />
            {bad.includes("name") ? <span className={ERR} role="alert">{ct(lang, "plnBadName")}</span> : null}
          </label>
          <label className="flex min-h-11 items-center gap-2 text-[15px]">
            <input type="checkbox" className="h-5 w-5" checked={edit.is_public} onChange={(e) => setEdit({ ...edit, is_public: e.target.checked })} data-testid="pln-public" />
            <span>{ct(lang, "plnShow")}</span>
          </label>
          {FEATURES.map((k) => {
            const name = ct(lang, `f_${k}` as CrKey);
            const f = edit.features[k];
            return (
              <fieldset key={k} className="m-0 grid gap-1 border-0 p-0">
                <legend className="sr-only">{name}</legend>
                <label className="flex min-h-11 items-center gap-2 text-[15px]">
                  <input type="checkbox" className="h-5 w-5" checked={f.enabled} onChange={(e) => setEdit({ ...edit, features: { ...edit.features, [k]: { ...f, enabled: e.target.checked } } })} data-testid={`pln-feat-${k}`} />
                  <span>{ct(lang, "plnFeatOn", { f: name })}</span>
                </label>
                <label className="grid gap-1 text-[15px]">
                  <span>{ct(lang, "plnFeatLimit", { f: name })}</span>
                  <input className={INPUT} inputMode="numeric" value={f.limit} onChange={(e) => setEdit({ ...edit, features: { ...edit.features, [k]: { ...f, limit: e.target.value } } })} aria-invalid={bad.includes(`limit:${k}`) || undefined} data-testid={`pln-limit-${k}`} />
                  {bad.includes(`limit:${k}`) ? <span className={ERR} role="alert">{ct(lang, "admBadNumber", { max: 1000000 })}</span> : null}
                </label>
              </fieldset>
            );
          })}
          <span className="flex flex-wrap gap-2">
            <button type="submit" className={PRIMARY} disabled={busy} data-testid="pln-save">
              {ct(lang, "plnSave")}
            </button>
            <button type="button" className={SECONDARY} onClick={() => (setEdit(null), setBad([]))} data-testid="pln-cancel">
              {ct(lang, "admCancel")}
            </button>
          </span>
        </form>
      )}
      {dialog}
    </section>
  );
}

function PromosAdmin({ api, t, lang, stepApi }: { api: CreditsAdminApi; t: string; lang: Lang; stepApi?: StepApi }) {
  const [rows, setRows] = useState<AdminPromo[] | null>(null);
  const [loadErr, setLoadErr] = useState(false);
  const [form, setForm] = useState<{ code: string; credits: string; days: string; max: string; until: string } | null>(null);
  const [bad, setBad] = useState<string[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { run, dialog } = useStepUpRun(stepApi, lang);
  const load = useCallback(() => api.promos(t).then((r) => (setRows(r), setLoadErr(false)), () => setLoadErr(true)), [api, t]);
  useEffect(() => void load(), [load]);
  const change = async (f: () => Promise<{ code: string }>) => {
    setBusy(true);
    setErr(null);
    setMsg(null);
    await run(
      async () => {
        const r = await f();
        setMsg(ct(lang, "prmSaved", { c: r.code }));
        setForm(null);
        await load();
      },
      (m) => setErr(m || ct(lang, "failed")),
    );
    setBusy(false);
  };
  const save = async () => {
    if (!form || busy) return;
    const code = form.code.trim().toUpperCase();
    const credits = wholeNumber(form.credits, 10000);
    const days = wholeNumber(form.days, 730);
    const max = wholeNumber(form.max, 100000);
    const wrong: string[] = [];
    if (!/^[A-Z0-9][A-Z0-9-]{3,31}$/.test(code)) wrong.push("code");
    if (!credits) wrong.push("credits");
    if (!days) wrong.push("days");
    if (!max) wrong.push("max");
    if (form.until && !/^\d{4}-\d{2}-\d{2}$/.test(form.until)) wrong.push("until");
    setBad(wrong);
    if (wrong.length) return;
    // the last day it works, to the end of that day in India time (the pilot's service zone)
    const valid_until = form.until ? `${form.until}T23:59:59+05:30` : null;
    await change(() => api.setPromo(t, { code, credits: credits!, expiry_days: days!, max_redemptions: max!, valid_until, active: true, kind: "promo" }));
  };
  const field = (id: "code" | "credits" | "days" | "max" | "until", k: CrKey, type = "text") =>
    form ? (
      <label className="grid gap-1 text-[15px]">
        <span>{ct(lang, k)}</span>
        <input className={INPUT} type={type} inputMode={type === "text" && id !== "code" ? "numeric" : undefined} value={form[id]} onChange={(e) => setForm({ ...form, [id]: e.target.value })} aria-invalid={bad.includes(id) || undefined} data-testid={`prm-${id}`} />
      </label>
    ) : null;
  return (
    <section className={CARD} aria-labelledby="prm-title" data-testid="prm-admin">
      <h3 id="prm-title" className={H3}>{ct(lang, "prmTitle")}</h3>
      <p className="m-0 text-[15px]">{ct(lang, "prmLead")}</p>
      {loadErr ? <p className={ERR} role="alert" data-testid="prm-load-error">{ct(lang, "failed")}</p> : null}
      {msg ? <p className="m-0 text-[15px]" role="status" data-testid="prm-msg">{msg}</p> : null}
      {err ? <p className={ERR} role="alert" data-testid="prm-error">{err}</p> : null}
      {rows && rows.length === 0 ? <p className="m-0 text-[15px] text-[#5f6166]" data-testid="prm-none">{ct(lang, "prmNone")}</p> : null}
      {rows && rows.length ? (
        <ul className="m-0 grid list-none gap-2 p-0">
          {rows.map((p) => (
            <li key={p.id} className="grid gap-1 rounded-[12px] border border-[#e4dfe1] p-3 text-[15px]" data-testid="prm-row" data-code={p.code} data-active={p.active ? "true" : "false"}>
              <span className="flex flex-wrap items-center gap-2">
                <strong className="break-all">{p.code}</strong>
                <span className="rounded-full bg-[#f1ecee] px-2 text-[14px]">{ct(lang, p.active ? "prmActive" : "prmInactive")}</span>
              </span>
              <span>{ct(lang, "prmRow", { c: p.credits, r: p.redeemed, m: p.max_redemptions, d: p.expiry_days })}</span>
              {p.valid_until ? <span className="text-[#5f6166]">{ct(lang, "prmUntil", { d: plainDate(p.valid_until, lang) })}</span> : null}
              {p.kind === "promo" ? (
                <button type="button" className={SECONDARY} disabled={busy} onClick={() => void change(() => api.setPromo(t, { code: p.code, active: !p.active }))} data-testid={`prm-toggle-${p.code}`}>
                  {ct(lang, p.active ? "prmStop" : "prmStart", { c: p.code })}
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {!form ? (
        <button type="button" className={SECONDARY} onClick={() => (setForm({ code: "", credits: "10", days: "90", max: "100", until: "" }), setBad([]), setMsg(null))} data-testid="prm-new">
          {ct(lang, "prmNew")}
        </button>
      ) : (
        <form
          className="grid gap-3 rounded-[12px] border border-[#e4dfe1] p-3"
          data-testid="prm-form"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          {field("code", "prmCode")}
          {field("credits", "prmCredits")}
          {field("days", "prmDays")}
          {field("max", "prmMax")}
          {field("until", "prmValid", "date")}
          {bad.length ? <p className={ERR} role="alert" data-testid="prm-bad">{ct(lang, "prmBad")}</p> : null}
          <span className="flex flex-wrap gap-2">
            <button type="submit" className={PRIMARY} disabled={busy} data-testid="prm-save">
              {ct(lang, "prmSave")}
            </button>
            <button type="button" className={SECONDARY} onClick={() => (setForm(null), setBad([]))} data-testid="prm-cancel">
              {ct(lang, "admCancel")}
            </button>
          </span>
        </form>
      )}
      {dialog}
    </section>
  );
}

const newKey = () => `adj-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;

function AdjustAdmin({ api, t, lang, stepApi, findPeople }: { api: CreditsAdminApi; t: string; lang: Lang; stepApi?: StepApi; findPeople: (q: string) => Promise<FoundPerson[]> }) {
  const [q, setQ] = useState("");
  const [found, setFound] = useState<FoundPerson[] | null>(null);
  const [who, setWho] = useState<FoundPerson | null>(null);
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState<AdjustReason>("support");
  const [key, setKey] = useState(newKey);
  const [bad, setBad] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { run, dialog } = useStepUpRun(stepApi, lang);
  const search = async () => {
    if (!q.trim()) return;
    setErr(null);
    try {
      setFound(await findPeople(q.trim()));
    } catch {
      setErr(ct(lang, "failed"));
    }
  };
  const save = async () => {
    if (!who || busy) return;
    const n = adjustAmount(amount);
    setBad(n === null);
    if (n === null) return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    await run(
      async () => {
        const r = await api.adjust(t, who.id, n, reason, key);
        setMsg(ct(lang, "adjDone", { n: r.balance }));
        setAmount("");
        setKey(newKey()); // the next change is a new change; a repeat of this one would count once
      },
      (m) => setErr(m || ct(lang, "failed")),
    );
    setBusy(false);
  };
  return (
    <section className={CARD} aria-labelledby="adj-title" data-testid="adj-admin">
      <h3 id="adj-title" className={H3}>{ct(lang, "adjTitle")}</h3>
      <p className="m-0 text-[15px]">{ct(lang, "adjLead")}</p>
      <form
        className="grid gap-2"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void search();
        }}
      >
        <label className="grid gap-1 text-[15px]">
          <span>{ct(lang, "adjFind")}</span>
          <input className={INPUT} type="search" autoComplete="off" value={q} onChange={(e) => setQ(e.target.value)} data-testid="adj-q" />
        </label>
        <button type="submit" className={SECONDARY} data-testid="adj-search">
          {ct(lang, "adjSearch")}
        </button>
      </form>
      {found && found.length === 0 ? <p className="m-0 text-[15px] text-[#5f6166]" data-testid="adj-none">{ct(lang, "adjNoMatch")}</p> : null}
      {found && found.length && !who ? (
        <ul className="m-0 grid list-none gap-2 p-0">
          {found.slice(0, 10).map((p) => (
            <li key={p.id}>
              <button type="button" className={`${SECONDARY} w-full break-all`} onClick={() => (setWho(p), setMsg(null))} data-testid="adj-pick" data-email={p.email}>
                {ct(lang, "adjPick", { e: p.email })}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {who ? (
        <form
          className="grid gap-3 rounded-[12px] border border-[#e4dfe1] p-3"
          data-testid="adj-form"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <p className="m-0 break-all text-[15px] font-semibold" data-testid="adj-who">{ct(lang, "adjFor", { e: who.email })}</p>
          <label className="grid gap-1 text-[15px]">
            <span>{ct(lang, "adjAmount")}</span>
            <input className={INPUT} inputMode="text" value={amount} onChange={(e) => setAmount(e.target.value)} aria-invalid={bad || undefined} data-testid="adj-amount" />
            {bad ? <span className={ERR} role="alert">{ct(lang, "adjBad")}</span> : null}
          </label>
          <label className="grid gap-1 text-[15px]">
            <span>{ct(lang, "adjReason")}</span>
            <select className={INPUT} value={reason} onChange={(e) => setReason(e.target.value as AdjustReason)} data-testid="adj-reason">
              {ADJUST_REASONS.map((r) => (
                <option key={r} value={r}>
                  {ct(lang, `r_${r}` as CrKey)}
                </option>
              ))}
            </select>
          </label>
          <span className="flex flex-wrap gap-2">
            <button type="submit" className={PRIMARY} disabled={busy} data-testid="adj-save">
              {ct(lang, "adjSave")}
            </button>
            <button type="button" className={SECONDARY} onClick={() => (setWho(null), setFound(null), setAmount(""), setBad(false))} data-testid="adj-cancel">
              {ct(lang, "admCancel")}
            </button>
          </span>
        </form>
      ) : null}
      {msg ? <p className="m-0 text-[15px]" role="status" data-testid="adj-msg">{msg}</p> : null}
      {err ? <p className={ERR} role="alert" data-testid="adj-error">{err}</p> : null}
      {dialog}
    </section>
  );
}
