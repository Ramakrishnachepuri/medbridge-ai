import { useState } from "react";
import type { Profile } from "../data/model";
import { displayAge } from "../data/validate";
import { href, navigate } from "../lib/router";
import { useApp } from "../state";
import { btnPrimary, Confirm, Notice, PageTitle } from "../ui/kit";

/** Compact action button for the person rows (still a 44px tap target). */
const sm = "inline-flex min-h-11 items-center justify-center rounded-[10px] px-3.5 text-[15px] font-semibold transition-colors";

export default function Family() {
  const { t, profiles, active, setActive, db, reload, bump, guard } = useApp();
  const [del, setDel] = useState<Profile | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <div>
      <PageTitle sub={t("family_intro")}>{t("family_title")}</PageTitle>
      {msg ? <Notice kind="success">{msg}</Notice> : null}
      {!profiles.length ? <p className="mb-4 text-[17px]">{t("no_people")}</p> : null}
      <ul className="grid gap-2" data-testid="profile-list">
        {profiles.map((p) => {
          const age = displayAge(p);
          const isActive = active?.id === p.id;
          return (
            <li key={p.id} className={`flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 rounded-[12px] border px-3 py-2 ${isActive ? "border-accent bg-accent-soft" : "border-line"}`} data-testid="profile-card" aria-current={isActive ? "true" : undefined}>
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-2 text-[17px] font-semibold leading-snug">
                  <span className="truncate">{p.name}</span>
                  {isActive ? <span className="rounded-full bg-accent px-2 text-[12px] font-semibold leading-[20px] text-white">{t("active_person")}</span> : null}
                </p>
                <p className="text-[15px] text-muted">
                  {t(`rel_${p.relationship}`)}
                  {age !== null ? ` · ${t("age_years", { n: age })}` : ""}
                </p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {!isActive ? (
                  <button type="button" className={`${sm} bg-accent text-white hover:bg-[#6f2f39]`} onClick={() => { setActive(p.id); navigate("/"); }} data-testid="select-profile">
                    {t("select_person")}
                  </button>
                ) : null}
                <a className={`${sm} border border-ink/25 bg-white text-ink hover:border-accent hover:text-accent`} href={href(`/family/${encodeURIComponent(p.id)}/edit`)} data-testid="edit-profile">
                  {t("edit")}
                </a>
                <button type="button" className={`${sm} border border-[#a3262a]/60 bg-white text-[#a3262a] hover:bg-[#fbeaea]`} onClick={() => setDel(p)} data-testid="delete-profile">
                  {t("delete")}
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      <a href={href("/family/new")} className={`${btnPrimary} mt-4`} data-testid="add-profile">
        + {t("add_person")}
      </a>
      <Confirm
        open={!!del}
        message={del ? t("delete_person_q", { name: del.name }) : ""}
        confirmLabel={t("yes_delete")}
        onCancel={() => setDel(null)}
        onConfirm={async () => {
          if (!del) return;
          const gone = del;
          await guard(async () => {
            await db.deleteProfile(gone.id);
            setMsg(t("person_deleted", { name: gone.name }));
            setDel(null);
            await reload();
            bump();
          });
        }}
      />
    </div>
  );
}
