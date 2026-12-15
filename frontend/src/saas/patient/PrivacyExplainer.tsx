// M9 restore WP-D (row 5): the plain-words privacy page of v1.1.1, rewritten for MedBridge with an
// account: where the data is kept, what is read on the phone, who can see it, AI rules, what leaves
// MedBridge, what MedBridge is not, and the controls below it. Headings reuse the v1.1.1 strings.
// No legal claim is made; how long a clinic keeps a record it marked is that clinic's own setting.
import { Box } from "./restoreParts";
import { rt, v1 } from "./restoreText";
import type { Lang } from "./types";

export function PrivacyExplainer({ lang }: { lang: Lang }) {
  const parts: [string, string, string][] = [
    ["where", v1(lang, "privacy_where_h"), rt(lang, "pv_where")],
    ["files", v1(lang, "privacy_files_h"), rt(lang, "pv_files")],
    ["who", rt(lang, "pv_who_h"), rt(lang, "pv_who")],
    ["ai", v1(lang, "privacy_ai_h"), `${rt(lang, "pv_ai")} ${rt(lang, "pv_meds")}`],
    ["limits", v1(lang, "privacy_limits_h"), `${rt(lang, "pv_limits")} ${rt(lang, "pv_review")}`],
    ["control", v1(lang, "privacy_control_h"), rt(lang, "pv_control")],
  ];
  return (
    <Box title={rt(lang, "pv_title")} testId="pv-explainer">
      {parts.map(([id, h, body]) => (
        <section key={id} className="grid gap-1" data-testid={`pv-${id}`}>
          <h3 className="m-0 text-[16px] font-semibold">{h}</h3>
          <p className="m-0 text-[15px]">{body}</p>
        </section>
      ))}
      {lang !== "en" ? <p className="m-0 text-[13px] text-muted">{rt(lang, "lang_note")}</p> : null}
    </Box>
  );
}
