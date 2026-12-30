// UAT P1 (2026-12-30): Avatar lives in its own small module so the patient screens (ProfileSection,
// PatientWorkspace) no longer pull the whole admin workspace chunk into the patient page.
import { InitialsAvatar } from "../ds";
import { initials } from "./types";

/** O6: people and organisations are shown as initials only, never a photo. */
export function Avatar({ name, size = 42, light = false }: { name: string; size?: number; light?: boolean }) {
  return <InitialsAvatar name={name} initials={initials(name)} size={size} light={light} testId="avatar" />;
}
