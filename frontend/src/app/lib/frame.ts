// Links that open a new window (sources, GitHub). Inside a sandboxed review frame without
// allow-popups the browser blocks them; then the app shows the address instead of failing silently.
import { isFramed } from "./safeStorage";

type Blocked = (url: string) => void;

/** Opens a URL in a new tab. Returns false when the host blocked the popup. */
export function safeOpen(url: string): boolean {
  try {
    const w = window.open(url, "_blank");
    if (!w) return false;
    try {
      w.opener = null;
    } catch {
      /* ignore */
    }
    return true;
  } catch {
    return false;
  }
}

/** Only inside a frame: route target=_blank link clicks through safeOpen and report blocked ones. */
export function installLinkFallback(onBlocked: Blocked): () => void {
  if (typeof window === "undefined" || !isFramed()) return () => {};
  const on = (e: MouseEvent) => {
    if (e.defaultPrevented || e.button !== 0) return;
    const a = (e.target as Element | null)?.closest?.("a[target=_blank]") as HTMLAnchorElement | null;
    if (!a || !a.href) return;
    e.preventDefault();
    if (!safeOpen(a.href)) onBlocked(a.href);
  };
  document.addEventListener("click", on);
  return () => document.removeEventListener("click", on);
}

/** Inside a frame whose base address is not its own (about:srcdoc), a plain `#/page` link would load
 * the parent page. Route such in-app links through the router instead. */
export function installHashLinkFix(go: (path: string) => void): () => void {
  if (typeof document === "undefined") return () => {};
  const strip = (u: string) => u.replace(/#.*$/, "");
  if (strip(document.baseURI) === strip(location.href)) return () => {};
  const on = (e: MouseEvent) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
    const h = a?.getAttribute("href") ?? "";
    if (!a || !h.startsWith("#") || a.target || a.hasAttribute("download")) return;
    e.preventDefault();
    go(h.slice(1) || "/");
  };
  document.addEventListener("click", on);
  return () => document.removeEventListener("click", on);
}

/** Inside a frame sandboxed without allow-forms the browser drops form submission before the submit
 * event fires, so every form in the app would do nothing. Fire the submit event ourselves (after the
 * built-in validity check) and stop the blocked native submission. */
export function installFormFallback(): () => void {
  if (typeof window === "undefined" || !isFramed()) return () => {};
  const submit = (form: HTMLFormElement, submitter: HTMLElement | null) => {
    if (!form.noValidate && !form.reportValidity()) return;
    let ev: Event;
    try {
      ev = new SubmitEvent("submit", { bubbles: true, cancelable: true, submitter });
    } catch {
      ev = new Event("submit", { bubbles: true, cancelable: true });
    }
    form.dispatchEvent(ev);
  };
  const onClick = (e: MouseEvent) => {
    if (e.defaultPrevented) return;
    const b = (e.target as Element | null)?.closest?.("button, input[type=submit]") as HTMLButtonElement | HTMLInputElement | null;
    if (!b || b.type !== "submit" || b.disabled || !b.form) return;
    e.preventDefault();
    submit(b.form, b);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.key !== "Enter" || e.isComposing) return;
    const el = e.target as HTMLInputElement | null;
    if (!el || el.tagName !== "INPUT" || !el.form) return;
    if (["button", "checkbox", "radio", "file", "submit", "reset", "image"].includes(el.type)) return;
    // the browser turns Enter into a click on the form's first submit button (handled above);
    // a form without one would otherwise be submitted directly, which the sandbox blocks
    if (el.form.querySelector("button[type=submit], button:not([type]), input[type=submit]")) return;
    e.preventDefault();
    submit(el.form, null);
  };
  document.addEventListener("click", onClick);
  document.addEventListener("keydown", onKey);
  return () => {
    document.removeEventListener("click", onClick);
    document.removeEventListener("keydown", onKey);
  };
}
