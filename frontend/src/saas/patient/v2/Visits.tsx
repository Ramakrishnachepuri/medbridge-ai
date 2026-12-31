// M10 Phase 2b, Visits (p-visits, p-visits-past, p-visit-detail, p-visit-cancel) and booking (p-book-1 to
// p-book-5, owner decision O11): doctor, location (only when more than one), date strip then times; pressing
// a time opens the confirmation straight away with the fee, the length, the place and the type; the optional
// sharing boxes start unticked; the consent is checked when Book visit is pressed and the message shows at
// the box. One booking request at a time (idempotency key, M9). The server decides everything.
import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Checkbox, Chip, DsIcon, EmptyState, InitialsAvatar, LoadingState, Note, Row, Rows, Segmented, Sheet, StatusLine, SuccessState, TextField } from "../../ds";
import { BTN, FOCUS } from "../../ds/tokens";
import type { Lang } from "../../shell/i18n";
import { useLoad, errText } from "../hooks";
import { type DoctorGroup, defaultPlace, groupDirectory, istText, localText, newBookingKey, rupeesOf, slotMinutes } from "../logic";
import { cancelReasonText, modeText, pt, statusText } from "../ptText";
import type { Appointment, Directory, DirectoryDoctor, PatientApi, PatientTab, Slot } from "../types";
import { dateStrip, dayParts, istTime, matchDoctor, saveFile, slotsByPart, splitVisits, visitIcs } from "./logic";
import { vt } from "./text";
import { ActionRow, Badge, H2, Hint, KV, Narrow, Screen } from "./ui";
import { useStack } from "./useStack";
import { NextSteps, ReadResult } from "./results";
import { BOOKED_NEXT, resultSpeech, rst } from "./resultsText";
import { parseBookSub, startChip } from "../whichDoctor/logic";

type S =
  | { id: "list"; past?: boolean; flash?: string }
  | { id: "visit"; appt: Appointment }
  | { id: "doctors" }
  | { id: "places"; g: DoctorGroup<DirectoryDoctor>; rebookOf?: Appointment }
  | { id: "times"; doctor: DirectoryDoctor | { id: string; display_name: string; place: string }; rebookOf?: Appointment; canChange: boolean }
  | { id: "confirm"; doctorName: string; slot: Slot; rebookOf?: Appointment }
  | { id: "booked"; appt: Appointment; moved: boolean };

const placeOf = (x: { organisation: string; cities: string[] }) => `${x.organisation}${x.cities.length ? `, ${x.cities.join(", ")}` : ""}`;
const slotPlace = (s: Slot) => (s.clinic ? `${s.clinic}${s.city ? `, ${s.city}` : ""}` : null);
const apptPlace = (a: Appointment) => [a.clinic ?? a.organisation, a.city].filter(Boolean).join(", ");

/** India time first, then the viewer's own clock when it differs (family abroad). */
function WhenText({ iso, lang }: { iso: string; lang: Lang }) {
  const here = localText(iso);
  return (
    <span className="grid">
      <span>{istText(iso)} {pt(lang, "indiaTime")}</span>
      {here ? <span className="text-[14px] font-normal text-[#5f6166]" data-testid="pa-local-time">{pt(lang, "yourTime")} {here}</span> : null}
    </span>
  );
}

function statusKind(s: string): "ok" | "warn" | "brand" | "plain" {
  return s === "confirmed" || s === "completed" ? "ok" : s === "cancelled_by_clinic" || s === "no_show" ? "warn" : s.startsWith("cancelled") ? "plain" : "brand";
}

