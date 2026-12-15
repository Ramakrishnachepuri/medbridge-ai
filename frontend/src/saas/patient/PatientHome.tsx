// M9 Patient Home (owner design direction, 14 Dec 2026), in its own file so the M9 restoration work
// that splits PatientWorkspace.tsx into sections never collides with it. Four numbers that lead
// somewhere, quick actions, the next visit, Recent health trends and the privacy summary.
//
// Slots (each takes the real feature once it exists; until then the default below is shown or the
// tile is left out, never a made-up feature):
//   upload    "Upload report" tile (saas-m9-reports). Default: "Add a report" (typing values, exists).
//   medicines "My medicines" tile. Default: opens Reports and medicines, where medicines live today.
//   reminders "Reminders" tile. Default: none (medicine reminders are not in the SaaS workspace yet).
//   trends    body of the Recent health trends card (saas-m9-reports). Default: a plain sentence.
//   ask       "Ask MedBridge" tile. Default: opens the Ask MedBridge tab.
import { useContext, useEffect, useState } from "react";
import { tu } from "../shell/ui2Text";
import { RestoreCtx } from "./restoreParts";
import { Avatar } from "../admin/AdminWorkspace";
import { bQuiet } from "../clinical/brand";
import { td } from "../shell/dashText";
import { tip } from "../shell/i18n";
import { HelpTip } from "../shell/parts";
import { ActionTile, Card, ModeChip, StatCard } from "../shell/ui";
import { ApiError } from "../types";
import { MODE_TEXT, STATUS_TEXT, tp } from "./i18n";
import { istText, localText } from "./logic";
import type { Lang, PatientApi, PatientHome, PatientTab } from "./types";

export interface PatientHomeSlots {
  upload?: React.ReactNode;
  medicines?: React.ReactNode;
  reminders?: React.ReactNode;
  trends?: React.ReactNode;
  ask?: React.ReactNode;
}

function When({ iso }: { iso: string }) {
  const here = localText(iso);
  return (
    <span className="grid">
      <span>{istText(iso)} India time</span>
      {here ? <span className="flex items-center text-[14px] text-muted" data-testid="pa-local-time">Your time: {here}<HelpTip text={tip("en", "nriTime")} /></span> : null}
    </span>
  );
}

