// M9 WP-O: the kit's Field for the SaaS pages: the same markup, ids and classes as the v1.1.1 Field
// (src/app/ui/kit.tsx; strings.test.ts compares the two), with "(optional)" from the SaaS strings provider instead of the v1 AppProvider.
import { useId } from "react";
import { useSaasStrings } from "../stringsContext";

export function Field({ label, error, help, children, optional, compact = false }: { label: string; error?: string; help?: string; optional?: boolean; compact?: boolean; children: (id: string, describedBy: string | undefined) => React.ReactNode }) {
  const id = useId();
  const { t } = useSaasStrings();
  const desc = [help ? `${id}-help` : "", error ? `${id}-err` : ""].filter(Boolean).join(" ") || undefined;
  return (
    <div className={compact ? "mb-3 min-w-0" : "mb-4"}>
      <label htmlFor={id} className={`mb-1 block font-semibold text-ink ${compact ? "text-[15px]" : "text-[16px]"}`}>
        {label} {optional ? <span className="font-normal text-muted">({t("optional")})</span> : null}
      </label>
      {children(id, desc)}
      {help ? (
        <p id={`${id}-help`} className={`mt-1 text-muted ${compact ? "text-[14px]" : "text-[16px]"}`}>
          {help}
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-err`} className="mt-1 text-[16px] font-medium text-[#a3262a]" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
