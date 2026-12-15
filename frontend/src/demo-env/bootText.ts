// M9 final: the demo's "could not start" message (startup watchdog, bootWatchdog.ts). English is the
// source; Telugu and Hindi are AI-written and not yet reviewed by a translator (marked on screen by
// aiNote, as the rest of the workspace).
export type BootLang = "en" | "te" | "hi";
type T = Record<BootLang, string>;

export const BOOT_LANGS: { id: BootLang; label: string }[] = [
  { id: "en", label: "English" },
  { id: "te", label: "తెలుగు" },
  { id: "hi", label: "हिन्दी" },
];

export const BOOT_TEXT = {
  title: {
    en: "The demo is taking too long to start",
    te: "డెమో మొదలవడానికి చాలా సమయం పడుతోంది",
    hi: "डेमो शुरू होने में बहुत समय लग रहा है",
  },
  body: {
    en: "The demo database in this browser stopped responding while it was starting. Nothing saved on this device has changed, and your language and country choices stay as they are. Please press Start again to try once more.",
    te: "ఈ బ్రౌజర్‌లోని డెమో డేటాబేస్ మొదలవుతున్నప్పుడు స్పందించడం ఆగిపోయింది. ఈ పరికరంలో దాచినవి ఏవీ మారలేదు, మీ భాష, దేశం ఎంపికలు అలాగే ఉంటాయి. మళ్లీ ప్రయత్నించడానికి దయచేసి మళ్లీ మొదలుపెట్టు నొక్కండి.",
    hi: "इस ब्राउज़र में डेमो डेटाबेस शुरू होते समय जवाब देना बंद कर गया। इस डिवाइस पर सेव किया हुआ कुछ भी नहीं बदला है, और आपकी भाषा और देश की पसंद वैसी ही रहेगी। कृपया फिर से कोशिश करने के लिए फिर से शुरू करें दबाएँ।",
  },
  again: { en: "Start again", te: "మళ్లీ మొదలుపెట్టు", hi: "फिर से शुरू करें" },
  language: { en: "Language", te: "భాష", hi: "भाषा" },
  aiNote: {
    en: "",
    te: "తెలుగు పదాలు AI సహాయంతో రాశాము; ఇంకా సమీక్షించలేదు (AI-written, not reviewed).",
    hi: "हिंदी शब्द AI की मदद से लिखे गए हैं; अभी समीक्षा नहीं हुई है (AI-written, not reviewed).",
  },
} satisfies Record<string, T>;

export type BootKey = keyof typeof BOOT_TEXT;
export const bt = (lang: BootLang, k: BootKey): string => BOOT_TEXT[k][lang] || BOOT_TEXT[k].en;
