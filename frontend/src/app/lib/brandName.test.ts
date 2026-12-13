// Hardening item 6: the production build (__DEMO_ENV__ false, as in vitest) keeps the v1.1.0 brand.
import { describe, expect, it } from "vitest";
import { tr } from "../i18n/strings";
import { ASK_LABEL, PRODUCT_NAME, applySaasBrand } from "./brandName";

describe("brand name outside the SaaS demo build", () => {
  it("stays MedBridge AI with the Ask AI nav label", () => {
    expect(PRODUCT_NAME).toBe("MedBridge AI");
    expect(ASK_LABEL).toBe("Ask MedBridge AI");
    expect(tr("nav_ask", "en")).toBe("Ask AI");
    expect(tr("app_name", "te")).toBe("MedBridge AI");
    expect(tr("welcome_title", "en")).toBe("Welcome to MedBridge AI");
  });
  it("does not add the burgundy brand class", () => {
    const classes = new Set<string>();
    applySaasBrand({ classList: { add: (c: string) => classes.add(c) } } as unknown as HTMLElement);
    expect(classes.size).toBe(0);
  });
});
