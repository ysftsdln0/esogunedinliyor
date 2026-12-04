// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";

interface AltchaGlobal {
  i18n: { get: (language: string) => { label?: string } | undefined };
}

// `loadAltcha` iki paketi paralel ister; hangisi önce çalışırsa çalışsın kayıt tam olmalı.
describe("altcha module order", () => {
  it("registers the widget and both languages when the Turkish texts run first", async () => {
    await import("altcha/i18n/tr");
    await import("altcha");
    const altcha = (globalThis as unknown as { $altcha: AltchaGlobal }).$altcha;
    expect(altcha.i18n.get("tr")?.label).toBe("Ben robot değilim");
    expect(altcha.i18n.get("en")?.label).toBeTruthy();
    expect(customElements.get("altcha-widget")).toBeDefined();
  });
});
