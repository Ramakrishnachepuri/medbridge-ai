// M9 restore WP-D: the plain words a delete shows before it happens (what is deleted, what is kept and
// why), per action, in the screen's language. Used by DeleteFlow and checked by restoreText.test.ts.
import { type RKey, rt } from "./restoreText";
import type { EraseKind, RetentionView } from "./restoreTypes";
import type { Lang } from "./types";

export type DeleteWhat = { kind: "items"; kinds: EraseKind[] } | { kind: "person" } | { kind: "all" } | { kind: "close" };

/** The plain words of what a delete removes and keeps (also used by the tests). */
export function deleteText(lang: Lang, what: DeleteWhat, name: string, keep: RetentionView | null): { deleted: string[]; kept: string[] } {
  const clinic = keep && keep.kept_records > 0 ? rt(lang, "dr_c_kept_clinic", { n: keep.kept_records, days: keep.keep_days ?? 0 }) : rt(lang, "dr_c_kept_no_clinic");
  if (what.kind === "items") {
    return { deleted: what.kinds.map((k) => rt(lang, `dr_kind_${k}` as RKey)), kept: [rt(lang, "dr_c_kept_items"), rt(lang, "dr_c_kept_audit"), rt(lang, "dr_c_backups")] };
  }
  const deleted = [what.kind === "person" ? rt(lang, "dr_c_del_person", { name }) : rt(lang, "dr_c_del_all")];
  if (what.kind === "close") deleted.push(rt(lang, "dr_c_del_close"));
  const kept = [clinic, rt(lang, "dr_c_kept_visits"), rt(lang, "dr_c_kept_audit")];
  if (what.kind !== "close") kept.push(rt(lang, "dr_c_kept_signin"));
  kept.push(rt(lang, "dr_c_backups"));
  return { deleted, kept };
}

