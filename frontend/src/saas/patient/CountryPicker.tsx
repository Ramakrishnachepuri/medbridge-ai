// M9 parity #26: the country for the emergency numbers, confirmed by the person (Ask screen, profile and, M16
// UAT-02, the footer of every workspace). A suggestion (the edge country, else the browser time zone) is never
// used until the person presses Yes or picks one; the choice is kept on this device as a country code only.
import { useMemo, useState } from "react";
import { tr } from "../../app/i18n/strings";
import { bQuiet, input } from "../clinical/brand";
import { COUNTRIES, type CountryChoice, confirmedCountry, rememberCountry, suggestCountry } from "../shell/prefs";
import { at } from "./askText";
import { countryName } from "./emergency";
import type { Lang } from "./types";

/** M16 UAT-02: `detected` is the edge's suggestion (GET /emergency/detect), before the time zone hint; neither is
 * ever used until the person presses Yes or picks a country. `id` prefixes the test ids (the workspace footer
 * shows its own picker next to the one on the Ask screen). */
export function CountryPicker({ lang, choice, profileCountry, detected = null, id = "" }: { lang: Lang; choice: CountryChoice | null; profileCountry: string | null; detected?: string | null; id?: string }) {
  const zone = useMemo(() => suggestCountry(), []);
  const suggestion = detected && COUNTRIES.includes(detected) ? detected : zone;
  const [picking, setPicking] = useState(false);
  const shown = confirmedCountry(choice, profileCountry);
  const askConfirm = choice === null && !profileCountry && suggestion && !picking;
  return (
    <div className="grid gap-1 text-[15px]" data-testid={`${id}country-picker`} data-country={shown ?? ""}>
      {askConfirm ? (
        <div className="flex flex-wrap items-center gap-2" data-testid={`${id}country-suggest`} data-suggested={suggestion} data-from={detected && suggestion === detected ? "edge" : "zone"}>
          <span>{tr("country_suggest", lang, { name: countryName(suggestion, lang) })}</span>
          <button type="button" className={bQuiet} onClick={() => rememberCountry(suggestion)} data-testid={`${id}country-confirm`}>{tr("country_yes", lang)}</button>
          <button type="button" className={bQuiet} onClick={() => setPicking(true)} data-testid={`${id}country-choose`}>{tr("country_choose", lang)}</button>
        </div>
      ) : (
        <label className="flex flex-wrap items-center gap-2">
          <span>{tr("country_label", lang)}</span>
          <select className={`${input} w-auto min-w-[200px] sm:max-w-[360px]`} value={choice ?? (profileCountry ?? "")} onChange={(e) => rememberCountry(e.target.value || null)} data-testid={`${id}country-select`}>
            <option value="">{tr("country_none", lang)}</option>
            {COUNTRIES.map((c) => <option key={c} value={c}>{countryName(c, lang)}</option>)}
            <option value="other">{tr("country_other", lang)}</option>
          </select>
        </label>
      )}
      <p className="m-0 text-[14px] text-muted">{at(lang, "countrySaved")}</p>
    </div>
  );
}
