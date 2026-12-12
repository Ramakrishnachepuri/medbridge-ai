// Fixed, non-dismissable DEMO banner (acceptance B3). Text in English, Telugu and Hindi.
import type { Lang } from "../lib/types";

const TEXT: Record<Lang, string> = {
  en: "DEMO. Synthetic data only. No real doctors, payments or prescriptions.",
  te: "డెమో. నమూనా డేటా మాత్రమే. నిజమైన డాక్టర్లు, చెల్లింపులు లేదా ప్రిస్క్రిప్షన్లు లేవు.",
  hi: "डेमो। केवल नमूना डेटा। कोई असली डॉक्टर, भुगतान या पर्चे नहीं।",
};

export function DemoBanner({ lang }: { lang: Lang }) {
  return (
    <div role="status" aria-label="Demo environment" data-testid="demo-env-banner" className="sticky top-0 z-50 bg-accent px-4 py-1.5 text-center text-[14px] font-semibold text-white print:block">
      {TEXT[lang] ?? TEXT.en}
    </div>
  );
}
