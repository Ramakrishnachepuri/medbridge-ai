import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RichText } from "../ui/RichText";
import { toBlocks, toSpeech } from "./richtext";

describe("answer formatting (fix-latency-style)", () => {
  it("splits paragraphs, bullets and headings", () => {
    const text = "HbA1c — a blood test that shows your average sugar. [1]\n\n### Why it is done\n- To check for diabetes. [1]\n- To see how well it is controlled. [2]\n\nAsk your doctor what your number means.";
    expect(toBlocks(text)).toEqual([
      { kind: "p", lines: ["HbA1c — a blood test that shows your average sugar. [1]"] },
      { kind: "h", text: "Why it is done" },
      { kind: "ul", items: ["To check for diabetes. [1]", "To see how well it is controlled. [2]"] },
      { kind: "p", lines: ["Ask your doctor what your number means."] },
    ]);
  });
  it("keeps a plain one-paragraph answer as it was, and line breaks inside a paragraph", () => {
    expect(toBlocks("One. [1] Two. [2]")).toEqual([{ kind: "p", lines: ["One. [1] Two. [2]"] }]);
    expect(toBlocks("General part.\n\nYour report shows 6.4 %.")).toHaveLength(2);
    expect(toBlocks("6.4 is the value")).toEqual([{ kind: "p", lines: ["6.4 is the value"] }]);
    expect(toBlocks("")).toEqual([]);
  });
  it("renders headings and lists as elements and never injects HTML", () => {
    const html = renderToStaticMarkup(createElement(RichText, { text: "### Title\n- <img src=x onerror=alert(1)> [1]\n- **two** [2]\n\n<script>alert(1)</script>", testId: "answer-general" }));
    expect(html).toContain("<h4");
    expect(html).toContain("<ul");
    expect(html.match(/<li>/g)).toHaveLength(2);
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("**");
  });
  it("speech text has no formatting marks or source numbers", () => {
    expect(toSpeech("### Why\n- One. [1]\n- Two. [1, 2]")).toBe("Why. One. Two.");
  });
});
