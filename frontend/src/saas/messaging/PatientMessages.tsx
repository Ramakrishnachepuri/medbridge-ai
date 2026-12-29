// Message a Doctor, patient side (mockup 38): the person's conversations and the verified doctors who take messages;
// a conversation with its messages ("Doctor reply" label, never AI), one short not-an-emergency line with a link to
// emergency help, sharing files from the health records with consent, and the visits with this doctor (book, change
// time). Message text is drawn as plain text only (React escapes it; no markup, no links made from it).
import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Checkbox, EmptyState, InitialsAvatar, LinkButton, LoadingState, Note, Row, Rows, SectionHeader, Sheet, Tag } from "../ds";
import type { Lang } from "../shell/i18n";
import type { PatientTab } from "../patient/types";
import { Screen } from "../patient/v2/ui";
import type { Slot } from "../patient/types";
import { errInfo, type LibraryFile, type MessagingApi, type MsgDoctor, type MsgThread, type MsgThreadFull, newKey } from "./api";
import { draftProblem, MAX_CHARS, replyText, senderText, when } from "./logic";
import { mt } from "./text";

const SHARE_DAYS = 30;

export function EmergencyLine({ lang, extra }: { lang: Lang; extra?: string | null }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <p className="m-0 mb-3 flex flex-wrap items-center gap-x-2 text-[15px] text-[#5f6166]" data-testid="msg-not-emergency">
        <span>{mt(lang, "notEmergency")}</span>
        <LinkButton onClick={() => setOpen(true)} testId="msg-emergency-link">{mt(lang, "emergencyHelp")}</LinkButton>
      </p>
      {open ? (
        <Sheet title={mt(lang, "emergencyHelp")} onClose={() => setOpen(false)} lang={lang} testId="msg-emergency-sheet">
          <p className="m-0 text-[17px] leading-relaxed">{extra || mt(lang, "emergencyLine")}</p>
        </Sheet>
      ) : null}
    </>
  );
}

export function PatientMessages({ api, pid, lang, onNav, onBack }: { api: MessagingApi; pid: string; lang: Lang; onNav: (t: PatientTab, sub?: string) => void; onBack?: () => void }) {
  const [tid, setTid] = useState<string | null>(null);
  return tid ? (
    <ThreadView key={tid} api={api} tid={tid} pid={pid} lang={lang} onBack={() => setTid(null)} onNav={onNav} />
  ) : (
    <ListView api={api} pid={pid} lang={lang} onOpen={setTid} onBack={onBack} />
  );
}

