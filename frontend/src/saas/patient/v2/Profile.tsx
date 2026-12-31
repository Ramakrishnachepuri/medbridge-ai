// M10 Phase 2b, Profile (p-profile, p-profile-edit, p-language, p-devices, p-demo): the person's details,
// the people they manage (tap to switch, add a person), and the settings rows: Language, Country for
// emergency numbers, Family and sharing, Privacy, Other devices, Try with sample reports, Sign out. Family
// and sharing and Privacy are their own pages (tabs "sharing" and "privacy" of the Profile group).
import { useContext, useEffect, useState } from "react";
import { TextSizeControl } from "../../shell/textSize";
import { openProfileSettings } from "../../shell/RolesSheet";
import { rt3 } from "../../shell/rolesText";
import { Button, InitialsAvatar, Row, Rows, Sheet, StatusLine } from "../../ds";
import type { Key } from "../../../app/i18n/strings";
import { AccountSecurityCtx } from "../../shell/accountSecurity";
import type { Lang } from "../../shell/i18n";
import { OtherDevicesDialog } from "../../shell/OtherDevices";
import { confirmedCountry, useCountryChoice } from "../../shell/prefs";
import { CountryPicker } from "../AskView";
import { countryName, emergencyNumbers } from "../emergency";
import { errText, useProfileCountry } from "../hooks";
import { blankProfile, type PersonRow, ProfileForm, profileInit } from "../ProfileSection";
import { DeleteFlow } from "../DeleteFlow";
import { RestoreCtx } from "../restoreParts";
import { rt, v1 } from "../restoreText";
import type { ProfileIn, ProfileUnreadable } from "../restoreTypes";
import type { PatientApi, PatientTab } from "../types";
import { vt } from "./text";
import { Badge, H2, Narrow, Screen } from "./ui";
import { useStack } from "./useStack";
import { LEGAL, type LegalDoc, lp, lt } from "../../legal/legalText";
import { LegalArticle } from "../../legal/LegalView";

const SHOW_SAMPLES = __DEMO_ENV__ || __REVIEW_ENV__;
const LANG_NAME: Record<Lang, string> = { en: "English", te: "తెలుగు", hi: "हिंदी" };

type S = { id: "main" } | { id: "edit"; pid?: string; init: ProfileIn; unreadable?: ProfileUnreadable } | { id: "country" } | { id: "legal"; doc: LegalDoc };

