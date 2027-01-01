// Named testers: the persistent banner in every workspace, the "Not clinically approved" label on clinical cards and
// the "Made-up data only" reminder on upload screens. Each renders nothing unless the workspace says tester (GET
// /auth/options tester, read once by WorkspaceView and passed down by TesterContext).
import type { Lang } from "../shell/i18n";
import { useTester } from "./context";
import { tt, untilText } from "./text";

export function TesterBanner({
  lang,
  until,
}: {
  lang: Lang;
  until: string | null;
}) {
  const d = untilText(lang, until);
  return (
    <div
      className="border-b-2 border-[#8a5300] bg-[#fff4e0] px-4 py-2.5 text-[15px] leading-snug text-[#4a2d00]"
      role="note"
      data-testid="tester-banner"
    >
      <p className="m-0 font-semibold">{tt(lang, "banner")}</p>
      {d ? (
        <p className="m-0 mt-0.5 text-[14px]" data-testid="tester-until">
          {tt(lang, "until", { d })}
        </p>
      ) : null}
    </div>
  );
}

export function NotApproved({ lang }: { lang: Lang }) {
  if (!useTester()) return null;
  return (
    <p
      className="m-0 inline-flex w-fit items-center rounded-[8px] border border-[#8a5300] bg-[#fff4e0] px-2 py-0.5 text-[13.5px] font-semibold text-[#4a2d00]"
      data-testid="tester-not-approved"
    >
      {tt(lang, "notApproved")}
    </p>
  );
}

export function MadeUpOnly({ lang }: { lang: Lang }) {
  if (!useTester()) return null;
  return (
    <p
      className="m-0 rounded-[10px] border border-[#8a5300] bg-[#fff4e0] px-3 py-2 text-[14.5px] font-semibold text-[#4a2d00]"
      role="note"
      data-testid="tester-made-up"
    >
      {tt(lang, "madeUp")}
    </p>
  );
}
