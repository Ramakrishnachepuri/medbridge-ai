// M10 Phase 2b, Family and sharing (p-family, p-family-person, p-family-invite): the people the patient
// shares with (tap one to change what they can see, one switch per item, or remove them), Add a family
// member (nothing is ticked at the start and nothing is shared until they accept), and the doctors who can
// see the records (Stop, with one confirmation). The database decides; consent changes may ask the person
// to confirm it is them (step-up, http.ts).
import { useCallback, useState } from "react";
import { Button, Checkbox, Chip, InitialsAvatar, LoadingState, Row, Rows, Sheet, StatusLine, TextField } from "../../ds";
import type { Lang } from "../../shell/i18n";
import { errText, useLoad } from "../hooks";
import { istText } from "../logic";
import { pt, SCOPE_T3, scopeText } from "../ptText";
import { type FamilyLink, type Grant, type PatientApi, SHARE_SCOPES } from "../types";
import { revealFirstProblem } from "../../ui/reveal";
import { vt } from "./text";
import { ActionRow, H2, Hint, Narrow, Screen, SwitchRow } from "./ui";
import { useStack } from "./useStack";

type S = { id: "main"; flash?: string } | { id: "person"; link: FamilyLink } | { id: "invite" };
const known = (s: string) => Object.prototype.hasOwnProperty.call(SCOPE_T3, s);
const scopesText = (lang: Lang, sc: string[]) => sc.map((s) => (known(s) ? scopeText(lang, s) : pt(lang, "somethingShared"))).join(", ");

export function SharingTab({ api, pid, lang, onBack, focus, messaging = false }: { api: PatientApi; pid: string; lang: Lang; onBack: () => void; focus?: string; messaging?: boolean }) {
  const nav = useStack<S>([{ id: "main" }]);
  const [links, lErr, reloadL] = useLoad<FamilyLink[]>(() => api.familyLinks(pid), [api, pid]);
  const [grants, gErr, reloadG] = useLoad<Grant[]>(() => api.grants(pid), [api, pid]);
  const reload = useCallback(() => (reloadL(), reloadG()), [reloadL, reloadG]);
  const s = nav.top;
  if (s.id === "person") {
    const l = links?.find((x) => x.id === s.link.id) ?? s.link;
    return <Person api={api} lang={lang} l={l} onBack={nav.back} onSaved={reload} onRemoved={(name) => (reload(), nav.reset([{ id: "main", flash: pt(lang, "removed") + (name ? "" : "") }]))} />;
  }
  if (s.id === "invite") return <Invite api={api} pid={pid} lang={lang} onBack={nav.back} onSent={(msg) => (reload(), nav.reset([{ id: "main", flash: msg }]))} messaging={messaging} />;
  const shown = links?.filter((l) => l.status !== "revoked") ?? null;
  return (
    <Screen title={vt(lang, "famTitle")} onBack={onBack} lang={lang} testId="pa-sharing" tab="sharing">
      <Narrow>
        {s.flash ? <div className="mb-3"><StatusLine ok={s.flash} seq={1} okId="pa-ok" errId="pa-error" /></div> : null}
        <section data-testid="pa-family">
          <H2>{vt(lang, "peopleShare")}</H2>
          {!shown ? (
            lErr ? <p className="m-0 text-[#a3262a]" role="alert" data-testid="pa-error">{lErr}</p> : <LoadingState lang={lang} />
          ) : shown.length === 0 ? (
            <p className="m-0 rounded-[12px] border border-dashed border-[#e4dfe1] px-3.5 py-3 text-[15px] text-[#5f6166]" data-testid="pa-family-empty">{vt(lang, "noShare")}</p>
          ) : (
            <Rows>
              {shown.map((l) => (
                <div key={l.id} data-testid="pa-link" data-link-id={l.id}>
                  <Row lead={<InitialsAvatar name={l.member_name} />} title={`${l.member_name} (${l.relationship})`} sub={<><span data-testid="pa-link-status">{l.status === "active" ? pt(lang, "active") : vt(lang, "waiting")}</span>{l.scopes.length ? <> · {vt(lang, "canView", { list: scopesText(lang, l.scopes) })}</> : null}</>} onClick={() => nav.push({ id: "person", link: l })} testId="pa-link-open" />
                </div>
              ))}
            </Rows>
          )}
          <div className="mt-3"><Button kind="secondary" full icon="plus" onClick={() => nav.push({ id: "invite" })} testId="pa-invite">{vt(lang, "addFamily")}</Button></div>
        </section>
        <Doctors api={api} lang={lang} grants={grants} err={gErr} reload={reloadG} focus={focus === "doctors"} />
      </Narrow>
    </Screen>
  );
}

