// M5 Patient and Family workspace screens: home, records and reports, bookings (directory, times,
// booking, cancelling and rebooking), Ask MedBridge (privacy guard first), sharing (family, caregivers,
// doctors with access), consents and access history with emergency notices. The family side shows only
// what each patient shares. The database functions (0014) make the final decision; these screens only
// show what they return. Synthetic data only.
import { useCallback, useEffect, useRef, useState } from "react";
import { Avatar } from "../admin/AdminWorkspace";
import { DsIcon, InitialsAvatar } from "../ds";
import { BTN, BTN_SMALL } from "../ds/tokens";
import { bDanger, bPrimary, bQuiet, bSecondary, card, input } from "../clinical/brand";
import { tp } from "./i18n";
import { actionText, modeText, pt, SCOPE_T3, scopeText, statusText } from "./ptText";
import { defaultPlace, type DoctorGroup, groupDirectory, istText, localText, newBookingKey, rupeesOf, slotMinutes } from "./logic";
import { reveal, REVEAL_MARGIN, ResultLine, useReveal, useRevealOnMount } from "../ui/reveal";
import { errText, useAction, useLoad } from "./hooks";
import { Chip, Loading, NotShared, Section } from "./parts";
import { RecordsView } from "./RecordsView";
import { fmtDay } from "../shell/format";
import { tip } from "../shell/i18n";
import { ShellIcon } from "../shell/icons";
import { td } from "../shell/dashText";
import { Card, cardCls, StatCard } from "../shell/ui";
import { HelpTip } from "../shell/parts";
import { type AccessEvent, type Appointment, type ConsentRow, type Directory, type DirectoryDoctor, type FamilyLink, type Grant, type Lang, type PatientApi, type Person, SHARE_SCOPES, type Slot } from "./types";


/** What someone can see or do, as one line with check marks (never pills that look like buttons). */
function Scopes({ items, who, lang = "en" }: { items: string[]; who?: string; lang?: Lang }) {
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[14px]" data-testid="pa-can-see">
      <span className="font-bold">{who ?? pt(lang, "canSeeDo")}</span>
      {items.map((s) => (
        <span key={s} className="inline-flex items-center gap-1 text-[#1d6b3a]" data-testid="pa-scope"><ShellIcon name="check" size={14} />{SCOPE_TEXT_OR(lang, s)}</span>
      ))}
    </span>
  );
}

/** India time first, then the viewer's own clock when it differs (family abroad). */
function When({ iso, testId, lang = "en" }: { iso: string; testId?: string; lang?: Lang }) {
  const here = localText(iso);
  return (
    <span className="grid" data-testid={testId}>
      <span>{istText(iso)} {pt(lang, "indiaTime")}</span>
      {here ? <span className="flex flex-wrap items-center text-[14px] text-muted" data-testid="pa-local-time">{pt(lang, "yourTime")} {here}<HelpTip text={tip(lang, "nriTime")} lang={lang} /></span> : null}
    </span>
  );
}

const SCOPE_KNOWN = (s: string) => Object.prototype.hasOwnProperty.call(SCOPE_T3, s);
const SCOPE_TEXT_OR = (lang: Lang, s: string) => (SCOPE_KNOWN(s) ? scopeText(lang, s) : pt(lang, "somethingShared"));

// ---------------------------------------------------------------- records and reports: patient/RecordsView.tsx (M9 reports)
export { RecordsView };

// ---------------------------------------------------------------- bookings
// M10 Phase 1: every booking step opens where it was pressed (FUNC-01, 02, 14, 23): the time picker and
// the booking form inside the doctor's card (or under the visit being changed), the confirmation in their
// place, the cancel question under its visit; each scrolls into view and takes focus (ui/reveal.tsx).
// One card per doctor with the places they work (FUNC-03 / DEF-02).
function ApptRow({ a, lang, onCancel, onRebook, children }: { a: Appointment; lang: Lang; onCancel?: () => void; onRebook?: () => void; children?: React.ReactNode }) {
  const tone = a.status === "confirmed" || a.status === "completed" ? "ok" : a.status.startsWith("cancelled") || a.status === "no_show" ? "warn" : "brand";
  return (
    <li className="flex flex-wrap items-start justify-between gap-3 rounded-[12px] border border-brand-200 p-3" data-testid="pa-appt" data-appt-id={a.id}>
      <span className="flex items-start gap-3">
        <Avatar name={a.doctor_name} />
        <span className="grid gap-1 text-[15px]">
          <span className="font-semibold">{a.doctor_name}, {a.clinic ?? a.organisation}</span>
          <When iso={a.starts_at} lang={lang} />
          <span>{modeText(lang, a.mode)}{a.fee_paise ? pt(lang, "fee", { fee: rupeesOf(a.fee_paise) }) : ""}{a.booked_by === "family" ? pt(lang, "bookedByFamily") : a.booked_by === "patient" ? pt(lang, "bookedByPatient") : ""}{a.rebooked_from ? pt(lang, "rebooked") : ""}</span>
        </span>
      </span>
      <span className="flex flex-wrap items-center gap-2">
        <Chip tone={tone} testId="pa-appt-status">{statusText(lang, a.status)}</Chip>
        {a.can_cancel && onCancel ? <button type="button" className={bDanger} onClick={onCancel} data-testid="pa-appt-cancel">{pt(lang, "cancelVisit")}</button> : null}
        {a.can_rebook && onRebook ? <button type="button" className={bSecondary} onClick={onRebook} data-testid="pa-appt-rebook">{a.status === "cancelled_by_clinic" ? pt(lang, "rebook") : pt(lang, "changeTime")}</button> : null}
      </span>
      {children ? <div className="grid basis-full gap-2">{children}</div> : null}
    </li>
  );
}

function SlotPicker({ api, doctor, lang, onPick }: { api: PatientApi; doctor: string; lang: Lang; onPick: (s: Slot) => void }) {
  const [slots, err] = useLoad<Slot[]>(() => api.slots(doctor, 14), [api, doctor]);
  if (!slots) return err ? <p className="m-0 rounded-[10px] bg-danger-soft p-2 text-[15px] text-danger" role="alert" data-testid="pa-error">{err}</p> : <p className="m-0 text-[15px] text-muted" role="status" data-testid="pa-slots-loading">{pt(lang, "loadingTimes")}</p>;
  if (!slots.length) return <p className="m-0 rounded-[10px] bg-brand-50 p-2 text-[15px]" role="status" data-testid="pa-no-slots">{pt(lang, "noSlots")}</p>;
  return (
    <div className="flex flex-wrap gap-2" data-testid="pa-slots">
      {slots.slice(0, 18).map((s) => (
        <button key={s.id} type="button" className={bQuiet} onClick={() => onPick(s)} data-testid="pa-slot">
          {istText(s.starts_at)}, {modeText(lang, s.mode)}
        </button>
      ))}
    </div>
  );
}

