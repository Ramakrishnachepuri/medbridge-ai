// M10 Phase 2b: the redesigned patient workspace (approved mockups p-*, owner decisions O1 to O11). Five
// level-1 items (O8): Home, Visits, Ask, Records, Profile; Family and sharing and Privacy open from Profile.
// Each tab keeps its own stack of screens (useStack.ts); a move to a tab (menu, Home tile) starts
// that tab again at the screen asked for. The shell (WorkspaceShell) keeps the header, the menu, the
// offline gate and the safety line at the foot of every page.
import { useEffect, useState } from "react";
import { Chip, Note } from "../../ds";
import { takeRxLinkToken } from "../../clinical/rxLink";
import { rt } from "../../clinical/rxText";
import type { Lang } from "../../shell/i18n";
import { offlineAware } from "../../offline/offlineAsk";
import type { SaasClient } from "../../types";
import { AskView } from "../AskView";
import { tp } from "../i18n";
import { type PersonRow, PersonSwitcher } from "../ProfileSection";
import type { PatientTab } from "../types";
import { HomeScreen } from "./Home";
import { moduleRoute, useMedicineReads } from "./moduleRoutes";
import { PrivacyTab } from "./Privacy";
import { ProfileTab } from "./Profile";
import { RecordsTab } from "./Records";
import { SharingTab } from "./Sharing";
import { vt } from "./text";
import { Screen } from "./ui";
import { VisitsTab } from "./Visits";
import { WhichDoctorScreen } from "../whichDoctor/WhichDoctor";
import { VoiceAssistantScreen, WhichDoctorVoice } from "../voiceAssistant/VoiceAssistant";
import { useLargeTextRoot } from "../../shell/largeText";
import type { MessagingApi } from "../../messaging/api";
import { PatientMessages } from "../../messaging/PatientMessages";
import type { CreditsApi } from "../../credits/api";
import { MyCredits } from "../../credits/MyCredits";

export interface PatientAppProps {
  client: SaasClient;
  tenant: string;
  pid: string;
  name: string;
  people: PersonRow[] | null;
  lang: Lang;
  setLang: (l: Lang) => void;
  tab: string;
  sub?: string;
  navKey: number;
  go: (t: PatientTab, sub?: string) => void;
  onPick: (id: string) => void;
  /** Profiles changed (saved, added, deleted); the id is the person to show next, if any. */
  onChanged: (pickId?: string) => void;
  /** A delete finished: what it did, shown after the list reloads. */
  onRights: (notice: string) => void;
  onClosed: (notice: string) => void;
  onSignOut?: () => void;
  /** Message a Doctor: present only when the server has messaging on (workspace features). */
  messaging?: MessagingApi;
  /** P5.C: My credits and plan, present only when the server has credits on (GET /auth/options). */
  credits?: CreditsApi;
}

const LANGS: { id: Lang; label: string }[] = [
  { id: "en", label: "English" },
  { id: "te", label: "తెలుగు" },
  { id: "hi", label: "हिंदी" },
];

