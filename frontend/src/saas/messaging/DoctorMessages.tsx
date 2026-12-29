// Message a Doctor, doctor side (mockup 39): the inbox in this clinic with unread counts, the doctor's own setting
// (take messages, usual reply time), and one conversation with the patient's basic profile, the files they shared
// while the share lasts, and the reply box. Message text is drawn as plain text only.
import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Checkbox, InitialsAvatar, LinkButton, LoadingState, Note, Row, Rows, SectionHeader, Tag } from "../ds";
import type { Lang } from "../shell/i18n";
import { errInfo, type MessagingApi, type MsgSettings, type MsgThread, type MsgThreadFull, newKey } from "./api";
import { draftProblem, MAX_CHARS, senderText, totalUnread, when } from "./logic";
import { ReportSheet } from "./PatientMessages";
import { mt } from "./text";

export function DoctorMessages({ api, lang }: { api: MessagingApi; lang: Lang }) {
  const [tid, setTid] = useState<string | null>(null);
  return (
    <section className="mb-6 grid gap-0 rounded-[16px] border border-[#ecdfe3] bg-white p-4 md:p-5" aria-labelledby="msg-inbox-title" data-testid="msg-doctor">
      <h2 id="msg-inbox-title" className="m-0 mb-1 text-[20px] font-bold">{mt(lang, "inbox")}</h2>
      {tid ? <DoctorThread key={tid} api={api} tid={tid} lang={lang} onBack={() => setTid(null)} /> : <Inbox api={api} lang={lang} onOpen={setTid} />}
    </section>
  );
}

function Inbox({ api, lang, onOpen }: { api: MessagingApi; lang: Lang; onOpen: (id: string) => void }) {
  const [items, setItems] = useState<MsgThread[] | null>(null);
  const [settings, setSettings] = useState<MsgSettings | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    api.inbox().then((r) => live && (setItems(r.items), setSettings(r.settings)), (e) => live && (setItems([]), setErr(errInfo(e).message || mt(lang, "failed"))));
    return () => {
      live = false;
    };
  }, [api, lang]);
  const unread = items ? totalUnread(items) : 0;
  return (
    <>
      <p className="m-0 mb-3 text-[15px] text-[#5f6166]">{mt(lang, "inboxLead")}</p>
      {settings ? <SettingsBox api={api} lang={lang} initial={settings} /> : null}
      {err ? <Note alert testId="msg-error">{err}</Note> : null}
      <SectionHeader title={unread ? `${mt(lang, "inbox")} (${mt(lang, "unread", { n: unread })})` : mt(lang, "inbox")} testId="msg-inbox-head" />
      {items === null ? (
        <LoadingState lang={lang} />
      ) : items.length === 0 ? (
        <p className="m-0 text-[16px] text-[#5f6166]" data-testid="msg-inbox-empty">{mt(lang, "inboxEmpty")}</p>
      ) : (
        <Rows label={mt(lang, "inbox")} testId="msg-inbox">
          {items.map((t) => (
            <Row
              key={t.id}
              lead={<InitialsAvatar name={t.person?.name || mt(lang, "patient")} />}
              title={t.person?.name || mt(lang, "patient")}
              sub={[t.person?.age != null ? mt(lang, "age", { n: t.person.age }) : "", when(t.last_message_at, lang), t.status === "blocked" ? mt(lang, "blocked") : ""].filter(Boolean).join(" · ")}
              end={t.unread > 0 ? <Tag kind="brand">{mt(lang, "unread", { n: t.unread })}</Tag> : undefined}
              onClick={() => onOpen(t.id)}
              testId="msg-inbox-row"
            />
          ))}
        </Rows>
      )}
    </>
  );
}

function SettingsBox({ api, lang, initial }: { api: MessagingApi; lang: Lang; initial: MsgSettings }) {
  const [on, setOn] = useState(initial.accepts_messages);
  const [days, setDays] = useState(initial.reply_days ? String(initial.reply_days) : "");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    setMsg(null);
    const n = Number(days);
    try {
      const r = await api.settings({ accepts_messages: on, ...(days && n >= 1 && n <= 14 ? { reply_days: n } : { clear_reply_days: !days }) });
      setOn(r.accepts_messages);
      setDays(r.reply_days ? String(r.reply_days) : "");
      setMsg(mt(lang, "saved"));
    } catch (e) {
      setMsg(errInfo(e).message || mt(lang, "failed"));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mb-4 grid gap-2 rounded-[12px] bg-[#faf6f7] p-3" data-testid="msg-settings">
      <Checkbox checked={on} onChange={setOn} sub={on ? mt(lang, "takeOn") : mt(lang, "takeOff")} testId="msg-accepts">{mt(lang, "takeMessages")}</Checkbox>
      <label className="grid gap-1 text-[16px]">
        <span className="font-semibold">{mt(lang, "replyTime")}</span>
        <input type="number" min={1} max={14} inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value.replace(/[^0-9]/g, "").slice(0, 2))} className="h-12 w-28 rounded-[10px] border border-[#d9cdd1] px-3 text-[17px]" data-testid="msg-reply-days-input" />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <Button small busy={busy} onClick={save} testId="msg-settings-save">{mt(lang, "save")}</Button>
        {msg ? <span role="status" className="text-[15px]" data-testid="msg-settings-status">{msg}</span> : null}
      </div>
    </div>
  );
}

