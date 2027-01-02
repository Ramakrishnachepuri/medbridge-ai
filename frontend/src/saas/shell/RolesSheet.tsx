// P3 (consolidated assessment 2026-12-28, section 6, mockup 08): one account, several workspaces. "My roles" lists
// the workspaces this account may open, the roles a clinic paused, and the doctor and clinic applications with their
// state, each with its next step (Apply, Continue, View, Apply again). People with two or more workspaces see the
// same application rows under Switch workspace. Applications are read once when the list opens (GET
// /api/v2/onboarding); nothing here gives a role.
import { useEffect, useState } from "react";
import { Button, InitialsAvatar, Sheet } from "../ds/components";
import { initialsOf } from "../ds/initials";
import type { Me } from "../types";
import { ApiError } from "../types";
import type { Mine, OnboardingApi, OnboardKind } from "../onboarding/api";
import { fmtDay } from "./format";
import { type Lang, pick, WS_TEXT } from "./i18n";
import { type RoleRow, roleRows } from "./roles";
import { type RolesKey, rt3 } from "./rolesText";
import type { ShellWs } from "./workspaces";

const INI: Record<ShellWs, string> = { patient: "P", family: "F", doctor: "D", clinic_admin: "CA", platform_admin: "PA" };
const BADGE: Partial<Record<RoleRow["state"], { k: RolesKey; cls: string }>> = {
  open: { k: "stOpen", cls: "bg-[#e8f3ec] text-[#1d6b3a]" },
  active: { k: "stActive", cls: "bg-[#e8f3ec] text-[#1d6b3a]" },
  review: { k: "stReview", cls: "bg-[#fdf3e1] text-[#7a4f00]" },
  approved: { k: "stApproved", cls: "bg-[#e8f3ec] text-[#1d6b3a]" },
  rejected: { k: "stRejected", cls: "bg-[#f8edf0] text-[#800020]" },
  paused: { k: "stPaused", cls: "bg-[#f1eff0] text-[#5f6166]" },
  draft: { k: "stDraft", cls: "bg-[#fdf3e1] text-[#7a4f00]" },
};

type Load = { state: "loading" } | { state: "none" } | { state: "closed" } | { state: "error" } | { state: "ok"; mine: Mine };

/** Reads the person's own applications once (404: the server does not offer applications; 403: this account may not apply). */
function useMine(api: OnboardingApi | undefined): [Load, () => void] {
  const [load, setLoad] = useState<Load>(api ? { state: "loading" } : { state: "none" });
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (!api) return;
    let live = true;
    if (round) setLoad({ state: "loading" });
    api.mine().then(
      (mine) => live && setLoad({ state: "ok", mine }),
      (e: unknown) => live && setLoad(e instanceof ApiError && e.status === 404 ? { state: "closed" } : e instanceof ApiError && e.status === 403 ? { state: "none" } : { state: "error" }),
    );
    return () => {
      live = false;
    };
  }, [api, round]);
  return [load, () => setRound((n) => n + 1)];
}

function subLine(r: RoleRow, lang: Lang): string {
  if (r.state === "open" || r.state === "active") return r.verifying ? rt3(lang, "verifyingSub") : pick(WS_TEXT[r.ws].purpose, lang);
  if (r.state === "paused") return r.clinic ? `${rt3(lang, "pausedAt", { clinic: r.clinic })}. ${rt3(lang, "pausedSub")}` : rt3(lang, "pausedSub");
  if (r.state === "review") return rt3(lang, "sentOn", { date: r.date ? fmtDay(r.date) : "" }).trim();
  if (r.state === "approved") return rt3(lang, "verifyingSub");
  if (r.state === "none") return rt3(lang, "notApplied");
  return "";
}

