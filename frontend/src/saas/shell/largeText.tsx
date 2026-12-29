// P5.3 (8.2): elderly-friendly large-text mode. The choice is kept on this device only (shell/prefs.ts, key
// mb.textsize, value "large"); while a patient or family workspace is open the page root carries
// data-text-size="large", and index.css makes the text and the buttons bigger under it. Removed on close, so the
// sign-in pages and the staff workspaces are never changed by it. Telugu and Hindi are drafts a human reviewer
// checks before real patient use. No em or en dashes.
import { useEffect } from "react";
import { type Lang, pick, type T3 } from "./i18n";
import { rememberLargeText, useLargeText } from "./prefs";

export const LARGE_TEXT = Object.freeze({
  on: ["Larger text", "పెద్ద అక్షరాలు", "बड़े अक्षर"],
  hint: ["Makes the words and buttons bigger on this device.", "ఈ పరికరంలో అక్షరాలు, బటన్లను పెద్దగా చూపిస్తుంది.", "इस डिवाइस पर शब्द और बटन बड़े दिखाता है।"],
} satisfies Record<string, T3>);

export function useLargeTextRoot(): boolean {
  const large = useLargeText();
  useEffect(() => {
    const root = document.documentElement;
    if (large) root.dataset.textSize = "large";
    else delete root.dataset.textSize;
    return () => {
      delete root.dataset.textSize;
    };
  }, [large]);
  return large;
}

/** Renders nothing; keeps the large-text choice on the page root while it is mounted (family workspace). */
export function LargeTextRoot() {
  useLargeTextRoot();
  return null;
}

/** The Larger text switch (Home of the patient workspace, Profile of the family workspace): 44 px, a real switch. */
export function LargeTextSwitch({ lang, testId }: { lang: Lang; testId: string }) {
  const large = useLargeText();
  return (
    <div className="flex items-center gap-3">
      <button
        type="button"
        role="switch"
        aria-checked={large}
        aria-describedby={`${testId}-hint`}
        onClick={() => rememberLargeText(!large)}
        className={`inline-flex min-h-[44px] min-w-[44px] items-center gap-2 rounded-full border px-4 text-[15px] font-semibold outline-none focus-visible:ring-2 focus-visible:ring-[#800020] focus-visible:ring-offset-2 ${large ? "border-[#800020] bg-[#800020] text-white" : "border-[#8a8287] bg-white text-[#1f1f22]"}`}
        data-testid={testId}
      >
        <span aria-hidden="true" className="text-[18px] leading-none">
          A
        </span>
        {pick(LARGE_TEXT.on, lang)}
      </button>
      <span id={`${testId}-hint`} className="sr-only">
        {pick(LARGE_TEXT.hint, lang)}
      </span>
    </div>
  );
}
