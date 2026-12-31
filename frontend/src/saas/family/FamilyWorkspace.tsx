// M10 Phase 2b: the family member's workspace in the redesign (mockups f-home, f-person, f-records,
// f-records-manage, f-switch-person, f-visits, f-updates; NAVIGATION-MAP.md section 3). People (the people
// who share with you and invitations) > a person (what they share, rows that open what they allow, locked
// rows that say why, Stop helping) > their reports (view, or add when allowed) or booking or care plan.
// Visits (India time and your time), Updates, Profile (language, devices, sign out).
// Every rule is still the server's: a family member sees and does only what the person shares (0014), and
// cannot delete the person's data (U37, nothing here offers it). Opening a person reads their record once,
// which the person sees in their access history.
import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from "react";
import { BackHeader, Button, Chip, EmptyState, InitialsAvatar, LoadingState, Note, Row, Rows, SectionHeader, Sheet, Tag } from "../ds";
import { DsIcon } from "../ds";
import { TextSizeControl } from "../shell/textSize";
import { openProfileSettings } from "../shell/RolesSheet";
import { rt3 } from "../shell/rolesText";
import { BookingsView, RecordsView } from "../patient/PatientWorkspace";
import { useAction, useLoad } from "../patient/hooks";
import { istText, localText } from "../patient/logic";
import { pt } from "../patient/ptText";
import { tp } from "../patient/i18n";
import type { Lang, PatientApi, Person, Records } from "../patient/types";
import { OtherDevicesButton } from "../shell/OtherDevices";
import { AccountExtrasButton } from "../auth/AccountExtras";
import { fmtWhen } from "../shell/format";
import type { InAppNotice } from "../types";
import { REVEAL_MARGIN, revealPageTop } from "../ui/reveal";
import { ft, shareWords } from "./famText";
import { dsT } from "../ds/dsText";
import { LEGAL, type LegalDoc, lp, lt } from "../legal/legalText";
import { LegalArticle } from "../legal/LegalView";
import { useLibraryServed } from "../records/served";
import { RecordsLibrary } from "../records/Library";
import { canOf } from "../records/logic";
import { rt } from "../records/text";
import type { CreditsApi } from "../credits/api";
import { MyCredits } from "../credits/MyCredits";
import { ct } from "../credits/text";
import type { MessagingApi } from "../messaging/api";
import { PatientMessages } from "../messaging/PatientMessages";

const SUB_TITLE = "fam-sub-title"; // the subpage heading (the shell's page heading is hidden while a person is open)
const whoOf = (p: Person, lang: Lang) => p.name ?? (p.status === "invited" ? pt(lang, "someoneInvited") : pt(lang, "nameNotShared"));

/** India time first, then the viewer's own clock when it differs (family abroad, NAVIGATION-MAP rule). */
export function FamWhen({ iso, lang }: { iso: string; lang: Lang }) {
  const here = localText(iso);
  return (
    <span className="grid">
      <span>{istText(iso)} {ft(lang, "indiaTime")}</span>
      {here ? <span className="text-[14px] text-[#5f6166]" data-testid="pa-local-time">{ft(lang, "yourTime", { t: here })}</span> : null}
    </span>
  );
}

/** A row that cannot be opened: what is not shared or not allowed, with the reason (f-person). */
function LockedRow({ title, why, testId }: { title: string; why: string; testId: string }) {
  return <Row title={title} sub={why} icon="lock" dim testId={testId} end={null} />;
}

type Part = "rows" | "records" | "care" | "book" | "library" | "messages";

