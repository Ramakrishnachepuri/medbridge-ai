// UAT QA D3: the review banner and the offline banner used to be two separate sticky bars at top 0, so the
// review line covered the offline title, and the sticky desktop menu slid under both when the page scrolled
// (its first items hidden and not pressable while offline). They now stick together as one stack, and the
// stack's height is published as --mb-top so the sticky menu starts below it.
import { type ReactNode, useLayoutEffect, useRef } from "react";

export const TOP_VAR = "--mb-top";

export function publishTop(h: number) {
  document.documentElement.style.setProperty(TOP_VAR, `${Math.max(0, Math.round(h))}px`);
}

export function TopStack({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const set = () => publishTop(el.getBoundingClientRect().height);
    set();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={ref} className="sticky top-0 z-50" data-testid="top-stack">
      {children}
    </div>
  );
}