/** The rows of the list. includeHeld: also the workspaces this account may open (the single-workspace sheet). */
export function RolesSection({ me, current, api, lang, includeHeld, onSwitch, onApply }: {
  me: Pick<Me, "memberships" | "workspaces" | "suspended_roles">;
  current: ShellWs;
  api?: OnboardingApi;
  lang: Lang;
  includeHeld: boolean;
  onSwitch?: (ws: ShellWs) => void;
  onApply: (kind: OnboardKind) => void;
}) {
  const [load, retry] = useMine(api);
  const rows = roleRows(me, current, load.state === "ok" ? load.mine : undefined).filter((r) => includeHeld || (r.state !== "open" && r.state !== "active"));
  const heldOrPaused = new Set(roleRows(me, current).map((r) => r.ws));
  const action = (r: RoleRow): { k: RolesKey; kind: OnboardKind } | null =>
    !r.kind ? null : r.state === "none" ? { k: "apply", kind: r.kind } : r.state === "rejected" ? { k: "applyAgain", kind: r.kind } : r.state === "draft" ? { k: "continueDraft", kind: r.kind } : { k: "view", kind: r.kind };
  return (
    <div className="grid gap-2.5" data-testid="ws-roles-list" data-load={load.state}>
      {!includeHeld && rows.length ? <h3 className="m-0 mt-2 text-[16px] font-bold text-[#1f1f22]">{rt3(lang, "otherRoles")}</h3> : null}
      {rows.map((r) => {
        const b = BADGE[r.state];
        const a = action(r);
        const name = pick(WS_TEXT[r.ws].name, lang);
        const canSwitch = r.state === "active" && !!onSwitch;
        const body = (
          <>
            <InitialsAvatar name={name} initials={INI[r.ws]} light={r.state !== "open"} testId="ws-role-avatar" />
            <span className="min-w-0 flex-1">
              <span className="block font-semibold text-[#1f1f22]">{name}</span>
              <span className="block text-[14px] text-[#5f6166]">{subLine(r, lang)}</span>
            </span>
          </>
        );
        const tail = a ? (
          <Button kind={r.state === "none" || r.state === "rejected" ? "primary" : "secondary"} small onClick={() => onApply(a.kind)} testId={`ws-role-${r.id}-action`}>{rt3(lang, a.k)}</Button>
        ) : null;
        const badge = b && !(r.state === "none") ? <span className={`shrink-0 rounded-full px-2.5 py-1 text-[14px] font-semibold ${b.cls}`} data-testid={`ws-role-${r.id}-state`}>{rt3(lang, b.k)}</span> : null;
        return (
          <div key={r.id} className={`flex min-h-11 flex-wrap items-center gap-3 rounded-[12px] border px-3.5 py-3 ${r.state === "open" ? "border-[#800020] shadow-[inset_0_0_0_1px_#800020]" : "border-[#e4dfe1]"}`} data-testid={`ws-role-${r.id}`} data-state={r.state}>
            {canSwitch ? (
              <button type="button" className="flex min-h-11 min-w-0 flex-1 items-center gap-3 text-left" onClick={() => onSwitch?.(r.ws)} data-testid={`ws-role-${r.id}-open`}>{body}</button>
            ) : (
              <span className="flex min-w-0 flex-1 items-center gap-3">{body}</span>
            )}
            {badge}
            {tail}
          </div>
        );
      })}
      {load.state === "closed" ? <p className="m-0 text-[14px] text-[#5f6166]" data-testid="ws-roles-closed">{rt3(lang, "closedNote")}</p> : null}
      {load.state === "error" ? (
        // WS3 (N17.4): the error says what happened and offers the way out (Try again), not only the words
        <div className="flex flex-wrap items-center gap-2">
          <p className="m-0 text-[14px] text-[#800020]" role="alert" data-testid="ws-roles-error">{rt3(lang, "loadFailed")}</p>
          <Button kind="secondary" small onClick={retry} testId="ws-roles-retry">{rt3(lang, "tryAgain")}</Button>
        </div>
      ) : null}
      {load.state === "ok" && !heldOrPaused.has("family") ? <p className="m-0 text-[14px] text-[#5f6166]" data-testid="ws-roles-family">{rt3(lang, "familyNote")}</p> : null}
    </div>
  );
}

