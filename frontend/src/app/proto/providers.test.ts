import { describe, expect, it } from "vitest";
import { isDoctorSearch, specialtyFor } from "./prefill";
import { CONFIG, MockPaymentProvider, MockVideoProvider, selectProvider } from "./providers";

describe("provider adapters", () => {
  it("every provider defaults to the mock", () => {
    for (const k of ["payment", "video", "email", "messaging"] as const) {
      expect(CONFIG[k]).toBe("mock");
      expect(selectProvider(k).provider.name).toBe("mock");
    }
  });
  it("an unregistered provider name falls back to the mock (nothing real can be called by accident)", () => {
    const s = selectProvider("payment", "razorpay");
    expect(s.fellBack).toBe(true);
    expect(s.provider.name).toBe("mock");
  });
  it("mock payments are test mode and can succeed or fail", async () => {
    const p = new MockPaymentProvider();
    expect(p.testMode).toBe(true);
    const o = await p.createOrder(500, "x");
    expect(o.orderId).toMatch(/^order_test_/);
    const ok = await p.capture(o, "UPI", "success");
    expect(ok.ok && ok.paymentId.startsWith("pay_test_")).toBe(true);
    expect((await p.capture(o, "UPI", "failure")).ok).toBe(false);
  });
  it("mock video returns a placeholder link only", async () => {
    const r = await new MockVideoProvider().createRoom();
    expect(r.placeholder).toBe(true);
    expect(r.url).toMatch(/^meet\.google\.com\/[a-z]{3}-[a-z]{4}-[a-z]{3}$/);
  });
});

describe("home search routing", () => {
  it("doctor searches go to Consult, questions go to Ask", () => {
    expect(isDoctorSearch("heart doctor")).toBe(true);
    expect(isDoctorSearch("dermatologist")).toBe(true);
    expect(isDoctorSearch("child fever")).toBe(true);
    // "diabetes" alone is a health question now: no listed doctor has that specialty
    expect(isDoctorSearch("diabetes")).toBe(false);
    expect(isDoctorSearch("What is HbA1c?")).toBe(false);
    expect(isDoctorSearch("is sugar 140 high")).toBe(false);
    // only the specialties the doctors have given
    expect(specialtyFor("baby fever")).toBe("Pediatrics");
    expect(specialtyFor("sugar doctor")).toBeNull();
    expect(specialtyFor("internal medicine")).toBe("Internal Medicine");
    expect(specialtyFor("general physician")).toBeNull();
    expect(specialtyFor("emergency doctor")).toBe("Emergency Medicine");
    expect(specialtyFor("brain surgeon")).toBe("Neurosurgery");
    expect(specialtyFor("knee pain")).toBe(null);
    expect(specialtyFor("heart doctor")).toBe(null);
  });
});