function Doctors({ api, lang, grants, err, reload, focus }: { api: PatientApi; lang: Lang; grants: Grant[] | null; err: string | null; reload: () => void; focus: boolean }) {
  const [ask, setAsk] = useState<Grant | null>(null);
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<{ ok?: string; err?: string; at: string; seq: number } | null>(null);
  void focus;
  return (
    <section data-testid="pa-grants">
      <H2>{vt(lang, "doctorsAccess")}</H2>
      {!grants ? (
        err ? <p className="m-0 text-[#a3262a]" role="alert">{err}</p> : <LoadingState lang={lang} />
      ) : grants.length === 0 ? (
        <p className="m-0 rounded-[12px] border border-dashed border-[#e4dfe1] px-3.5 py-3 text-[15px] text-[#5f6166]" data-testid="pa-grants-empty">{vt(lang, "noDoctorsAccess")}</p>
      ) : (
        <Rows>
          {grants.map((g) => (
            <div key={g.id} data-testid="pa-grant">
              <ActionRow
                lead={<InitialsAvatar name={g.doctor_name} light={g.state !== "active"} />}
                title={`${g.doctor_name}, ${g.tenant_name}`}
                sub={<>{g.scopes.length ? `${scopesText(lang, g.scopes)} · ` : ""}{g.state === "active" ? pt(lang, "until", { when: istText(g.valid_until) }) : g.state === "revoked" ? pt(lang, "youStopped") : g.state === "upcoming" ? pt(lang, "from", { when: istText(g.valid_from) }) : pt(lang, "ended")} <span className="sr-only" data-testid="pa-grant-state">{pt(lang, ({ active: "active", upcoming: "startsLater", ended: "ended", revoked: "stopped" } as const)[g.state])}</span></>}
                end={g.state === "active" || g.state === "upcoming" ? <Button small kind="secondary" onClick={() => setAsk(g)} testId="pa-grant-revoke">{vt(lang, "stop")}</Button> : undefined}
              />
              {res?.at === g.id ? <div className="mt-2"><StatusLine ok={res.ok} err={res.err} seq={res.seq} okId="pa-ok" errId="pa-error" /></div> : null}
            </div>
          ))}
        </Rows>
      )}
      {ask ? (
        <Sheet title={vt(lang, "stopQ", { doctor: ask.doctor_name })} onClose={() => setAsk(null)} lang={lang} testId="pa-grant-confirm">
          <p className="m-0 text-[15px]">{vt(lang, "stopLine")}</p>
          <div className="mt-4 flex flex-wrap gap-2.5 [&>*]:min-w-0 [&>*]:flex-1 [&>*]:basis-0">
            <Button kind="secondary" onClick={() => setAsk(null)} testId="pa-grant-keep">{vt(lang, "keepAccess")}</Button>
            <Button
              kind="danger"
              busy={busy}
              testId="pa-grant-stop"
              onClick={async () => {
                const g = ask;
                setBusy(true);
                try {
                  await api.revokeGrant(g.id);
                  setRes((r) => ({ ok: pt(lang, "accessStopped"), at: g.id, seq: (r?.seq ?? 0) + 1 }));
                  reload();
                } catch (e) {
                  setRes((r) => ({ err: errText(e), at: g.id, seq: (r?.seq ?? 0) + 1 }));
                } finally {
                  setBusy(false);
                  setAsk(null);
                }
              }}
            >
              {vt(lang, "stopAccess")}
            </Button>
          </div>
        </Sheet>
      ) : null}
    </section>
  );
}

