import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { Lang } from "../../lib/types";
import { newId, nowIso, RELATIONSHIPS, type Profile, type Relationship, type Sex } from "../data/model";
import { todayIso, validateProfile, type ProfileErrors } from "../data/validate";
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

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const input = { name: name.trim(), age: age.trim() === "" ? null : Number(age), dob: dob || null, relationship, language, sex: sex || null, conditions: conditions.trim(), notes: notes.trim() };
    const errs = validateProfile(input);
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
          <Field label={t("f_age")} error={err("age")} help={t("f_age_help")}>
            {(fid, d) => <input id={fid} aria-describedby={d} aria-invalid={!!errors.age} className={inputCls} inputMode="numeric" value={age} onChange={(e) => setAge(e.target.value.replace(/[^\d.-]/g, ""))} data-testid="f-age" />}
          </Field>
          <Field label={t("f_dob")} error={err("dob")}>
            {(fid, d) => <input id={fid} type="date" max={todayIso()} aria-describedby={d} aria-invalid={!!errors.dob} className={inputCls} value={dob} onChange={(e) => setDob(e.target.value)} data-testid="f-dob" />}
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
