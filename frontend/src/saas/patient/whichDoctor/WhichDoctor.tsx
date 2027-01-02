// P5.2 Which Doctor to Consult? One screen: the person's words (a voice hook for P5.V), the warning-signs
// checklist (always asked, tap to answer), how long, how bad and long-term conditions; then the answer with the
// emergency guidance first when a warning sign is present, why, how soon, what to do next, documents to carry,
// questions to ask and verified doctors with Book (a hand-off to Visits filtered to the specialty). Rules only, on
// the server (medical/guidance.py); the words are not stored. Shown only when GET /auth/options says which_doctor.
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { Button, Checkbox, Chip, InitialsAvatar, LoadingState, Note, Rows } from "../../ds";
import { BTN } from "../../ds/tokens";
import { input } from "../../clinical/brand";
import { errText } from "../hooks";
import { istText, newBookingKey } from "../logic";
import type { Lang, PatientApi, PatientTab } from "../types";
import { ActionRow, Badge, H2, Hint, Narrow, Screen } from "../v2/ui";
import { blocker, bookSub, EMPTY_FORM, numbersOf, sections, toggleNone, toggleTick, toRequest, type WdForm } from "./logic";
import { type WdKey, wt } from "./text";
import type { WdCard, WdOptions, WdVoiceHook } from "./types";
import { ReadResult } from "../v2/results";
import { answerSpeech } from "./speech";
import { clearWdPrefill, peekWdPrefill } from "./fromReport";
import { fmtDay } from "../../shell/format";
import { NotApproved } from "../../tester/Tester";

const DURATION_KEY: Record<string, WdKey> = {
  today: "d_today",
  days_1_3: "d_days_1_3",
  days_4_7: "d_days_4_7",
  weeks_1_2: "d_weeks_1_2",
  weeks_2_4: "d_weeks_2_4",
  months_1_3: "d_months_1_3",
  over_3_months: "d_over_3_months",
};
const SEVERITY_KEY: Record<string, WdKey> = { mild: "s_mild", moderate: "s_moderate", severe: "s_severe" };

