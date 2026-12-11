import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { Lang } from "../../lib/types";
import { newId, nowIso, RELATIONSHIPS, type Profile, type Relationship, type Sex } from "../data/model";
import { todayIso, validateProfileForm, type ProfileErrors } from "../data/validate";
import { MAX_AGE } from "../lib/age";
import { computedAge } from "../lib/age";
import type { Key } from "../i18n/strings";
import { navigate } from "../lib/router";
import { useApp } from "../state";
import { BackLink, btnPrimary, btnQuiet, Field, inputCls, Notice, PageTitle } from "../ui/kit";

/** Earliest date of birth the date picker offers (MAX_AGE years ago), as YYYY-MM-DD. */
function minDob(now = new Date()): string {
  const t = todayIso(now);
  return `${Number(t.slice(0, 4)) - MAX_AGE - 1}-${t.slice(5)}`;
}

// The profile form. Date of birth comes first and is the only age input: the age is worked out from
// it and shown read-only. `next` is where onboarding goes once the first profile is saved.
export default function ProfileForm({ id, next }: { id?: string; next?: string }) {
  const { t, db, profiles, reload, setActive, bump, lang, guard } = useApp();
  const existing = id ? profiles.find((p) => p.id === id) : undefined;
  const first = !id && profiles.length === 0;
  // The form starts with the saved values straight away (no empty first frame that typing could
  // race with), and fills in only once per person, so a later reload never overwrites typing.
  const [name, setName] = useState(existing?.name ?? "");
  // An older profile saved with an age and no date of birth keeps that age until a date is added.
  const [age, setAge] = useState(existing && existing.age !== null ? String(existing.age) : "");
  const [dob, setDob] = useState(existing?.dob ?? "");
  const [relationship, setRel] = useState<Relationship>(existing?.relationship ?? (first ? "self" : "mother"));
  const [language, setLanguage] = useState<Lang>(existing?.language ?? lang);
  const [sex, setSex] = useState<Sex | "">(existing?.sex ?? "");
  const [conditions, setConditions] = useState(existing?.conditions ?? "");
  const [notes, setNotes] = useState(existing?.notes ?? "");
  const [errors, setErrors] = useState<ProfileErrors>({});
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const filledFor = useRef<string | null>(existing?.id ?? null);
  // A half-typed date in a date field has an empty value; the browser flags it as bad input.
  const [dobBad, setDobBad] = useState(false);
  // The age is worked out from the date of birth on every render (so an old stored age is never
  // shown) and is never typed. Without a usable date it stays empty (or an older profile's saved age).
  const autoAge = computedAge(dob);
  const legacyAge = !dob && existing && existing.age !== null && !existing.dob ? age : "";
  const shownAge = autoAge !== null ? String(autoAge) : legacyAge;

  useEffect(() => {
    if (!existing || filledFor.current === existing.id) return;
    filledFor.current = existing.id;
    setName(existing.name);
    setAge(existing.age === null ? "" : String(existing.age));
    setDob(existing.dob ?? "");
    setRel(existing.relationship);
    setLanguage(existing.language);
    setSex(existing.sex ?? "");
    setConditions(existing.conditions);
    setNotes(existing.notes);
  }, [existing]);

  if (id && !existing) return <Notice kind="error">{t("not_found_page")}</Notice>;

  const changeDob = (el: HTMLInputElement) => {
    const v = el.value;
    setDob(v);
    setDobBad(!v && el.validity.badInput);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const now = new Date();
    const fromDob = computedAge(dob, now);
    // The saved age is the one worked out from the date of birth when there is one; pages still work
    // it out again from the date of birth when they show it (displayAge), so it never goes stale.
    const keptAge = legacyAge.trim() === "" ? null : Number(legacyAge);
    const input = { name: name.trim(), age: fromDob !== null ? fromDob : keptAge, dob: dob || null, relationship, language, sex: sex || null, conditions: conditions.trim(), notes: notes.trim() };
    const errs = validateProfileForm(input, { dobUnreadable: dobBad, legacyAge: keptAge !== null }, now);
    // Render the errors now and move focus to the first wrong field inside this submit, not in a later
    // animation frame: a late frame could pull focus back to the name field while the person (or a
    // test) is already typing in the next field, and in Safari focus() selects the field's text, so
    // the typing replaced the name (CI 48247482048, iPad).
    flushSync(() => setErrors(errs));
    if (Object.keys(errs).length) {
      (document.querySelector("[aria-invalid=true]") as HTMLElement | null)?.focus();
      return;
    }
    setBusy(true);
    setFailed(false);
    const startHash = location.hash;
    // The whole save (write, reload, select) finishes before any navigation: the layout blocks taps
    // while it runs, so the next page always sees the new person as the selected one.
    await guard(async () => {
      try {
        const p: Profile = existing ? { ...existing, ...input, updatedAt: nowIso() } : { id: newId(), ...input, createdAt: nowIso(), updatedAt: nowIso() };
        await db.putProfile(p);
        await reload();
        if (!existing || first) setActive(p.id);
        bump();
        // If the person pressed Back while saving, stay where they went.
        if (location.hash === startHash) navigate(first ? next ?? "/" : "/family");
      } catch {
        setFailed(true);
      } finally {
        setBusy(false);
      }
    });
    setBusy(false);
  };
  const err = (k: keyof ProfileErrors) => (errors[k] ? t(errors[k] as Key) : undefined);

  return (
    <div className="mx-auto max-w-[560px]" data-testid={first ? "onboarding" : undefined}>
      {!first ? <BackLink to="/family" /> : null}
      <PageTitle sub={first ? t("create_first_intro") : undefined}>{first ? t("create_first_profile") : existing ? t("edit_person") : t("new_person")}</PageTitle>
      {Object.keys(errors).length ? <Notice kind="error">{t("form_has_errors")}</Notice> : null}
      {failed ? <Notice kind="error">{t("storage_unavailable")}</Notice> : null}
      <form onSubmit={submit} noValidate data-testid="profile-form" className="rounded-[16px] border border-line bg-white p-4 md:p-5">
        <Field compact label={t("f_name")} error={err("name")}>
          {(fid, d) => <input id={fid} aria-describedby={d} aria-invalid={!!errors.name} className={inputCls} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={80} data-testid="f-name" />}
        </Field>
        <div className="grid grid-cols-[minmax(0,1fr)_6.5rem] gap-x-3 sm:grid-cols-[minmax(0,1fr)_9rem]">
          <Field compact label={t("f_dob")} error={err("dob")} help={errors.dob ? undefined : t("f_age_help")}>
            {(fid, d) => (
              <input id={fid} type="date" min={minDob()} max={todayIso()} required aria-describedby={d} aria-invalid={!!errors.dob} className={inputCls} value={dob} onChange={(e) => changeDob(e.target)} onBlur={(e) => setDobBad(!e.target.value && e.target.validity.badInput)} data-testid="f-dob" />
            )}
          </Field>
          <Field compact label={t("f_age")}>
            {(fid, d) => (
              <>
                <input id={fid} aria-describedby={d} readOnly aria-readonly="true" className={`${inputCls} bg-panel`} value={shownAge} data-testid="f-age" />
                {/* Always in the page so screen readers announce the age when it appears or changes. */}
                <p aria-live="polite" className="sr-only" data-testid="age-computed">
                  {autoAge !== null ? t("age_from_dob", { n: autoAge }) : ""}
                </p>
              </>
            )}
          </Field>
        </div>
        <div className="grid gap-x-3 sm:grid-cols-2">
          <Field compact label={t("f_relationship")} error={err("relationship")}>
            {(fid, d) => (
              <select id={fid} aria-describedby={d} className={inputCls} value={relationship} onChange={(e) => setRel(e.target.value as Relationship)} data-testid="f-relationship">
                {RELATIONSHIPS.map((r) => (
                  <option key={r} value={r}>{t(`rel_${r}` as Key)}</option>
                ))}
              </select>
            )}
          </Field>
          <Field compact label={t("f_language")}>
            {(fid) => (
              <select id={fid} className={inputCls} value={language} onChange={(e) => setLanguage(e.target.value as Lang)} data-testid="f-language">
                <option value="en">English</option>
                <option value="te">తెలుగు (Telugu)</option>
                <option value="hi">हिन्दी (Hindi)</option>
              </select>
            )}
          </Field>
          <Field compact label={t("f_sex")} optional>
            {(fid) => (
              <select id={fid} className={inputCls} value={sex} onChange={(e) => setSex(e.target.value as Sex | "")} data-testid="f-sex">
                <option value="">{t("sex_unset")}</option>
                <option value="female">{t("sex_female")}</option>
                <option value="male">{t("sex_male")}</option>
                <option value="other">{t("sex_other")}</option>
              </select>
            )}
          </Field>
          <Field compact label={t("f_conditions")} optional>
            {(fid) => <input id={fid} className={inputCls} value={conditions} placeholder={t("f_conditions_ph")} onChange={(e) => setConditions(e.target.value)} maxLength={300} data-testid="f-conditions" />}
          </Field>
        </div>
        <Field compact label={t("f_notes")} optional>
          {(fid) => <textarea id={fid} className={`${inputCls} min-h-20 py-2`} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} data-testid="f-notes" />}
        </Field>
        <div className="flex flex-wrap gap-3">
          <button type="submit" className={btnPrimary} disabled={busy} data-testid="save-profile">
            {first ? t("save_and_continue") : t("save")}
          </button>
          {!first ? (
            <button type="button" className={btnQuiet} onClick={() => history.back()}>
              {t("cancel")}
            </button>
          ) : null}
        </div>
      </form>
    </div>
  );
}