export function VisitsTab({ api, pid, lang, initial, onNav, family = false }: { api: PatientApi; pid: string; lang: Lang; initial?: string; onNav: (t: PatientTab, sub?: string) => void; family?: boolean }) {
  // P5.2: a hand-off from Which Doctor ("book:spec=...&wd=...&doc=...") opens the doctors filtered to the specialty
  const handOff = useMemo(() => parseBookSub(initial), [initial]);
  const start: S[] = initial === "book" || handOff ? [{ id: "list" }, { id: "doctors" }] : [{ id: "list" }];
  const nav = useStack<S>(start);
  const [appts, aErr, reloadA] = useLoad<Appointment[]>(() => api.appointments(pid), [api, pid]);
  // UAT 2026-12-19 (owner item 3): the doctor list's "Next" time is read again after every booking,
  // move or cancellation, so a time just taken is never offered as the next free one.
  const [dir, dErr, reloadD] = useLoad<Directory>(() => api.directory("", ""), [api]);
  const groups = useMemo(() => groupDirectory(dir?.items ?? []), [dir]);
  useEffect(() => {
    if (initial?.startsWith("visit:") && appts) {
      const a = appts.find((x) => x.id === initial.slice(6));
      if (a) nav.reset([{ id: "list" }, { id: "visit", appt: a }]);
    }
    // only once the visits first arrive
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appts === null]);
  useEffect(() => {
    // P5.2: Book on one doctor of the Which Doctor answer goes straight to that doctor's times once the list arrives
    if (!handOff?.doc || !dir) return;
    const g = groups.find((x) => x.places.some((p) => p.id === handOff.doc));
    const place = g?.places.find((p) => p.id === handOff.doc);
    if (place) nav.push({ id: "times", doctor: place, canChange: true });
    // only once the directory first arrives
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dir === null]);
  const booked = () => {
    if (handOff?.wd) api.whichDoctorOutcome?.(pid, handOff.wd, "booked").catch(() => undefined);
    if (handOff?.vs) api.voiceOutcome?.(pid, handOff.vs, "booked").catch(() => undefined); // P5.V voice session
  };
  const s = nav.top;
  const openTimes = (g: DoctorGroup<DirectoryDoctor>, rebookOf?: Appointment) =>
    g.places.length > 1 ? nav.push({ id: "places", g, rebookOf }) : nav.push({ id: "times", doctor: g.places[0], rebookOf, canChange: false });
  const groupOfDoctor = (doctorId: string) => groups.find((g) => g.places.some((p) => p.id === doctorId));
  const rebook = (a: Appointment) => {
    const g = groupOfDoctor(a.doctor_id);
    if (g && g.places.length > 1) nav.push({ id: "places", g, rebookOf: a });
    else nav.push({ id: "times", doctor: { id: a.doctor_id, display_name: a.doctor_name, place: apptPlace(a) }, rebookOf: a, canChange: false });
  };

  if (s.id === "list") return <VisitsList api={api} lang={lang} appts={appts} err={aErr} groups={groups} past={!!s.past} flash={s.flash} onPast={(p) => nav.reset([{ id: "list", past: p }])} onOpen={(a) => nav.push({ id: "visit", appt: a })} onRebook={rebook} onBook={(g) => openTimes(g)} onAll={() => nav.push({ id: "doctors" })} />;
  if (s.id === "visit") {
    const a = appts?.find((x) => x.id === s.appt.id) ?? s.appt;
    return <VisitDetail api={api} lang={lang} a={a} onBack={nav.back} onPrepare={() => onNav("records", "visit")} onChange={() => rebook(a)} onCancelled={() => (reloadA(), reloadD(), nav.reset([{ id: "list", flash: vt(lang, "cancelledOk") }]))} />;
  }
  if (s.id === "doctors") return <Doctors lang={lang} dir={dir} err={dErr} onRetry={reloadD} groups={groups} onBack={nav.back} onBook={(g) => openTimes(g)} startSpec={handOff?.spec} />;
  if (s.id === "places") return <Places lang={lang} g={s.g} onBack={nav.back} onPick={(d) => nav.push({ id: "times", doctor: d, rebookOf: s.rebookOf, canChange: true })} />;
  if (s.id === "times") {
    const place = "organisation" in s.doctor ? placeOf(s.doctor) : s.doctor.place;
    return <Times api={api} lang={lang} doctorId={s.doctor.id} doctorName={s.doctor.display_name} place={place} canChange={s.canChange} onBack={nav.back} onPick={(slot) => nav.push({ id: "confirm", doctorName: s.doctor.display_name, slot, rebookOf: s.rebookOf })} />;
  }
  if (s.id === "confirm") return <Confirm api={api} pid={pid} lang={lang} family={family} doctorName={s.doctorName} slot={s.slot} rebookOf={s.rebookOf} onBack={nav.back} onBooked={(a) => (booked(), reloadA(), reloadD(), nav.reset([{ id: "list" }, { id: "booked", appt: a, moved: !!s.rebookOf }]))} />;
  return <Booked lang={lang} a={s.appt} moved={s.moved} onDone={() => nav.reset([{ id: "list" }])} />;
}

