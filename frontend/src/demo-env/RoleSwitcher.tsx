// Simulated role switching: demo environment ONLY (architecture.md 3, acceptance B1/B4).
// Never import this module outside a `DEMO_ENV ?` branch; scripts/check-bundle.mjs guards it.
import { href } from "../app/lib/router";
import { ROLES, update, useProto } from "../app/proto/store";
import { Card, SectionHead } from "../app/proto/ui";

const WORKSPACES = [
  { id: "patient", label: "Patient" },
  { id: "doctor", label: "Doctor" },
  { id: "family", label: "Family" },
  { id: "admin", label: "Admin" },
] as const;

/** Profile-menu block: the v2 simulated dashboards plus the M1 SaaS workspaces on PGlite. */
export function RoleSwitcherMenu({ onPick }: { onPick: () => void }) {
  const proto = useProto();
  return (
    <div data-testid="role-switcher">
      <div className="my-2 border-t border-line" role="none" />
      <p className="px-3 pb-1 text-[13px] font-semibold text-muted" id="menu-roles-h">Role dashboards (simulated)</p>
      <div role="group" aria-labelledby="menu-roles-h" className="grid grid-cols-2 gap-1 px-1" data-testid="menu-roles">
        {ROLES.map((r) => (
          <a
            key={r.id}
            role="menuitemradio"
            aria-checked={proto.role === r.id}
            href={href(`/dashboard/${r.id}`)}
            onClick={() => (update((x) => ({ ...x, role: r.id })), onPick())}
            className={`flex min-h-11 items-center justify-center rounded-[10px] border px-2 text-[14px] font-semibold ${proto.role === r.id ? "border-accent bg-accent text-white" : "border-line text-ink hover:border-accent"}`}
            data-testid={`menu-role-${r.id}`}
          >
            {r.label}
          </a>
        ))}
      </div>
      <p className="px-3 pb-1 pt-3 text-[13px] font-semibold text-muted" id="menu-ws-h">Workspaces (demo database)</p>
      <div role="group" aria-labelledby="menu-ws-h" className="grid grid-cols-2 gap-1 px-1" data-testid="menu-workspaces">
        {WORKSPACES.map((w) => (
          <a key={w.id} role="menuitem" href={href(`/w/${w.id}`)} onClick={onPick} className="flex min-h-11 items-center justify-center rounded-[10px] border border-line px-2 text-[14px] font-semibold text-ink hover:border-accent" data-testid={`menu-ws-${w.id}`}>
            {w.label}
          </a>
        ))}
      </div>
    </div>
  );
}

/** Account page card with the same simulated roles. */
export function AccountRoles() {
  const s = useProto();
  return (
    <Card testId="acct-roles">
      <SectionHead title="Role dashboards" badge="simulated" />
      <p className="mb-2 text-[14px] text-muted">See each side of the workflow. Roles are simulated; there is no sign-in in the demo.</p>
      <div className="grid grid-cols-2 gap-2" role="group" aria-label="Role">
        {ROLES.map((r) => (
          <a key={r.id} href={href(`/dashboard/${r.id}`)} onClick={() => update((x) => ({ ...x, role: r.id }))} aria-current={s.role === r.id ? "true" : undefined} className={`flex min-h-11 items-center justify-center rounded-[10px] border px-2 text-[15px] font-semibold ${s.role === r.id ? "border-accent bg-accent text-white" : "border-line text-ink hover:border-accent"}`} data-testid={`acct-role-${r.id}`}>
            {r.label}
          </a>
        ))}
      </div>
    </Card>
  );
}
