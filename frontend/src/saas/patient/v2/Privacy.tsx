// M10 Phase 2b, Privacy (p-privacy and its rows): How we keep your data safe, Consents, Who opened my
// records, Export my data, Import a backup, Delete my data (owner decision O3: immediate deletion after a
// fresh check and the typed word, with the clinical retention exceptions explained before the person
// decides; the list is the server's, GET /api/v2/patient/data-rights/exceptions). Every delete still goes
// through DeleteFlow (what goes, what is kept, confirm it is you, type the word); the database decides.
import { useContext, useEffect, useState } from "react";
import { Button, Checkbox, LoadingState, Note, Row, Rows, StatusLine } from "../../ds";
import { type Lang, pick } from "../../shell/i18n";
import type { SaasClient } from "../../types";
import { DeviceRecords, hasV1Records, useV1Device } from "../../legacy/DeviceRecords";
import { lt } from "../../legacy/legacyText";
import { ImportBlock } from "../DataRightsSection";
import { DeleteFlow } from "../DeleteFlow";
import type { DeleteWhat } from "../deleteText";
import { ConsentsView, HistoryView } from "../PatientWorkspace";
import { PrivacyExplainer } from "../PrivacyExplainer";
import { pt } from "../ptText";
import { RestoreCtx } from "../restoreParts";
import { RT, type RKey, rt, v1 } from "../restoreText";
import type { EraseKind, EraseResult } from "../restoreTypes";
import { saveFile } from "./logic";
import { RxEmailSetting } from "./RxEmailSetting";
import { EXCEPTION_TEXT, EXCEPTIONS_FALLBACK, EXCEPTIONS_NOTE, vt } from "./text";
import { H2, Hint, Narrow, Screen } from "./ui";
import { useStack } from "./useStack";

type S = "main" | "safe" | "consents" | "history" | "export" | "import" | "device" | "delete" | "delete-items";
const KINDS: EraseKind[] = ["reports", "medicines", "readings", "chats"];

function keptText(lang: Lang, kept: EraseResult["kept"]): string {
  const list = kept.filter((k) => `dr_k_${k}` in RT).map((k) => rt(lang, `dr_k_${k}` as RKey)).join(", ");
  return list ? rt(lang, "dr_kept_list", { list }) : "";
}

export function PrivacyTab({ client, pid, name, lang, initial, onBack, onChanged, onClosed }: { client: SaasClient; pid: string; name: string; lang: Lang; initial?: string; onBack: () => void; onChanged: (notice: string) => void; onClosed: (notice: string) => void }) {
  const restore = useContext(RestoreCtx);
  const v1dev = useV1Device(); // M10-LEGACY: records the first app left on this device (counted only)
  const nav = useStack<S>(initial === "emergency" ? ["main", "history"] : initial === "device" ? ["main", "device"] : ["main"]);
  const s = nav.top;
  const api = client.patient!;
  const sub = (id: S, title: string, body: React.ReactNode) => (
    <Screen title={title} onBack={nav.back} lang={lang} testId={`pa-privacy-${id}`} tab="privacy">
      <Narrow className="max-w-[760px]">{body}</Narrow>
    </Screen>
  );
  if (s === "safe") return sub("safe", vt(lang, "pSafe"), <PrivacyExplainer lang={lang} />);
  if (s === "consents") return sub("consents", vt(lang, "pConsents"), <><RxEmailSetting api={api} pid={pid} lang={lang} /><ConsentsView api={api} pid={pid} lang={lang} /></>);
  if (s === "history") return sub("history", vt(lang, "pHistory"), <HistoryView api={api} pid={pid} lang={lang} focus={initial} />);
  if (s === "export") return sub("export", vt(lang, "pExport"), <Export client={client} pid={pid} lang={lang} />);
  if (s === "import" && restore) return sub("import", vt(lang, "pImport"), <ImportBlock key={pid} pid={pid} name={name} lang={lang} />);
  if (s === "device") return sub("device", lt(lang, "row"), <DeviceRecords key={pid} pid={pid} name={name} lang={lang} />);
  if (s === "delete" || s === "delete-items") return <DeleteScreen pid={pid} name={name} lang={lang} items={s === "delete-items"} onItems={() => nav.push("delete-items")} onBack={nav.back} onChanged={onChanged} onClosed={onClosed} />;
  const rows: [S, Parameters<typeof Row>[0]["icon"], string, string][] = [
    ["safe", "shieldok", vt(lang, "pSafe"), vt(lang, "pSafeSub")],
    ["consents", "lock", vt(lang, "pConsents"), vt(lang, "pConsentsSub")],
    ["history", "eye", vt(lang, "pHistory"), vt(lang, "pHistorySub")],
    ...(client.exportRecord ? [["export", "download", vt(lang, "pExport"), vt(lang, "pExportSub")] as [S, "download", string, string]] : []),
    ...(restore ? [["import", "upload", vt(lang, "pImport"), vt(lang, "pImportSub")] as [S, "upload", string, string]] : []),
    ...(hasV1Records(v1dev) ? [["device", "device", lt(lang, "row"), lt(lang, "rowSub")] as [S, "device", string, string]] : []),
    ...(restore ? [["delete", "trash", vt(lang, "pDelete"), vt(lang, "pDeleteSub")] as [S, "trash", string, string]] : []),
  ];
  return (
    <Screen title={vt(lang, "privacy")} onBack={onBack} lang={lang} testId="pa-privacy" tab="privacy">
      <Narrow>
        <Rows label={vt(lang, "privacy")}>
          {rows.map(([id, icon, title, subText]) => <Row key={id} icon={icon} title={title} sub={subText} onClick={() => nav.push(id)} testId={`pa-privacy-row-${id}`} />)}
        </Rows>
      </Narrow>
    </Screen>
  );
}

