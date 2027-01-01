// M9 restore WP-P (rows 6, 7, and the screen for 39): make and edit a profile with the v1.1.1 rules
// (a name; a date of birth or an age, the date of birth wins; no future date; 0 to 120 years;
// relationship, language, optional sex, conditions and notes), family profiles a guardian looks after
// for people without their own account, the person switcher, and deleting one person (WP-D erases it in
// the database). The database (0020) decides who may read or change a profile.
import { useContext, useState } from "react";
import { validateProfile } from "../../app/data/validate";
import { ageClock, ageYears } from "../shell/age";
import type { Key } from "../../app/i18n/strings";
import { bDanger, bPrimary, bQuiet, input } from "../clinical/brand";
import { Avatar } from "../admin/Avatar";
import { DeleteFlow } from "./DeleteFlow";
import { Box, errText, Msg, RestoreCtx } from "./restoreParts";
import { rt, v1 } from "./restoreText";
import { type ProfileFull, type ProfileIn, type ProfileUnreadable, RELATIONSHIPS, type RestoreApi } from "./restoreTypes";
import type { Lang, Profile } from "./types";

export type PersonRow = Profile & { kind?: "self" | "dependent"; relationship?: string; age?: number | null };
export const blankProfile = (kind: "self" | "dependent", lang: Lang): ProfileIn => ({ kind, name: "", dob: "", age: null, relationship: kind === "self" ? "self" : "mother", language: lang, sex: "", in_india: true, conditions: "", notes: "" });

/** The form values and the unreadable marks of one stored profile (M10 final: an older-shaped name or
 * notes value reads blank; the form says so and never writes over it without the person's choice). */
export function profileInit(full: ProfileFull): { init: ProfileIn; unreadable?: ProfileUnreadable } {
  const init: ProfileIn = { kind: full.kind, name: full.name, dob: full.dob, age: full.age, relationship: full.relationship, language: full.language, sex: full.sex, in_india: full.in_india, conditions: full.conditions, notes: full.notes };
  const name = !!full.name_unreadable;
  const notes = !!full.notes_unreadable;
  return name || notes ? { init, unreadable: { name, notes } } : { init };
}

/** Client checks with the v1 validator (app/data/validate.ts) on the India day (shell/age.ts); the database checks again. */
export function profileErrors(p: ProfileIn, now: Date = new Date()): Record<string, Key> {
  const e = validateProfile({ name: p.name, age: p.age, dob: p.dob || null, relationship: p.relationship, language: p.language, sex: p.sex || null, conditions: p.conditions, notes: p.notes }, ageClock(now));
  const out: Record<string, Key> = {};
  for (const [k, v] of Object.entries(e)) if (v) out[k] = v as Key;
  if (p.kind === "dependent" && p.relationship === "self") out.relationship = "err_relationship";
  return out;
}

