// M10 Phase 2a: initials for avatars (O6).
/** Initials only (O6: no photos, no stock or AI images). "Dr" and bracketed notes are left out. */
export function initialsOf(name: string, max = 2): string {
  const words = name.replace(/\(.*?\)/g, "").replace(/^Dr\.?\s+/i, "").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "?";
  const s = max === 1 || words.length === 1 ? words[0][0] : words[0][0] + words[words.length - 1][0];
  return s.toUpperCase();
}

