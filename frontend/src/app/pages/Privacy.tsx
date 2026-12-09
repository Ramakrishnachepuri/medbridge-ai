import { remoteEnabled } from "../services/config";
import { useApp } from "../state";
import { PageTitle } from "../ui/kit";
import type { Key } from "../i18n/strings";

export default function Privacy() {
  const { t } = useApp();
  const sec = (h: Key, ...ps: Key[]) => (
    <section className="mb-6">
      <h2 className="mb-2 text-[20px] font-semibold">{t(h)}</h2>
      {ps.map((p) => (
        <p key={p} className="mb-2 text-[17px] leading-[1.65]">
          {t(p)}
        </p>
      ))}
    </section>
  );
  return (
    <div className="max-w-[720px]" data-testid="privacy-page">
      <PageTitle>{t("privacy_title")}</PageTitle>
      {sec("privacy_where_h", "privacy_where")}
      {sec("privacy_files_h", "privacy_files")}
      {sec("privacy_leaves_h", "privacy_leaves_meds", "privacy_leaves_reports", remoteEnabled() ? "privacy_ai_remote" : "privacy_ai_local")}
      {remoteEnabled() ? <div data-testid="privacy-ai">{sec("privacy_ai_h", "privacy_ai_general", "privacy_ai_private", "privacy_ai_fallback")}</div> : null}
      {sec("privacy_control_h", "privacy_control")}
      {sec("privacy_limits_h", "privacy_limits")}
    </div>
  );
}