export function PatientApp(p: PatientAppProps) {
  const api = p.client.patient!;
  const k = `${p.pid}:${p.navKey}`;
  useLargeTextRoot(); // P5.3 (8.2): the Larger text switch on Home applies to every screen of the workspace
  // M10 track RX: opened from the email link (#rx=...): after sign-in, open that prescription in Records
  const [rxFocus, setRxFocus] = useState<string | undefined>();
  const [linkErr, setLinkErr] = useState(false);
  const reads = useMedicineReads(api); // P5.4 (integration): Upload Prescription and Scan Medicine, only when served
  useEffect(() => {
    const tok = takeRxLinkToken();
    const c = p.client.clinical;
    if (!tok || !c?.redeemRxLink) return;
    c.redeemRxLink(p.tenant, tok).then(
      (r) => {
        setRxFocus(r.prescription_id);
        if (r.patient_id !== p.pid) p.onPick(r.patient_id);
        p.go("records", "care");
      },
      () => setLinkErr(true),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, for the address the page was opened with
  }, []);
  const switcher = p.people && p.people.length > 1 && ["home", "records", "ask", "bookings"].includes(p.tab) ? <div className="mb-4"><PersonSwitcher people={p.people} pid={p.pid} lang={p.lang} onPick={p.onPick} /></div> : null;
  const body = (() => {
    switch (p.tab) {
      case "home":
        if (p.sub === "which-doctor") return <WhichDoctorScreen key={k} api={api} pid={p.pid} lang={p.lang} onNav={p.go} onBack={() => p.go("home")} voice={(v) => <WhichDoctorVoice api={api} lang={v.lang} onText={v.onText} />} />;
        if (p.sub === "voice") return <VoiceAssistantScreen key={k} api={api} pid={p.pid} lang={p.lang} onNav={p.go} onBack={() => p.go("home")} />;
        return <HomeScreen key={k} api={api} pid={p.pid} lang={p.lang} onNav={p.go} onVisit={(id) => p.go("bookings", `visit:${id}`)} prescription={reads} scanMedicine={reads} messaging={Boolean(p.messaging)} credits={Boolean(p.credits)} onOpen={(id) => { const r = moduleRoute(id); if (r) p.go(...r); }} />;
      case "bookings":
        return <VisitsTab key={k} api={api} pid={p.pid} lang={p.lang} initial={p.sub} onNav={p.go} />;
      case "records":
        return <RecordsTab key={k} api={api} clinical={p.client.clinical} tenant={p.tenant} pid={p.pid} name={p.name} lang={p.lang} initial={p.sub} onNav={p.go} focusRx={rxFocus} />;
      case "ask":
        return (
          <Screen key={p.pid} title={tp(p.lang, "ask")} lead={vt(p.lang, "askLead")} lang={p.lang} testId="pa-ask-screen" tab="ask">
            <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label={vt(p.lang, "language")} data-testid="pa-ask-langs">
              {LANGS.map((l) => <Chip key={l.id} on={p.lang === l.id} lang={l.id} onClick={() => p.setLang(l.id)} testId={`pa-ask-lang-${l.id}`}>{l.label}</Chip>)}
            </div>
            <AskView api={offlineAware(api)} lang={p.lang} pid={p.pid} name={p.name} bare onBook={() => p.go("bookings", "book")} />
          </Screen>
        );
      case "account":
        // CI #296 (2026-12-27): keyed by navigation only, not by the person shown. Adding a person selects them (pid
        // changes when the profile list reloads); a pid in the key remounted this tab at that moment and wiped its
        // "Saved" line, so it was on screen only while the list reloaded (about 40 ms once sign-in and requests got
        // faster). The tab takes pid as a prop and shows every person, so nothing in it depends on a remount.
        return p.people ? <ProfileTab key={`account:${p.navKey}`} api={api} people={p.people} pid={p.pid} lang={p.lang} setLang={p.setLang} tenantId={p.tenant} onPick={p.onPick} onChanged={p.onChanged} onNav={p.go} onSignOut={p.onSignOut} from={p.sub} /> : null;
      case "credits":
        return p.credits ? <MyCredits key={k} api={p.credits} lang={p.lang} onBack={() => p.go("home")} /> : null;
      case "messages":
        return p.messaging ? <PatientMessages key={k} api={p.messaging} pid={p.pid} lang={p.lang} onNav={p.go} /> : null;
      case "sharing":
        return <SharingTab key={k} api={api} pid={p.pid} lang={p.lang} focus={p.sub} onBack={() => p.go("account", "from:sharing")} messaging={Boolean(p.messaging)} />;
      case "privacy":
        return <PrivacyTab key={k} client={p.client} pid={p.pid} name={p.name} lang={p.lang} initial={p.sub} onBack={() => p.go("account", "from:privacy")} onChanged={p.onRights} onClosed={p.onClosed} />;
      default:
        return null;
    }
  })();
  return (
    <div className="min-w-0" data-testid="pa-app" data-tab={p.tab}>
      {linkErr ? <div className="mb-4"><Note testId="rx-link-expired">{rt(p.lang, "linkExpired")}</Note></div> : null}
      {switcher}
      {body}
    </div>
  );
}
