// WS3 (N5.1, N5.2; owner decision D7, 2026-12-31): the text size control, three steps A-, A, A+ (Small, Default,
// Large), in every workspace. It replaces the P5.3 on/off "Larger text" switch. The choice is kept on this device
// only (shell/prefs.ts, key mb.textsize, value "small" or "large"; Default removes the key). There is no server
// store for screen preferences today, so nothing is sent anywhere. While a workspace is open (WorkspaceShell) the
// page root carries data-text-size, and index.css scales every size from it. Removed when the workspace closes,
// so the sign-in and landing pages are never changed by it. Telugu and Hindi are drafts a native reviewer checks.
// No em or en dashes.
import { useEffect } from "react";
import { type Lang, pick, type T3 } from "./i18n";
import { rememberTextSize, type TextSize, TEXT_SIZES, useTextSize } from "./prefs";

export const TEXT_SIZE = Object.freeze({
  title: ["Text size", "అక్షరాల పరిమాణం", "अक्षरों का आकार"],
  hint: ["Changes the size of words and buttons on this device. Your choice is remembered here.", "ఈ పరికరంలో అక్షరాలు, బటన్ల పరిమాణాన్ని మారుస్తుంది. మీ ఎంపిక ఇక్కడ గుర్తుంటుంది.", "इस डिवाइस पर शब्दों और बटनों का आकार बदलता है। आपकी पसंद यहाँ याद रहती है।"],
  small: ["Small text", "చిన్న అక్షరాలు", "छोटे अक्षर"],
  default: ["Default text", "సాధారణ అక్షరాలు", "सामान्य अक्षर"],
  large: ["Large text", "పెద్ద అక్షరాలు", "बड़े अक्षर"],
} satisfies Record<string, T3>);

/** The visible mark of each step (the same in every language). */
export const TEXT_SIZE_MARK: Readonly<Record<TextSize, string>> = Object.freeze({ small: "A-", default: "A", large: "A+" });

/** Keeps the device's text size on the page root while mounted (every workspace, from WorkspaceShell). */
export function useTextSizeRoot(): TextSize {
  const size = useTextSize();
  useEffect(() => {
    const root = document.documentElement;
    if (size === "default") delete root.dataset.textSize;
    else root.dataset.textSize = size;
    return () => {
      delete root.dataset.textSize;
    };
  }, [size]);
  return size;
}

/** Renders nothing; keeps the text size on the page root while it is mounted. */
export function TextSizeRoot() {
  useTextSizeRoot();
  return null;
}

/** A-, A, A+: one radio group, each step a 44 px button with its full name for screen readers. */
/** compactShort (patient Home, rc2 iPhone 13 390x664): on a screen shorter than 700 px (and at least 360 px wide) the title and the three steps share
 * one row and the hint is read by screen readers only (still the group's description), so Home's modules fit the first screen. */
export function TextSizeControl({ lang, testId, showTitle = true, compactShort = false }: { lang: Lang; testId: string; showTitle?: boolean; compactShort?: boolean }) {
  const size = useTextSize();
  const titleId = `${testId}-title`;
  const move = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const i = TEXT_SIZES.indexOf(size);
    const next = e.key === "ArrowRight" || e.key === "ArrowDown" ? Math.min(i + 1, 2) : e.key === "ArrowLeft" || e.key === "ArrowUp" ? Math.max(i - 1, 0) : -1;
    if (next < 0) return;
    e.preventDefault();
    rememberTextSize(TEXT_SIZES[next]);
    (e.currentTarget.querySelector(`[data-size="${TEXT_SIZES[next]}"]`) as HTMLElement | null)?.focus();
  };
  return (
    <div className={`grid gap-1.5 ${compactShort ? "[@media(max-height:699px)_and_(min-width:360px)]:flex [@media(max-height:699px)_and_(min-width:360px)]:flex-wrap [@media(max-height:699px)_and_(min-width:360px)]:items-center [@media(max-height:699px)_and_(min-width:360px)]:gap-x-3" : ""}`} data-testid={testId} data-size={size}>
      <span id={titleId} className={showTitle ? "text-[15px] font-semibold text-[#1f1f22]" : "sr-only"}>{pick(TEXT_SIZE.title, lang)}</span>
      <div role="radiogroup" aria-labelledby={titleId} aria-describedby={`${testId}-hint`} className="inline-flex w-max max-w-full flex-wrap gap-1.5" onKeyDown={move}>
        {TEXT_SIZES.map((s) => {
          const on = s === size;
          return (
            <button
              key={s}
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={pick(TEXT_SIZE[s], lang)}
              title={pick(TEXT_SIZE[s], lang)}
              tabIndex={on ? 0 : -1}
              onClick={() => rememberTextSize(s)}
              className={`inline-flex min-h-11 min-w-11 items-center justify-center rounded-[12px] border-[1.5px] px-3 font-bold leading-none outline-none focus-visible:ring-2 focus-visible:ring-[#800020] focus-visible:ring-offset-2 ${s === "small" ? "text-[15px]" : s === "large" ? "text-[21px]" : "text-[18px]"} ${on ? "border-[#800020] bg-[#800020] text-white" : "border-[#8a8287] bg-white text-[#1f1f22] hover:border-[#800020]"}`}
              data-testid={`${testId}-${s}`}
              data-size={s}
            >
              <span aria-hidden="true">{TEXT_SIZE_MARK[s]}</span>
            </button>
          );
        })}
      </div>
      <span id={`${testId}-hint`} className={showTitle ? `text-[14px] text-[#5f6166] ${compactShort ? "[@media(max-height:699px)_and_(min-width:360px)]:sr-only" : ""}` : "sr-only"}>{pick(TEXT_SIZE.hint, lang)}</span>
    </div>
  );
}