// ---------------------------------------------------------------- p-visits, p-visits-past
function VisitsList({ api, lang, appts, err, groups, past, flash, onPast, onOpen, onRebook, onBook, onAll }: { api: PatientApi; lang: Lang; appts: Appointment[] | null; err: string | null; groups: DoctorGroup<DirectoryDoctor>[]; past: boolean; flash?: string; onPast: (p: boolean) => void; onOpen: (a: Appointment) => void; onRebook: (a: Appointment) => void; onBook: (g: DoctorGroup<DirectoryDoctor>) => void; onAll: () => void }) {
  void api;
  const split = appts ? splitVisits(appts) : null;
  const mine = useMemo(() => {
    const seen = new Set(appts?.map((a) => a.doctor_id) ?? []);
    return groups.filter((g) => g.places.some((p) => seen.has(p.id)));
  }, [appts, groups]);
  const list = split ? (past ? split.past : split.upcoming) : null;
  const next = (g: DoctorGroup<DirectoryDoctor>) => g.places.map((p) => p.next_slot).filter((x): x is string => !!x).sort()[0];
  return (
    <Screen title={vt(lang, "visits")} lang={lang} testId="pa-bookings" tab="bookings">
      {flash ? <div className="mb-3"><StatusLine ok={flash} seq={1} okId="pa-ok" errId="pa-error" /></div> : null}
      <Segmented label={vt(lang, "visits")} value={past ? "past" : "upcoming"} onChange={(v) => onPast(v === "past")} options={[{ id: "upcoming", label: vt(lang, "upcomingTab"), testId: "pa-visits-upcoming" }, { id: "past", label: vt(lang, "pastTab"), testId: "pa-visits-past" }]} />
      <section data-testid="pa-visits">
        {!list ? (
          err ? <p className="m-0 text-[#a3262a]" role="alert" data-testid="pa-error">{err}</p> : <LoadingState lang={lang} />
        ) : list.length === 0 ? (
          <p className="m-0 rounded-[12px] border border-dashed border-[#e4dfe1] px-3.5 py-3 text-[15px] text-[#5f6166]" data-testid="pa-visits-empty">{vt(lang, past ? "noPastVisits" : "noUpcomingVisits")}</p>
        ) : (
          <Rows>
            {list.map((a) => (
              <ActionRow
                key={a.id}
                testId="pa-appt"
                data={{ "appt-id": a.id, status: a.status }}
                lead={<InitialsAvatar name={a.doctor_name} light={past} />}
                title={a.doctor_name}
                sub={
                  <>
                    {istText(a.starts_at)} {pt(lang, "indiaTime")} · {past ? apptPlace(a) : modeText(lang, a.mode)}
                    <span className="mt-1 flex flex-wrap items-center gap-2">
                      <span data-testid="pa-appt-status"><Badge kind={statusKind(a.status)}>{statusText(lang, a.status)}</Badge></span>
                      {a.status === "completed" ? <span>{vt(lang, "noteReady")}</span> : null}
                      {a.status === "cancelled_by_clinic" && cancelReasonText(lang, a.cancel_reason) ? <span data-testid="pa-appt-cancel-reason">{pt(lang, "cancelWhy", { reason: cancelReasonText(lang, a.cancel_reason) })}</span> : null}
                    </span>
                  </>
                }
                onOpen={() => onOpen(a)}
                end={past && a.can_rebook ? <Button small kind={a.status === "cancelled_by_clinic" ? "primary" : "secondary"} onClick={() => onRebook(a)} testId="pa-appt-rebook">{vt(lang, "rebook")}</Button> : undefined}
              />
            ))}
          </Rows>
        )}
      </section>
      <H2 action={<button type="button" className={`inline-flex min-h-11 items-center px-1 text-[15px] font-semibold text-[#800020] hover:underline ${FOCUS}`} onClick={onAll} data-testid="pa-see-all-doctors">{vt(lang, "seeAllDoctors")}</button>}>{vt(lang, "yourDoctors")}</H2>
      {mine.length ? (
        <Rows testId="pa-your-doctors">
          {mine.map((g) => (
            <ActionRow key={g.key} testId="pa-your-doctor" lead={<InitialsAvatar name={g.first.display_name} />} title={g.first.display_name} sub={<>{[...new Set(g.places.flatMap((p) => p.specialties))].join(", ")} · {g.places.length > 1 ? vt(lang, "locations", { n: g.places.length }) : g.places[0].cities.join(", ") || g.places[0].organisation}<br />{next(g) ? vt(lang, "nextShort", { when: istText(next(g)!) }) : vt(lang, "noOpen14")}</>} end={<Button small kind="secondary" onClick={() => onBook(g)} testId="pa-your-doctor-book">{vt(lang, "book")}</Button>} />
          ))}
        </Rows>
      ) : (
        <Button full onClick={onAll} testId="pa-visits-book" icon="steth">{vt(lang, "tileBook")}</Button>
      )}
    </Screen>
  );
}