// ---------------------------------------------------------------- p-export
function Export({ client, pid, lang }: { client: SaasClient; pid: string; lang: Lang }) {
  const [msg, setMsg] = useState<{ ok?: string; err?: string; seq: number }>({ seq: 0 });
  const [busy, setBusy] = useState(false);
  return (
    <div data-testid="pa-download">
      <p className="mt-0 text-[16px]">{vt(lang, "exportLine")}</p>
      <Note icon="lock">{vt(lang, "exportKeep")}</Note>
      <div className="mt-4">
        <Button
          full
          icon="download"
          busy={busy}
          testId="pa-download-button"
          onClick={async () => {
            setBusy(true);
            try {
              saveFile("my-medbridge-records.json", await client.exportRecord!(pid), "application/json");
              setMsg((m) => ({ ok: pt(lang, "downloaded"), seq: m.seq + 1 }));
            } catch (e) {
              setMsg((m) => ({ err: e instanceof Error ? e.message : String(e), seq: m.seq + 1 }));
            } finally {
              setBusy(false);
            }
          }}
        >
          {vt(lang, "pExport")}
        </Button>
      </div>
      <Hint>{vt(lang, "exportCheck")}</Hint>
      <div className="mt-2"><StatusLine ok={msg.ok} err={msg.err} seq={msg.seq} okId="pa-download-ok" errId="pa-download-error" /></div>
    </div>
  );
}

// ---------------------------------------------------------------- p-delete, p-delete-confirm (O3)
interface Exception {
  key: string;
  title: string;
  detail: string;
  applies_to: string[];
}
/** The seven exceptions from the server when it offers the list, else the same policy built in (static). */
function useExceptions(): Exception[] | null {
  const restore = useContext(RestoreCtx);
  const [ex, setEx] = useState<Exception[] | null>(null);
  useEffect(() => {
    let live = true;
    // UAT P1 (2026-12-18): call it on its object; detached, the HTTP adapter lost "this" and the page went white
    if (!restore?.deletionExceptions) setEx(EXCEPTIONS_FALLBACK);
    else restore.deletionExceptions().then((r) => live && setEx(r.exceptions), () => live && setEx(EXCEPTIONS_FALLBACK));
    return () => {
      live = false;
    };
  }, [restore]);
  return ex;
}

const APPLIES: Record<string, [string, string, string]> = {
  erase_items: ["Deleting reports or medicines", "రిపోర్టులు లేదా మందులు తొలగించడం", "रिपोर्ट या दवाइयाँ हटाना"],
  erase_person: ["Deleting one person", "ఒక వ్యక్తిని తొలగించడం", "एक व्यक्ति हटाना"],
  erase_all: ["Deleting all my data", "మొత్తం డేటా తొలగించడం", "सारा डेटा हटाना"],
  close_account: ["Closing my account", "ఖాతా మూసివేయడం", "खाता बंद करना"],
};

