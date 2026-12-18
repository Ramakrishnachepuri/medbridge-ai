// M10 docfix: one list row that cannot be drawn (a row shaped by an older build) shows a short line in its
// place, and the rest of the list stays on screen. React keeps a render error inside the nearest boundary.
import { Component, type ReactNode } from "react";
import type { Lang } from "../shell/i18n";
import { dx } from "./drText";

/** The row's content, drawn as its own component so an error while drawing it stays inside the guard. */
function Drawn({ draw }: { draw: () => ReactNode }) {
  return <>{draw()}</>;
}

export class RowGuard extends Component<{ lang: Lang; testId?: string; children: () => ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(e: unknown) {
    // no record values in the console: only that a row could not be drawn
    console.warn("MedBridge: a list row could not be drawn", e instanceof Error ? e.name : typeof e);
  }
  render() {
    if (this.state.failed)
      return (
        <li className="rounded-[10px] border border-[#e4dfe1] bg-white p-2 text-[15px] text-muted" data-testid={this.props.testId ?? "row-unshown"}>
          {dx(this.props.lang, "This entry could not be shown. The rest of the list is below.")}
        </li>
      );
    return <Drawn draw={this.props.children} />;
  }
}