// ---------------------------------------------------------------- p-visit-detail, p-visit-cancel
function VisitDetail({ api, lang, a, onBack, onPrepare, onChange, onCancelled }: { api: PatientApi; lang: Lang; a: Appointment; onBack: () => void; onPrepare: () => void; onChange: () => void; onCancelled: () => void }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok?: string; err?: string; seq: number }>({ seq: 0 });
  const here = localText(a.starts_at);
  const mins = slotMinutes(a);
  const live = !a.status.startsWith("cancelled") && a.status !== "completed" && a.status !== "no_show" && Date.parse(a.ends_at || a.starts_at) >= Date.now();
  // Join only when the server hands over a real link (the video visit is open and its link is ready); a
  // build without the endpoint, an in-person visit or a link not ready yet shows no button at all.
  const [joinUrl, setJoinUrl] = useState<string | null>(null);
  useEffect(() => {
    let on = true;
    if (live && a.mode === "video" && api.join) api.join(a.id).then((j) => on && setJoinUrl(j.can_join_now && j.join_url && /^https:\/\//.test(j.join_url) ? j.join_url : null), () => on && setJoinUrl(null));
    return () => {
      on = false;
    };
  }, [api, a.id, a.mode, live]);
  const rows = [
    { k: "when", label: vt(lang, "when"), value: `${istText(a.starts_at)} ${pt(lang, "indiaTime")}` },
    { k: "yourtime", label: vt(lang, "yourTime"), value: here ?? vt(lang, "sameIndia") },
    { k: "type", label: vt(lang, "type"), value: modeText(lang, a.mode) },
    { k: "where", label: vt(lang, "where"), value: apptPlace(a) },
    ...(mins ? [{ k: "length", label: vt(lang, "duration"), value: vt(lang, "minutes", { n: mins }) }] : []),
    { k: "fee", label: vt(lang, "fee"), value: a.fee_paise ? rupeesOf(a.fee_paise)! : vt(lang, "feeNone") },
    { k: "status", label: vt(lang, "status"), value: <Badge kind={statusKind(a.status)}>{statusText(lang, a.status)}</Badge> },
    // M10 final (gap 2): why the clinic cancelled, when it said
    ...(a.status === "cancelled_by_clinic" && cancelReasonText(lang, a.cancel_reason) ? [{ k: "why", label: vt(lang, "whyCancelled"), value: <span data-testid="pa-visit-cancel-reason">{pt(lang, "cancelWhy", { reason: cancelReasonText(lang, a.cancel_reason) })}</span> }] : []),
  ];
  return (
    <Screen title={vt(lang, "visitWith", { doctor: a.doctor_name })} onBack={onBack} lang={lang} testId="pa-visit" tab="bookings">
      <Narrow>
        <Row title={a.doctor_name} sub={a.organisation} lead={<InitialsAvatar name={a.doctor_name} />} end={null} />
        <div className="mt-3"><KV rows={rows} testId="pa-visit-kv" /></div>
        {joinUrl ? (
          <div className="mt-4 grid gap-1">
            <a href={joinUrl} target="_blank" rel="noopener noreferrer" className={`${BTN.primary} w-full no-underline`} data-testid="pa-join"><DsIcon name="video" size={20} /><span className="min-w-0 truncate">{vt(lang, "join")}</span></a>
          </div>
        ) : null}
        <div className="mt-4">
          <Rows>
            {live ? <Row icon="clip" title={vt(lang, "prepare")} sub={vt(lang, "prepareSub")} onClick={onPrepare} testId="pa-visit-prepare" /> : null}
            {live ? <Row icon="calendar" title={vt(lang, "addCal")} sub={vt(lang, "addCalSub")} onClick={() => (saveFile(`visit-${a.starts_at.slice(0, 10)}.ics`, visitIcs(a), "text/calendar"), setMsg((m) => ({ ok: vt(lang, "calSaved"), seq: m.seq + 1 })))} testId="pa-visit-calendar" /> : null}
            {a.can_rebook ? <Row icon="clock" title={a.status === "cancelled_by_clinic" ? vt(lang, "rebook") : vt(lang, "changeTime")} onClick={onChange} testId="pa-appt-rebook" /> : null}
            {a.can_cancel ? <Row icon="x" title={vt(lang, "cancelVisit")} onClick={() => setAsking(true)} testId="pa-appt-cancel" /> : null}
          </Rows>
        </div>
        <div className="mt-3"><StatusLine ok={msg.ok} err={msg.err} seq={msg.seq} okId="pa-ok" errId="pa-error" /></div>
      </Narrow>
      {asking ? (
        <Sheet title={vt(lang, "cancelQ")} onClose={() => setAsking(false)} lang={lang} testId="pa-cancel-confirm">
          <p className="m-0 text-[15px]">{vt(lang, "cancelLine", { doctor: a.doctor_name, when: `${istText(a.starts_at)} ${pt(lang, "indiaTime")}` })}</p>
          <div className="mt-4 flex flex-wrap gap-2.5 [&>*]:min-w-0 [&>*]:flex-1 [&>*]:basis-0">
            <Button kind="secondary" onClick={() => setAsking(false)} testId="pa-cancel-no">{vt(lang, "keepVisit")}</Button>
            <Button
              kind="danger"
              busy={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await api.cancel(a.id);
                  setAsking(false);
                  onCancelled();
                } catch (e) {
                  setAsking(false);
                  setMsg((m) => ({ err: errText(e), seq: m.seq + 1 }));
                } finally {
                  setBusy(false);
                }
              }}
              testId="pa-cancel-yes"
            >
              {vt(lang, "cancelVisit")}
            </Button>
          </div>
        </Sheet>
      ) : null}
    </Screen>
  );
}

/** WS3 (N17.4): a list that could not load says what happened (the server's or the network's plain words) and
 * offers Try again; the words keep the role alert and the pa-error test id. */