function DeleteScreen({ pid, name, lang, items, onItems, onBack, onChanged, onClosed }: { pid: string; name: string; lang: Lang; items: boolean; onItems: () => void; onBack: () => void; onChanged: (n: string) => void; onClosed: (n: string) => void }) {
  const api = useContext(RestoreCtx)!;
  const ex = useExceptions();
  const [ask, setAsk] = useState<DeleteWhat | null>(null);
  const [ticked, setTicked] = useState<Set<EraseKind>>(new Set());
  const [tried, setTried] = useState(false);
  const [msg, setMsg] = useState<{ ok?: string; seq: number }>({ seq: 0 });
  const done = async (word: string) => {
    const what = ask!;
    if (what.kind === "items") {
      const res = await api.eraseItems(pid, what.kinds, word);
      setAsk(null);
      setTicked(new Set());
      setMsg((m) => ({ ok: [rt(lang, "dr_items_done", { name, list: what.kinds.map((k) => rt(lang, `dr_kind_${k}` as RKey)).join(", ") }), keptText(lang, res.kept)].filter(Boolean).join(" "), seq: m.seq + 1 }));
    } else if (what.kind === "person") {
      const res = await api.erasePerson(pid, word);
      setAsk(null);
      onChanged([v1(lang, "person_deleted", { name }), keptText(lang, res.kept)].filter(Boolean).join(" "));
    } else if (what.kind === "all") {
      const res = await api.eraseAll(word);
      setAsk(null);
      onChanged([rt(lang, "dr_all_done"), keptText(lang, [...new Set(res.flatMap((r) => r.kept))])].filter(Boolean).join(" "));
    } else {
      await api.closeAccount(word);
      setAsk(null);
      onClosed(rt(lang, "dr_closed_done"));
    }
  };
  const flow = ask ? <DeleteFlow what={ask} name={name} lang={lang} onCancel={() => setAsk(null)} onDone={done} /> : null;
  if (items)
    return (
      <Screen title={vt(lang, "delItems")} onBack={onBack} lang={lang} testId="dr-items" tab="privacy">
        <Narrow>
          <p className="mt-0 text-[15px]">{rt(lang, "dr_items_note")}</p>
          <div data-invalid={tried && ticked.size === 0 ? "true" : undefined}>
            {KINDS.map((k) => (
              <Checkbox key={k} checked={ticked.has(k)} onChange={(on) => { const n = new Set(ticked); if (on) n.add(k); else n.delete(k); setTicked(n); }} testId={`dr-kind-${k}`}>
                {rt(lang, `dr_kind_${k}` as RKey)}
              </Checkbox>
            ))}
          </div>
          {tried && ticked.size === 0 ? <p className="m-0 text-[14px] font-semibold text-[#800020]" role="alert" data-testid="dr-items-need">{rt(lang, "dr_items_h", { name })}</p> : null}
          <div className="mt-4"><Button kind="danger" full icon="trash" onClick={() => (setTried(true), ticked.size ? setAsk({ kind: "items", kinds: KINDS.filter((k) => ticked.has(k)) }) : null)} testId="dr-items-delete">{rt(lang, "dr_items_button")}</Button></div>
          <div className="mt-3"><StatusLine ok={msg.ok} seq={msg.seq} okId="rs-ok" errId="rs-error" /></div>
          <Exceptions lang={lang} ex={ex} only="erase_items" />
        </Narrow>
        {flow}
      </Screen>
    );
  return (
    <Screen title={vt(lang, "pDelete")} onBack={onBack} lang={lang} testId="dr-section" tab="privacy">
      <Narrow>
        {/* M10 D-P1B (UAT 46b04e2): the explanation comes before the delete buttons, in every language */}
        <Hint testId="dr-immediate">{vt(lang, "delImmediate")}</Hint>
        <Exceptions lang={lang} ex={ex} />
        <Rows>
          <Row icon="file" title={vt(lang, "delItems")} sub={vt(lang, "delItemsSub")} onClick={onItems} testId="dr-open-items" />
          <Row icon="users" title={vt(lang, "delPerson")} sub={vt(lang, "delPersonSub", { name })} onClick={() => setAsk({ kind: "person" })} testId="dr-delete-person" />
          <Row icon="trash" title={vt(lang, "delAll")} sub={vt(lang, "delAllSub")} onClick={() => setAsk({ kind: "all" })} testId="dr-delete-all" />
          <Row icon="logout" title={vt(lang, "delClose")} sub={vt(lang, "delCloseSub")} onClick={() => setAsk({ kind: "close" })} testId="dr-close-account" />
        </Rows>
      </Narrow>
      {flow}
    </Screen>
  );
}

function Exceptions({ lang, ex, only }: { lang: Lang; ex: Exception[] | null; only?: string }) {
  const list = ex?.filter((e) => !only || e.applies_to.includes(only)) ?? null;
  return (
    <section className="mt-2" data-testid="dr-exceptions" aria-labelledby="dr-exceptions-h">
      <H2 id="dr-exceptions-h">{vt(lang, "keptTitle")}</H2>
      <p className="mt-0 text-[15px]">{vt(lang, "keptIntro")}</p>
      {!list ? (
        <LoadingState lang={lang} />
      ) : (
        <ul className="m-0 grid list-none gap-2.5 p-0">
          {list.map((e) => {
            const t = EXCEPTION_TEXT[e.key];
            return (
              <li key={e.key} className="rounded-[12px] border border-[#e4dfe1] bg-white px-3.5 py-3" data-testid="dr-exception" data-key={e.key}>
                <p className="m-0 text-[16px] font-semibold">{t ? pick(t.title, lang) : e.title}</p>
                <p className="m-0 mt-1 text-[14.5px] text-[#38363a]">{t ? pick(t.detail, lang) : e.detail}</p>
                <p className="m-0 mt-1 text-[13px] text-[#5f6166]">{vt(lang, "appliesWhen", { list: e.applies_to.map((a) => (APPLIES[a] ? pick(APPLIES[a], lang) : a)).join(", ") })}</p>
              </li>
            );
          })}
        </ul>
      )}
      <Hint>{pick(EXCEPTIONS_NOTE, lang)}</Hint>
    </section>
  );
}
