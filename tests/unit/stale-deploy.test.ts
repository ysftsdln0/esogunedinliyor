import { UnrecognizedActionError } from "next/dist/client/components/unrecognized-action-error";
import { describe, expect, it, vi } from "vitest";
import { getStoryData } from "@/app/hikaye/actions";
import { STALE_DEPLOY_MESSAGE, isStaleDeployError } from "@/lib/stale-deploy";
import { loadStoryData } from "@/lib/story-data";

vi.mock("@/app/hikaye/actions", () => ({ getStoryData: vi.fn() }));

/** Next istemcisinin, sunucu `x-nextjs-action-not-found: 1` döndürünce fırlattığı hata. */
const unrecognized = () =>
  new UnrecognizedActionError('Server Action "abc" was not found on the server.');

describe("isStaleDeployError", () => {
  it("matches the error Next throws for an action the server does not recognise", () => {
    expect(isStaleDeployError(unrecognized())).toBe(true);
  });

  it("does not match other failures", () => {
    expect(isStaleDeployError(new Error("Server Action unavailable."))).toBe(false);
    expect(isStaleDeployError(new TypeError("Failed to fetch"))).toBe(false);
    expect(isStaleDeployError(null)).toBe(false);
    expect(isStaleDeployError("UnrecognizedActionError")).toBe(false);
    expect(isStaleDeployError({ name: "UnrecognizedActionError" })).toBe(false);
  });

  it("uses one Turkish reload message", () => {
    expect(STALE_DEPLOY_MESSAGE).toBe("Site güncellendi. Devam etmek için sayfayı yenile.");
  });
});

describe("story data on a stale tab", () => {
  it("passes the unrecognised-action error through instead of a connection message", async () => {
    const error = unrecognized();
    vi.mocked(getStoryData).mockRejectedValueOnce(error);
    const result = loadStoryData().catch((cause: unknown) => cause);
    await expect(result).resolves.toBe(error);
    await expect(result.then(isStaleDeployError)).resolves.toBe(true);
  });

  it("still maps other failures to the connection message", async () => {
    vi.mocked(getStoryData).mockRejectedValueOnce(new Error("Database unavailable"));
    await expect(loadStoryData()).rejects.toThrow("Kampüs verisine şu an ulaşılamıyor.");
  });
});
