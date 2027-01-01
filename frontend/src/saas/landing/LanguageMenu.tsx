// WS2 (owner 2026-12-31 17:33 CST): the home page language selector. Each language is named in its own script
// (English, తెలుగు, हिन्दी) so a reader finds theirs without knowing the current one. It is the ARIA listbox pattern:
// a button (aria-haspopup="listbox", aria-expanded) opens a list (role="listbox", aria-activedescendant) of options
// (role="option", aria-selected). Keyboard: Enter, Space, ArrowDown or ArrowUp open it on the current language;
// ArrowUp/ArrowDown move, Home/End jump, Enter or Space choose, Escape closes and returns to the button, Tab closes.
// A click outside closes it. The choice is remembered on this device by the caller (shell/prefs.ts, "mb.lang").
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { type Lang } from "../shell/i18n";
import { HomeIcon } from "./HomeArt";

export const LANGUAGE_NAMES: Readonly<Record<Lang, string>> = Object.freeze({ en: "English", te: "తెలుగు", hi: "हिन्दी" });
const ORDER: readonly Lang[] = ["en", "te", "hi"];
const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-[#800020] focus-visible:ring-offset-2";

export function LanguageMenu({ lang, onChange, label, testId = "landing-lang" }: { lang: Lang; onChange: (l: Lang) => void; label: string; testId?: string }) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState<Lang>(lang);
  const id = useId();
  const btn = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const wrap = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    list.current?.focus();
    const away = (e: MouseEvent | TouchEvent) => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", away);
    document.addEventListener("touchstart", away);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("touchstart", away);
    };
  }, [open]);

  const show = () => (setActive(lang), setOpen(true));
  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) btn.current?.focus();
  };
  const choose = (l: Lang) => {
    close(true);
    if (l !== lang) onChange(l);
  };
  const onButtonKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      show();
    }
  };
  const onListKey = (e: KeyboardEvent<HTMLUListElement>) => {
    const i = ORDER.indexOf(active);
    const move = (n: number) => (e.preventDefault(), setActive(ORDER[(n + ORDER.length) % ORDER.length]));
    if (e.key === "ArrowDown") move(i + 1);
    else if (e.key === "ArrowUp") move(i - 1);
    else if (e.key === "Home") move(0);
    else if (e.key === "End") move(ORDER.length - 1);
    else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      choose(active);
    } else if (e.key === "Escape") {
      e.preventDefault();
      close(true);
    } else if (e.key === "Tab") close(false);
  };

  return (
    <div ref={wrap} className="relative" data-testid={`${testId}-menu`}>
      <button
        ref={btn}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? `${id}-list` : undefined}
        aria-label={`${label}: ${LANGUAGE_NAMES[lang]}`}
        onClick={() => (open ? close(false) : show())}
        onKeyDown={onButtonKey}
        className={`inline-flex min-h-11 items-center gap-2 rounded-[12px] border border-[#d9d2d5] bg-white pl-3 pr-2 text-[16px] font-semibold text-[#1f1f22] hover:border-[#800020] max-sm:gap-1 max-sm:pl-3 max-[359px]:gap-1 max-[359px]:pl-2 max-[359px]:pr-1 ${FOCUS}`}
        data-testid={testId}
        data-value={lang}
      >
        <span className="text-[#4a4c51] max-sm:hidden"><HomeIcon name="globe" size={20} /></span>
        <span lang={lang} className="max-[359px]:max-w-[64px] max-[359px]:truncate">{LANGUAGE_NAMES[lang]}</span>
        <span className={`text-[#4a4c51] transition-transform duration-200 motion-reduce:transition-none ${open ? "rotate-180" : ""}`}><HomeIcon name="chevron" size={16} /></span>
      </button>
      {open ? (
        <ul
          ref={list}
          id={`${id}-list`}
          role="listbox"
          tabIndex={-1}
          aria-label={label}
          aria-activedescendant={`${id}-${active}`}
          onKeyDown={onListKey}
          className="absolute right-0 top-[calc(100%+8px)] z-40 m-0 grid min-w-[176px] list-none gap-1 rounded-[12px] border border-[#e2dcdf] bg-white p-2 shadow-[0_16px_32px_-16px_rgba(31,31,34,0.35)] outline-none"
          data-testid={`${testId}-list`}
        >
          {ORDER.map((l) => (
            <li
              key={l}
              id={`${id}-${l}`}
              role="option"
              aria-selected={l === lang}
              lang={l}
              onMouseEnter={() => setActive(l)}
              onClick={() => choose(l)}
              className={`flex min-h-11 cursor-pointer items-center justify-between gap-4 rounded-[8px] px-3 text-[16px] font-medium text-[#1f1f22] ${l === active ? "bg-[#f8eef1]" : ""}`}
              data-testid={`${testId}-option-${l}`}
            >
              {LANGUAGE_NAMES[l]}
              {l === lang ? <span className="text-[#800020]"><HomeIcon name="check" size={16} /></span> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