function DoctorThread({ api, tid, lang, onBack }: { api: MessagingApi; tid: string; lang: Lang; onBack: () => void }) {
  const [t, setT] = useState<MsgThreadFull | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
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
  const send = async () => {
    const p = draftProblem(text, lang);
    setProblem(p);
    if (p) return;
    setBusy(true);
    try {
      await api.send(tid, { text, language: lang }, key.current);
      key.current = newKey();
      setText("");
      setNote(mt(lang, "sent"));
      await load();
    } catch (e) {
      setProblem(errInfo(e).message || mt(lang, "failed"));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="grid gap-0" data-testid="msg-doctor-thread">
      <div className="mb-3"><LinkButton onClick={onBack} testId="msg-doctor-back">{mt(lang, "back")}</LinkButton></div>
      {err ? <Note alert testId="msg-error">{err}</Note> : null}
      {!t && !err ? <LoadingState lang={lang} /> : null}
      {t ? (
        <>
          <div className="mb-3 flex items-center gap-3" data-testid="msg-person">
            <InitialsAvatar name={t.person?.name || mt(lang, "patient")} />
            <div>
              <p className="m-0 text-[18px] font-semibold" data-testid="msg-person-name">{t.person?.name || mt(lang, "patient")}</p>
              <p className="m-0 text-[15px] text-[#5f6166]">{[t.person?.age != null ? mt(lang, "age", { n: t.person.age }) : "", t.person?.sex ?? ""].filter(Boolean).join(" · ")}</p>
            </div>
          </div>
          <p className="m-0 mb-3 text-[14px] text-[#5f6166]">{mt(lang, "doctorNote")}</p>
          <ol className="m-0 mb-4 grid list-none gap-3 p-0" data-testid="msg-messages">
            {t.messages.map((m) => (
              <li key={m.id} className={`grid max-w-[min(100%,560px)] gap-1 rounded-[14px] p-3 ${m.mine ? "justify-self-end border-2 border-[#1d6b52] bg-white" : "justify-self-start bg-[#f3f3f5]"}`} data-testid="msg-message" data-label={m.label}>
                <span className="text-[14px] font-semibold text-[#5f6166]" data-testid="msg-sender">{m.mine ? `${mt(lang, "doctorReply")} (${mt(lang, "you")})` : senderText(m, lang, "doctor")}</span>
                <p className="m-0 whitespace-pre-wrap break-words text-[17px] leading-relaxed" data-testid="msg-text">{m.text}</p>
                <span className="text-[13px] text-[#5f6166]">{when(m.created_at, lang)}</span>
              </li>
            ))}
          </ol>
          {t.documents.length ? (
            <div className="mb-4">
              <SectionHeader title={mt(lang, "sharedFiles")} />
              <Rows testId="msg-shared">
                {t.documents.map((d) => <Row key={d.id} icon="file" title={d.title || mt(lang, "untitled")} sub={d.doc_date ?? ""} testId="msg-shared-file" />)}
              </Rows>
            </div>
          ) : null}
          {t.status === "open" ? (
            <div className="grid gap-2" data-testid="msg-compose">
              <label className="text-[16px] font-semibold" htmlFor="msg-reply-input">{mt(lang, "replyLabel")}</label>
              <textarea id="msg-reply-input" className="min-h-[110px] w-full rounded-[12px] border border-[#d9cdd1] p-3 text-[17px]" value={text} maxLength={MAX_CHARS} onChange={(e) => (setText(e.target.value), setProblem(null), setNote(null))} data-testid="msg-input" />
              {problem ? <p className="m-0 text-[16px] text-[#a3262a]" role="alert" data-testid="msg-problem">{problem}</p> : null}
              {note ? <p className="m-0 text-[16px] text-[#1d6b52]" role="status" data-testid="msg-sent">{note}</p> : null}
              <div><Button busy={busy} onClick={send} testId="msg-send">{busy ? mt(lang, "sending") : mt(lang, "send")}</Button></div>
            </div>
          ) : (
            <Note testId="msg-blocked">{mt(lang, "blocked")}</Note>
          )}
          <div className="mt-4"><LinkButton onClick={() => setReporting(true)} testId="msg-report">{mt(lang, "report")}</LinkButton></div>
          {reporting ? <ReportSheet api={api} tid={tid} lang={lang} onClose={() => setReporting(false)} onDone={() => (setReporting(false), setNote(mt(lang, "reported")), void load())} /> : null}
        </>
      ) : null}
    </div>
  );
}
