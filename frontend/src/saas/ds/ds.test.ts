// @vitest-environment jsdom
// M10 Phase 2a: the redesign's design system (ds/). Tokens match the approved mockups (burgundy #800020
// and white), every control is at least 44 px tall, initials avatars only (O6), the code field takes
// digits only, the password eye works, a level-2 switch marks the open page, summary rows and the states
// render, and every built-in string exists in English, Telugu and Hindi with the copy rules.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { copyProblems } from "../shell/copy";
import { BrandMark, Button, CodeField, EmptyState, ErrorState, GoogleButton, InitialsAvatar, LoadingState, PasswordField, Row, SafetyLine, Segmented, Sheet, StatusLine, SuccessState, SummaryRow, Tile, Tiles } from "./components";
import { DS_TEXT } from "./dsText";
import { DS_ICON_NAMES, DS_ICONS } from "./iconPaths";
import { initialsOf } from "./initials";
import { BOTTOM_BAR_MAX, BTN, COLOR, TOUCH } from "./tokens";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
let el: HTMLDivElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  el?.remove();
  root = el = null;
});
async function mount(node: React.ReactElement) {
  el = document.createElement("div");
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => root!.render(node));
}
const q = (id: string) => el!.querySelector(`[data-testid="${id}"]`) as HTMLElement;
async function type(id: string, value: string) {
  const input = q(id) as HTMLInputElement;
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    set.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const html = (n: React.ReactElement) => renderToStaticMarkup(n);

describe("tokens", () => {
  it("are the mockups' burgundy and white, with 44 px touch targets and five bottom bar items (O8)", () => {
    expect(COLOR.burgundy).toBe("#800020");
    expect(COLOR.tint).toBe("#f8edf0");
    expect(TOUCH).toBeGreaterThanOrEqual(44);
    expect(BOTTOM_BAR_MAX).toBe(5);
    for (const [k, cls] of Object.entries(BTN)) expect(cls, k).toMatch(/min-h-12/);
    expect(BTN.primary).toContain("bg-[#800020]");
    expect(BTN.secondary).toContain("text-[#800020]");
  });
  it("has the icons the screens use, drawn as SVG shapes (no HTML strings)", () => {
    for (const n of ["home", "calendar", "chat", "folder", "key", "mail", "shieldok", "logo", "eye", "chevr", "chevl"] as const) expect(DS_ICON_NAMES).toContain(n);
    for (const n of DS_ICON_NAMES) for (const [tag] of DS_ICONS[n]) expect(["path", "circle", "rect"]).toContain(tag);
  });
});

describe("components", () => {
  it("buttons carry their kind, a test id and turn busy without a second press", () => {
    const b = html(createElement(Button, { kind: "secondary", testId: "x", busy: true }, "Save"));
    expect(b).toContain('data-testid="x"');
    expect(b).toContain("disabled");
    expect(b).toContain('aria-busy="true"');
    expect(html(createElement(GoogleButton, { label: "Continue with Google", onClick: () => {} }))).toContain("Continue with Google");
  });
  it("M10 final UI: every button label wraps inside its button and is never cut (no truncate, no nowrap), still 44 px or taller", () => {
    for (const b of [
      html(createElement(Button, { testId: "b" }, "Add to care plan for Asha (synthetic)")),
      html(createElement(Button, { testId: "b" }, "Save")),
      html(createElement(Button, { testId: "b", small: true, kind: "secondary" }, "\u0c2e\u0c02\u0c26\u0c41\u0c32 \u0c38\u0c2e\u0c3e\u0c1a\u0c3e\u0c30\u0c02")),
    ]) {
      expect(b).toContain("whitespace-normal");
      expect(b).not.toContain("truncate");
      expect(b).not.toContain("whitespace-nowrap");
      expect(b).toMatch(/min-h-1[12]/);
    }
  });
  it("a row that opens something has a chevron and is a button; a plain row is not", () => {
    const open = html(createElement(Row, { title: "Blood test", sub: "22 Nov 2026", icon: "file", onClick: () => {}, testId: "r" }));
    expect(open).toMatch(/^<button/);
    expect(open).toContain("Blood test");
    expect(open).toContain('d="m9 6 6 6-6 6"'); // chevron
    expect(html(createElement(Row, { title: "Plain" }))).toMatch(/^<div/);
  });
  it("tiles are big buttons with an icon and a label (patient Home, O1)", () => {
    const t = html(createElement(Tiles, null, createElement(Tile, { icon: "steth", label: "Book a doctor", onClick: () => {}, testId: "t1" })));
    expect(t).toContain("grid-cols-3");
    expect(t).toContain("min-h-24");
    expect(t).toContain("Book a doctor");
  });
  it("a summary row shows its row, or the empty line when there is nothing yet", () => {
    expect(html(createElement(SummaryRow, { heading: "Upcoming appointment", title: "Dr Kiran", sub: "Thu 17 Dec, 10:30 AM", onClick: () => {}, testId: "s" }))).toContain('data-testid="s-row"');
    const empty = html(createElement(SummaryRow, { heading: "Recent reports", title: "", empty: "No reports yet.", testId: "s" }));
    expect(empty).toContain('data-testid="s-empty"');
    expect(empty).toContain("No reports yet.");
  });
  it("a summary row still loading is marked busy under <testId>-loading, never as the pressable <testId>-row", () => {
    const loading = html(createElement(SummaryRow, { heading: "Upcoming appointment", title: "Loading", loading: true, onClick: () => {}, testId: "s" }));
    expect(loading).toContain('data-testid="s-loading"');
    expect(loading).not.toContain('data-testid="s-row"');
    expect(loading).toContain('aria-busy="true"');
    expect(loading).not.toContain("<button");
    const ready = html(createElement(SummaryRow, { heading: "Upcoming appointment", title: "Dr Kiran", loading: false, onClick: () => {}, testId: "s" }));
    expect(ready).toContain('data-testid="s-row"');
    expect(ready).not.toContain("aria-busy");
  });
  it("initials only, never a photo (O6)", () => {
    expect(initialsOf("Asha")).toBe("A");
    expect(initialsOf("Dr Kiran Rao")).toBe("KR");
    expect(initialsOf("Meena (synthetic)")).toBe("M");
    expect(initialsOf("  ")).toBe("?");
    const a = html(createElement(InitialsAvatar, { name: "Asha Devi" }));
    expect(a).toContain(">AD<");
    expect(a).not.toContain("<img");
    expect(html(createElement(BrandMark, {}))).not.toContain("<img");
  });
  it("states: empty, loading (announced), error with Try again, success", () => {
    expect(html(createElement(EmptyState, { text: "Nothing yet." }))).toContain("Nothing yet.");
    expect(html(createElement(LoadingState, { lang: "te" }))).toContain(DS_TEXT.loading[1]);
    expect(html(createElement(LoadingState, {}))).toContain('role="status"');
    const err = html(createElement(ErrorState, { text: "Could not load.", onRetry: () => {}, lang: "hi" }));
    expect(err).toContain('role="alert"');
    expect(err).toContain(DS_TEXT.tryAgain[2]);
    expect(html(createElement(SuccessState, { title: "Done" }))).toContain('role="status"');
    expect(html(createElement(StatusLine, { ok: "Saved.", seq: 1, okId: "ok", errId: "err" }))).toContain('data-testid="ok"');
  });
  it("the safety line keeps the medical disclosure in every language", () => {
    // M10 UAT 2026-12-17: the numbers follow the confirmed country (data/emergency.json); unknown names none
    expect(html(createElement(SafetyLine, { lang: "en", country: "IN" }))).toContain("Not a diagnosis. In an emergency, call 112 or 108 straight away.");
    expect(html(createElement(SafetyLine, { lang: "te", country: "IN" }))).toContain("ఇది వ్యాధి నిర్ధారణ కాదు");
    expect(html(createElement(SafetyLine, { lang: "te", country: "IN" }))).toContain("112 లేదా 108");
    const unknown = html(createElement(SafetyLine, { lang: "en", country: null }));
    expect(unknown).toContain("Not a diagnosis. In an emergency, contact your local emergency services straight away.");
    expect(unknown).not.toMatch(/\b(112|108|911|999)\b/);
    expect(html(createElement(SafetyLine, { lang: "en", country: "US" }))).toContain("call 911");
  });
  it("the code field keeps six digits only and draws them in six boxes", async () => {
    const onChange = vi.fn();
    await mount(createElement(CodeField, { value: "12", onChange, testId: "code" }));
    await type("code", "4a8 2-19 77");
    expect(onChange).toHaveBeenLastCalledWith("482197");
    expect(el!.querySelectorAll("[aria-hidden=true] > span")).toHaveLength(6);
    expect(q("code").getAttribute("autocomplete")).toBe("one-time-code");
  });
  it("the password eye shows and hides the password, with its name for screen readers", async () => {
    await mount(createElement(PasswordField, { label: "Password", testId: "pw", value: "x", onChange: () => {} }));
    expect(q("pw").getAttribute("type")).toBe("password");
    expect(q("pw-eye").getAttribute("aria-label")).toBe("Show password");
    await act(async () => q("pw-eye").click());
    expect(q("pw").getAttribute("type")).toBe("text");
    expect(q("pw-eye").getAttribute("aria-label")).toBe("Hide password");
  });
  it("a level-2 switch marks the open page (nav) or the choice (pressed)", async () => {
    const onChange = vi.fn();
    await mount(createElement(Segmented, { nav: true, label: "Settings", value: "a", onChange, options: [{ id: "a", label: "A", testId: "o-a" }, { id: "b", label: "B", testId: "o-b" }] }));
    expect(q("o-a").getAttribute("aria-current")).toBe("page");
    expect(q("o-b").getAttribute("aria-current")).toBeNull();
    await act(async () => q("o-b").click());
    expect(onChange).toHaveBeenCalledWith("b");
  });
  it("a sheet is a labelled modal dialog that closes with Escape and its close button", async () => {
    const onClose = vi.fn();
    await mount(createElement(Sheet, { title: "Switch workspace", onClose, testId: "sh", children: createElement("button", null, "Row") }));
    const d = q("sh");
    expect(d.getAttribute("role")).toBe("dialog");
    expect(d.getAttribute("aria-modal")).toBe("true");
    expect(document.getElementById(d.getAttribute("aria-labelledby")!)!.textContent).toBe("Switch workspace");
    await act(async () => d.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    await act(async () => q("sh-close").click());
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});

describe("UAT N2: the sheet keeps focus inside", () => {
  it("Tab and Shift+Tab go round the sheet, focus outside comes back, Escape closes, focus returns to the opener", async () => {
    const opener = document.createElement("button");
    opener.textContent = "Stop helping";
    const outside = document.createElement("button");
    document.body.append(opener, outside);
    opener.focus();
    const onClose = vi.fn();
    const kids = [createElement("button", { key: "a", "data-testid": "sh-a" }, "Keep helping"), createElement("button", { key: "b", "data-testid": "sh-b" }, "Yes, stop")];
    await mount(createElement(Sheet, { title: "Stop helping Asha?", onClose, testId: "sh", children: kids }));
    const d = q("sh");
    const tab = (shift = false) => act(async () => void document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey: shift, bubbles: true, cancelable: true })));
    expect(document.activeElement).toBe(q("sh-a")); // the first action, not the close button
    q("sh-b").focus();
    await tab();
    expect(document.activeElement).toBe(q("sh-close")); // from the last control round to the first (the close button)
    await tab(true);
    expect(document.activeElement).toBe(q("sh-b")); // and back round from the first to the last
    await act(async () => outside.focus());
    expect(d.contains(document.activeElement)).toBe(true);
    await act(async () => void q("sh-b").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(onClose).toHaveBeenCalledTimes(1);
    act(() => root!.unmount());
    root = null;
    expect(document.activeElement).toBe(opener);
    opener.remove();
    outside.remove();
  });
});

describe("words", () => {
  it("every built-in string has English, Telugu and Hindi, different from English, with the copy rules", () => {
    for (const [k, t] of Object.entries(DS_TEXT)) {
      expect(t, k).toHaveLength(3);
      for (const s of t) {
        expect(s.trim().length, k).toBeGreaterThan(0);
        expect(copyProblems(s), `${k}: ${s}`).toEqual([]);
        expect(s).not.toMatch(/[\u2013\u2014]/);
      }
      expect(t[1], k).not.toBe(t[0]);
      expect(t[2], k).not.toBe(t[0]);
    }
  });
});