function LoadError({ lang, err, onRetry, boxed = false }: { lang: Lang; err: string; onRetry?: () => void; boxed?: boolean }) {
  return (
    <div className="grid gap-2 justify-items-start">
      <p className={`m-0 text-[15px] text-[#a3262a] ${boxed ? "rounded-[10px] bg-[#fbeaea] p-3" : ""}`} role="alert" data-testid="pa-error">{err}</p>
      {onRetry ? <Button kind="secondary" onClick={onRetry} testId="pa-error-retry">{vt(lang, "tryAgain")}</Button> : null}
    </div>
  );
}

// ---------------------------------------------------------------- p-book-1-doctor
function Doctors({ lang, dir, err, onRetry, groups, onBack, onBook, startSpec }: { lang: Lang; dir: Directory | null; err: string | null; onRetry?: () => void; groups: DoctorGroup<DirectoryDoctor>[]; onBack: () => void; onBook: (g: DoctorGroup<DirectoryDoctor>) => void; startSpec?: string[] }) {
  const [q, setQ] = useState("");
  const [chip, setChip] = useState("");
  const specialties = [...new Set((dir?.items ?? []).flatMap((d) => d.specialties))].sort();
  // P5.2: opened from Which Doctor, the list starts filtered to the suggested specialty (when a listed doctor has it)
  useEffect(() => {
    if (dir && startSpec?.length) setChip(startChip(specialties, startSpec));
    // only once the directory first arrives
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dir === null]);
  const langs = [...new Set((dir?.items ?? []).flatMap((d) => d.languages))].filter((l) => l === "te" || l === "hi");
  const shown = groups.filter((g) => g.places.some((p) => matchDoctor(p, q, chip)));
  const next = (g: DoctorGroup<DirectoryDoctor>) => g.places.map((p) => p.next_slot).filter((x): x is string => !!x).sort()[0];
  return (
    <Screen title={vt(lang, "bookTitle")} onBack={onBack} lang={lang} testId="pa-directory" tab="bookings">
      <TextField label={vt(lang, "search")} className="[&>label]:sr-only" placeholder={vt(lang, "search")} value={q} onChange={(e) => setQ(e.target.value)} type="search" testId="dir-search" lang={lang} />
      <div className="mb-3 flex flex-wrap gap-2" role="group" aria-label={pt(lang, "specialty")} data-testid="dir-chips">
        <Chip on={chip === ""} onClick={() => setChip("")} testId="dir-chip-all">{vt(lang, "all")}</Chip>
        {specialties.map((s) => <Chip key={s} on={chip === s} onClick={() => setChip(chip === s ? "" : s)} testId="dir-chip">{s}</Chip>)}
        {langs.map((l) => <Chip key={l} on={chip === `lang:${l}`} onClick={() => setChip(chip === `lang:${l}` ? "" : `lang:${l}`)} testId={`dir-chip-lang-${l}`}>{vt(lang, l === "te" ? "speaksTe" : "speaksHi")}</Chip>)}
      </div>
      {dir?.synthetic_only ? <Hint className="!mt-0 mb-3" testId="dir-synthetic-note">{pt(lang, "dirSynthetic")}</Hint> : null}
      {!dir ? (
        // WS3 (N17.4): the error offers the way out (Try again), not only the words
        err ? <LoadError lang={lang} err={err} onRetry={onRetry} /> : <LoadingState lang={lang} />
      ) : groups.length === 0 ? (
        // WS3 (N15.2): no verified doctor at all, so no word or choice can help: say why and what to do next
        <EmptyState icon="steth" text={vt(lang, "noVerifiedDoctors")} action={vt(lang, "backToVisits")} onAction={onBack} testId="dir-empty-none" />
      ) : shown.length === 0 ? (
        // WS3 (N15.2): nothing matches the search or chip: one press clears them
        <EmptyState icon="search" text={vt(lang, "noDoctors")} action={vt(lang, "showAllDoctors")} onAction={() => (setQ(""), setChip(""))} testId="dir-empty" />
      ) : (
        <Rows>
          {shown.map((g) => (
            <div key={g.key} data-testid="pa-doctor" data-doctor-key={g.key}>
              <ActionRow
                lead={<InitialsAvatar name={g.first.display_name} />}
                title={<span data-testid="pa-doctor-name">{g.first.display_name}</span>}
                sub={
                  <>
                    {[...new Set(g.places.flatMap((p) => p.specialties))].join(", ")} · {g.places.length > 1 ? vt(lang, "locations", { n: g.places.length }) : g.places[0].cities.join(", ") || g.places[0].organisation}
                    <br />
                    <span data-testid="pa-doctor-next">{next(g) ? vt(lang, "nextShort", { when: istText(next(g)!) }) : vt(lang, "noOpen14")}</span>
                    <br />
                    <span data-testid="pa-doctor-reg">{pt(lang, "registration", { council: g.first.council, number: g.first.registration_number })}</span>{" "}
                    <span data-testid="pa-doctor-label"><Badge kind="ok">{g.first.synthetic ? pt(lang, "testDoctor") : pt(lang, "regChecked")}</Badge></span>
                  </>
                }
                end={<Button small kind="secondary" onClick={() => onBook(g)} testId="pa-doctor-times">{vt(lang, "book")}</Button>}
              />
            </div>
          ))}
        </Rows>
      )}
      {dir?.drafts.length ? (
        <div data-testid="dir-drafts">
          <H2>{pt(lang, "drafts")}</H2>
          <Rows>
            {dir.drafts.map((d) => (
              <Row key={d.id} testId="dir-draft" lead={<InitialsAvatar name={d.name} light />} title={d.name} sub={<>{d.qualifications}{d.specialty ? `, ${d.specialty}` : ""} <span data-testid="dir-draft-label"><Badge kind="warn">{d.label_text}</Badge></span></>} end={null} dim />
            ))}
          </Rows>
        </div>
      ) : null}
    </Screen>
  );
}

