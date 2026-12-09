import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { Lang } from "../../lib/types";
import { newId, nowIso, RELATIONSHIPS, type Profile, type Relationship, type Sex } from "../data/model";
import { todayIso, validateProfile, type ProfileErrors } from "../data/validate";
import { computedAge } from "../lib/age";
import type { Key } from "../i18n/strings";
import { navigate } from "../lib/router";
import { useApp } from "../state";
import { BackLink, btnPrimary, btnQuiet, Field, inputCls, Notice, PageTitle } from "../ui/kit";

export default function ProfileForm({ id }: { id?: string }) {
  const { t, db, profiles, reload, setActive, bump, lang, guard } = useApp();
  const existing = id ? profiles.find((p) => p.id === id) : undefined;
  const first = !id && profiles.length === 0;
  // The form starts with the saved values straight away (no empty first frame that typing could
  // race with), and fills in only once per person, so a later reload never overwrites typing.
  const [name, setName] = useState(existing?.name ?? "");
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
  // With a usable date of birth the age is worked out from it on every render (so an old stored age
  // is never shown), and the age field is read-only: the date of birth wins over a typed age.
  const autoAge = computedAge(dob);
  const shownAge = autoAge !== null ? String(autoAge) : age;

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
    const next = el.value;
    // Leaving a usable date (cleared or changed to a wrong one): keep the age that was on screen in
    // the age field, now typeable, so nothing jumps or is lost.
    if (autoAge !== null && computedAge(next) === null) setAge(String(autoAge));
    setDob(next);
    setDobBad(!next && el.validity.badInput);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const now = new Date();
    const fromDob = computedAge(dob, now);
    // The saved age is the one worked out from the date of birth when there is one; pages still work
    // it out again from the date of birth when they show it (displayAge), so it never goes stale.
    const typedAge = age.trim() === "" ? null : Number(age);
    const input = { name: name.trim(), age: fromDob !== null ? fromDob : typedAge, dob: dob || null, relationship, language, sex: sex || null, conditions: conditions.trim(), notes: notes.trim() };
    const errs = validateProfile(input, now);
    if (dobBad && !dob) {
      errs.dob = "err_dob_invalid";
      if (errs.age === "err_age_or_dob") delete errs.age;
    }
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
        if (location.hash === startHash) navigate(first ? "/" : "/family");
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
    <div className="mx-auto max-w-[560px]">
      {!first ? <BackLink to="/family" /> : null}
      <PageTitle sub={first ? t("create_first_intro") : undefined}>{first ? t("create_first_profile") : existing ? t("edit_person") : t("new_person")}</PageTitle>
      {Object.keys(errors).length ? <Notice kind="error">{t("form_has_errors")}</Notice> : null}
      {failed ? <Notice kind="error">{t("storage_unavailable")}</Notice> : null}
      <form onSubmit={submit} noValidate data-testid="profile-form">
        <Field label={t("f_name")} error={err("name")}>
          {(fid, d) => <input id={fid} aria-describedby={d} aria-invalid={!!errors.name} className={inputCls} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={80} data-testid="f-name" />}
        </Field>
        <div className="grid gap-x-4 sm:grid-cols-2">
          <Field label={t("f_age")} error={autoAge !== null ? undefined : err("age")} help={autoAge !== null ? t("age_from_dob_help") : t("f_age_help")}>
            {(fid, d) => (
              <input
                id={fid}
                aria-describedby={d}
                aria-invalid={autoAge === null && !!errors.age}
                readOnly={autoAge !== null}
                className={`${inputCls} read-only:bg-panel`}
                inputMode="numeric"
                value={shownAge}
                onChange={(e) => setAge(e.target.value.replace(/[^\d.-]/g, ""))}
                data-testid="f-age"
              />
            )}
          </Field>
          <Field label={t("f_dob")} error={err("dob")}>
            {(fid, d) => (
              <>
                <input id={fid} type="date" max={todayIso()} aria-describedby={d} aria-invalid={!!errors.dob} className={inputCls} value={dob} onChange={(e) => changeDob(e.target)} onBlur={(e) => setDobBad(!e.target.value && e.target.validity.badInput)} data-testid="f-dob" />
                {/* Always in the page so screen readers announce the age when it appears or changes. */}
                <p aria-live="polite" className={autoAge !== null ? "mt-1 text-[16px] font-semibold text-ink" : "sr-only"} data-testid="age-computed">
                  {autoAge !== null ? t("age_from_dob", { n: autoAge }) : ""}
                </p>
              </>
            )}
          </Field>
        </div>
        <Field label={t("f_relationship")} error={err("relationship")}>
          {(fid, d) => (
            <select id={fid} aria-describedby={d} className={inputCls} value={relationship} onChange={(e) => setRel(e.target.value as Relationship)} data-testid="f-relationship">
              {RELATIONSHIPS.map((r) => (
                <option key={r} value={r}>{t(`rel_${r}` as Key)}</option>
              ))}
            </select>
          )}
        </Field>
        <Field label={t("f_language")}>
          {(fid) => (
            <select id={fid} className={inputCls} value={language} onChange={(e) => setLanguage(e.target.value as Lang)} data-testid="f-language">
              <option value="en">English</option>
              <option value="te">తెలుగు (Telugu)</option>
              <option value="hi">हिन्दी (Hindi)</option>
            </select>
          )}
        </Field>
        <Field label={t("f_sex")} optional>
          {(fid) => (
            <select id={fid} className={inputCls} value={sex} onChange={(e) => setSex(e.target.value as Sex | "")} data-testid="f-sex">
              <option value="">{t("sex_unset")}</option>
              <option value="female">{t("sex_female")}</option>
              <option value="male">{t("sex_male")}</option>
              <option value="other">{t("sex_other")}</option>
            </select>
          )}
        </Field>
        <Field label={t("f_conditions")} optional>
          {(fid) => <input id={fid} className={inputCls} value={conditions} placeholder={t("f_conditions_ph")} onChange={(e) => setConditions(e.target.value)} maxLength={300} data-testid="f-conditions" />}
        </Field>
        <Field label={t("f_notes")} optional>
          {(fid) => <textarea id={fid} className={`${inputCls} min-h-24 py-2`} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} data-testid="f-notes" />}
        </Field>
        <div className="mt-2 flex flex-wrap gap-3">
          <button type="submit" className={btnPrimary} disabled={busy} data-testid="save-profile">
            {t("save")}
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