export function WhichDoctorScreen({ api, pid, lang, onNav, onBack, voice }: { api: PatientApi; pid: string; lang: Lang; onNav: (t: PatientTab, sub?: string) => void; onBack: () => void; voice?: WdVoiceHook }) {
  const [opts, setOpts] = useState<WdOptions | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  // wire-ux 5.7: a saved report's card hands over its out-of-range values (and its analysis id when it has one)
  const [pre, setPre] = useState(() => peekWdPrefill(pid));
  const [form, setForm] = useState<WdForm>(() => (pre ? { ...EMPTY_FORM, text: pre.text } : EMPTY_FORM));
  useEffect(() => clearWdPrefill(), []);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [card, setCard] = useState<WdCard | null>(null);
  const [key, setKey] = useState<string | null>(null); // one key per form state: a retried send gets the same answer
  useEffect(() => {
    let live = true;
    setOpts(null);
    setLoadErr(null);
    api.whichDoctorOptions?.(lang).then((o) => live && setOpts(o), (e: unknown) => live && setLoadErr(errText(e)));
    return () => {
      live = false;
    };
  }, [api, lang]);
  const change = (f: WdForm) => {
    setKey(null);
    setErr(null);
    setForm(f);
  };
  const block = opts ? blocker(form, opts.max_text) : null;
  const send = async () => {
    setTried(true);
    if (!opts || block || busy || !api.whichDoctor) return;
    const k = key ?? newBookingKey().replace(/^bk-/, "wd-");
    setKey(k);
    setBusy(true);
    setErr(null);
    try {
      setCard(await api.whichDoctor(pid, toRequest(form, lang, pre?.analysis_id), k));
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };
  const close = () => {
    if (card) api.whichDoctorOutcome?.(pid, card.session_id, "dismissed").catch(() => undefined);
    onBack();
  };
  const again = () => {
    setKey(null);
    setCard(null);
    setTried(false);
    setPre(null);
    setForm(EMPTY_FORM);
  };

  if (card) return <Answer card={card} lang={lang} onNav={onNav} onClose={close} onAgain={again} />;
  const blockText = block === "checklist" ? wt(lang, "needChecklist") : block === "text" ? wt(lang, "needText") : block === "too_long" ? wt(lang, "tooLong", { n: opts?.max_text ?? 0 }) : null;
  return (
    <Screen title={wt(lang, "title")} lead={wt(lang, "lead")} onBack={onBack} lang={lang} testId="wd-screen" tab="home">
      <Narrow>
        {!opts ? (
          loadErr ? <p className="m-0 text-[#a3262a]" role="alert" data-testid="wd-load-error">{loadErr}</p> : <LoadingState lang={lang} />
        ) : (
          <div className="grid gap-5" data-testid="wd-form">
            {pre && pre.text ? <Note icon="file" testId="wd-from-report">{wt(lang, "fromReportNote", { date: fmtDay(pre.date) })}</Note> : null}
            <label className="grid gap-2">
              <span className="text-[16px] font-semibold text-[#1f1f22]">{wt(lang, "describe")}</span>
              <textarea className={`${input} min-h-24 py-2`} maxLength={opts.max_text} value={form.text} onChange={(e) => change({ ...form, text: e.target.value })} placeholder={wt(lang, "placeholder")} data-testid="wd-text" />
            </label>
            {voice ? <div data-testid="wd-voice">{voice({ lang, onText: (t) => change({ ...form, text: (form.text ? `${form.text} ${t}` : t).slice(0, opts.max_text), voice: true }) })}</div> : null}
            <fieldset className="m-0 grid gap-1 rounded-[14px] border border-[#e6d3d8] p-4" data-testid="wd-checklist" aria-describedby="wd-checklist-lead">
              <legend className="px-1 text-[16px] font-semibold text-[#1f1f22]">{wt(lang, "checklistTitle")}</legend>
              <Hint className="!mt-0" testId="wd-checklist-lead"><span id="wd-checklist-lead">{wt(lang, "checklistLead")}</span></Hint>
              {opts.checklist.items
                .filter((c) => c.id !== "pregnancy" || form.pregnant)
                .map((c) => (
                  <Checkbox key={c.id} checked={form.ticks.includes(c.id)} onChange={() => change(toggleTick(form, c.id))} testId={`wd-sign-${c.id}`}>
                    {c.text}
                  </Checkbox>
                ))}
              <Checkbox checked={form.none} onChange={() => change(toggleNone(form))} testId="wd-none">
                <strong>{wt(lang, "none")}</strong>
              </Checkbox>
            </fieldset>
            <Checkbox checked={form.pregnant} onChange={(v) => change({ ...form, pregnant: v, ticks: v ? form.ticks : form.ticks.filter((x) => x !== "pregnancy") })} testId="wd-pregnant">
              {wt(lang, "pregnant")}
            </Checkbox>
            <ChipGroup label={wt(lang, "duration")} testId="wd-duration" items={opts.durations.map((d) => ({ id: d, text: wt(lang, DURATION_KEY[d] ?? "d_today") }))} value={form.duration} onPick={(v) => change({ ...form, duration: v as WdForm["duration"] })} />
            <ChipGroup label={wt(lang, "severity")} testId="wd-severity" items={opts.severities.map((s) => ({ id: s, text: wt(lang, SEVERITY_KEY[s] ?? "s_mild") }))} value={form.severity} onPick={(v) => change({ ...form, severity: v as WdForm["severity"] })} />
            <div className="grid gap-2" role="group" aria-label={wt(lang, "conditions")} data-testid="wd-conditions">
              <span className="text-[16px] font-semibold text-[#1f1f22]">{wt(lang, "conditions")}</span>
              <div className="flex flex-wrap gap-2">
                {opts.history.map((h) => (
                  <Chip key={h.id} on={form.history.includes(h.id)} onClick={() => change({ ...form, history: form.history.includes(h.id) ? form.history.filter((x) => x !== h.id) : [...form.history, h.id] })} testId={`wd-cond-${h.id}`}>
                    {h.text}
                  </Chip>
                ))}
              </div>
            </div>
            {tried && blockText ? <p className="m-0 text-[15px] font-semibold text-[#800020]" role="alert" data-testid="wd-block">{blockText}</p> : null}
            {err ? <p className="m-0 rounded-[12px] bg-[#fbeaea] p-3 text-[15px] text-[#a3262a]" role="alert" data-testid="wd-error">{err}</p> : null}
            <Button full busy={busy} onClick={() => void send()} testId="wd-submit">{wt(lang, "submit")}</Button>
            <Hint className="!mt-0" testId="wd-not-saved">{wt(lang, "notSaved")}</Hint>
            {opts.translation_note ? <Hint className="!mt-0" testId="wd-translation-note">{opts.translation_note}</Hint> : null}
          </div>
        )}
      </Narrow>
    </Screen>
  );
}

function ChipGroup({ label, items, value, onPick, testId }: { label: string; items: { id: string; text: string }[]; value: string; onPick: (v: string) => void; testId: string }) {
  return (
    <div className="grid gap-2" role="group" aria-label={label} data-testid={testId}>
      <span className="text-[16px] font-semibold text-[#1f1f22]">{label}</span>
      <div className="flex flex-wrap gap-2">
        {items.map((x) => (
          <Chip key={x.id} on={value === x.id} onClick={() => onPick(value === x.id ? "" : x.id)} testId={`${testId}-${x.id}`}>
            {x.text}
          </Chip>
        ))}
      </div>
    </div>
  );
}

function List({ items, testId }: { items: string[]; testId: string }) {
  return (
    <ul className="m-0 grid gap-1.5 pl-5 text-[15px] text-[#1f1f22]" data-testid={testId}>
      {items.map((x, i) => <li key={i}>{x}</li>)}
    </ul>
  );
}

/** The answer card. P5.V reuses it for a finished voice conversation (``extra`` = the consented summary; Book hands
 * off with the voice session id, ``bookKind`` "vs", so Visits records "booked" through the voice route). */
export function Answer({ card, lang, onNav, onClose, onAgain, extra, bookKind = "wd" }: { card: WdCard; lang: Lang; onNav: (t: PatientTab, sub?: string) => void; onClose: () => void; onAgain: () => void; extra?: ReactNode; bookKind?: "wd" | "vs" }) {
  const order = useMemo(() => sections(card), [card]);
  const numbers = numbersOf(card.emergency_guidance);
  const part = (s: (typeof order)[number]) => {
    switch (s) {
      case "emergency":
        return (
          <section key={s} className="rounded-[16px] border-2 border-[#a3262a] bg-[#fbeaea] p-4" role="alert" data-testid="wd-emergency">
            <h2 className="m-0 text-[20px] font-bold text-[#a3262a]">{wt(lang, "emTitle")}</h2>
            <p className="mb-2 mt-1 text-[16px] font-semibold text-[#1f1f22]">{wt(lang, "emLead")}</p>
            {card.emergency_guidance?.text ? <p className="m-0 mb-3 text-[15px] text-[#1f1f22]" data-testid="wd-emergency-text">{card.emergency_guidance.text}</p> : null}
            {numbers.length ? (
              <div className="flex flex-wrap gap-2" data-testid="wd-emergency-numbers">
                {numbers.map((n, i) => <a key={n} href={`tel:${n}`} className={`${i === 0 ? BTN.primary : BTN.secondary} min-w-[7.5rem] flex-1 text-[18px] no-underline`} data-testid="wd-call">{wt(lang, "call", { n })}</a>)}
              </div>
            ) : null}
            {card.emergency?.warning_signs.length ? <p className="mb-0 mt-3 text-[14px] text-[#1f1f22]" data-testid="wd-emergency-signs">{wt(lang, "emSigns", { list: card.emergency.warning_signs.join(", ") })}</p> : null}
          </section>
        );
      case "doctor":
        return (
          <section key={s} data-testid="wd-doctor">
            <H2>{wt(lang, "suggested")}</H2>
            <p className="m-0 text-[20px] font-bold text-[#1f1f22]" data-testid="wd-specialty" data-code={card.specialty.code}>{card.specialty.label}</p>
            {card.gp_first ? <Hint testId="wd-gp-first">{wt(lang, "gpFirst")}</Hint> : null}
            {card.alternative ? <Hint testId="wd-alternative">{wt(lang, "alsoOk", { name: card.alternative.label })}</Hint> : null}
          </section>
        );
      case "why":
        return card.why.length ? <section key={s}><H2>{wt(lang, "why")}</H2><List items={card.why} testId="wd-why" /></section> : null;
      case "urgency":
        return (
          <section key={s} data-testid="wd-urgency" data-tier={card.urgency.tier}>
            <H2>{wt(lang, "urgency")}</H2>
            <p className="m-0 text-[16px] font-semibold text-[#1f1f22]">{card.urgency.text}</p>
          </section>
        );
      case "next":
        return <section key={s}><H2>{wt(lang, "next")}</H2><List items={card.next_steps} testId="wd-next" /></section>;
      case "documents":
        return <section key={s}><H2>{wt(lang, "documents")}</H2><List items={card.documents} testId="wd-documents" /></section>;
      case "questions":
        return <section key={s}><H2>{wt(lang, "questions")}</H2><List items={card.questions} testId="wd-questions" /></section>;
      case "doctors":
        return (
          <section key={s} data-testid="wd-doctors">
            <H2>{wt(lang, "doctors")}</H2>
            {card.doctors_fallback ? <Hint className="!mt-0 mb-2" testId="wd-doctors-fallback">{wt(lang, "fallback", { name: card.specialty.label })}</Hint> : null}
            {card.doctors.length ? (
              <Rows>
                {card.doctors.map((d) => (
                  <ActionRow
                    key={d.id}
                    testId="wd-doctor-row"
                    lead={<InitialsAvatar name={d.display_name} />}
                    title={d.display_name}
                    sub={
                      <>
                        {d.specialties.join(", ")} · {d.cities.join(", ") || d.organisation}
                        {d.next_slot ? <><br />{istText(d.next_slot)}</> : null}
                        {d.synthetic ? <> <Badge kind="ok">{wt(lang, "testDoctor")}</Badge></> : null}
                      </>
                    }
                    end={<Button small kind="secondary" onClick={() => onNav("bookings", bookSub(card, d.id, bookKind))} testId="wd-book">{wt(lang, "book")}</Button>}
                  />
                ))}
              </Rows>
            ) : (
              <Note testId="wd-no-doctors">{wt(lang, "noDoctors")}</Note>
            )}
            <div className="mt-3">
              <Button kind="secondary" onClick={() => onNav("bookings", bookSub(card, undefined, bookKind))} testId="wd-see-all">{wt(lang, "seeAll", { name: card.specialty.label })}</Button>
            </div>
          </section>
        );
    }
  };
  return (
    <Screen title={wt(lang, "title")} onBack={onClose} lang={lang} testId="wd-answer" tab="home">
      <Narrow>
        <div className="grid gap-5" data-testid="wd-sections" data-order={order.join(",")}>
          <NotApproved lang={lang} />
          {card.input_notes.includes("instructions_ignored") ? <Note testId="wd-ignored">{wt(lang, "instructionsIgnored")}</Note> : null}
          {order.map(part)}
          {extra}
          {/* P5.3 (8.5): the answer read aloud on the device, the emergency guidance first when there is one */}
          <div><ReadResult lang={lang} text={answerSpeech(card, lang)} testId="wd-speak" /></div>
          <div className="grid gap-1">
            <Hint className="!mt-0" testId="wd-foot">{card.foot_line}</Hint>
            <Hint className="!mt-0" testId="wd-review-note">{card.review_note}</Hint>
            {card.translation_note ? <Hint className="!mt-0">{card.translation_note}</Hint> : null}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button kind="secondary" onClick={onAgain} testId="wd-again">{wt(lang, "again")}</Button>
            <Button kind="secondary" onClick={onClose} testId="wd-close">{wt(lang, "close")}</Button>
          </div>
        </div>
      </Narrow>
    </Screen>
  );
}