// ---------------------------------------------------------------- p-book-2-location
function Places({ lang, g, onBack, onPick }: { lang: Lang; g: DoctorGroup<DirectoryDoctor>; onBack: () => void; onPick: (d: DirectoryDoctor) => void }) {
  const best = defaultPlace(g.places);
  return (
    <Screen title={vt(lang, "chooseLoc")} onBack={onBack} lang={lang} testId="pa-places" tab="bookings">
      <Narrow>
        <Row title={g.first.display_name} sub={[...new Set(g.places.flatMap((p) => p.specialties))].join(", ")} lead={<InitialsAvatar name={g.first.display_name} />} end={null} />
        <H2>{vt(lang, "where")}</H2>
        <Rows testId="pa-doctor-places">
          {g.places.map((x) => (
            <div key={x.id} data-testid="pa-doctor-place" data-place-id={x.id} data-best={x.id === best ? "1" : undefined}>
              <Row
                icon="mapclinic"
                title={placeOf(x)}
                sub={<span data-testid="pa-doctor-next">{x.modes.map((m) => modeText(lang, m)).join(", ")} · {x.next_slot ? vt(lang, "nextShort", { when: istText(x.next_slot) }) : vt(lang, "noOpen14")}</span>}
                dim={!x.next_slot}
                onClick={() => onPick(x)}
                testId="pa-place-open"
              />
            </div>
          ))}
        </Rows>
      </Narrow>
    </Screen>
  );
}