export function ProfileTab({ api, people, pid, lang, setLang, tenantId, onPick, onChanged, onNav, onSignOut, from }: { from?: string; api: PatientApi; people: PersonRow[]; pid: string; lang: Lang; setLang: (l: Lang) => void; tenantId?: string; onPick: (id: string) => void; onChanged: (pickId?: string) => void; onNav: (t: PatientTab, sub?: string) => void; onSignOut?: () => void }) {
  const restore = useContext(RestoreCtx);
  const security = useContext(AccountSecurityCtx);
  const nav = useStack<S>([{ id: "main" }]);
  const [sheet, setSheet] = useState(false);
  const [devices, setDevices] = useState(false);
  const [msg, setMsg] = useState<{ ok?: string; err?: string; seq: number }>({ seq: 0 });
  const choice = useCountryChoice();
  const profileCountry = useProfileCountry(api).country;
  const country = confirmedCountry(choice, profileCountry);
  const s = nav.top;
  // Back from Family and sharing or Privacy returns to the row that opened it, focus on it (after the
  // shell has opened the page at its top)
  useEffect(() => {
    const id = from?.startsWith("from:") ? from.slice(5) : null;
    if (!id) return;
    const r = requestAnimationFrame(() => {
      const el = document.querySelector<HTMLElement>(`[data-testid="pa-profile-${id}"]`);
      el?.focus({ preventScroll: true });
      el?.scrollIntoView?.({ block: "center" });
    });
    return () => cancelAnimationFrame(r);
  }, [from]);
  const me = people.find((p) => p.kind !== "dependent") ?? people[0];
  const ageText = (p: PersonRow) => [p.kind === "dependent" && p.relationship ? v1(lang, `rel_${p.relationship}` as Key) : "", p.age !== null && p.age !== undefined ? v1(lang, "age_years", { n: p.age }) : ""].filter(Boolean).join(" · ");
  const edit = async (p: PersonRow) => {
    if (!restore) return;
    try {
      const f = await restore.profile(p.id);
      nav.push({ id: "edit", pid: p.id, ...profileInit(f) });
    } catch (e) {
      setMsg((m) => ({ err: errText(e), seq: m.seq + 1 }));
    }
  };
  if (s.id === "edit" && restore) return <EditPerson lang={lang} s={s} onBack={nav.back} onSaved={(id) => (nav.reset([{ id: "main" }]), setMsg((m) => ({ ok: rt(lang, "prof_saved"), seq: m.seq + 1 })), onChanged(s.pid ? undefined : id))} onDeleted={(name) => (nav.reset([{ id: "main" }]), setMsg((m) => ({ ok: v1(lang, "person_deleted", { name }), seq: m.seq + 1 })), onChanged())} />;
  if (s.id === "country")
    return (
      <Screen title={vt(lang, "country")} onBack={nav.back} lang={lang} testId="pa-country" tab="account">
        <Narrow>
          <CountryPicker lang={lang} choice={choice} profileCountry={profileCountry} />
        </Narrow>
      </Screen>
    );
  // M10 final: the Terms of Use and the Privacy Notice, each its own screen with a back arrow
  if (s.id === "legal")
    return (
      <Screen title={lp(lang, LEGAL[s.doc].title)} onBack={nav.back} lang={lang} testId={`pa-legal-${s.doc}`} tab="account">
        <Narrow>
          <LegalArticle doc={s.doc} lang={lang} onOther={(d) => nav.reset([{ id: "main" }, { id: "legal", doc: d }])} />
        </Narrow>
      </Screen>
    );
  return (
    <Screen title={vt(lang, "profile")} lang={lang} testId="pa-profile" tab="account">
      <Narrow>
        {msg.seq ? <div className="mb-3"><StatusLine ok={msg.ok} err={msg.err} seq={msg.seq} okId="pa-ok" errId="pa-error" /></div> : null}
        {me ? <Row title={me.name} sub={ageText(me) || undefined} lead={<InitialsAvatar name={me.name || "?"} size={52} />} end={restore ? <Button small kind="ghost" onClick={() => void edit(me)} testId="prof-edit">{vt(lang, "edit")}</Button> : null} testId="pa-profile-me" /> : null}
        <H2>{vt(lang, "peopleManage")}</H2>
        <Rows testId="pa-people">
          {[
            ...people.map((p) => (
              <div key={p.id} data-testid="prof-row" data-person-id={p.id}>
                <Row
                  title={<span data-testid="prof-row-name">{p.kind !== "dependent" ? vt(lang, "you", { name: p.name }) : p.name}</span>}
                  sub={ageText(p) || undefined}
                  lead={<InitialsAvatar name={p.name || "?"} light />}
                  end={p.id === pid ? <Badge kind="ok">{vt(lang, "showing")}</Badge> : undefined}
                  onClick={p.id === pid ? () => void edit(p) : () => onPick(p.id)}
                  selected={p.id === pid}
                  testId={p.id === pid ? "prof-current" : "prof-select"}
                />
              </div>
            )),
            restore ? <Row key="add" icon="plus" title={vt(lang, "addPerson")} onClick={() => nav.push({ id: "edit", init: blankProfile("dependent", lang) })} testId="prof-add" /> : null,
          ]}
        </Rows>
        <H2>{vt(lang, "settings")}</H2>
        {/* WS3 (N5.1, N4.1): the text size (A-, A, A+) and My roles, also in the Profile and settings sheet of the top bar */}
        <div className="mb-3"><TextSizeControl lang={lang} testId="pa-profile-text-size" /></div>
        <Rows>
          <Row icon="users" title={rt3(lang, "rolesButton")} sub={rt3(lang, "rolesRowSub")} onClick={openProfileSettings} testId="pa-profile-roles" />
          <Row icon="globe" title={vt(lang, "language")} sub={LANG_NAME[lang]} onClick={() => setSheet(true)} testId="pa-profile-language" />
          <Row icon="alert" title={vt(lang, "country")} sub={country ? `${countryName(country, lang)} · ${emergencyNumbers(country).join(", ")}` : vt(lang, "countryNone")} onClick={() => nav.push({ id: "country" })} testId="pa-profile-country" />
          <div data-nav-open="sharing"><Row icon="users" title={vt(lang, "familySharing")} onClick={() => onNav("sharing")} testId="pa-profile-sharing" /></div>
          <div data-nav-open="privacy"><Row icon="shield" title={vt(lang, "privacy")} onClick={() => onNav("privacy")} testId="pa-profile-privacy" /></div>
          {security ? <Row icon="device" title={vt(lang, "devices")} sub={vt(lang, "devicesSub")} onClick={() => setDevices(true)} testId="pa-profile-devices" /> : null}
          {SHOW_SAMPLES ? <Row icon="flask" title={vt(lang, "samples")} sub={vt(lang, "samplesNote")} onClick={() => onNav("records", "upload")} testId="pa-profile-samples" /> : null}
        </Rows>
        <H2>{lt(lang, "legalHeading")}</H2>
        <Rows testId="pa-profile-legal">
          <Row icon="file" title={lt(lang, "terms")} sub={lt(lang, "termsSub")} onClick={() => nav.push({ id: "legal", doc: "terms" })} testId="pa-profile-terms" />
          <Row icon="book" title={lt(lang, "privacy")} sub={lt(lang, "privacySub")} onClick={() => nav.push({ id: "legal", doc: "privacy" })} testId="pa-profile-privacy-notice" />
        </Rows>
        {onSignOut ? <div className="mt-5"><Button kind="secondary" full icon="logout" onClick={onSignOut} testId="pa-profile-signout">{vt(lang, "signOut")}</Button></div> : null}
      </Narrow>
      {sheet ? (
        <Sheet title={vt(lang, "langSheet")} onClose={() => setSheet(false)} lang={lang} testId="pa-lang-sheet">
          <div className="grid gap-2.5" role="radiogroup" aria-label={vt(lang, "language")}>
            {(["en", "te", "hi"] as const).map((l) => (
              <label key={l} className="flex min-h-12 cursor-pointer items-center gap-3 rounded-[12px] border border-[#e4dfe1] px-3.5 py-2.5 has-[:checked]:border-[#800020]" lang={l}>
                <span className="flex-1 text-[16px] font-semibold">{LANG_NAME[l]}{l !== "en" ? <span className="block text-[14px] font-normal text-[#5f6166]">{l === "te" ? "Telugu" : "Hindi"}</span> : null}</span>
                <input type="radio" name="pa-lang" className="h-5 w-5 accent-[#800020]" checked={lang === l} onChange={() => setLang(l)} data-testid={`pa-lang-${l}`} />
              </label>
            ))}
          </div>
          <div className="mt-4"><Button full onClick={() => setSheet(false)} testId="pa-lang-done">{vt(lang, "done")}</Button></div>
        </Sheet>
      ) : null}
      {devices && security ? <OtherDevicesDialog api={security} lang={lang} tenantId={tenantId} onClose={() => setDevices(false)} /> : null}
    </Screen>
  );
}

