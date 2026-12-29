// P5.V (6.9): the doctor workspace view of a consultation summary the person saved from the Voice Health Assistant
// with their consent. Read only. The list carries dates only; the words are fetched one summary at a time when the
// doctor opens it (each read is audited by the database function guidance_voice_summary_get). Shown only when
// GET /auth/options says voice_assistant and the person has shared reports with this doctor; nothing otherwise.
// Telugu and Hindi are drafts a human reviewer checks before real use. No em or en dashes.
import { useEffect, useState } from "react";
import { type Lang, pick } from "../shell/i18n";
import { fmtDay } from "../shell/format";
import { bQuiet, card } from "./brand";
import type { ClinicalApi, VoiceSummaryItem } from "./types";
import { VS } from "./voiceSummaryText";

export function VoiceSummaries({
  api,
  tenant,
  pid,
  lang,
}: {
  api: ClinicalApi;
  tenant: string;
  pid: string;
  lang: Lang;
}) {
  const [items, setItems] = useState<VoiceSummaryItem[]>([]);
  const [open, setOpen] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setItems([]);
    setOpen({});
    if (!api.voiceSummaries) return;
    api.voiceSummaries(tenant, pid).then(
      (r) => live && setItems(r ?? []),
      () => live && setItems([]),
    );
    return () => {
      live = false;
    };
  }, [api, tenant, pid]);
  if (!items.length || !api.voiceSummary) return null;
  const read = api.voiceSummary.bind(api);
  return (
    <section className={card} data-testid="chart-voice-summaries">
      <h3 className="mb-1 font-semibold">{pick(VS.title, lang)}</h3>
      <p className="mb-2 text-[15px] text-muted">{pick(VS.lead, lang)}</p>
      {err ? (
        <p role="alert" className="text-[15px] text-danger">
          {err}
        </p>
      ) : null}
      <ul className="grid gap-2 text-[15px]">
        {items.map((i) => (
          <li key={i.id} data-testid="voice-summary-item">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold">
                {pick(VS.shared, lang).replace(
                  "{date}",
                  fmtDay(i.summary_consent_at ?? i.created_at),
                )}
              </span>
              <button
                type="button"
                className={`${bQuiet} min-h-[44px] min-w-[44px]`}
                data-testid="voice-summary-open"
                aria-expanded={i.id in open}
                onClick={async () => {
                  setErr(null);
                  if (i.id in open) {
                    setOpen((o) =>
                      Object.fromEntries(
                        Object.entries(o).filter(([k]) => k !== i.id),
                      ),
                    );
                    return;
                  }
                  try {
                    const r = await read(tenant, pid, i.id);
                    setOpen((o) => ({ ...o, [i.id]: r.text }));
                  } catch {
                    setErr(pick(VS.failed, lang));
                  }
                }}
              >
                {i.id in open ? pick(VS.hide, lang) : pick(VS.open, lang)}
              </button>
            </div>
            {i.id in open ? (
              <p
                className="mt-1 whitespace-pre-wrap"
                data-testid="voice-summary-text"
              >
                {open[i.id]}
              </p>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