// ---------------------------------------------------------------- p-book-3-time
function Times({ api, lang, doctorId, doctorName, place, canChange, onBack, onPick }: { api: PatientApi; lang: Lang; doctorId: string; doctorName: string; place: string; canChange: boolean; onBack: () => void; onPick: (s: Slot) => void }) {
  const [slots, err, reloadSlots] = useLoad<Slot[]>(() => api.slots(doctorId, 14), [api, doctorId]);
  const strip = useMemo(() => dateStrip(slots ?? []), [slots]);
  const [day, setDay] = useState<string | null>(null);
  const cur = day ?? strip.find((d) => d.count > 0)?.day ?? null;
  const parts = cur && slots ? slotsByPart(slots, cur) : [];
  const timesRef = useRef<HTMLDivElement>(null);
  // CI #211 (iPhone 13, 390x664): with the 14 px text floor the first row of times opened under the phone's
  // bottom bar. When the times first appear (the first open day already chosen), the first row is brought on
  // screen the way a day press brings the times (nearest: no scroll at all where it already shows, and the
  // page title stays on screen).
  const shown = useRef(false);
  useEffect(() => {
    if (shown.current || !slots?.length || !cur) return;
    shown.current = true;
    requestAnimationFrame(() => timesRef.current?.querySelector<HTMLElement>("[data-testid=pa-slot]")?.scrollIntoView?.({ block: "nearest" }));
  }, [slots, cur]);
  return (
    <Screen title={vt(lang, "pickTime")} onBack={onBack} lang={lang} testId="pa-picker" tab="bookings">
      <ActionRow lead={<InitialsAvatar name={doctorName} />} title={doctorName} sub={place} end={canChange ? <button type="button" className={`inline-flex min-h-11 items-center px-1 text-[15px] font-semibold text-[#800020] hover:underline ${FOCUS}`} onClick={onBack} data-testid="pa-times-change">{vt(lang, "change")}</button> : undefined} />
      {!slots ? (
        <div className="mt-4">{err ? <LoadError lang={lang} err={err} onRetry={reloadSlots} boxed /> : <div data-testid="pa-slots-loading"><LoadingState text={pt(lang, "loadingTimes")} lang={lang} testId="pa-slots-loading-line" /></div>}</div>
      ) : !slots.length ? (
        <div className="mt-4 grid gap-3">
          <Note testId="pa-no-slots">{vt(lang, "noTimesHere")}</Note>
          {/* WS3 (N15.2): the way out, not only the words */}
          <span><Button kind="secondary" onClick={onBack} testId="pa-no-slots-back">{vt(lang, "chooseOtherDoctor")}</Button></span>
        </div>
      ) : (
        <>
          <H2>{cur ? dayParts(cur, lang).month : ""}</H2>
          <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1" role="group" aria-label={vt(lang, "pickTime")} data-testid="pa-days">
            {strip.map((d) => {
              const p = dayParts(d.day, lang);
              const on = d.day === cur;
              return (
                <button
                  key={d.day}
                  type="button"
                  disabled={!d.count}
                  aria-pressed={on}
                  aria-label={`${p.weekday} ${p.num}, ${d.count ? vt(lang, "openN", { n: d.count }) : vt(lang, "noOpen14")}`}
                  onClick={() => (setDay(d.day), requestAnimationFrame(() => timesRef.current?.scrollIntoView?.({ block: "nearest" })))}
                  className={`grid min-h-[68px] min-w-[54px] shrink-0 place-items-center rounded-[12px] border px-1.5 py-1.5 text-center ${on ? "border-[#800020] bg-[#800020] text-white" : d.count ? "border-[#d6cfd2] bg-white text-[#1f1f22] hover:border-[#800020]" : "border-[#e4dfe1] bg-[#f4f2f3] text-[#9a9599]"} ${FOCUS}`}
                  data-testid="pa-day"
                  data-day={d.day}
                >
                  <small className="text-[14px]">{p.weekday}</small>
                  <b className="text-[19px] leading-none">{p.num}</b>
                  <i className="text-[14px] not-italic">{d.count ? vt(lang, "openN", { n: d.count }) : "-"}</i>
                </button>
              );
            })}
          </div>
          <Hint>{vt(lang, "istNote")}</Hint>
          <div ref={timesRef} className="scroll-mb-[104px]" data-testid="pa-slots">
            {parts.map((g) => (
              <section key={g.part}>
                <H2>{vt(lang, g.part)}</H2>
                <div className="grid grid-cols-3 gap-2.5 md:grid-cols-4 xl:grid-cols-6">
                  {g.slots.map((x) => (
                    <button key={x.id} type="button" onClick={() => onPick(x)} className={`min-h-12 scroll-mb-[104px] rounded-[10px] border-[1.5px] border-[#800020] bg-white px-2 text-[15px] font-semibold text-[#800020] hover:bg-[#f8edf0] ${FOCUS}`} aria-label={`${istTime(x.starts_at)}, ${modeText(lang, x.mode)}`} data-testid="pa-slot" data-mode={x.mode}>
                      {istTime(x.starts_at)}
                    </button>
                  ))}
                </div>
              </section>
            ))}
          </div>
        </>
      )}
    </Screen>
  );
}