/** WS3 (N4.1): Profile and settings asks to open from a page (the patient's and the family member's Profile rows). */
export const OPEN_PROFILE_EVENT = "mb:open-profile";
export function openProfileSettings() {
  window.dispatchEvent(new Event(OPEN_PROFILE_EVENT));
}

/** WS3 (N4.1, N5.1; owner decisions D6 and D7, 2026-12-31): Profile and settings in every workspace. The person's
 * initials in the top bar open one sheet with the text size (A-, A, A+) and My roles: the workspaces this account
 * may open (open one from here), the roles a clinic paused, and the doctor and clinic applications. It replaces the
 * My roles button of the header; the role model is unchanged (the server's list only, nothing here gives a role). */
export function ProfileSettingsButton({ me, current, api, lang, onApply, onSwitch, desktop, badgeName, identity, children }: {
  me: Pick<Me, "memberships" | "workspaces" | "suspended_roles" | "display_name">;
  current: ShellWs;
  api?: OnboardingApi;
  lang: Lang;
  onApply?: (kind: OnboardKind) => void;
  onSwitch?: (ws: ShellWs) => void;
  desktop: boolean;
  /** The role badge words shown under the name (the workspace and role). */
  badgeName: string;
  /** The name and role words inside the button; the shell passes its own (M10 D-L2: the name wraps, full text as title). */
  identity?: React.ReactNode;
  /** The text size control (kept in the shell so the sheet and the pages share one). */
  children?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const on = () => setOpen(true);
    window.addEventListener(OPEN_PROFILE_EVENT, on);
    return () => window.removeEventListener(OPEN_PROFILE_EVENT, on);
  }, []);
  const label = rt3(lang, "profileButton");
  return (
    <div className="relative" data-testid="ws-profile">
      <button type="button" className="inline-flex min-h-11 min-w-11 items-center gap-2 rounded-[12px] px-1 text-[15px] text-white outline-none hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-white" aria-expanded={open} aria-haspopup="dialog" title={label} onClick={() => setOpen((o) => !o)} data-testid="ws-profile-button">
        <span className="inline-grid h-8 w-8 shrink-0 place-items-center rounded-full bg-white text-[14px] font-bold text-[#800020]" aria-hidden="true" data-testid="avatar">{initialsOf(me.display_name)}</span>
        <span className="sr-only">{label}: </span>
        {identity ?? (
          <span className={desktop ? "hidden max-w-[16rem] text-left leading-tight xl:grid" : "sr-only"} title={me.display_name}>
            <span className="break-words font-semibold">{me.display_name}</span>
            <span className="min-w-0 text-[14px] text-[#f8edf0] [overflow-wrap:anywhere]">{badgeName}</span>
          </span>
        )}
      </button>
      {open ? (
        <Sheet title={label} onClose={() => setOpen(false)} lang={lang} testId="ws-profile-menu">
          <p className="mb-3 mt-0 text-[14px] text-[#5f6166]">{rt3(lang, "profileLead")}</p>
          <div className="grid gap-4">
            {children}
            <section className="grid gap-2" aria-labelledby="ws-roles-h" data-testid="ws-roles">
              <h3 id="ws-roles-h" className="m-0 text-[16px] font-bold text-[#1f1f22]">{rt3(lang, "rolesButton")}</h3>
              <p className="m-0 text-[14px] text-[#5f6166]">{rt3(lang, "oneAccount")}</p>
              {onApply ? (
                <RolesSection me={me} current={current} api={api} lang={lang} includeHeld onSwitch={onSwitch ? (w) => (setOpen(false), w !== current && onSwitch(w)) : undefined} onApply={(k) => (setOpen(false), onApply(k))} />
              ) : (
                <RolesSection me={me} current={current} lang={lang} includeHeld onSwitch={onSwitch ? (w) => (setOpen(false), w !== current && onSwitch(w)) : undefined} onApply={() => undefined} />
              )}
              <p className="m-0 text-[14px] text-[#5f6166]">{rt3(lang, "switchNote")}</p>
            </section>
          </div>
        </Sheet>
      ) : null}
    </div>
  );
}