function EditPerson({ lang, s, onBack, onSaved, onDeleted }: { lang: Lang; s: { pid?: string; init: ProfileIn; unreadable?: ProfileUnreadable }; onBack: () => void; onSaved: (id: string) => void; onDeleted: (name: string) => void }) {
  const restore = useContext(RestoreCtx)!;
  const [del, setDel] = useState(false);
  return (
    <Screen title={s.pid ? vt(lang, "editDetails") : vt(lang, "addPerson")} onBack={onBack} lang={lang} testId="pa-profile-edit" tab="account">
      <Narrow>
        <ProfileForm key={s.pid ?? "new"} api={restore} lang={lang} init={s.init} unreadable={s.unreadable} pid={s.pid} onCancel={onBack} onSaved={onSaved} />
        {s.pid && s.init.kind === "dependent" ? <div className="mt-4"><Button kind="ghost" icon="trash" onClick={() => setDel(true)} testId="prof-delete">{v1(lang, "delete")}</Button></div> : null}
      </Narrow>
      {del && s.pid ? (
        <DeleteFlow
          what={{ kind: "person" }}
          name={s.init.name}
          lang={lang}
          onCancel={() => setDel(false)}
          onDone={async (word) => {
            await restore.erasePerson(s.pid!, word);
            setDel(false);
            onDeleted(s.init.name);
          }}
          testId="prof-delete-confirm"
        />
      ) : null}
    </Screen>
  );
}