function BookForm({ api, pid, lang, slot, doctorName, rebookOf, family, onDone, onClose }: { api: PatientApi; pid: string; lang: Lang; slot: Slot; doctorName: string; rebookOf?: string; family?: boolean; onDone: (msg: string) => void; onClose: () => void }) {
  const [reason, setReason] = useState("");
  const [consent, setConsent] = useState(false);
  // M10 acceptance: sharing records with the doctor is optional and starts UNTICKED (the person opts in)
  const [shareR, setShareR] = useState(false);
  const [shareM, setShareM] = useState(false);
  const [key] = useState(newBookingKey);
  const [err, setErr] = useState<{ text: string; seq: number } | null>(null);
  const [busy, setBusy] = useState(false);
  // M9: one booking request at a time. `busy` disables the button on the next render; the ref also
  // stops a second press that lands before that render (a fast double click or a double tap).
  const inFlight = useRef(false);
  const ref = useRevealOnMount<HTMLDivElement>();
  const mins = slotMinutes(slot);
  const place = slot.clinic ? `${slot.clinic}${slot.city ? `, ${slot.city}` : ""}` : null;
  const row = (k: string, label: string, value: React.ReactNode) => (
    <div className="grid grid-cols-[minmax(7rem,auto)_minmax(0,1fr)] gap-2 text-[15px]" data-testid={`pa-book-${k}`}>
      <dt className="font-semibold">{label}</dt>
      <dd className="m-0">{value}</dd>
    </div>
  );
  return (
    <div ref={ref} tabIndex={-1} className={`grid gap-2 rounded-[12px] border-2 border-brand-600 p-3 outline-none ${REVEAL_MARGIN}`} data-testid="pa-book-form" aria-label={pt(lang, "checkBefore")}>
      <p className="m-0 font-semibold">{doctorName}</p>
      <p className="m-0 text-[14px] font-semibold text-muted">{pt(lang, "checkBefore")}</p>
      <dl className="m-0 grid gap-1" data-testid="pa-book-summary">
        {row("when", pt(lang, "lblWhen"), <When iso={slot.starts_at} testId="pa-book-when" lang={lang} />)}
        {row("type", pt(lang, "lblType"), modeText(lang, slot.mode))}
        {place ? row("place", pt(lang, "lblPlace"), place) : null}
        {mins ? row("length", pt(lang, "lblLength"), pt(lang, "minutes", { n: mins })) : null}
        {row("fee", pt(lang, "lblFee"), slot.fee_paise ? <>{rupeesOf(slot.fee_paise)}. {pt(lang, "billingOff")}</> : pt(lang, "feeNone"))}
      </dl>
      <label className="grid gap-1 text-[15px]">{pt(lang, "reason")}<input className={input} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="pa-book-reason" /></label>
      <fieldset className="m-0 grid gap-1 rounded-[10px] border border-brand-200 p-2">
        <legend className="px-1 text-[14px] font-semibold">{pt(lang, "shareOptional")}</legend>
        <label className="flex items-center gap-2 text-[15px]"><input type="checkbox" checked={shareR} onChange={(e) => setShareR(e.target.checked)} data-testid="pa-book-share-reports" /> {pt(lang, "shareReports")}</label>
        <label className="flex items-center gap-2 text-[15px]"><input type="checkbox" checked={shareM} onChange={(e) => setShareM(e.target.checked)} data-testid="pa-book-share-medicines" /> {pt(lang, "shareMedicines")}</label>
      </fieldset>
      <label className="flex items-start gap-2 rounded-[10px] bg-brand-50 p-2 text-[15px]">
        <input type="checkbox" className="mt-1" checked={consent} onChange={(e) => setConsent(e.target.checked)} data-testid="pa-book-consent" />
        <span>{family ? pt(lang, "bookingForFamily") : ""}{pt(lang, "bookConsent")}</span>
      </label>
      {err ? <ResultLine err={err.text} seq={err.seq} okId="pa-ok" errId="pa-error" /> : null}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={bPrimary}
          disabled={busy}
          data-testid="pa-book-submit"
          aria-busy={busy}
          onClick={async () => {
            if (inFlight.current) return;
            inFlight.current = true;
            setBusy(true);
            const b = { slot_id: slot.id, consent, language: lang, reason, share_reports: shareR, share_medicines: shareM };
            try {
              const a = rebookOf ? await api.rebook(rebookOf, b, key) : await api.book(pid, b, key);
              setErr(null);
              onDone(pt(lang, rebookOf ? "rebookedOk" : "booked", { doctor: a.doctor_name, when: istText(a.starts_at) }));
            } catch (e) {
              setErr((x) => ({ text: errText(e), seq: (x?.seq ?? 0) + 1 }));
            } finally {
              inFlight.current = false;
              setBusy(false);
            }
          }}
        >
          {busy ? <span aria-hidden="true">... </span> : null}
          {rebookOf ? tp(lang, "rebook") : tp(lang, "book")}
        </button>
        <button type="button" className={bQuiet} onClick={onClose} data-testid="pa-book-close">{pt(lang, "back")}</button>
      </div>
    </div>
  );
}

/** The time picker and booking form, opened inside the card or row that was pressed. */
function Picker({ api, pid, lang, family, doctorId, title, rebookOf, onDone }: { api: PatientApi; pid: string; lang: Lang; family: boolean; doctorId: string; title: string; rebookOf?: string; onDone: (msg: string) => void }) {
  const [slot, setSlot] = useState<Slot | null>(null);
  const ref = useRevealOnMount<HTMLDivElement>();
  return (
    <div ref={ref} tabIndex={-1} className={`grid gap-2 rounded-[12px] bg-brand-50/60 p-2 outline-none ${REVEAL_MARGIN}`} data-testid="pa-picker">
      <p className="m-0 font-semibold">{title}</p>
      {slot ? (
        <BookForm key={slot.id} api={api} pid={pid} lang={lang} slot={slot} doctorName={title} rebookOf={rebookOf} family={family} onClose={() => setSlot(null)} onDone={onDone} />
      ) : (
        <SlotPicker api={api} doctor={doctorId} lang={lang} onPick={setSlot} />
      )}
    </div>
  );
}

