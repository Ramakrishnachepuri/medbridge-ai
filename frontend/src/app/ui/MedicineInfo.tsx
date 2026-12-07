// Information about one medicine from RxNorm, openFDA and MedlinePlus (live, with a saved copy as
// fallback). Only the medicine name is sent. Dose sentences from labels are hidden on purpose.
import { useEffect, useState } from "react";
import { medicines } from "../../demo/medicines";
import { ui, uif } from "../../components/ui-strings";
import type { MedicineView } from "../../lib/types";
import { lookupName } from "../lib/meds";
import { useApp } from "../state";
import { fmtDate, Notice, Spinner } from "./kit";

export default function MedicineInfo({ name }: { name: string }) {
  const { t, lang } = useApp();
  const ln = lookupName(name);
  const [view, setView] = useState<MedicineView | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    let live = true;
    setView(null);
    setError(false);
    medicines([ln.query]).then(
      (r) => live && setView(r.medicines[0]),
      () => live && setError(true),
    );
    return () => {
      live = false;
    };
  }, [ln.query]);

  return (
    <div className="mt-3 rounded-[12px] bg-panel p-4 text-[16px] leading-[1.6]" data-testid="med-info">
      {ln.brand ? <p className="mb-2 font-medium">{t("med_brand_note", { brand: ln.brand[0].toUpperCase() + ln.brand.slice(1), generic: ln.generic })}</p> : null}
      {ln.usName ? <p className="mb-2">{t("med_us_note", { generic: ln.generic, us: ln.usName })}</p> : null}
      {!view && !error ? <Spinner label={ui("med_loading", lang)} /> : null}
      {error ? <Notice kind="error" testId="med-error">{ui("med_error", lang)}</Notice> : null}
      {view ? (
        !view.found ? (
          <Notice kind="warning" testId="med-not-found">{view.origin === "missing" ? t("med_down_missing") : ui("med_not_found", lang)} {t("med_us_sources")}</Notice>
        ) : (
          <div>
            <p className="text-[16px] text-muted" data-testid="med-origin">{view.origin === "live" ? ui("med_live", lang) : t("med_down_saved", { date: fmtDate((view.fetched_at ?? "").slice(0, 10), lang) })}</p>
            {(["uses", "side_effects", "warnings"] as const).map((k) =>
              view.sections[k]?.length ? (
                <section key={k} className="mt-3">
                  <h4 className="font-semibold">{ui(k, lang)}</h4>
                  {lang !== "en" ? <p className="text-[16px] text-muted">{ui("fda_english", lang)}</p> : null}
                  <ul className="list-disc pl-6" lang="en">{view.sections[k]!.map((s) => <li key={s.text}>{s.text}</li>)}</ul>
                </section>
              ) : null,
            )}
            {view.label_missing ? <p className="mt-2">{ui("med_label_missing", lang)}</p> : null}
            {view.brands?.length ? <p className="mt-2"><span className="font-semibold">{ui("med_brands", lang)}:</span> {view.brands.slice(0, 6).join(", ")}</p> : null}
            {view.hidden_dose_sentences ? <p className="mt-2 text-[16px] text-muted">{uif("med_hidden_dose", lang, { n: view.hidden_dose_sentences })}</p> : null}
            <p className="mt-2 text-[16px]">{ui("no_dosing", lang)}</p>
            <p className="mt-2 text-[16px]">
              {ui("sources", lang)}:{" "}
              {view.sources.map((s, i) => (
                <span key={s.url}>
                  {i ? " · " : ""}
                  <a className="text-accent underline" href={s.url} target="_blank" rel="noreferrer">{s.name}</a>
                </span>
              ))}
            </p>
            <p className="mt-2 text-[16px] text-muted">{t("med_us_sources")}</p>
          </div>
        )
      ) : null}
    </div>
  );
}
