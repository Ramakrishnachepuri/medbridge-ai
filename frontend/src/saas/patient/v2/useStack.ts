// M10 Phase 2b: the screens of one patient tab (list > detail > step), newest last.
import { useCallback, useLayoutEffect, useState } from "react";
import { revealPageTop } from "../../ui/reveal";

/** Going to a screen pushes it; Back pops it; every move opens the new screen at the top, focus on its title. */
export function useStack<S>(initial: S[]) {
  const [stack, setStack] = useState<S[]>(initial);
  const [moves, setMoves] = useState(0);
  const push = useCallback((s: S) => (setStack((x) => [...x, s]), setMoves((n) => n + 1)), []);
  const back = useCallback(() => (setStack((x) => (x.length > 1 ? x.slice(0, -1) : x)), setMoves((n) => n + 1)), []);
  /** Replace the whole stack (a finished flow goes back to its list). */
  const reset = useCallback((s: S[]) => (setStack(s), setMoves((n) => n + 1)), []);
  // every move opens the new screen at the top of the page with focus on its title
  useLayoutEffect(() => {
    if (moves) revealPageTop("ws-page-title");
  }, [moves]);
  return { top: stack[stack.length - 1], depth: stack.length, push, back, reset };
}

