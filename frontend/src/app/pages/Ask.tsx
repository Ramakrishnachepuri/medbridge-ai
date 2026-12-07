import Assistant from "../../components/Assistant";
import { localEngine } from "../services/local";
import { useApp } from "../state";
import { PageTitle } from "../ui/kit";

export default function Ask() {
  const { t, lang } = useApp();
  return (
    <div>
      <PageTitle>{t("ask_title")}</PageTitle>
      <Assistant backend={localEngine()} lang={lang} report={null} />
    </div>
  );
}
