import { navigate, href } from "../lib/router";
import { useApp } from "../state";
import { IconFamily, IconLock, IconPerson } from "../ui/icons";

export default function Welcome() {
  const { t, setMode, profiles, mode } = useApp();
  const start = async () => {
    await setMode("personal");
    // a person who already has profiles goes straight home
    navigate(mode === "personal" && profiles.length ? "/" : "/", true);
  };
  return (
    <div className="mx-auto max-w-[640px]">
      <h1 className="text-[26px] font-semibold leading-tight md:text-[28px]">{t("welcome_title")}</h1>
      <p className="mt-3 text-[18px] leading-[1.6]">{t("welcome_body")}</p>
      <p className="mt-3 flex items-start gap-2 text-[17px] text-ink">
        <IconLock className="mt-0.5 h-6 w-6 shrink-0 text-accent" /> {t("welcome_private")}
      </p>
      <div className="mt-6 grid gap-4">
        <button type="button" onClick={start} data-testid="start-personal" className="flex min-h-[88px] items-start gap-4 rounded-[16px] border-2 border-accent bg-accent p-5 text-left text-white hover:bg-[#6f2f39]">
          <IconPerson className="h-8 w-8 shrink-0" />
          <span>
            <span className="block text-[19px] font-semibold">{t("start_using")}</span>
            <span className="mt-1 block text-[16px] opacity-95">{t("start_using_desc")}</span>
          </span>
        </button>
        <button
          type="button"
          data-testid="start-demo"
          onClick={async () => {
            await setMode("demo");
            navigate("/", true);
          }}
          className="flex min-h-[88px] items-start gap-4 rounded-[16px] border-2 border-accent bg-white p-5 text-left text-ink hover:bg-accent-soft"
        >
          <IconFamily className="h-8 w-8 shrink-0 text-accent" />
          <span>
            <span className="block text-[19px] font-semibold text-accent">{t("try_demo")}</span>
            <span className="mt-1 block text-[16px]">{t("try_demo_desc")}</span>
          </span>
        </button>
      </div>
      <p className="mt-6">
        <a href={href("/privacy")} className="text-[17px] font-medium text-accent underline">
          {t("read_privacy")}
        </a>
      </p>
    </div>
  );
}
