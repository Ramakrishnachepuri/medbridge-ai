// M7 shell icon component (paths in iconPaths.ts). Kept separate so the shell does not change files
// other milestones edit (clinical/Icon.tsx).
import { SHELL_ICON_PATHS, type ShellIconName } from "./iconPaths";

export type { ShellIconName };

export function ShellIcon({ name, size = 20, className = "" }: { name: ShellIconName; size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={`shrink-0 ${className}`} aria-hidden="true" focusable="false">
      <path d={SHELL_ICON_PATHS[name]} />
    </svg>
  );
}
