import { useRef, useState } from "react";
import { navigate } from "../lib/router";
import { useApp, useAsync } from "../state";
import { btnDanger, btnQuiet, Confirm, Notice, PageTitle } from "../ui/kit";

export default function DataPage() {
  const { t, db, reload, bump, mode, setMode, guard } = useApp();
  const [msg, setMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [confirm, setConfirm] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const stats = useAsync(async () => {
    const d = await db.exportAll();
    return { p: d.profiles.length, r: d.reports.length, m: d.medicines.length };
  }, [db]);

  const exportFile = async () => {
    const data = await db.exportAll();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `medbridge-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const importFile = async (f: File) => {
    try {
      const res = await db.importAll(JSON.parse(await f.text()));
      setMsg({ kind: "success", text: t("import_done", { p: res.profiles, r: res.reports, m: res.medicines }) });
      await reload();
      bump();
    } catch {
      setMsg({ kind: "error", text: t("import_invalid") });
    }
  };

  return (
    <div className="max-w-[720px]" data-testid="data-page">
      <PageTitle>{t("data_title")}</PageTitle>
      {stats.data ? <p className="text-[17px]" data-testid="data-summary">{t("data_summary", stats.data)}</p> : null}
      {msg ? <Notice kind={msg.kind}>{msg.text}</Notice> : null}
      <div className="mt-5 grid gap-3 sm:max-w-[420px]">
        <button type="button" className={btnQuiet} onClick={exportFile} data-testid="export">
          {t("export_data")}
        </button>
        <p className="text-[16px] text-muted">{t("export_note")}</p>
        <button type="button" className={btnQuiet} onClick={() => file.current?.click()} data-testid="import">
          {t("import_data")}
        </button>
        <input ref={file} type="file" accept="application/json,.json" className="hidden" data-testid="import-file" onChange={(e) => { const f = e.target.files?.[0]; if (f) void importFile(f); e.target.value = ""; }} />
        <button type="button" className={`${btnDanger} mt-4`} onClick={() => setConfirm(true)} data-testid="clear-all">
          {mode === "demo" ? t("reset_demo") : t("clear_all")}
        </button>
      </div>
      <Confirm
        open={confirm}
        message={t("clear_all_q")}
        confirmLabel={t("yes_delete")}
        onCancel={() => setConfirm(false)}
        onConfirm={() => guard(async () => {
          await db.clearAll();
          setConfirm(false);
          if (mode === "demo") {
            const { ensureDemo } = await import("../data/demo");
            await ensureDemo(true);
          }
          await reload();
          bump();
          setMsg({ kind: "success", text: t("clear_done") });
          if (mode === "personal") {
            await setMode("personal");
            navigate("/", true);
          }
        })}
      />
    </div>
  );
}