// ---------------------------------------------------------------- People (f-home) and a person (f-person)
export function FamilyPeople({ api, lang, name, care, onSubpage, messaging }: { api: PatientApi; lang: Lang; name: string; care?: (p: Person) => React.ReactNode; onSubpage: (open: boolean) => void; messaging?: MessagingApi }) {
  const [people, err, reload] = useLoad<Person[]>(() => api.people(), [api]);
  const { run, banner } = useAction(reload);
  const [openId, setOpenId] = useState<string | null>(null);
  const [part, setPart] = useState<Part>("rows");
  const [moves, setMoves] = useState(0);
  const go = useCallback((id: string | null, p: Part = "rows") => (setOpenId(id), setPart(p), setMoves((n) => n + 1)), []);
  const person = people?.find((p) => p.id === openId && p.status === "active") ?? null;
  useEffect(() => onSubpage(Boolean(person)), [person, onSubpage]);
  // Every move to a person or one of their parts opens it at its top, focus on its heading (FUNC-05 rule).
  useLayoutEffect(() => {
    if (moves) revealPageTop(document.getElementById(SUB_TITLE) ? SUB_TITLE : "ws-page-title");
  }, [moves]);
  if (!people) return err ? <Note alert icon="alert">{err}</Note> : <LoadingState lang={lang} />;
  if (person)
    return (
      <PersonPage
        api={api}
        p={person}
        lang={lang}
        part={part}
        people={people}
        onPart={(x) => go(person.id, x)}
        onPerson={(id) => go(id)}
        onBack={() => go(null)}
        care={care?.(person)}
        messaging={messaging}
        onLeave={() => (go(null), void run(() => api.revokeLink(person.id), pt(lang, "stoppedHelping")))}
      />
    );
  const active = people.filter((p) => p.status === "active");
  const invited = people.filter((p) => p.status === "invited");
  return (
    <div className="grid gap-2" data-testid="ws-family-home" data-name={name}>
      {banner}
      {people.length === 0 ? <EmptyState icon="users" text={ft(lang, "noneYet")} testId="fam-empty" /> : null}
      {active.length ? (
        <section aria-labelledby="fam-care-for">
          <SectionHeader id="fam-care-for" title={ft(lang, "careFor")} />
          <ul className="m-0 grid list-none gap-2.5 p-0">
            {active.map((p) => (
              <li key={p.id} className="min-w-0" data-testid="family-row">
                <button type="button" className="flex w-full min-w-0 items-center gap-3 rounded-[12px] border border-[#e4dfe1] bg-white px-3.5 py-[13px] text-left text-[#1f1f22] hover:border-[#800020] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#800020]" onClick={() => go(p.id)} data-testid="fam-open">
                  <InitialsAvatar name={whoOf(p, lang)} />
                  <span className="grid min-w-0 flex-1 gap-0.5">
                    <span className="flex flex-wrap items-center gap-2"><span className="text-[17px] font-bold" data-testid="fam-name">{whoOf(p, lang)}</span><span data-testid="fam-status"><Tag kind="ok">{pt(lang, "active")}</Tag></span></span>
                    <span className="text-[14px] text-[#5f6166]" data-testid="pa-can-see">{pt(lang, "youAreTheir", { rel: p.relationship })}{p.is_nri ? pt(lang, "livingAbroad") : ""} · {ft(lang, "shares", { list: shareWords(lang, p.scopes).join(", ") })}</span>
                    {p.next_appointment ? <span className="text-[14px] text-[#1f1f22]" data-testid="fam-next">{ft(lang, "nextVisitAt", { when: `${istText(p.next_appointment.starts_at)} ${ft(lang, "indiaTime")}` })}</span> : null}
                  </span>
                  <span className="text-[#5f6166]"><DsIcon name="chevr" size={22} /></span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {invited.length ? (
        <section aria-labelledby="fam-invites">
          <SectionHeader id="fam-invites" title={ft(lang, "invitations")} />
          <ul className="m-0 grid list-none gap-2.5 p-0">
            {invited.map((p) => (
              <li key={p.id} className="grid gap-3 rounded-[12px] border border-[#e4dfe1] bg-white px-3.5 py-[13px]" data-testid="family-row">
                <span className="flex min-w-0 items-center gap-3">
                  <InitialsAvatar name={whoOf(p, lang)} light />
                  <span className="grid min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2"><span className="text-[16px] font-semibold" data-testid="fam-name">{p.name ? ft(lang, "invitedYou", { who: p.name }) : pt(lang, "someoneInvited")}</span><span data-testid="fam-status"><Tag kind="brand">{pt(lang, "invitation")}</Tag></span></span>
                    <span className="text-[14px] text-[#5f6166]" data-testid="pa-can-see">{ft(lang, "toSee", { list: shareWords(lang, p.scopes).join(", ") })}</span>
                  </span>
                </span>
                <span className="flex flex-wrap gap-2.5 [&>*]:min-w-[8rem] [&>*]:flex-1">
                  <Button small onClick={() => void run(() => api.accept(p.id), pt(lang, "acceptedOk"))} testId="fam-accept">{tp(lang, "accept")}</Button>
                  <Button small kind="secondary" onClick={() => void run(() => api.revokeLink(p.id), pt(lang, "declinedOk"))} testId="fam-decline">{tp(lang, "decline")}</Button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function PersonPage({ api, p, lang, part, people, onPart, onPerson, onBack, care, onLeave, messaging }: { api: PatientApi; p: Person; lang: Lang; part: Part; people: Person[]; onPart: (x: Part) => void; onPerson: (id: string) => void; onBack: () => void; care?: React.ReactNode; onLeave: () => void; messaging?: MessagingApi }) {
  const has = (s: string) => p.scopes.includes(s);
  const who = whoOf(p, lang);
  const [switching, setSwitching] = useState(false);
  const [leaving, setLeaving] = useState(false);
  // One read of what the person shares (counts for the rows); the person sees it in their access history.
  const [rec] = useLoad<Records | null>(() => (has("view_reports") || has("view_medicines") ? api.records(p.patient_id) : Promise.resolve(null)), [api, p.patient_id]);
  const count = (n: number | undefined, one: "oneReport" | "oneMed", many: "nReports" | "nMeds") => (n === undefined ? ft(lang, "counting") : n === 1 ? ft(lang, one) : ft(lang, many, { n }));
  const mode = (manage: string) => (has(manage) ? ft(lang, "canAdd") : ft(lang, "viewOnly"));
  // P5.L: the person's library when they share their reports (view_reports) and the server serves it; editing
  // needs manage_records; sharing with a doctor and deleting for good stay with the person (canOf).
  const library = useLibraryServed(api, p.patient_id, has("view_reports"));
  // Message a Doctor (0062): with messaging on (the server says so) a family member writes to the person's doctors
  // only when the person allows it (scope message_doctors; the server checks it too). Sharing files stays with
  // the person (the server answers can_share false for a family member). Its own heading and back to the rows.
  if (part === "messages" && messaging && has("message_doctors")) {
    return (
      <div className="grid gap-3" data-testid="fam-person">
        <div className={`grid gap-3 ${REVEAL_MARGIN}`} data-testid="fam-view" data-view="messages">
          <PatientMessages api={messaging} pid={p.patient_id} lang={lang} onBack={() => onPart("rows")} onNav={(t) => onPart(t === "bookings" && has("book_appointments") ? "book" : "rows")} />
        </div>
      </div>
    );
  }
  if (part !== "rows") {
    const title = part === "records" ? ft(lang, "theirReports", { who }) : part === "book" ? ft(lang, "bookFor", { who }) : part === "library" ? rt(lang, "title") : ft(lang, "carePlan");
    return (
      <div className="grid gap-3" data-testid="fam-person">
        <BackHeader id={SUB_TITLE} title={title} onBack={() => onPart("rows")} lang={lang} testId="fam-sub" />
        <div className={`grid gap-3 ${REVEAL_MARGIN}`} data-testid="fam-view" data-view={part === "records" ? "summary" : part}>
          {part === "records" ? (
            <>
              <Note icon={has("manage_records") ? "edit" : "eye"} testId="fam-records-note">{has("manage_records") ? ft(lang, "manageNote", { who }) : ft(lang, "viewNote", { who })}</Note>
              <RecordsView api={api} pid={p.patient_id} lang={lang} family canAddReport={has("manage_records")} canAddMedicine={has("manage_medicines")} />
            </>
          ) : null}
          {part === "library" && api.library ? <RecordsLibrary api={api.library} pid={p.patient_id} lang={lang} can={canOf("family", p.scopes)} /> : null}
          {part === "care" ? care : null}
          {part === "book" ? <BookingsView api={api} pid={p.patient_id} lang={lang} family canBook showVisits={has("view_appointments")} directoryFirst /> : null}
        </div>
      </div>
    );
  }
  const others = people.filter((x) => x.id !== p.id);
  return (
    <div className="grid gap-3" data-testid="fam-person">
      <BackHeader id={SUB_TITLE} title={who} onBack={onBack} lang={lang} testId="fam-sub" action={others.length ? <Button kind="ghost" small onClick={() => setSwitching(true)} testId="fam-switch">{ft(lang, "switchPerson")}</Button> : undefined} />
      <p className="m-0 flex flex-wrap items-center gap-2 text-[15px]" data-testid="fam-access">
        <span className="font-semibold">{ft(lang, "sharesLabel", { who })}</span>
        {shareWords(lang, p.scopes).map((w) => <Tag key={w} kind="brand">{w}</Tag>)}
      </p>
      <Rows label={who} testId="fam-rows">
        {has("view_reports") ? <Row icon="file" title={ft(lang, "reports")} sub={`${count(rec?.reports?.length, "oneReport", "nReports")} · ${mode("manage_records")}`} onClick={() => onPart("records")} testId="fam-view-summary" /> : <LockedRow title={ft(lang, "reports")} why={ft(lang, "notShared", { who })} testId="fam-reports-locked" />}
        {library ? <Row icon="folderheart" title={rt(lang, "rowTitle")} sub={mode("manage_records")} onClick={() => onPart("library")} testId="fam-view-library" /> : null}
        {has("view_medicines") ? <Row icon="pill" title={ft(lang, "medicines")} sub={`${count(rec?.medicines?.length, "oneMed", "nMeds")} · ${mode("manage_medicines")}`} onClick={() => onPart("records")} testId="fam-view-medicines" /> : <LockedRow title={ft(lang, "medicines")} why={ft(lang, "notShared", { who })} testId="fam-medicines-locked" />}
        {has("view_appointments") ? (
          <Row icon="calendar" title={ft(lang, "visits")} sub={p.next_appointment ? <span data-testid="fam-next">{pt(lang, "withDoctor", { who, doctor: p.next_appointment.doctor_name })}, <FamWhen iso={p.next_appointment.starts_at} lang={lang} /></span> : ft(lang, "noVisit")} testId="fam-visits-row" />
        ) : <LockedRow title={ft(lang, "visits")} why={ft(lang, "notShared", { who })} testId="fam-visits-not-shared" />}
        {has("manage_records") ? <Row icon="upload" title={ft(lang, "addReportFor", { who })} onClick={() => onPart("records")} testId="fam-add-report" /> : <LockedRow title={ft(lang, "addReportFor", { who })} why={ft(lang, "notAllowed", { who })} testId="fam-add-locked" />}
        {has("book_appointments") ? <Row icon="calendar" title={ft(lang, "bookFor", { who })} onClick={() => onPart("book")} testId="fam-view-book" /> : <LockedRow title={ft(lang, "bookFor", { who })} why={ft(lang, "notAllowed", { who })} testId="fam-book-locked" />}
        {messaging ? (has("message_doctors") ? <Row icon="mail" title={ft(lang, "messageFor", { who })} onClick={() => onPart("messages")} testId="fam-view-messages" /> : <LockedRow title={ft(lang, "messageFor", { who })} why={ft(lang, "notAllowed", { who })} testId="fam-messages-locked" />) : null}
        {care ? <Row icon="note" title={ft(lang, "carePlan")} sub={ft(lang, "carePlanSub", { who })} onClick={() => onPart("care")} testId="fam-view-care" /> : null}
      </Rows>
      <section className="mt-3 grid gap-2" data-testid="fam-your-access">
        <p className="m-0 text-[14px] text-[#5f6166]">{pt(lang, "decides", { who })}</p>
        <Button kind="secondary" className="justify-self-start border-[#a3262a] text-[#a3262a]" onClick={() => setLeaving(true)} testId="fam-leave">{ft(lang, "stopHelping", { who })}</Button>
      </section>
      {switching ? (
        <Sheet title={ft(lang, "whoHelping")} onClose={() => setSwitching(false)} lang={lang} testId="fam-switch-sheet">
          <Rows>
            {people.map((x) => (
              <Row key={x.id} lead={<InitialsAvatar name={whoOf(x, lang)} light={x.status !== "active"} />} title={whoOf(x, lang)} sub={x.status === "active" ? pt(lang, "youAreTheir", { rel: x.relationship }) : ft(lang, "invitationWaiting")} selected={x.id === p.id} onClick={() => (setSwitching(false), x.status === "active" ? onPerson(x.id) : onBack())} testId="fam-switch-row" />
            ))}
          </Rows>
        </Sheet>
      ) : null}
      {leaving ? (
        <Sheet title={ft(lang, "stopTitle", { who })} onClose={() => setLeaving(false)} lang={lang} testId="fam-leave-confirm">
          <p className="m-0 text-[15px]" role="alert">{pt(lang, "stopHelpingQ", { who })}</p>
          <div className="mt-4 flex flex-wrap gap-2.5 [&>*]:flex-1">
            <Button kind="danger" onClick={() => (setLeaving(false), onLeave())} testId="fam-leave-yes">{pt(lang, "yesStop")}</Button>
            <Button kind="secondary" onClick={() => setLeaving(false)} testId="fam-leave-no">{pt(lang, "keepHelping")}</Button>
          </div>
        </Sheet>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------- Visits (f-visits)
export function FamilyVisits({ api, lang, emptyText }: { api: PatientApi; lang: Lang; emptyText: string }) {
  const [people, err] = useLoad<Person[]>(() => api.people(), [api]);
  if (!people) return err ? <Note alert icon="alert">{err}</Note> : <LoadingState lang={lang} />;
  const withVisit = people.filter((p) => p.status === "active" && p.next_appointment).sort((a, b) => a.next_appointment!.starts_at.localeCompare(b.next_appointment!.starts_at));
  const noShare = people.filter((p) => p.status === "active" && !p.scopes.includes("view_appointments"));
  return (
    <div className="grid gap-3" data-testid="fam-visits">
      {withVisit.length === 0 ? <EmptyState icon="calendar" text={emptyText} testId="fam-visits-empty" /> : (
        <Rows label={ft(lang, "visits")}>
          {withVisit.map((p) => (
            <Row key={p.id} lead={<InitialsAvatar name={whoOf(p, lang)} />} title={pt(lang, "withDoctor", { who: whoOf(p, lang), doctor: p.next_appointment!.doctor_name })} sub={<FamWhen iso={p.next_appointment!.starts_at} lang={lang} />} testId="fam-visit-row" />
          ))}
        </Rows>
      )}
      {noShare.length ? <p className="m-0 text-[14px] text-[#5f6166]">{pt(lang, noShare.length === 1 ? "notSharedVisitsOne" : "notSharedVisitsMany", { names: noShare.map((p) => p.name ?? pt(lang, "someone")).join(", ") })}</p> : null}
    </div>
  );
}

// ---------------------------------------------------------------- Updates (f-updates)
export function FamilyUpdates({ src, lang, emptyText }: { src: { notifications?(): Promise<InAppNotice[]> }; lang: Lang; emptyText: string }) {
  const [items, setItems] = useState<InAppNotice[] | null>(null);
  useEffect(() => {
    if (src.notifications) src.notifications().then(setItems, () => setItems([]));
    else setItems([]);
  }, [src]);
  if (!items) return <LoadingState lang={lang} />;
  if (!items.length) return <EmptyState icon="bell" text={emptyText} testId="updates-empty" />;
  return (
    <ul className="m-0 grid list-none gap-2.5 p-0" data-testid="updates-list">
      {items.map((n) => (
        <li key={n.id} data-testid="update-row">
          <Row icon="bell" title={n.subject} sub={`${n.body} · ${fmtWhen(n.created_at)}`} />
        </li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------- Profile (as patient Profile: language, devices, sign out)
export function FamilyProfile({ name, lang, onLang, tenantId, onSignOut, credits }: { name: string; lang: Lang; onLang: (l: Lang) => void; tenantId?: string; onSignOut?: () => void; credits?: CreditsApi }) {
  const langs = useMemo(() => [["en", "English"], ["te", "తెలుగు"], ["hi", "हिंदी"]] as const, []);
  // M10 final: the Terms of Use and the Privacy Notice open here, with a back arrow to Profile
  const [doc, setDoc] = useState<LegalDoc | null>(null);
  const [docMoves, setDocMoves] = useState(0);
  const openDoc = (d: LegalDoc | null) => (setDoc(d), setDocMoves((n) => n + 1));
  useLayoutEffect(() => {
    if (docMoves) revealPageTop(document.getElementById("fam-legal-title") ? "fam-legal-title" : "ws-page-title");
  }, [docMoves]);
  // P5.C: My credits and plan for the family member (only while the server has credits on), with a back arrow to Profile
  const [crOpen, setCrOpen] = useState(false);
  if (crOpen && credits) return <MyCredits api={credits} lang={lang} onBack={() => setCrOpen(false)} />;
  if (doc)
    return (
      <div className="grid max-w-[760px] gap-3" data-testid={`fam-legal-${doc}`}>
        <div className="flex items-center gap-1.5">
          <button type="button" onClick={() => openDoc(null)} aria-label={dsT(lang, "back")} className="-ml-2 inline-grid h-11 w-11 shrink-0 place-items-center rounded-full text-[#1f1f22] outline-none hover:bg-[#f8edf0] focus-visible:ring-2 focus-visible:ring-[#800020]" data-testid="fam-legal-back">
            <DsIcon name="chevl" size={26} />
          </button>
          <h2 id="fam-legal-title" tabIndex={-1} className="m-0 text-[21px] font-bold leading-tight text-[#1f1f22] outline-none">{lp(lang, LEGAL[doc].title)}</h2>
        </div>
        <LegalArticle doc={doc} lang={lang} onOther={openDoc} />
      </div>
    );
  return (
    <div className="grid gap-4" data-testid="fam-profile">
      <Row lead={<InitialsAvatar name={name} />} title={name} sub={ft(lang, "familyRole")} testId="fam-profile-me" />
      <section aria-labelledby="fam-lang-h">
        <SectionHeader id="fam-lang-h" title={ft(lang, "language")} />
        <div className="flex flex-wrap gap-2" role="group" aria-labelledby="fam-lang-h">
          {langs.map(([id, label]) => <Chip key={id} lang={id} on={lang === id} onClick={() => onLang(id)} testId={`fam-lang-${id}`}>{label}</Chip>)}
        </div>
      </section>
      <TextSizeControl lang={lang} testId="fam-text-size" />
      {/* WS3 (N4.1): My roles opens Profile and settings (the initials in the top bar open the same sheet) */}
      <Rows>
        <Row icon="users" title={rt3(lang, "rolesButton")} sub={rt3(lang, "rolesRowSub")} onClick={openProfileSettings} testId="fam-profile-roles" />
      </Rows>
      {credits ? (
        <Rows>
          <Row icon="star" title={ct(lang, "tile")} sub={ct(lang, "lead")} onClick={() => setCrOpen(true)} testId="fam-profile-credits" />
        </Rows>
      ) : null}
      <section aria-labelledby="fam-dev-h" className="grid gap-2">
        <SectionHeader id="fam-dev-h" title={ft(lang, "devices")} />
        <p className="m-0 text-[14px] text-[#5f6166]">{ft(lang, "devicesLine")}</p>
        {onSignOut ? <span><OtherDevicesButton lang={lang} tenantId={tenantId} wide /></span> : null}
        {onSignOut ? <span><AccountExtrasButton lang={lang} tenantId={tenantId} wide /></span> : null}
      </section>
      <section aria-labelledby="fam-legal-h" className="grid gap-2">
        <SectionHeader id="fam-legal-h" title={lt(lang, "legalHeading")} />
        <Rows>
          <Row icon="file" title={lt(lang, "terms")} sub={lt(lang, "termsSub")} onClick={() => openDoc("terms")} testId="fam-profile-terms" />
          <Row icon="book" title={lt(lang, "privacy")} sub={lt(lang, "privacySub")} onClick={() => openDoc("privacy")} testId="fam-profile-privacy-notice" />
        </Rows>
      </section>
      {onSignOut ? <Button kind="secondary" className="justify-self-start" icon="logout" onClick={onSignOut} testId="fam-signout">{ft(lang, "signOut")}</Button> : null}
    </div>
  );
}
