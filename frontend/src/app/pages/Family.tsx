import { useState } from "react";
import type { Profile } from "../data/model";
import { displayAge } from "../data/validate";
import { href, navigate } from "../lib/router";
import { useApp } from "../state";
import { btnPrimary, btnQuiet, btnDanger, Confirm, Notice, PageTitle } from "../ui/kit";

export default function Family() {
  const { t, profiles, active, setActive, db, reload, bump, guard } = useApp();
  const [del, setDel] = useState<Profile | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <div>
      <PageTitle sub={t("family_intro")}>{t("family_title")}</PageTitle>
      {msg ? <Notice kind="success">{msg}</Notice> : null}
      {!profiles.length ? <p className="mb-4 text-[17px]">{t("no_people")}</p> : null}
      <ul className="grid gap-3" data-testid="profile-list">
        {profiles.map((p) => {
          const age = displayAge(p);
          const isActive = active?.id === p.id;
          return (
            <li key={p.id} className={`rounded-[14px] border p-4 ${isActive ? "border-accent bg-accent-soft" : "border-line"}`} data-testid="profile-card">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="text-[19px] font-semibold">{p.name}</p>
                  <p className="text-[16px] text-muted">
                    {t(`rel_${p.relationship}`)}
                    {age !== null ? ` · ${t("age_years", { n: age })}` : ""}
                  </p>
                </div>
                {isActive ? <span className="rounded-full bg-accent px-3 py-1 text-[16px] font-semibold text-white">{t("active_person")}</span> : null}
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {!isActive ? (
                  <button type="button" className={btnPrimary} onClick={() => { setActive(p.id); navigate("/"); }} data-testid="select-profile">
                    {t("select_person")}
                  </button>
                ) : null}
                <a className={btnQuiet} href={href(`/family/${encodeURIComponent(p.id)}/edit`)} data-testid="edit-profile">
                  {t("edit")}
                </a>
                <button type="button" className={btnDanger} onClick={() => setDel(p)} data-testid="delete-profile">
                  {t("delete")}
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      <a href={href("/family/new")} className={`${btnPrimary} mt-5`} data-testid="add-profile">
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
