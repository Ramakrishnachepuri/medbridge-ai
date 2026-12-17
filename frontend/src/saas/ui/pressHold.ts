// M10 Phase 4 (CI #186, Firefox, booking.spec.ts:305): a press is never lost to a list that loads in.
// A press is pointerdown, then pointerup, then click. The browser sends the click to the element the
// pointer went down AND up on (their common ancestor when they differ). When data arrives between the
// two (the Visits list replaced its Loading line and grew by a row), everything below it moves: the
// pointer went down on "See all doctors" and came up on the visit row that slid under it, so no button
// got the click and the press did nothing. The fix: while a pointer is down, newly loaded data waits;
// it is drawn right after the press ends (after the click, or a moment after the pointer came up when no
// click follows), so the page never moves under a press.
// Keyboard presses (Enter, Space) are one event and need no hold.

let down = false; // a pointer is down (a press is in progress)
let after: ReturnType<typeof setTimeout> | null = null;
const waiting: (() => void)[] = [];
let installed = false;
// How long the data may wait for the click after the pointer came up (a press on no button gives none).
const CLICK_WAIT_MS = 400;

function flush() {
  if (down) return;
  const run = waiting.splice(0, waiting.length);
  for (const f of run) f();
}

function start() {
  down = true;
  if (after) clearTimeout(after);
  after = null;
}

/** The press is over: draw on the next turn (after the click, which runs in this same task). */
function end() {
  if (!down) return;
  down = false;
  if (after) clearTimeout(after);
  after = null;
  setTimeout(flush, 0);
}

/** The pointer came up: the click follows (on a phone, a moment later); wait for it, but not for long. */
function up() {
  if (!down) return;
  if (after) clearTimeout(after);
  after = setTimeout(end, CLICK_WAIT_MS);
}

/** Installs the window listeners once (capture, so no handler can stop them). A blur counts only for the
 * window itself (the app lost focus): the blur of the element that had focus, which every press causes
 * when focus moves to the button, must not end the press (that was the first version's mistake). */
export function installPressHold(target: Pick<Window, "addEventListener"> | undefined = typeof window === "undefined" ? undefined : window) {
  if (installed || !target) return;
  installed = true;
  for (const ev of ["pointerdown", "mousedown", "touchstart"]) target.addEventListener(ev, start, true);
  for (const ev of ["pointerup", "mouseup", "touchend"]) target.addEventListener(ev, up, true);
  target.addEventListener("click", end, true);
  for (const ev of ["pointercancel", "touchcancel", "dragstart"]) target.addEventListener(ev, end, true);
  target.addEventListener("blur", (e) => void ((e.target as { nodeType?: number } | null)?.nodeType === undefined && end()), true); // the window, not a node
}

installPressHold(); // as soon as the app loads, before the first press

/** True while a press is in progress (a pointer is down). */
export function pressing(): boolean {
  return down;
}

/** Runs `apply` now, or right after the press in progress ends. */
export function whenNotPressing(apply: () => void) {
  installPressHold();
  if (down) waiting.push(apply);
  else apply();
}

/** Tests only: forget every pointer and drop what waits. */
export function resetPressHoldForTests() {
  down = false;
  if (after) clearTimeout(after);
  after = null;
  waiting.length = 0;
  installed = false;
}