function Person({ api, lang, l, onBack, onSaved, onRemoved }: { api: PatientApi; lang: Lang; l: FamilyLink; onBack: () => void; onSaved: () => void; onRemoved: (name: string) => void }) {
  const [sc, setSc] = useState<string[]>(l.scopes);
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<{ ok?: string; err?: string; seq: number }>({ seq: 0 });
  const [ask, setAsk] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await api.setScopes(l.id, sc);
      setRes((r) => ({ ok: pt(lang, "savedScopes"), seq: r.seq + 1 }));
      onSaved();
    } catch (e) {
      setRes((r) => ({ err: errText(e), seq: r.seq + 1 }));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Screen title={vt(lang, "whatCanSee", { name: l.member_name })} onBack={onBack} lang={lang} testId="pa-link-page" tab="sharing">
      <Narrow>
        <Row lead={<InitialsAvatar name={l.member_name} />} title={l.member_name} sub={`${l.relationship}${l.is_nri ? pt(lang, "livesAbroad") : ""} · ${l.status === "active" ? pt(lang, "active") : vt(lang, "waiting")}`} end={null} />
        <H2>{vt(lang, "theyCan")}</H2>
        <Rows testId="pa-link-scopes">
          {SHARE_SCOPES.map((s) => <SwitchRow key={s} label={scopeText(lang, s)} on={sc.includes(s)} onChange={(v) => setSc(v ? [...sc, s] : sc.filter((x) => x !== s))} testId={`scope-${s}`} />)}
        </Rows>
        <Hint>{vt(lang, "changesNote")}</Hint>
        <div className="mt-3 grid gap-2">
          <Button full busy={busy} onClick={() => void save()} testId="pa-link-save">{vt(lang, "saveChanges")}</Button>
          <StatusLine ok={res.ok} err={res.err} seq={res.seq} okId="pa-ok" errId="pa-error" />
          <Button kind="ghost" icon="x" onClick={() => setAsk(true)} testId="pa-link-remove">{vt(lang, "removePerson", { name: l.member_name })}</Button>
        </div>
      </Narrow>
      {ask ? (
        <Sheet title={vt(lang, "removeQ", { name: l.member_name })} onClose={() => setAsk(false)} lang={lang} testId="pa-link-confirm">
          <p className="m-0 text-[15px]">{vt(lang, "removeLine", { name: l.member_name })}</p>
          <div className="mt-4 flex flex-wrap gap-2.5 [&>*]:min-w-0 [&>*]:flex-1 [&>*]:basis-0">
            <Button kind="secondary" onClick={() => setAsk(false)} testId="pa-link-keep">{vt(lang, "keepSharing")}</Button>
            <Button
              kind="danger"
              testId="pa-link-remove-yes"
              onClick={async () => {
                try {
                  await api.revokeLink(l.id);
                  setAsk(false);
                  onRemoved(l.member_name);
                } catch (e) {
                  setAsk(false);
                  setRes((r) => ({ err: errText(e), seq: r.seq + 1 }));
                }
              }}
            >
              {vt(lang, "removePerson", { name: l.member_name })}
            </Button>
          </div>
        </Sheet>
      ) : null}
    </Screen>
  );
}

