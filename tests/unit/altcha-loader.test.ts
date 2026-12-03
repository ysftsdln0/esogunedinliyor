import { describe, expect, it, vi } from "vitest";

const gate = vi.hoisted(() => {
  const requested: string[] = [];
  let open: () => void = () => undefined;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { requested, opened, open: () => open() };
});

vi.mock("altcha", async () => {
  gate.requested.push("altcha");
  await gate.opened;
  return {};
});
vi.mock("altcha/i18n/tr", () => {
  gate.requested.push("altcha/i18n/tr");
  return {};
});

const { loadAltcha } = await import("@/components/upload/altcha-loader");

describe("loadAltcha", () => {
  it("requests the Turkish texts without waiting for the widget module", async () => {
    const loading = loadAltcha();
    await vi.waitFor(() => expect(gate.requested).toEqual(["altcha", "altcha/i18n/tr"]));
    gate.open();
    await loading;
  });
});
