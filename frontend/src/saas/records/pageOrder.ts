// wire-ux (baseline row 1.5): the order of photographed pages before they are joined into one PDF. A page moves one
// place up or down with a button (keyboard and screen readers), or to any place by dragging on a pointer device. The
// list is copied, never changed in place, and a move outside the list returns it unchanged. No em or en dashes.

/** The list with the item at `from` moved to `to` (both clamped to the list); the same order when nothing moves. */
export function movePage<T>(list: readonly T[], from: number, to: number): T[] {
  const n = list.length;
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || from >= n) return [...list];
  const dest = Math.max(0, Math.min(n - 1, to));
  if (dest === from) return [...list];
  const out = [...list];
  const [it] = out.splice(from, 1);
  out.splice(dest, 0, it);
  return out;
}

/** Dragging is offered only where the main pointer is fine (a mouse or a trackpad); touch screens use the buttons. */
export function canDrag(win: Pick<Window, "matchMedia"> | undefined = typeof window === "undefined" ? undefined : window): boolean {
  try {
    return Boolean(win?.matchMedia?.("(pointer: fine)").matches);
  } catch {
    return false;
  }
}