function DoctorCard({ g, lang, place, onPlace, onTimes, children }: { g: DoctorGroup<DirectoryDoctor>; lang: Lang; place: string; onPlace: (id: string) => void; onTimes: () => void; children?: React.ReactNode }) {
  const d = g.first;
  const cur = g.places.find((x) => x.id === place) ?? g.places[0];
  const where = (x: DirectoryDoctor) => `${x.organisation}${x.cities.length ? `, ${x.cities.join(", ")}` : ""}`;
  const specialties = [...new Set(g.places.flatMap((x) => x.specialties))];
  const languages = [...new Set(g.places.flatMap((x) => x.languages))];
  const opened = (x: DirectoryDoctor) => (x.next_slot ? pt(lang, "nextOpen", { when: istText(x.next_slot) }) : pt(lang, "noOpenHere"));
  // M10 Phase 1 (FUNC-03): after the person picks a place, its "no open times here" line (drawn under the
  // places) is brought into view; never on first draw, so opening Visits still starts at its top. Focus
  // stays on the place chosen (CI #175, iPad: the line was below the screen).
  const [picked, setPicked] = useState(0);
  const noneRef = useReveal<HTMLParagraphElement>(picked && !cur.next_slot ? picked : null, { focus: false });
  return (
    <li className="grid gap-3 rounded-[12px] border border-brand-200 p-3" data-testid="pa-doctor">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <span className="flex items-start gap-3">
          <Avatar name={d.display_name} size={44} />
          <span className="grid gap-1 text-[15px]">
            <span className="font-semibold text-brand-600" data-testid="pa-doctor-name">{d.display_name}</span>
            <span>{specialties.join(", ")}</span>
            <span>{pt(lang, "languages", { list: languages.map((l) => (l === "en" ? pt(lang, "english") : l === "te" ? pt(lang, "telugu") : l === "hi" ? pt(lang, "hindi") : l)).join(", ") })}</span>
            <span data-testid="pa-doctor-reg">{pt(lang, "registration", { council: cur.council, number: cur.registration_number })}{d.synthetic ? pt(lang, "madeUp") : ""}</span>
            <span className="flex flex-wrap gap-1">
              <Chip tone="ok" testId="pa-doctor-label">{d.synthetic ? pt(lang, "testDoctor") : pt(lang, "regChecked")}</Chip>
            </span>
          </span>
        </span>
        <button type="button" className={bSecondary} onClick={onTimes} aria-expanded={Boolean(children)} data-testid="pa-doctor-times">{pt(lang, "seeTimes")}</button>
      </div>
      {g.places.length > 1 ? (
        <fieldset className="m-0 grid gap-2 border-0 p-0" data-testid="pa-doctor-places">
          <legend className="mb-1 text-[15px] font-semibold">{pt(lang, "wherePlaces")}</legend>
          {g.places.map((x) => (
            <label key={x.id} className={`flex min-h-11 cursor-pointer items-start gap-2 rounded-[10px] border p-2 text-[15px] ${x.id === cur.id ? "border-brand-600 bg-brand-50" : "border-brand-200"}`} data-testid="pa-doctor-place" data-place-id={x.id}>
              <input type="radio" className="mt-1" name={`place-${g.key}`} checked={x.id === cur.id} onChange={() => (setPicked((n) => n + 1), onPlace(x.id))} />
              <span className="grid">
                <span className="font-semibold">{where(x)}</span>
                <span className="text-[14px] text-muted">{x.modes.map((m) => modeText(lang, m)).join(", ")}</span>
                <span className="text-[14px] text-muted" data-testid="pa-doctor-next">{opened(x)}</span>
              </span>
            </label>
          ))}
        </fieldset>
      ) : (
        <p className="m-0 grid text-[15px]" data-testid="pa-doctor-places">
          <span className="font-semibold">{where(cur)}</span>
          <span className="text-[14px] text-muted" data-testid="pa-doctor-next">{opened(cur)}</span>
        </p>
      )}
      {!cur.next_slot ? <p ref={noneRef} className={`m-0 rounded-[10px] bg-brand-50 p-2 text-[15px] ${REVEAL_MARGIN}`} data-testid="pa-doctor-none-here">{pt(lang, "noOpenHere")}{g.places.some((x) => x.next_slot) ? ` ${pt(lang, "tryOtherPlace")}` : ""}</p> : null}
      {children}
    </li>
  );
}

