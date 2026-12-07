import { useApp, useAsync } from "../state";
import MedicinesPanel from "../../components/MedicinesPanel";
import { localEngine } from "../services/local";
import { PageTitle, Spinner } from "../ui/kit";

export default function Medicines() {
  const { t, lang, active, db } = useApp();
  const meds = useAsync(async () => (active ? db.listMedicines(active.id) : []), [active?.id, db]);
  if (meds.loading && !meds.data) return <Spinner label={t("loading")} />;
  const initial = meds.data?.map((m) => m.name.toLowerCase()) ?? [];
  return (
    <div>
      <PageTitle>{t("meds_title")}</PageTitle>
      <MedicinesPanel key={active?.id ?? "none"} backend={localEngine()} lang={lang} initial={initial.length ? initial : []} />
    </div>
  );
}