export function PatientHomeView({ api, pid, lang, onNav, hasPassport = false, slots = {} }: { api: PatientApi; pid: string; lang: Lang; onNav: (t: PatientTab, sub?: string) => void; hasPassport?: boolean; slots?: PatientHomeSlots }) {
  const [h, setH] = useState<PatientHome | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const restore = useContext(RestoreCtx);
  useEffect(() => {
    let live = true;
    setErr(null);
    api.home(pid).then(
      (x) => live && setH(x),
      (e: unknown) => live && setErr(e instanceof ApiError || e instanceof Error ? e.message : "Something went wrong. Please try again."),
    );
    return () => {
      live = false;
    };
  }, [api, pid]);
  if (!h) return err ? <p className="rounded-[16px] border border-brand-200 bg-white p-4 text-danger" role="alert" data-testid="pa-error">{err}</p> : <p className="rounded-[16px] border border-brand-200 bg-white p-4">Loading.</p>;
  const stat = (k: string, label: string, value: number | null, line: (n: number) => string, tab: PatientTab, icon: Parameters<typeof StatCard>[0]["icon"], sub?: string) => (
    <StatCard key={k} label={label} value={value ?? 0} sub={line(value ?? 0)} icon={icon} onClick={() => onNav(tab, sub)} testId={`pa-tile-${k}`} lang={lang} />
  );
  const n = h.next_appointment;
  const remindersOn = restore !== null;
  return (
    <div className="grid gap-5" data-testid="pa-home">
      <p className="sr-only" data-testid="pa-name">{h.name}</p>
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {stat("reports", tp(lang, "reports"), h.reports, (x) => (x ? `${x} report${x === 1 ? "" : "s"}. See results and add a new one.` : "No reports yet. Add one."), "records", "clipboard", "reports")}
        {stat("medicines", tp(lang, "medicines"), h.medicines, (x) => (x ? `${x} medicine${x === 1 ? "" : "s"} you take.` : "No medicines added yet."), "records", "pill", "reports")}
        {stat("family", tp(lang, "familyTitle"), h.family_links, (x) => (x ? `Shared with ${x} ${x === 1 ? "person" : "people"}. Change what they see.` : "Not shared with anyone. Invite family."), "sharing", "users")}
        {stat("doctors", "Doctors who can see your records", h.doctors_with_access, (x) => (x ? `${x} doctor${x === 1 ? "" : "s"} for now. Stop access any time.` : "No doctor right now."), "sharing", "stethoscope")}
      </div>
      <section className="grid gap-3" aria-labelledby="pa-quick-title" data-testid="pa-quick">
        <h2 id="pa-quick-title" className="m-0 text-[18px] font-bold text-ink">{td(lang, "quickActions")}</h2>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(8.75rem,1fr))] gap-3">
          {slots.upload ?? <ActionTile label={td(lang, "addReport")} sub={td(lang, "addReportSub")} icon="upload" onClick={() => onNav("records", "reports")} testId="pa-quick-report" />}
          <ActionTile label={td(lang, "bookVisit")} sub={td(lang, "bookVisitSub")} icon="calendar" onClick={() => onNav("bookings")} testId="pa-quick-book" />
          {slots.ask ?? <ActionTile label={tp(lang, "ask")} sub={td(lang, "askSub")} icon="chat" onClick={() => onNav("ask")} testId="pa-tile-ask" />}
          {slots.medicines ?? <ActionTile label={td(lang, "myMedicines")} sub={td(lang, "myMedicinesSub")} icon="pill" onClick={() => onNav("records", "reports")} testId="pa-quick-medicines" />}
          {/* M9 UI-2: medicine reminders are restored (MedicinesSection, WP-M), so the tile opens them where they live */}
          {slots.reminders ?? (remindersOn ? <ActionTile label={tu(lang, "reminders")} sub={tu(lang, "remindersSub")} icon="clock" onClick={() => onNav("records", "reports")} testId="pa-quick-reminders" /> : null)}
          {hasPassport ? <ActionTile label={td(lang, "passport")} sub={td(lang, "passportSub")} icon="idCard" onClick={() => onNav("records", "passport")} testId="pa-quick-passport" /> : null}
          <ActionTile label={td(lang, "shareFamily")} sub={td(lang, "shareFamilySub")} icon="users" onClick={() => onNav("sharing")} testId="pa-quick-share" />
        </div>
      </section>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <div className="grid content-start gap-5">
          <Card title={tp(lang, "nextVisit")} icon="calendar" testId="pa-next">
            {n ? (
              <div className="flex flex-wrap items-center gap-3">
                <Avatar name={n.doctor_name} size={48} />
                <span className="grid flex-1 gap-1">
                  <span className="font-semibold">{n.doctor_name}, {n.clinic}</span>
                  <When iso={n.starts_at} />
                  <span className="flex flex-wrap items-center gap-2 text-[14px]">
                    <ModeChip mode={n.mode} label={MODE_TEXT[n.mode] ?? n.mode} />
                    {STATUS_TEXT[n.status] ?? n.status}
                  </span>
                </span>
                <button type="button" className={bQuiet} onClick={() => onNav("bookings")} data-testid="pa-home-change">Change or cancel</button>
              </div>
            ) : (
              <p className="m-0">You have no visits booked. <button type="button" className="min-h-11 font-semibold text-brand-600 underline" onClick={() => onNav("bookings")} data-testid="pa-home-book">{tp(lang, "findDoctor")}</button></p>
            )}
          </Card>
          <Card title={td(lang, "trendsTitle")} icon="activity" testId="pa-trends">
            {slots.trends ?? <p className="m-0 text-[15px] text-muted" data-testid="pa-trends-empty">{td(lang, "trendsEmpty")}</p>}
          </Card>
        </div>
        <Card title={td(lang, "yourPrivacy")} icon="shield" testId="pa-privacy-card">
          <p className="m-0 text-[15px] text-muted">You decide who sees your health records.</p>
          {stat("emergency", "Emergency access", h.emergency_notices, (x) => (x ? `${x} emergency review${x === 1 ? "" : "s"} of your records. Read what happened.` : "No emergency access to your records."), "privacy", "alert")}
        </Card>
      </div>
      {!h.in_india ? <p className="m-0 rounded-[10px] bg-[#fff4df] p-2 text-[15px] text-[#6b4600]" data-testid="pa-not-in-india">Online consults are only for patients who are in India at the time of the consult.</p> : null}
    </div>
  );
}