export function ProfileForm({ api, lang, init, pid, onSaved, onCancel, first = false, unreadable }: { api: RestoreApi; lang: Lang; init: ProfileIn; pid?: string; onSaved: (id: string) => void; onCancel?: () => void; first?: boolean; unreadable?: ProfileUnreadable }) {
  const [f, setF] = useState<ProfileIn>(init);
  const [replace, setReplace] = useState(false);
  const stuck = !!pid && !!unreadable && (unreadable.name || unreadable.notes);
  const [errs, setErrs] = useState<Record<string, Key>>({});
  const [fail, setFail] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const age = ageYears(f.dob);
  const err = (k: string) => (errs[k] ? <span role="alert" className="text-[15px] text-danger" data-testid={`prof-err-${k}`}>{v1(lang, errs[k])}</span> : null);
  const opt = <span className="font-normal text-muted">({v1(lang, "optional")})</span>;
  const save = async () => {
    // M16 UAT-01: a valid date of birth always gives the age that is saved (never a stale typed age)
    const f2 = age !== null ? { ...f, age } : f;
    const e = profileErrors(f2);
    setErrs(e);
    setFail(null);
    if (Object.keys(e).length) return;
    if (stuck && !replace) return setFail(rt(lang, "prof_replace_needed"));
    setBusy(true);
    try {
      if (pid) {
        await api.updateProfile(pid, stuck ? { ...f2, replace_unreadable: true } : f2);
        onSaved(pid);
      } else onSaved((await api.createProfile(f2)).id);
    } catch (x) {
      setFail(errText(x));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="grid gap-3 rounded-[12px] border-2 border-brand-600 p-3" noValidate onSubmit={(e) => (e.preventDefault(), void save())} data-testid="prof-form">
      {!pid && !first ? (
        <fieldset className="grid gap-1">
          <legend className="font-semibold">{rt(lang, "prof_whose")}</legend>
          {(["dependent", "self"] as const).map((k) => (
            <label key={k} className="flex min-h-11 items-center gap-2">
              <input type="radio" name="prof-kind" checked={f.kind === k} onChange={() => setF({ ...f, kind: k, relationship: k === "self" ? "self" : f.relationship === "self" ? "mother" : f.relationship })} data-testid={`prof-kind-${k}`} />
              {rt(lang, k === "self" ? "prof_mine" : "prof_dependent")}
            </label>
          ))}
        </fieldset>
      ) : null}
      {stuck ? (
        <div className="grid gap-2 rounded-[12px] border border-brand-600 bg-brand-50 p-3 text-[15px]" role="status" data-testid="prof-unreadable">
          <strong>{rt(lang, "prof_unreadable_title")}</strong>
          {unreadable!.name ? <span data-testid="prof-unreadable-name">{rt(lang, "prof_unreadable_name")}</span> : null}
          {unreadable!.notes ? <span data-testid="prof-unreadable-notes">{rt(lang, "prof_unreadable_notes")}</span> : null}
          <span>{rt(lang, "prof_unreadable_keep")}</span>
          <label className="flex min-h-11 items-center gap-2 font-semibold"><input type="checkbox" className="h-5 w-5" checked={replace} onChange={(e) => (setReplace(e.target.checked), setFail(null))} data-testid="prof-replace-unreadable" />{rt(lang, "prof_replace_unreadable")}</label>
        </div>
      ) : null}
      <label className="grid gap-1"><span className="font-semibold">{v1(lang, "f_name")}</span><input className={input} value={f.name} maxLength={60} aria-invalid={!!errs.name} onChange={(e) => setF({ ...f, name: e.target.value })} data-testid="prof-name" />{err("name")}</label>
      {/* Pilot UAT-12 (owner, 2026-12-28): the two boxes of a row share its tracks (subgrid: label, box, help), so a
          date of birth's help line or a label on two lines never stretches the other box; content-start keeps the
          boxes at their own height where the columns stack (phones) or subgrid is missing. */}
      <div className={PAIR3}>
        <label className={CELL3}><span className="font-semibold">{v1(lang, "f_dob")}</span><input type="date" className={input} value={f.dob} aria-invalid={!!errs.dob} onChange={(e) => { const dob = e.target.value; const a = ageYears(dob); setF({ ...f, dob, age: a !== null ? a : f.age }); }} data-testid="prof-dob" />
          {age !== null || errs.dob ? <span className="grid content-start gap-1">{age !== null ? <span id="prof-age-from-dob" className="text-[14px] text-muted" data-testid="prof-age-from-dob">{v1(lang, "age_from_dob", { n: age })}</span> : null}{err("dob")}</span> : null}</label>
        <label className={CELL3}><span className="font-semibold">{rt(lang, "prof_or_age")}</span>{/* M16 UAT-01: filled in and read-only while the date of birth is valid; typed by hand only without one */}
          <input inputMode="numeric" className={`${input}${age !== null ? " bg-[#f6f4f5]" : ""}`} value={age !== null ? String(age) : (f.age ?? "")} readOnly={age !== null} aria-readonly={age !== null} aria-describedby={age !== null ? "prof-age-from-dob" : undefined} aria-invalid={!!errs.age} onChange={(e) => age === null && setF({ ...f, age: e.target.value.trim() === "" ? null : Number(e.target.value) })} data-testid="prof-age" data-from-dob={age !== null ? "true" : "false"} />{err("age")}</label>
      </div>
      <p className="m-0 text-[14px] text-muted">{rt(lang, "prof_dob_wins")}</p>
      {f.kind === "dependent" ? (
        <label className="grid gap-1"><span className="font-semibold">{v1(lang, "f_relationship")}</span>
          <select className={input} value={f.relationship} onChange={(e) => setF({ ...f, relationship: e.target.value as ProfileIn["relationship"] })} data-testid="prof-relationship">
            {RELATIONSHIPS.filter((r) => r !== "self").map((r) => <option key={r} value={r}>{v1(lang, `rel_${r}` as Key)}</option>)}
          </select>{err("relationship")}</label>
      ) : null}
      <div className={PAIR2}>
        <label className={CELL2}><span className="font-semibold">{v1(lang, "f_language")}</span>
          <select className={input} value={f.language} onChange={(e) => setF({ ...f, language: e.target.value as Lang })} data-testid="prof-language">
            <option value="en">English</option><option value="te">తెలుగు</option><option value="hi">हिन्दी</option>
          </select></label>
        <label className={CELL2}><span className="font-semibold">{v1(lang, "f_sex")} {opt}</span>
          <select className={input} value={f.sex} onChange={(e) => setF({ ...f, sex: e.target.value as ProfileIn["sex"] })} data-testid="prof-sex">
            <option value="">{v1(lang, "sex_unset")}</option><option value="female">{v1(lang, "sex_female")}</option><option value="male">{v1(lang, "sex_male")}</option><option value="other">{v1(lang, "sex_other")}</option>
          </select></label>
      </div>
      <label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={f.in_india} onChange={(e) => setF({ ...f, in_india: e.target.checked })} data-testid="prof-in-india" />{rt(lang, "prof_in_india")}</label>
      <label className="grid gap-1"><span className="font-semibold">{v1(lang, "f_conditions")} {opt}</span><input className={input} value={f.conditions} maxLength={300} placeholder={v1(lang, "f_conditions_ph")} onChange={(e) => setF({ ...f, conditions: e.target.value })} data-testid="prof-conditions" /></label>
      <label className="grid gap-1"><span className="font-semibold">{v1(lang, "f_notes")} {opt}</span><input className={input} value={f.notes} maxLength={300} onChange={(e) => setF({ ...f, notes: e.target.value })} data-testid="prof-notes" /></label>
      {Object.keys(errs).length ? <p className="m-0 text-danger" role="alert">{v1(lang, "form_has_errors")}</p> : null}
      <Msg err={fail} />
      <span className="flex flex-wrap gap-2">
        <button type="submit" className={bPrimary} disabled={busy} data-testid="prof-save">{first ? v1(lang, "save_and_continue") : v1(lang, "save")}</button>
        {onCancel ? <button type="button" className={bQuiet} onClick={onCancel} data-testid="prof-cancel">{v1(lang, "cancel")}</button> : null}
      </span>
    </form>
  );
}

/** First sign-in with no profile: make one (records start empty). */
/** Pilot UAT-12: two fields side by side from the sm width, each label using the row's own tracks (label, box and,
 * for PAIR3, a help or error line), so both boxes keep one height and their tops line up whatever the words. */
const PAIR3 = "grid gap-3 sm:grid-cols-2 sm:grid-rows-[auto_auto_auto] sm:gap-y-1";
const CELL3 = "grid content-start gap-1 sm:row-span-3 sm:grid-rows-subgrid";
const PAIR2 = "grid gap-3 sm:grid-cols-2 sm:grid-rows-[auto_auto] sm:gap-y-1";
const CELL2 = "grid content-start gap-1 sm:row-span-2 sm:grid-rows-subgrid";

export function FirstProfile({ lang, onDone }: { lang: Lang; onDone: (id: string) => void }) {
  const api = useContext(RestoreCtx);
  if (!api) return null;
  return (
    <Box title={rt(lang, "prof_first_title")} testId="prof-first">
      <p className="m-0">{rt(lang, "prof_first_intro")}</p>
      <ProfileForm api={api} lang={lang} init={blankProfile("self", lang)} onSaved={onDone} first />
    </Box>
  );
}

/** "Showing records for": only when the person has more than one profile. */
export function PersonSwitcher({ people, pid, lang, onPick }: { people: PersonRow[]; pid: string; lang: Lang; onPick: (id: string) => void }) {
  if (people.length < 2) return null;
  return (
    <label className="flex flex-wrap items-center gap-2 rounded-[12px] border border-brand-200 bg-white p-2" data-testid="pa-person-switch">
      <span className="font-semibold">{rt(lang, "prof_showing")}</span>
      <select className={`${input} w-auto min-w-[220px]`} value={pid} onChange={(e) => onPick(e.target.value)} data-testid="pa-person">
        {people.map((p) => <option key={p.id} value={p.id}>{p.name}{p.kind === "dependent" && p.relationship ? ` (${v1(lang, `rel_${p.relationship}` as Key)})` : ""}</option>)}
      </select>
    </label>
  );
}

/** Profiles on the Family and sharing tab: edit, add family profiles, switch, delete one person. */
export function ProfileSection({ people, pid, lang, onPick, onChanged }: { people: PersonRow[]; pid: string; lang: Lang; onPick: (id: string) => void; onChanged: (pickId?: string) => void }) {
  const api = useContext(RestoreCtx);
  const [form, setForm] = useState<{ pid?: string; init: ProfileIn; unreadable?: ProfileUnreadable } | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [fail, setFail] = useState<string | null>(null);
  const [del, setDel] = useState<PersonRow | null>(null);
  if (!api) return null;
  const hasSelf = people.some((p) => p.kind !== "dependent");
  const edit = async (p: PersonRow) => {
    setOk(null);
    try {
      const full = await api.profile(p.id);
      setForm({ pid: p.id, ...profileInit(full) });
    } catch (e) {
      setFail(errText(e));
    }
  };
  return (
    <Box title={rt(lang, "prof_title")} testId="prof-section">
      <p className="m-0 text-[15px]">{rt(lang, "prof_intro")}</p>
      <Msg ok={ok} err={fail} />
      <ul className="m-0 grid list-none gap-2 p-0">
        {people.map((p) => (
          <li key={p.id} className={`flex flex-wrap items-center justify-between gap-2 rounded-[12px] border p-3 ${p.id === pid ? "border-brand-600" : "border-brand-200"}`} data-testid="prof-row">
            <span className="flex items-center gap-3">
              <Avatar name={p.name || "?"} />
              <span className="grid">
                <span className="font-semibold" data-testid="prof-row-name">{p.name}</span>
                <span className="text-[14px] text-muted">{[p.kind === "dependent" ? `${v1(lang, `rel_${p.relationship ?? "other"}` as Key)}, ${rt(lang, "prof_look_after")}` : rt(lang, "prof_you"), p.age !== null && p.age !== undefined ? v1(lang, "age_years", { n: p.age }) : ""].filter(Boolean).join(", ")}</span>
              </span>
            </span>
            <span className="flex flex-wrap gap-2">
              {p.id === pid ? <span className="self-center text-[14px] font-semibold text-brand-600">{v1(lang, "active_person")}</span> : <button type="button" className={bQuiet} onClick={() => onPick(p.id)} data-testid="prof-select">{v1(lang, "select_person")}</button>}
              <button type="button" className={bQuiet} onClick={() => void edit(p)} data-testid="prof-edit">{v1(lang, "edit_person")}</button>
              <button type="button" className={bDanger} onClick={() => setDel(p)} data-testid="prof-delete">{v1(lang, "delete")}</button>
            </span>
          </li>
        ))}
      </ul>
      {form ? (
        <ProfileForm key={form.pid ?? "new"} api={api} lang={lang} init={form.init} unreadable={form.unreadable} pid={form.pid} onCancel={() => setForm(null)} onSaved={(id) => (setForm(null), setOk(rt(lang, "prof_saved")), onChanged(form.pid ? undefined : id))} />
      ) : (
        <span className="flex flex-wrap gap-2">
          <button type="button" className={bPrimary} onClick={() => (setOk(null), setForm({ init: blankProfile("dependent", lang) }))} data-testid="prof-add">+ {rt(lang, "prof_add_dep")}</button>
          {!hasSelf ? <button type="button" className={bQuiet} onClick={() => setForm({ init: blankProfile("self", lang) })} data-testid="prof-add-self">{rt(lang, "prof_add_self")}</button> : null}
        </span>
      )}
      {del ? (
        <DeleteFlow
          what={{ kind: "person" }}
          name={del.name}
          lang={lang}
          onCancel={() => setDel(null)}
          onDone={async (word) => {
            const p = del;
            await api.erasePerson(p.id, word);
            setDel(null);
            setOk(v1(lang, "person_deleted", { name: p.name }));
            onChanged();
          }}
          testId="prof-delete-confirm"
        />
      ) : null}
    </Box>
  );
}