// ---------------------------------------------------------------- p-book-4-confirm
function Confirm({ api, pid, lang, family, doctorName, slot, rebookOf, onBack, onBooked }: { api: PatientApi; pid: string; lang: Lang; family: boolean; doctorName: string; slot: Slot; rebookOf?: Appointment; onBack: () => void; onBooked: (a: Appointment) => void }) {
  const [reason, setReason] = useState("");
  const [consent, setConsent] = useState(false);
  const [shareR, setShareR] = useState(false); // M10 acceptance: optional sharing starts UNTICKED
  const [shareM, setShareM] = useState(false);
  const [key] = useState(newBookingKey);
  const [busy, setBusy] = useState(false);
  const [need, setNeed] = useState(0); // the consent box was not ticked when Book was pressed
  const [err, setErr] = useState<{ text: string; seq: number } | null>(null);
  const inFlight = useRef(false);
  const needRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (need) {
      needRef.current?.scrollIntoView?.({ block: "center" });
      needRef.current?.querySelector("input")?.focus({ preventScroll: true });
    }
  }, [need]);
  const mins = slotMinutes(slot);
  const rows = [
    { k: "doctor", label: vt(lang, "doctor"), value: doctorName },
    { k: "place", label: vt(lang, "where"), value: slotPlace(slot) ?? modeText(lang, slot.mode) },
    { k: "when", label: vt(lang, "when"), value: <WhenText iso={slot.starts_at} lang={lang} /> },
    { k: "type", label: vt(lang, "type"), value: modeText(lang, slot.mode) },
    { k: "length", label: vt(lang, "duration"), value: mins ? vt(lang, "minutes", { n: mins }) : "-" },
    { k: "fee", label: vt(lang, "fee"), value: slot.fee_paise ? <>{rupeesOf(slot.fee_paise)}<span className="block text-[14px] font-normal text-[#5f6166]">{pt(lang, "billingOff")}</span></> : vt(lang, "feeNone") },
  ];
  const book = async () => {
    if (!consent) {
      setNeed((n) => n + 1);
      return;
    }
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setErr(null);
    const b = { slot_id: slot.id, consent, language: lang, reason, share_reports: shareR, share_medicines: shareM };
    try {
      const a = rebookOf ? await api.rebook(rebookOf.id, b, key) : await api.book(pid, b, key);
      onBooked(a);
    } catch (e) {
      setErr((x) => ({ text: errText(e), seq: (x?.seq ?? 0) + 1 }));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };
  return (
    <Screen title={vt(lang, rebookOf ? "confirmNewTime" : "confirmTitle")} onBack={onBack} lang={lang} testId="pa-book-form" tab="bookings">
      <Narrow>
        <div data-testid="pa-book-summary">
          <KV rows={rows} />
        </div>
        <span className="sr-only" data-testid="pa-book-when">{istText(slot.starts_at)}</span>
        <div className="mt-4">
          <TextField label={vt(lang, "reason")} optional lang={lang} maxLength={300} placeholder={vt(lang, "reasonPh")} value={reason} onChange={(e) => setReason(e.target.value)} testId="pa-book-reason" />
        </div>
        <fieldset className="m-0 border-0 p-0">
          <legend className="sr-only">{pt(lang, "shareOptional")}</legend>
          <Checkbox checked={shareR} onChange={setShareR} testId="pa-book-share-reports">{vt(lang, "shareReports")}</Checkbox>
          <Checkbox checked={shareM} onChange={setShareM} testId="pa-book-share-medicines">{vt(lang, "shareMeds")}</Checkbox>
          <Hint className="!mt-0 mb-2">{vt(lang, "shareHint")}</Hint>
        </fieldset>
        <div ref={needRef} className={`scroll-mb-[104px] rounded-[12px] px-2 ${need && !consent ? "bg-[#fbeaea] ring-1 ring-[#800020]" : "bg-[#faf3f5]"}`}>
          <Checkbox checked={consent} onChange={setConsent} testId="pa-book-consent" sub={vt(lang, "agreeNeeded")}>
            {vt(lang, family ? "agreeFamily" : "agree")}
            <span className="block text-[14px] text-[#38363a]">{pt(lang, "bookConsent")}</span>
          </Checkbox>
          {need && !consent ? <p className="m-0 pb-2 text-[14px] font-semibold text-[#800020]" role="alert" data-testid="pa-book-consent-error">{vt(lang, "tickToBook")}</p> : null}
        </div>
        {err ? <div className="mt-3"><StatusLine err={err.text} seq={err.seq} okId="pa-ok" errId="pa-error" /></div> : null}
        <div className="mt-4">
          <Button full busy={busy} onClick={() => void book()} testId="pa-book-submit">{vt(lang, rebookOf ? "moveVisit" : "bookVisit")}</Button>
        </div>
      </Narrow>
    </Screen>
  );
}

// ---------------------------------------------------------------- p-book-5-success
function Booked({ lang, a, moved, onDone }: { lang: Lang; a: Appointment; moved: boolean; onDone: () => void }) {
  const [saved, setSaved] = useState(0);
  const okLine = pt(lang, moved ? "rebookedOk" : "booked", { doctor: a.doctor_name, when: istText(a.starts_at) });
  const next = BOOKED_NEXT.map((k) => rst(lang, k)); // P5.3 (8.6)
  return (
    <Screen title={vt(lang, moved ? "movedTitle" : "bookedTitle")} lang={lang} testId="pa-booked" tab="bookings">
      <Narrow className="justify-self-center text-center">
        <SuccessState title={`${a.doctor_name}`} testId="pa-booked-state">
          <p className="m-0 text-[16px]" data-testid="pa-ok">{okLine}</p>
          <p className="m-0 text-[15px] text-[#5f6166]">{apptPlace(a)} · {modeText(lang, a.mode)}</p>
        </SuccessState>
        <div className="mt-4 flex flex-wrap gap-2.5 [&>*]:min-w-0 [&>*]:flex-1 [&>*]:basis-0">
          <Button kind="secondary" icon="calendar" onClick={() => (saveFile(`visit-${a.starts_at.slice(0, 10)}.ics`, visitIcs(a), "text/calendar"), setSaved((n) => n + 1))} testId="pa-booked-calendar">{vt(lang, "addCal")}</Button>
          <Button onClick={onDone} testId="pa-booked-done">{vt(lang, "done")}</Button>
        </div>
        {saved ? <div className="mt-2"><StatusLine ok={vt(lang, "calSaved")} seq={saved} okId="pa-cal-ok" errId="pa-cal-err" /></div> : null}
        <div className="mt-4 grid gap-3">
          <NextSteps lang={lang} items={next} testId="pa-booked-next" />
          <div className="justify-self-start"><ReadResult lang={lang} text={resultSpeech(lang, [okLine, `${apptPlace(a)}, ${modeText(lang, a.mode)}`], next)} testId="pa-booked-speak" /></div>
        </div>
        <Hint className="mt-3 text-center">{vt(lang, "bookedHint")}</Hint>
      </Narrow>
    </Screen>
  );
}