function Invite({ api, pid, lang, onBack, onSent, messaging = false }: { api: PatientApi; pid: string; lang: Lang; onBack: () => void; onSent: (msg: string) => void; messaging?: boolean }) {
  // Message a Doctor (0062): "Message doctors" is offered only when this server has messaging on
  const scopes: readonly string[] = messaging ? [...SHARE_SCOPES, "message_doctors"] : SHARE_SCOPES;
  const [email, setEmail] = useState("");
  const [rel, setRel] = useState("");
  const [sc, setSc] = useState<string[]>([]); // M10 acceptance: optional sharing starts unchosen
  const [nri, setNri] = useState(false);
  const [agree, setAgree] = useState(false);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<{ err?: string; seq: number }>({ seq: 0 });
  const errs = { email: !/^\S+@\S+\.\S+$/.test(email.trim()), rel: !rel.trim(), scopes: sc.length === 0, agree: !agree };
  const send = async () => {
    setTried(true);
    if (Object.values(errs).some(Boolean)) {
      // IV:154 (M10 final): the first problem and its message come to the middle of the screen, cursor in that field
      requestAnimationFrame(() => revealFirstProblem(document.querySelector("[data-testid=pa-invite-form]")));
      return;
    }
    setBusy(true);
    try {
      await api.invite(pid, email.trim(), rel.trim(), sc, nri, lang);
      onSent(vt(lang, "invitedOk", { email: email.trim() }));
    } catch (e) {
      setRes((r) => ({ err: errText(e), seq: r.seq + 1 }));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Screen title={vt(lang, "addFamily")} onBack={onBack} lang={lang} testId="pa-invite-form" tab="sharing">
      <Narrow>
        <TextField label={vt(lang, "theirEmail")} type="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} error={tried && errs.email ? vt(lang, "errEmail") : null} testId="inv-email" lang={lang} />
        <TextField label={vt(lang, "relationship")} placeholder={vt(lang, "relationshipPh")} value={rel} onChange={(e) => setRel(e.target.value)} error={tried && errs.rel ? vt(lang, "errRel") : null} testId="inv-rel" lang={lang} />
        <Checkbox checked={nri} onChange={setNri} sub={vt(lang, "livesAbroadSub")} testId="inv-nri">{vt(lang, "livesAbroad")}</Checkbox>
        <H2>{vt(lang, "whatTheyCanSee")}</H2>
        <div className="flex flex-wrap gap-2" role="group" aria-label={vt(lang, "whatTheyCanSee")} data-testid="inv-scopes" data-invalid={tried && errs.scopes ? "true" : undefined}>
          {scopes.map((s) => <Chip key={s} on={sc.includes(s)} onClick={() => setSc(sc.includes(s) ? sc.filter((x) => x !== s) : [...sc, s])} testId={`scope-${s}`}>{scopeText(lang, s)}</Chip>)}
        </div>
        {tried && errs.scopes ? <p className="mb-0 mt-1.5 text-[14px] font-semibold text-[#800020]" role="alert" data-testid="inv-scopes-error">{vt(lang, "errScopes")}</p> : null}
        <div className={`mt-4 rounded-[12px] px-2 ${tried && errs.agree ? "bg-[#fbeaea] ring-1 ring-[#800020]" : "bg-[#faf3f5]"}`} data-invalid={tried && errs.agree ? "true" : undefined}>
          <Checkbox checked={agree} onChange={setAgree} testId="inv-consent">{vt(lang, "agreeShare")}<span className="block text-[14px] text-[#38363a]">{pt(lang, "inviteConsent")}</span></Checkbox>
          {tried && errs.agree ? <p className="m-0 pb-2 text-[14px] font-semibold text-[#800020]" role="alert" data-testid="inv-consent-error">{vt(lang, "errAgree")}</p> : null}
        </div>
        <div className="mt-4"><Button full busy={busy} onClick={() => void send()} testId="inv-send">{vt(lang, "sendInvite")}</Button></div>
        <StatusLine err={res.err} seq={res.seq} okId="pa-ok" errId="pa-error" />
        <Hint>{vt(lang, "nothingUntil")}</Hint>
      </Narrow>
    </Screen>
  );
}