export function BookingsView({ api, pid, lang, family = false, canBook = true, showVisits = true, directoryFirst = false }: { api: PatientApi; pid: string; lang: Lang; family?: boolean; canBook?: boolean; showVisits?: boolean; directoryFirst?: boolean }) {
  const [appts, aErr, reloadA] = useLoad<Appointment[] | null>(() => (showVisits ? api.appointments(pid) : Promise.resolve(null)), [api, pid, showVisits]);
  const [spec, setSpec] = useState("");
  const [lng, setLng] = useState("");
  const [dir, dErr] = useLoad<Directory>(() => api.directory(spec, lng), [api, spec, lng]);
  // what is open: the times of one doctor's place (key "doc:<group>") or of a visit being changed ("appt:<id>")
  const [open, setOpen] = useState<{ at: string; doctorId: string; doctorName: string; rebookOf?: string } | null>(null);
  const [places, setPlaces] = useState<Record<string, string>>({});
  const { run, banner, here, clear } = useAction(reloadA);
  const [booked, setBooked] = useState<{ at: string; msg: string; seq: number } | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const groups = groupDirectory(dir?.items ?? []);
  const specialties = [...new Set((dir?.items ?? []).flatMap((d) => d.specialties))].sort();
  const visitsRef = useRef<HTMLDivElement>(null);
  const start = (o: NonNullable<typeof open>) => (clear(), setBooked(null), setConfirm(null), setOpen(open?.at === o.at && open.doctorId === o.doctorId ? null : o));
  const done = (at: string) => (m: string) => (setOpen(null), setBooked((b) => ({ at, msg: m, seq: (b?.seq ?? 0) + 1 })), reloadA());
  const confirmation = (at: string) =>
    booked?.at === at ? (
      <div className="grid gap-2">
        <ResultLine ok={booked.msg} seq={booked.seq} okId="pa-ok" errId="pa-error" />
        {showVisits ? <button type="button" className={`${bQuiet} justify-self-start`} onClick={() => reveal(visitsRef.current)} data-testid="pa-ok-visits">{pt(lang, "seeMyVisits")}</button> : null}
      </div>
    ) : null;
  const picker = (at: string) => (open?.at === at ? <Picker key={`${open.doctorId}:${open.rebookOf ?? ""}`} api={api} pid={pid} lang={lang} family={family} doctorId={open.doctorId} title={`${pt(lang, open.rebookOf ? "pickNew" : "openTimes")} ${open.doctorName}`} rebookOf={open.rebookOf} onDone={done(at)} /> : null);
  const visitsBlock = showVisits ? (
        <div ref={visitsRef} tabIndex={-1} className={`outline-none ${REVEAL_MARGIN}`}>
          <Section title={tp(lang, "myVisits")} icon="calendar" testId="pa-visits">
            {!appts ? (
              <Loading err={aErr} lang={lang} />
            ) : appts.length === 0 ? (
              <p>{pt(lang, "noVisitsYet")}</p>
            ) : (
              <ul className="grid gap-2">
                {appts.map((a) => {
                  const at = `appt:${a.id}`;
                  const body = (
                    <>
                      {confirm === a.id ? <CancelConfirm lang={lang} onNo={() => setConfirm(null)} onYes={async () => { setBooked(null); await run(() => api.cancel(a.id), pt(lang, "cancelled"), at); setConfirm(null); }} /> : null}
                      {here(at)}
                      {picker(at)}
                      {confirmation(at)}
                    </>
                  );
                  const has = confirm === a.id || open?.at === at || booked?.at === at;
                  return (
                    <ApptRow key={a.id} a={a} lang={lang} onCancel={canBook ? () => (clear(), setBooked(null), setOpen(null), setConfirm(a.id)) : undefined} onRebook={canBook ? () => start({ at, doctorId: a.doctor_id, doctorName: a.doctor_name, rebookOf: a.id }) : undefined}>
                      {has || here(at) ? body : null}
                    </ApptRow>
                  );
                })}
              </ul>
            )}
          </Section>
        </div>
  ) : null;
  const dirBlock = canBook ? (
        <Section title={tp(lang, "findDoctor")} icon="search" testId="pa-directory">
          <div className="flex flex-wrap gap-2">
            <select aria-label={pt(lang, "specialty")} className={`${input} w-auto`} value={spec} onChange={(e) => setSpec(e.target.value)} data-testid="dir-specialty">
              <option value="">{pt(lang, "allSpecialties")}</option>
              {specialties.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
            <select aria-label={pt(lang, "docLanguage")} className={`${input} w-auto`} value={lng} onChange={(e) => setLng(e.target.value)} data-testid="dir-language">
              <option value="">{pt(lang, "anyLanguage")}</option>
              <option value="en">{pt(lang, "english")}</option>
              <option value="te">{pt(lang, "telugu")}</option>
              <option value="hi">{pt(lang, "hindi")}</option>
            </select>
          </div>
          {dir?.synthetic_only ? <p className="text-[14px] text-muted" data-testid="dir-synthetic-note">{pt(lang, "dirSynthetic")}</p> : null}
          {!dir ? (
            <Loading err={dErr} lang={lang} />
          ) : (
            <ul className="grid gap-2">
              {groups.map((g) => {
                const at = `doc:${g.key}`;
                const place = places[g.key] ?? defaultPlace(g.places);
                const cur = g.places.find((x) => x.id === place) ?? g.places[0];
                return (
                  <DoctorCard key={g.key} g={g} lang={lang} place={place} onPlace={(id) => (setPlaces({ ...places, [g.key]: id }), open?.at === at ? setOpen({ at, doctorId: id, doctorName: g.first.display_name }) : null)} onTimes={() => start({ at, doctorId: cur.id, doctorName: g.first.display_name })}>
                    {picker(at) ?? confirmation(at)}
                  </DoctorCard>
                );
              })}
              {dir.items.length === 0 ? <p data-testid="dir-empty">{pt(lang, "dirEmpty")}</p> : null}
            </ul>
          )}
          {dir?.drafts.length ? (
            <div className="grid gap-2" data-testid="dir-drafts">
              <h3 className="text-[16px] font-semibold">{pt(lang, "drafts")}</h3>
              <ul className="grid gap-2 md:grid-cols-2">
                {dir.drafts.map((d) => (
                  <li key={d.id} className="flex items-start gap-3 rounded-[12px] border border-dashed border-brand-300 p-3" data-testid="dir-draft">
                    <Avatar name={d.name} />
                    <span className="grid gap-1 text-[15px]">
                      <span className="font-semibold">{d.name}</span>
                      <span>{d.qualifications}{d.specialty ? `, ${d.specialty}` : ""}</span>
                      <Chip tone="warn" testId="dir-draft-label">{d.label_text}</Chip>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </Section>
  ) : null;
  return (
    <div className="grid gap-4" data-testid="pa-bookings">
      {banner}
      {directoryFirst ? dirBlock : visitsBlock}
      {directoryFirst ? visitsBlock : dirBlock}
    </div>
  );
}

function CancelConfirm({ lang, onYes, onNo }: { lang: Lang; onYes: () => void; onNo: () => void }) {
  const ref = useRevealOnMount<HTMLDivElement>();
  return (
    <div ref={ref} tabIndex={-1} className={`flex flex-wrap items-center gap-2 rounded-[10px] bg-danger-soft p-2 outline-none ${REVEAL_MARGIN}`} role="alertdialog" aria-label={pt(lang, "cancelQLabel")} data-testid="pa-cancel-confirm">
      <span>{pt(lang, "cancelQ")}</span>
      <button type="button" className={bDanger} data-testid="pa-cancel-yes" onClick={onYes}>{pt(lang, "yesCancel")}</button>
      <button type="button" className={bQuiet} onClick={onNo} data-testid="pa-cancel-no">{pt(lang, "keepIt")}</button>
    </div>
  );
}

// ---------------------------------------------------------------- Ask MedBridge
// ---------------------------------------------------------------- sharing: family, caregivers, doctors
function ScopePicker({ value, onChange, testId, lang }: { value: string[]; onChange: (v: string[]) => void; testId: string; lang: Lang }) {
  return (
    <span className="flex flex-wrap gap-x-4 gap-y-1" data-testid={testId}>
      {SHARE_SCOPES.map((s) => (
        <label key={s} className="flex min-h-11 items-center gap-2 text-[15px]">
          <input type="checkbox" checked={value.includes(s)} onChange={(e) => onChange(e.target.checked ? [...value, s] : value.filter((x) => x !== s))} data-testid={`scope-${s}`} />
          {scopeText(lang, s)}
        </label>
      ))}
    </span>
  );
}

function LinkRow({ l, lang, onSave, onRemove, result }: { l: FamilyLink; lang: Lang; onSave: (s: string[]) => void; onRemove: () => void; result?: React.ReactNode }) {
  const [sc, setSc] = useState<string[]>(l.scopes);
  return (
    <li className="grid gap-2 rounded-[12px] border border-brand-200 p-3" data-testid="pa-link">
      <span className="flex flex-wrap items-center gap-2">
        <Avatar name={l.member_name} />
        <span className="font-semibold">{l.member_name}</span>
        <span className="text-[15px] text-muted">{l.relationship}{l.is_nri ? pt(lang, "livesAbroad") : ""}</span>
        <Chip tone={l.status === "active" ? "ok" : "brand"} testId="pa-link-status">{l.status === "active" ? pt(lang, "active") : pt(lang, "invitedWaiting")}</Chip>
      </span>
      <ScopePicker value={sc} onChange={setSc} testId="pa-link-scopes" lang={lang} />
      <span className="flex flex-wrap gap-2">
        <button type="button" className={bSecondary} onClick={() => onSave(sc)} data-testid="pa-link-save">{pt(lang, "saveWhat")}</button>
        <button type="button" className={bDanger} onClick={onRemove} data-testid="pa-link-remove">{pt(lang, "remove")}</button>
      </span>
      {result}
    </li>
  );
}

export function SharingView({ api, pid, lang, focus }: { api: PatientApi; pid: string; lang: Lang; focus?: string }) {
  const [links, lErr, reloadL] = useLoad<FamilyLink[]>(() => api.familyLinks(pid), [api, pid]);
  const [grants, gErr, reloadG] = useLoad<Grant[]>(() => api.grants(pid), [api, pid]);
  // M10 Phase 1 (FUNC-04 pattern): Home's "Doctors with access" opens this tab at the doctors
  const grantsRef = useReveal<HTMLDivElement>(focus === "doctors" && grants && links ? "doctors" : null, { block: "start" });
  const reload = useCallback(() => (reloadL(), reloadG()), [reloadL, reloadG]);
  const { run, banner, here } = useAction(reload);
  const [email, setEmail] = useState("");
  const [rel, setRel] = useState("");
  const [sc, setSc] = useState<string[]>(["view_summary"]);
  const [nri, setNri] = useState(false);
  const [agree, setAgree] = useState(false);
  return (
    <div className="grid gap-4" data-testid="pa-sharing">
      {banner}
      <Section title={tp(lang, "familyTitle")} icon="users" testId="pa-family">
        <p className="text-[15px]">{pt(lang, "sharingIntro")}</p>
        {!links ? <Loading err={lErr} /> : links.filter((l) => l.status !== "revoked").length === 0 ? <p>{pt(lang, "notSharing")}</p> : (
          <ul className="grid gap-2">
            {links.filter((l) => l.status !== "revoked").map((l) => (
              <LinkRow key={`${l.id}-${l.scopes.join()}`} l={l} lang={lang} onSave={(s) => run(() => api.setScopes(l.id, s), pt(lang, "savedScopes"), `link:${l.id}`)} onRemove={() => run(() => api.revokeLink(l.id), pt(lang, "removed"), "family")} result={here(`link:${l.id}`)} />
            ))}
          </ul>
        )}
        {here("family")}
        <details className="rounded-[12px] border border-brand-200 p-3" data-testid="pa-invite">
          <summary className="cursor-pointer font-semibold text-brand-600">{pt(lang, "inviteTitle")}</summary>
          <div className="mt-2 grid gap-2 md:grid-cols-2">
            <label className="grid gap-1 text-[15px]">{pt(lang, "theirEmail")}<input type="email" className={input} value={email} onChange={(e) => setEmail(e.target.value)} data-testid="inv-email" /></label>
            <label className="grid gap-1 text-[15px]">{pt(lang, "related")}<input className={input} value={rel} onChange={(e) => setRel(e.target.value)} placeholder={pt(lang, "relatedEg")} data-testid="inv-rel" /></label>
          </div>
          <ScopePicker value={sc} onChange={setSc} testId="inv-scopes" lang={lang} />
          <label className="flex min-h-11 items-center gap-2 text-[15px]"><input type="checkbox" checked={nri} onChange={(e) => setNri(e.target.checked)} data-testid="inv-nri" /> {pt(lang, "outsideIndia")}</label>
          <label className="flex items-start gap-2 rounded-[10px] bg-brand-50 p-2 text-[15px]"><input type="checkbox" className="mt-1" checked={agree} onChange={(e) => setAgree(e.target.checked)} data-testid="inv-consent" /> <span>{pt(lang, "inviteConsent")}</span></label>
          <button
            type="button"
            className={`${bPrimary} mt-2`}
            disabled={!agree}
            data-testid="inv-send"
            onClick={async () => {
              if (await run(() => api.invite(pid, email, rel, sc, nri, lang), pt(lang, "invited", { email }), "invite")) {
                setEmail("");
                setRel("");
                setAgree(false);
              }
            }}
          >
            {tp(lang, "invite")}
          </button>
          <div className="mt-2">{here("invite")}</div>
        </details>
      </Section>
      <div ref={grantsRef} tabIndex={-1} className={`outline-none ${REVEAL_MARGIN}`}>
      <Section title={tp(lang, "doctorsTitle")} icon="stethoscope" testId="pa-grants">
        {!grants ? <Loading err={gErr} /> : grants.length === 0 ? <p>{pt(lang, "noDoctor")}</p> : (
          <ul className="grid gap-2">
            {grants.map((g) => (
              <li key={g.id} className="flex flex-wrap items-start justify-between gap-2 rounded-[12px] border border-brand-200 p-3" data-testid="pa-grant">
                <span className="flex items-start gap-3">
                  <Avatar name={g.doctor_name} />
                  <span className="grid gap-1 text-[15px]">
                    <span className="font-semibold">{g.doctor_name}, {g.tenant_name}</span>
                    <span>{g.state === "active" ? pt(lang, "until", { when: istText(g.valid_until) }) : g.state === "revoked" ? pt(lang, "youStopped") : g.state === "upcoming" ? pt(lang, "from", { when: istText(g.valid_from) }) : pt(lang, "ended")}</span>
                    <Scopes items={g.scopes} lang={lang} />
                  </span>
                </span>
                <span className="flex items-center gap-2">
                  <Chip tone={g.state === "active" ? "ok" : "muted"} testId="pa-grant-state">{pt(lang, ({ active: "active", upcoming: "startsLater", ended: "ended", revoked: "stopped" } as const)[g.state])}</Chip>
                  {g.state === "active" || g.state === "upcoming" ? <button type="button" className={bDanger} onClick={() => run(() => api.revokeGrant(g.id), pt(lang, "accessStopped"), `grant:${g.id}`)} data-testid="pa-grant-revoke">{tp(lang, "revoke")}</button> : null}
                </span>
                {here(`grant:${g.id}`) ? <div className="basis-full">{here(`grant:${g.id}`)}</div> : null}
              </li>
            ))}
          </ul>
        )}
      </Section>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- consents
const PURPOSE_KEY: Record<string, "p_health_record_storage" | "p_family_sharing" | "p_telemedicine_consult" | "p_consult_recording"> = {
  health_record_storage: "p_health_record_storage",
  family_sharing: "p_family_sharing",
  telemedicine_consult: "p_telemedicine_consult",
  consult_recording: "p_consult_recording",
};
const purposeText = (lang: Lang, p: string) => (PURPOSE_KEY[p] ? pt(lang, PURPOSE_KEY[p]) : p);

export function ConsentsView({ api, pid, lang }: { api: PatientApi; pid: string; lang: Lang }) {
  const [items, err, reload] = useLoad<ConsentRow[]>(() => api.consents(pid), [api, pid]);
  const { run, banner, here, clear, again } = useAction(reload);
  const [confirm, setConfirm] = useState<ConsentRow | null>(null);
  // After a withdraw or a give the list reloads: the row's line moves (on a phone the "not keeping" box
  // appears above it), so it is brought on screen again once the new list is drawn.
  useEffect(() => {
    if (items) again();
  }, [items, again]);
  if (!items) return <Loading err={err} />;
  const storeLive = items.some((c) => c.purpose === "health_record_storage" && !c.withdrawn_at);
  return (
    <Section title={pt(lang, "yourPermissions")} icon="check" testId="pa-consents">
      {banner}
      <p className="text-[15px]">{pt(lang, "withdrawNow")}</p>
      {!storeLive ? (
        <div className="flex flex-wrap items-center gap-2 rounded-[10px] bg-[#fff4df] p-2" data-testid="pa-consent-give-box">
          <span>{pt(lang, "notKeeping")}</span>
          <button type="button" className={bPrimary} onClick={() => run(() => api.giveConsent(pid, "health_record_storage", lang), pt(lang, "consentThanks"), "give")} data-testid="pa-consent-give">{tp(lang, "give")}</button>
        </div>
      ) : null}
      {here("give")}
      <ul className="grid gap-2">
        {items.map((c) => (
          <li key={c.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-[12px] border border-[#e4dfe1] bg-white px-3.5 py-3" data-testid="pa-consent">
            {/* M10 Phase 2b (p-consents): the lock, what was agreed and when, Withdraw on the right */}
            <span className="mt-0.5 shrink-0 self-start text-[#800020]"><DsIcon name="lock" /></span>
            <span className="grid min-w-0 flex-1 basis-[12rem] gap-1 text-[15px]">
              <span className="text-[16px] font-semibold leading-snug text-[#1f1f22]">{c.title ?? purposeText(lang, c.purpose)}</span>
              <span className="flex flex-wrap items-center text-muted">{c.tenant_name === "MedBridge platform" || c.tenant_name === "RSPRS AI platform" ? "MedBridge" : c.tenant_name}{pt(lang, "agreedOn", { date: fmtDay(c.given_at), language: c.language === "en" ? pt(lang, "english") : c.language === "te" ? pt(lang, "telugu") : c.language === "hi" ? pt(lang, "hindi") : pt(lang, "yourLanguage") })}{c.given_by_me ? "" : pt(lang, "byFamily")}{c.used_by ? pt(lang, "inUse") : ""}<HelpTip text={pt(lang, "noticeVersion", { v: c.notice_version })} lang={lang} /></span>
              {c.scopes.length ? <Scopes items={c.scopes} lang={lang} /> : null}
            </span>
            {c.withdrawn_at ? <Chip tone="muted" testId="pa-consent-withdrawn">{pt(lang, "withdrawn")}</Chip> : <button type="button" className={`${BTN.secondary} ${BTN_SMALL}`} onClick={() => (clear(), setConfirm(c))} data-testid="pa-consent-withdraw">{tp(lang, "withdraw")}</button>}
            {confirm?.id === c.id ? (
              <WithdrawConfirm lang={lang} text={`${pt(lang, "withdrawQ", { what: confirm.title ?? purposeText(lang, confirm.purpose) })}${confirm.used_by ? pt(lang, "dependsEnds") : ""}`} onNo={() => setConfirm(null)} onYes={async () => (await run(() => api.withdrawConsent(confirm.id), pt(lang, "consentWithdrawn"), `consent:${c.id}`), setConfirm(null))} />
            ) : null}
            {here(`consent:${c.id}`) ? <div className="basis-full">{here(`consent:${c.id}`)}</div> : null}
          </li>
        ))}
      </ul>
    </Section>
  );
}

function WithdrawConfirm({ lang, text, onYes, onNo }: { lang: Lang; text: string; onYes: () => void; onNo: () => void }) {
  const ref = useRevealOnMount<HTMLDivElement>();
  return (
    <div ref={ref} tabIndex={-1} className={`flex basis-full flex-wrap items-center gap-2 rounded-[10px] bg-danger-soft p-2 outline-none ${REVEAL_MARGIN}`} role="alertdialog" aria-label={pt(lang, "withdrawQLabel")} data-testid="pa-withdraw-confirm">
      <span>{text}</span>
      <button type="button" className={bDanger} data-testid="pa-withdraw-yes" onClick={onYes}>{pt(lang, "yesWithdraw")}</button>
      <button type="button" className={bQuiet} onClick={onNo} data-testid="pa-withdraw-no">{pt(lang, "keepIt")}</button>
    </div>
  );
}

// ---------------------------------------------------------------- access history
const ROLE_KEY: Record<string, "r_front_desk" | "r_tenant_admin" | "r_doctor_assistant" | "r_billing_admin" | "r_doctor"> = { front_desk: "r_front_desk", tenant_admin: "r_tenant_admin", doctor_assistant: "r_doctor_assistant", billing_admin: "r_billing_admin", doctor: "r_doctor" };
function who(e: AccessEvent, lang: Lang = "en"): string {
  if (e.actor_kind === "doctor") return `${e.actor_name}, ${e.organisation}`;
  if (e.actor_kind === "family") return pt(lang, "yourFamily", { rel: e.relationship ?? pt(lang, "familyMember") });
  if (e.actor_kind === "emergency") return pt(lang, "emergencyAdmin");
  if (e.actor_kind === "platform") return pt(lang, "platformTeam");
  if (e.actor_kind === "system") return "MedBridge";
  const r = (e.roles ?? "").split(",").map((x) => (ROLE_KEY[x] ? pt(lang, ROLE_KEY[x]) : "")).filter(Boolean)[0] ?? pt(lang, "clinicStaff");
  return `${r}, ${e.organisation}`;
}

export function HistoryView({ api, pid, lang, focus }: { api: PatientApi; pid: string; lang: Lang; focus?: string }) {
  const [h, err] = useLoad(() => api.accessHistory(pid), [api, pid]);
  // M10 Phase 1 (FUNC-04 pattern): Home's "Emergency access" number opens Privacy at the emergency notices
  const emRef = useReveal<HTMLDivElement>(focus === "emergency" && h ? "emergency" : null, { block: "start" });
  if (!h) return <Loading err={err} />;
  return (
    <div className="grid gap-4" data-testid="pa-history">
      <div ref={emRef} tabIndex={-1} className={`outline-none ${REVEAL_MARGIN}`}>
      <Section title={tp(lang, "emergencyTitle")} icon="alert" testId="pa-emergency">
        {h.emergency.length === 0 ? (
          <p data-testid="pa-emergency-none">{pt(lang, "noEmergency")}</p>
        ) : (
          <ul className="grid gap-2">
            {h.emergency.map((b) => (
              <li key={b.id} className="grid gap-1 rounded-[12px] border-2 border-[#8a5a00] bg-[#fff4df] p-3 text-[15px]" data-testid="pa-emergency-row">
                <span className="font-semibold">{pt(lang, "emergencyOpened", { when: istText(b.approved_at) })}</span>
                <span>{pt(lang, "reasonGiven", { reason: b.reason })}</span>
                <span>{pt(lang, b.reads === 1 ? "viewRecorded" : "viewsRecorded", { n: b.reads, when: istText(b.expires_at) })}</span>
                <Chip tone={b.state === "reviewed" ? "ok" : "warn"} testId="pa-emergency-state">{pt(lang, b.state === "reviewed" ? "reviewed" : b.state === "active" ? "openNow" : "reviewPending")}</Chip>
              </li>
            ))}
          </ul>
        )}
      </Section>
      </div>
      <Section title={pt(lang, "whoOpened")} icon="timeline" testId="pa-events">
        {h.events.length === 0 ? (
          <p>{pt(lang, "noOneOpened")}</p>
        ) : (
          <ul className="m-0 grid list-none gap-2.5 p-0 text-[15px]">
            {h.events.slice(0, 80).map((e) => (
              // M10 Phase 2b (p-access-history): who, what, when, one card each, initials (O6)
              <li key={e.id} className={`flex items-center gap-3 rounded-[12px] border px-3.5 py-3 ${e.actor_kind === "emergency" ? "border-[#8a5a00] bg-[#fff4df]" : "border-[#e4dfe1] bg-white"}`} data-testid="pa-event" data-kind={e.actor_kind}>
                <InitialsAvatar name={who(e, lang)} />
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold leading-snug text-[#1f1f22]">{actionText(lang, e.action)}, {pt(lang, "by")} {who(e, lang)}{e.outcome === "denied" ? pt(lang, "refused") : ""}</span>
                  <span className="mt-0.5 block text-[14px] text-[#5f6166]">{istText(e.occurred_at)}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
        <p className="text-[14px] text-muted">{pt(lang, "ownNotListed")}</p>
      </Section>
    </div>
  );
}

// ---------------------------------------------------------------- family workspace
type PersonView = "summary" | "care" | "book";
function PersonPanel({ api, p, lang, view, setView, care, onLeave, revealKey }: { api: PatientApi; p: Person; lang: Lang; view: PersonView; setView: (v: PersonView) => void; care?: React.ReactNode; onLeave: () => void; revealKey: number }) {
  // M10 Phase 1 (FUNC-15): the part the person chose (what they share, care plan, booking) opens in view
  const [n, setN] = useState(0);
  const viewRef = useReveal<HTMLDivElement>(`${revealKey}:${n}`, { block: "start" });
  const pick = (v: PersonView) => (setView(v), setN((x) => x + 1));
  const [leaving, setLeaving] = useState(false);
  const has = (s: string) => p.scopes.includes(s);
  const who = p.name ?? pt(lang, "thisPerson");
  return (
    <div className="grid gap-3" data-testid="fam-person">
      <p className="m-0 rounded-[10px] bg-brand-50 p-2 text-[15px]" data-testid="fam-access">{pt(lang, "whatLets", { who, list: p.scopes.map((s) => (SCOPE_KNOWN(s) ? scopeText(lang, s) : pt(lang, "somethingTheyShared"))).join(", ") })}</p>
      <div className="flex flex-wrap gap-2" role="group" aria-label={pt(lang, "show")}>
        <button type="button" aria-pressed={view === "summary"} className={view === "summary" ? bPrimary : bQuiet} onClick={() => pick("summary")} data-testid="fam-view-summary">{pt(lang, "whatShare")}</button>
        {care ? <button type="button" aria-pressed={view === "care"} className={view === "care" ? bPrimary : bQuiet} onClick={() => pick("care")} data-testid="fam-view-care">{pt(lang, "carePlan")}</button> : null}
        {has("book_appointments") ? <button type="button" aria-pressed={view === "book"} className={view === "book" ? bPrimary : bQuiet} onClick={() => pick("book")} data-testid="fam-view-book">{pt(lang, "bookForThem")}</button> : null}
      </div>
      <div ref={viewRef} tabIndex={-1} className={`grid gap-3 outline-none ${REVEAL_MARGIN}`} data-testid="fam-view" data-view={view}>
        {view === "summary" ? <RecordsView api={api} pid={p.patient_id} lang={lang} family canAddReport={has("manage_records")} canAddMedicine={has("manage_medicines")} /> : null}
        {view === "care" ? care : null}
        {view === "book" ? <BookingsView api={api} pid={p.patient_id} lang={lang} family canBook showVisits={has("view_appointments")} directoryFirst /> : null}
      </div>
      {!has("view_appointments") && view === "summary" ? <NotShared what={pt(lang, "visits")} testId="fam-visits-not-shared" lang={lang} /> : null}
      <div className="grid gap-2 rounded-[12px] border border-brand-200 p-3" data-testid="fam-your-access">
        <p className="m-0 font-semibold">{pt(lang, "yourAccess")}</p>
        <p className="m-0 text-[14px] text-muted">{pt(lang, "decides", { who })}</p>
        {!leaving ? (
          <button type="button" className={`${bDanger} justify-self-start`} onClick={() => setLeaving(true)} data-testid="fam-leave">{tp(lang, "leave")}</button>
        ) : (
          <span className="flex flex-wrap items-center gap-2" role="alertdialog" aria-label={pt(lang, "stopHelpingQLabel")} data-testid="fam-leave-confirm">
            <span className="text-[15px]">{pt(lang, "stopHelpingQ", { who })}</span>
            <button type="button" className={bDanger} onClick={onLeave} data-testid="fam-leave-yes">{pt(lang, "yesStop")}</button>
            <button type="button" className={bQuiet} onClick={() => setLeaving(false)} data-testid="fam-leave-no">{pt(lang, "keepHelping")}</button>
          </span>
        )}
      </div>
    </div>
  );
}

// M9 UI-2 words (own file, so this import stays clear of the parity edits at the top of this file)
import { tu } from "../shell/ui2Text";

export function FamilyPeopleView({ api, lang, care, emptyText }: { api: PatientApi; lang: Lang; care?: (p: Person) => React.ReactNode; emptyText: string }) {
  const [people, err, reload] = useLoad<Person[]>(() => api.people(), [api]);
  const { run, banner } = useAction(reload);
  const [openId, setOpenId] = useState<string | null>(null);
  const [view, setView] = useState<PersonView>("summary");
  const [opens, setOpens] = useState(0);
  if (!people) return <Loading err={err} />;
  const open = (id: string, v: PersonView) => {
    if (openId === id && view === v) {
      setOpenId(null);
    } else {
      setOpenId(id);
      setView(v);
      setOpens((x) => x + 1);
    }
  };
  const active = people.filter((p) => p.status === "active");
  const focus = active.find((p) => p.id === openId) ?? active[0];
  return (
    <div className="@container grid gap-5" data-testid="ws-family-home">
      {banner}
      {people.length === 0 ? (
        <p className="m-0 text-muted" data-testid="fam-empty">{emptyText}</p>
      ) : (
        <div className={`grid gap-5 ${focus ? "@2xl:grid-cols-[minmax(0,1fr)_minmax(260px,320px)]" : ""}`}>
          <ul className="m-0 grid min-w-0 list-none content-start gap-3 p-0">
            {people.map((p) => (
              <li key={p.id} className={`${cardCls} grid gap-3`} data-testid="family-row">
                <span className="flex flex-wrap items-center gap-3">
                  <Avatar name={p.name ?? p.relationship} size={48} />
                  <span className="grid min-w-0 flex-1">
                    <span className="text-[17px] font-bold" data-testid="fam-name">{p.name ?? (p.status === "invited" ? pt(lang, "someoneInvited") : pt(lang, "nameNotShared"))}</span>
                    <span className="text-[15px] text-muted">{pt(lang, "youAreTheir", { rel: p.relationship })}{p.is_nri ? pt(lang, "livingAbroad") : ""}</span>
                  </span>
                  <Chip tone={p.status === "active" ? "ok" : "brand"} testId="fam-status">{p.status === "active" ? pt(lang, "active") : pt(lang, "invitation")}</Chip>
                </span>
                <Scopes items={p.scopes} who={pt(lang, "youCanSeeDo")} lang={lang} />
                {p.next_appointment ? (
                  <span className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-2 rounded-[12px] bg-brand-50 p-2 text-[15px]" data-testid="fam-next"><ShellIcon name="calendar" size={18} className="mt-1 text-brand-600" /><span className="grid">{tp(lang, "nextVisit")}: {p.next_appointment.doctor_name}, <When iso={p.next_appointment.starts_at} lang={lang} /></span></span>
                ) : null}
                <span className="flex flex-wrap gap-2">
                  {p.status === "invited" ? (
                    <>
                      <button type="button" className={bPrimary} onClick={() => run(() => api.accept(p.id), pt(lang, "acceptedOk"))} data-testid="fam-accept">{tp(lang, "accept")}</button>
                      <button type="button" className={bQuiet} onClick={() => run(() => api.revokeLink(p.id), pt(lang, "declinedOk"))} data-testid="fam-decline">{tp(lang, "decline")}</button>
                    </>
                  ) : (
                    <>
                      <button type="button" className={bSecondary} aria-expanded={openId === p.id} onClick={() => open(p.id, "summary")} data-testid="fam-open">{openId === p.id ? pt(lang, "close") : pt(lang, "open")}</button>
                      {care ? <button type="button" className={bQuiet} onClick={() => open(p.id, "care")} data-testid={`family-care-${p.patient_id.slice(-4)}`}>{pt(lang, "carePlan")}</button> : null}
                    </>
                  )}
                </span>
                {openId === p.id && p.status === "active" ? <PersonPanel api={api} p={p} lang={lang} view={view} setView={setView} revealKey={opens} care={care?.(p)} onLeave={() => (setOpenId(null), run(() => api.revokeLink(p.id), pt(lang, "stoppedHelping")))} /> : null}
              </li>
            ))}
          </ul>
          {focus ? (
            <aside className="grid content-start gap-5">
              <Card title={td(lang, "sharedSummary")} icon="shield" testId="fam-summary">
                <span className="flex items-center gap-2">
                  <Avatar name={focus.name ?? focus.relationship} size={36} />
                  <span className="font-bold">{focus.name ?? pt(lang, "someoneYouCare")}</span>
                </span>
                <ul className="m-0 grid list-none gap-1.5 p-0 text-[15px]">
                  {SHARE_SCOPES.map((sc) => (
                    <li key={sc} className="flex items-center justify-between gap-2 rounded-[10px] bg-brand-50 px-3 py-2">
                      <span>{scopeText(lang, sc)}</span>
                      {focus.scopes.includes(sc) ? <span className="inline-flex items-center gap-1 font-semibold text-[#1d6b3a]"><ShellIcon name="check" size={14} />{pt(lang, "shared")}</span> : <span className="text-muted">{pt(lang, "notSharedShort")}</span>}
                    </li>
                  ))}
                </ul>
                {/* M9 UI-2 (mockup Shared Summary): since when, and the care plan one tap away (Care Journeys stay inside the person, DEC-5 #6) */}
                <p className="m-0 text-[14px] text-muted" data-testid="fam-summary-since">{tu(lang, "linkedSince", { d: fmtDay(focus.invited_at) })}</p>
                {care ? (
                  <span className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-brand-200 px-3 py-1.5 text-[15px]" data-testid="fam-summary-care">
                    <span className="flex items-center gap-2 font-semibold"><ShellIcon name="timeline" size={18} className="text-brand-600" />{tu(lang, "carePlanRow")}</span>
                    <button type="button" className={`${bQuiet} !min-h-11 !px-3 !text-[15px]`} aria-label={`${tu(lang, "carePlanOpen")}: ${tu(lang, "carePlanRow")}`} onClick={() => (openId === focus.id && view === "care" ? setOpens((x) => x + 1) : open(focus.id, "care"))}>{tu(lang, "carePlanOpen")}</button>
                  </span>
                ) : null}
              </Card>
              <StatCard label={td(lang, "peopleCount")} value={active.length} icon="users" testId="fam-count" lang={lang} />
            </aside>
          ) : null}
        </div>
      )}
    </div>
  );
}

/** Family: the next visit of everyone who shares their visits, India time and the viewer's own time. */
export function FamilyVisitsView({ api, emptyText, lang = "en" }: { api: PatientApi; emptyText: string; lang?: Lang }) {
  const [people, err] = useLoad<Person[]>(() => api.people(), [api]);
  if (!people) return <Loading err={err} />;
  const withVisit = people.filter((p) => p.status === "active" && p.next_appointment).sort((a, b) => a.next_appointment!.starts_at.localeCompare(b.next_appointment!.starts_at));
  const noShare = people.filter((p) => p.status === "active" && !p.scopes.includes("view_appointments"));
  return (
    <div className="grid gap-3" data-testid="fam-visits">
      {withVisit.length === 0 ? <p className={`${card} m-0 text-muted`} data-testid="fam-visits-empty">{emptyText}</p> : (
        <ul className="m-0 grid list-none gap-2 p-0">
          {withVisit.map((p) => (
            <li key={p.id} className={`${card} flex flex-wrap items-start gap-3`} data-testid="fam-visit-row">
              <Avatar name={p.name ?? p.relationship} />
              <span className="grid gap-1 text-[15px]">
                <span className="font-semibold">{pt(lang, "withDoctor", { who: p.name ?? pt(lang, "someoneYouCare"), doctor: p.next_appointment!.doctor_name })}</span>
                <When iso={p.next_appointment!.starts_at} lang={lang} />
              </span>
            </li>
          ))}
        </ul>
      )}
      {noShare.length ? <p className="m-0 text-[14px] text-muted">{pt(lang, noShare.length === 1 ? "notSharedVisitsOne" : "notSharedVisitsMany", { names: noShare.map((p) => p.name ?? pt(lang, "someone")).join(", ") })}</p> : null}
    </div>
  );
}