function ListView({ api, pid, lang, onOpen, onBack }: { api: MessagingApi; pid: string; lang: Lang; onOpen: (id: string) => void; onBack?: () => void }) {
  const [threads, setThreads] = useState<MsgThread[] | null>(null);
  const [doctors, setDoctors] = useState<MsgDoctor[] | null>(null);
  const [free, setFree] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    api.threads(pid).then((r) => live && setThreads(r.items), (e) => live && (setThreads([]), setErr(errInfo(e).message || mt(lang, "failed"))));
    api.doctors().then((r) => live && (setDoctors(r.items), setFree(r.free)), () => live && setDoctors([]));
    return () => {
      live = false;
    };
  }, [api, pid, lang]);
  const start = async (d: MsgDoctor) => {
    setBusy(d.id);
    setErr(null);
    try {
      const t = await api.open(pid, d.id);
      onOpen(t.id);
    } catch (e) {
      setErr(errInfo(e).message || mt(lang, "failed"));
    } finally {
      setBusy(null);
    }
  };
  return (
    <Screen title={mt(lang, "title")} lead={mt(lang, "lead")} onBack={onBack} lang={lang} testId="msg-patient" tab="messages">
      <EmergencyLine lang={lang} />
      {err ? <p className="m-0 mb-3 rounded-[12px] bg-[#fbeaea] p-3 text-[16px] text-[#a3262a]" role="alert" data-testid="msg-error">{err}</p> : null}
      <SectionHeader title={mt(lang, "myConversations")} />
      {threads === null ? (
        <LoadingState lang={lang} testId="msg-loading" />
      ) : threads.length === 0 ? (
        <p className="m-0 mb-4 text-[16px] text-[#5f6166]" data-testid="msg-no-threads">{mt(lang, "noConversations")}</p>
      ) : (
        <Rows label={mt(lang, "myConversations")} testId="msg-threads">
          {threads.map((t) => (
            <Row
              key={t.id}
              lead={<InitialsAvatar name={t.doctor_name} />}
              title={t.doctor_name}
              sub={[t.organisation, when(t.last_message_at, lang)].filter(Boolean).join(" · ")}
              end={t.unread > 0 ? <Tag kind="brand">{mt(lang, "unread", { n: t.unread })}</Tag> : undefined}
              onClick={() => onOpen(t.id)}
              testId="msg-thread-row"
            />
          ))}
        </Rows>
      )}
      <div className="mt-6">
        <SectionHeader title={mt(lang, "doctorsTaking")} />
        {free ? <p className="m-0 mb-2 text-[15px] text-[#5f6166]" data-testid="msg-free">{mt(lang, "free")}</p> : null}
        {doctors === null ? (
          <LoadingState lang={lang} />
        ) : doctors.length === 0 ? (
          <EmptyState icon="steth" text={mt(lang, "noDoctors")} testId="msg-no-doctors" />
        ) : (
          <ul className="m-0 grid list-none gap-3 p-0" data-testid="msg-doctors">
            {doctors.map((d) => (
              <li key={d.id} className="grid gap-2 rounded-[14px] border border-[#ecdfe3] p-4" data-testid="msg-doctor">
                <div className="flex items-center gap-3">
                  <InitialsAvatar name={d.display_name} />
                  <div className="min-w-0">
                    <p className="m-0 text-[18px] font-semibold">{d.display_name}</p>
                    <p className="m-0 text-[15px] text-[#5f6166]">{[d.specialties.join(", "), d.organisation].filter(Boolean).join(" · ")}</p>
                  </div>
                </div>
                <p className="m-0 flex flex-wrap gap-2 text-[15px]">
                  <Tag kind="ok">{d.label === "synthetic_verified" ? mt(lang, "synthetic") : mt(lang, "verified")}</Tag>
                  {d.reply_days ? <span data-testid="msg-reply-days">{replyText(d.reply_days, lang)}</span> : null}
                </p>
                <Button kind="secondary" busy={busy === d.id} onClick={() => start(d)} testId="msg-write">{mt(lang, "write")}</Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Screen>
  );
}

function ThreadView({ api, tid, pid, lang, onBack, onNav }: { api: MessagingApi; tid: string; pid: string; lang: Lang; onBack: () => void; onNav: (t: PatientTab, sub?: string) => void }) {
  const [t, setT] = useState<MsgThreadFull | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [emergency, setEmergency] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);
  const [files, setFiles] = useState<string[]>([]);
  const [consent, setConsent] = useState(false);
  const [moving, setMoving] = useState<string | null>(null);
  const [reporting, setReporting] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const key = useRef(newKey());
  const load = useCallback(async () => {
    try {
      const x = await api.thread(tid);
      setT(x);
      if (x.unread > 0) await api.read(tid).catch(() => undefined);
    } catch (e) {
      setErr(errInfo(e).message || mt(lang, "failed"));
    }
  }, [api, tid, lang]);
  useEffect(() => {
    void load();
  }, [load]);
  const send = async (ack = false) => {
    const p = draftProblem(text, lang) ?? (files.length && !consent ? mt(lang, "shareNeedConsent") : null);
    setProblem(p);
    if (p) return;
    setBusy(true);
    try {
      await api.send(tid, { text, document_ids: files, share_days: SHARE_DAYS, consent: files.length ? consent : false, emergency_ack: ack, language: lang }, key.current);
      key.current = newKey();
      setText("");
      setFiles([]);
      setConsent(false);
      setEmergency(null);
      setNote(mt(lang, "sent"));
      await load();
    } catch (e) {
      const x = errInfo(e);
      if (x.code === "emergency_check") setEmergency(x.message || mt(lang, "emergencyLine"));
      else setProblem(x.message || mt(lang, "failed"));
    } finally {
      setBusy(false);
    }
  };
  if (err) return <Screen title={mt(lang, "title")} onBack={onBack} lang={lang} testId="msg-thread"><Note alert testId="msg-error">{err}</Note></Screen>;
  if (!t) return <Screen title={mt(lang, "title")} onBack={onBack} lang={lang} testId="msg-thread"><LoadingState lang={lang} /></Screen>;
  const open = t.status === "open";
  return (
    <Screen title={t.doctor_name} lead={[t.organisation, replyText(t.reply_days, lang)].filter(Boolean).join(" · ")} onBack={onBack} lang={lang} testId="msg-thread" tab="messages">
      <EmergencyLine lang={lang} />
      <p className="m-0 mb-3 text-[15px] text-[#5f6166]" data-testid="msg-not-ai">{mt(lang, "notAi")}</p>
      <ol className="m-0 mb-4 grid list-none gap-3 p-0" aria-label={mt(lang, "title")} data-testid="msg-messages">
        {t.messages.length === 0 ? <li className="text-[16px] text-[#5f6166]" data-testid="msg-no-messages">{mt(lang, "noMessages")}</li> : null}
        {t.messages.map((m) => (
          <li key={m.id} className={`grid max-w-[min(100%,560px)] gap-1 rounded-[14px] p-3 ${m.mine ? "justify-self-end bg-[#f8edf0]" : m.label === "doctor_reply" ? "justify-self-start border-2 border-[#1d6b52] bg-white" : "justify-self-start bg-[#f3f3f5]"}`} data-testid="msg-message" data-label={m.label}>
            <span className={`text-[14px] font-semibold ${m.label === "doctor_reply" && !m.mine ? "text-[#1d6b52]" : "text-[#5f6166]"}`} data-testid="msg-sender">{senderText(m, lang, "patient")}</span>
            <p className="m-0 whitespace-pre-wrap break-words text-[17px] leading-relaxed" data-testid="msg-text">{m.text}</p>
            <span className="text-[13px] text-[#5f6166]">{when(m.created_at, lang)}</span>
          </li>
        ))}
      </ol>
      {t.documents.length ? (
        <div className="mb-4">
          <SectionHeader title={mt(lang, "sharedFiles")} />
          <Rows testId="msg-shared">
            {t.documents.map((d) => <Row key={d.id} icon="file" title={d.title || mt(lang, "untitled")} sub={d.available ? d.doc_date ?? "" : mt(lang, "fileStopped")} dim={!d.available} testId="msg-shared-file" />)}
          </Rows>
        </div>
      ) : null}
      {open ? (
        <div className="grid gap-2" data-testid="msg-compose">
          <label className="text-[16px] font-semibold" htmlFor="msg-text-input">{mt(lang, "messageLabel")}</label>
          <textarea
            id="msg-text-input"
            className="min-h-[120px] w-full rounded-[12px] border border-[#d9cdd1] p-3 text-[17px] leading-relaxed focus:outline focus:outline-2 focus:outline-[#8a1538]"
            value={text}
            maxLength={MAX_CHARS}
            onChange={(e) => (setText(e.target.value), setProblem(null), setNote(null))}
            aria-describedby="msg-hint"
            data-testid="msg-input"
          />
          <p id="msg-hint" className="m-0 text-[14px] text-[#5f6166]">{mt(lang, "messageHint")}</p>
          {files.length ? <p className="m-0 text-[15px]" data-testid="msg-files-chosen">{mt(lang, "sharedFiles")}: {files.length}</p> : null}
          {problem ? <p className="m-0 text-[16px] text-[#a3262a]" role="alert" data-testid="msg-problem">{problem}</p> : null}
          {note ? <p className="m-0 text-[16px] text-[#1d6b52]" role="status" data-testid="msg-sent">{note}</p> : null}
          <div className="flex flex-wrap gap-2">
            <Button busy={busy} onClick={() => send(false)} testId="msg-send">{busy ? mt(lang, "sending") : mt(lang, "send")}</Button>
            {t.can_share ? <Button kind="secondary" onClick={() => setSharing(true)} testId="msg-share">{mt(lang, "share")}</Button> : null}
          </div>
        </div>
      ) : (
        <Note testId="msg-blocked">{mt(lang, "blocked")}</Note>
      )}
      <div className="mt-6">
        <SectionHeader title={mt(lang, "visits")} />
        {t.visits && t.visits.length ? (
          <Rows testId="msg-visits">
            {t.visits.map((v) => (
              <Row key={v.id} icon="calendar" title={when(v.starts_at, lang)} sub={v.clinic ?? v.organisation} end={v.can_rebook ? <Button small kind="secondary" onClick={() => setMoving(v.id)} testId="msg-change-time">{mt(lang, "changeTime")}</Button> : undefined} testId="msg-visit" />
            ))}
          </Rows>
        ) : (
          <p className="m-0 mb-2 text-[16px] text-[#5f6166]" data-testid="msg-no-visits">{mt(lang, "noVisits")}</p>
        )}
        {t.can_book ? <div className="mt-2"><Button kind="secondary" onClick={() => onNav("bookings", "book")} testId="msg-book">{mt(lang, "book")}</Button></div> : null}
      </div>
      {t.side === "patient" ? <div className="mt-6"><LinkButton onClick={() => setReporting(true)} testId="msg-report">{mt(lang, "report")}</LinkButton></div> : null}
      {emergency ? (
        <Sheet title={mt(lang, "emergencyFound")} onClose={() => setEmergency(null)} lang={lang} testId="msg-emergency-check">
          <p className="m-0 mb-4 text-[17px] leading-relaxed" data-testid="msg-emergency-text">{emergency}</p>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => setEmergency(null)} testId="msg-emergency-close">{mt(lang, "close")}</Button>
            <Button kind="secondary" onClick={() => send(true)} testId="msg-send-anyway">{mt(lang, "sendAnyway")}</Button>
          </div>
        </Sheet>
      ) : null}
      {sharing ? <ShareSheet api={api} pid={pid} lang={lang} chosen={files} consent={consent} onDone={(ids, ok) => (setFiles(ids), setConsent(ok), setSharing(false))} onClose={() => setSharing(false)} /> : null}
      {moving ? <MoveSheet api={api} doctorId={t.doctor_id} apptId={moving} lang={lang} onClose={() => setMoving(null)} onMoved={() => (setMoving(null), setNote(mt(lang, "moved")), void load())} /> : null}
      {reporting ? <ReportSheet api={api} tid={tid} lang={lang} onClose={() => setReporting(false)} onDone={() => (setReporting(false), setNote(mt(lang, "reported")), void load())} /> : null}
    </Screen>
  );
}

function ShareSheet({ api, pid, lang, chosen, consent, onDone, onClose }: { api: MessagingApi; pid: string; lang: Lang; chosen: string[]; consent: boolean; onDone: (ids: string[], ok: boolean) => void; onClose: () => void }) {
  const [items, setItems] = useState<LibraryFile[] | null>(null);
  const [ids, setIds] = useState<string[]>(chosen);
  const [ok, setOk] = useState(consent);
  useEffect(() => {
    api.library(pid).then((x) => setItems(x.filter((f) => f.scan_status === "clean")), () => setItems([]));
  }, [api, pid]);
  return (
    <Sheet title={mt(lang, "share")} onClose={onClose} lang={lang} testId="msg-share-sheet">
      <p className="m-0 mb-3 text-[16px]">{mt(lang, "shareLead", { n: SHARE_DAYS })}</p>
      {items === null ? <LoadingState lang={lang} /> : items.length === 0 ? <p className="m-0 text-[16px]" data-testid="msg-no-files">{mt(lang, "noFiles")}</p> : (
        <div className="grid gap-2" data-testid="msg-files">
          {items.slice(0, 50).map((f) => (
            <Checkbox key={f.id} checked={ids.includes(f.id)} onChange={(v) => setIds((s) => (v ? [...s, f.id].slice(0, 10) : s.filter((x) => x !== f.id)))} sub={f.doc_date ?? undefined} testId="msg-file">{f.title || mt(lang, "untitled")}</Checkbox>
          ))}
          <div className="mt-2 border-t border-[#ecdfe3] pt-3"><Checkbox checked={ok} onChange={setOk} testId="msg-share-consent">{mt(lang, "shareConsent")}</Checkbox></div>
        </div>
      )}
      <div className="mt-4"><Button onClick={() => onDone(ids, ok)} disabled={!items?.length} testId="msg-share-done">{mt(lang, "save")}</Button></div>
    </Sheet>
  );
}

function MoveSheet({ api, doctorId, apptId, lang, onClose, onMoved }: { api: MessagingApi; doctorId: string; apptId: string; lang: Lang; onClose: () => void; onMoved: () => void }) {
  const [slots, setSlots] = useState<Slot[] | null>(null);
  const [pick, setPick] = useState<string | null>(null);
  const [ok, setOk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const key = useRef(newKey());
  useEffect(() => {
    api.slots(doctorId).then((x) => setSlots(x.slice(0, 20)), () => setSlots([]));
  }, [api, doctorId]);
  const go = async () => {
    if (!pick || !ok) return;
    setBusy(true);
    setProblem(null);
    try {
      await api.reschedule(apptId, pick, lang, key.current);
      onMoved();
    } catch (e) {
      setProblem(errInfo(e).message || mt(lang, "failed"));
      key.current = newKey();
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet title={mt(lang, "pickTime")} onClose={onClose} lang={lang} testId="msg-move-sheet">
      {slots === null ? <LoadingState lang={lang} /> : slots.length === 0 ? <p className="m-0 text-[16px]">{mt(lang, "noTimes")}</p> : (
        <div className="grid gap-2" role="radiogroup" aria-label={mt(lang, "pickTime")} data-testid="msg-slots">
          {slots.map((s) => (
            <button key={s.id} type="button" role="radio" aria-checked={pick === s.id} onClick={() => setPick(s.id)} className={`min-h-12 rounded-[12px] border-2 px-4 text-left text-[17px] ${pick === s.id ? "border-[#8a1538] bg-[#f8edf0]" : "border-[#d9cdd1] bg-white"}`} data-testid="msg-slot">
              {when(s.starts_at, lang)}{s.clinic ? ` · ${s.clinic}` : ""}
            </button>
          ))}
        </div>
      )}
      {pick ? <div className="mt-3"><Checkbox checked={ok} onChange={setOk} testId="msg-move-consent">{mt(lang, "moveConsent")}</Checkbox></div> : null}
      {problem ? <p className="m-0 mt-2 text-[16px] text-[#a3262a]" role="alert" data-testid="msg-move-problem">{problem}</p> : null}
      <div className="mt-4"><Button busy={busy} disabled={!pick || !ok} onClick={go} testId="msg-move-confirm">{mt(lang, "confirmMove")}</Button></div>
    </Sheet>
  );
}

export function ReportSheet({ api, tid, lang, onClose, onDone }: { api: MessagingApi; tid: string; lang: Lang; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState<string>("");
  const [block, setBlock] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const reasons: [string, Parameters<typeof mt>[1]][] = [["abuse", "rAbuse"], ["spam", "rSpam"], ["not_medical", "rNotMedical"], ["other", "rOther"]];
  const go = async () => {
    if (!reason) return;
    setBusy(true);
    try {
      await api.report(tid, reason, block);
      onDone();
    } catch (e) {
      setProblem(errInfo(e).message || mt(lang, "failed"));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet title={mt(lang, "report")} onClose={onClose} lang={lang} testId="msg-report-sheet">
      <p className="m-0 mb-3 text-[16px]">{mt(lang, "reportLead")}</p>
      <div className="grid gap-2" role="radiogroup" aria-label={mt(lang, "report")}>
        {reasons.map(([id, k]) => (
          <button key={id} type="button" role="radio" aria-checked={reason === id} onClick={() => setReason(id)} className={`min-h-12 rounded-[12px] border-2 px-4 text-left text-[17px] ${reason === id ? "border-[#8a1538] bg-[#f8edf0]" : "border-[#d9cdd1] bg-white"}`} data-testid={`msg-reason-${id}`}>
            {mt(lang, k)}
          </button>
        ))}
      </div>
      <div className="mt-3"><Checkbox checked={block} onChange={setBlock} testId="msg-block">{mt(lang, "block")}</Checkbox></div>
      {problem ? <p className="m-0 mt-2 text-[16px] text-[#a3262a]" role="alert">{problem}</p> : null}
      <div className="mt-4"><Button busy={busy} disabled={!reason} onClick={go} testId="msg-report-send">{mt(lang, "sendReport")}</Button></div>
    </Sheet>
  );
}
