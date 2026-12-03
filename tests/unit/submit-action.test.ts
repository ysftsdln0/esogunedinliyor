import { beforeEach, describe, expect, it, vi } from "vitest";
import { getCatalogLookupCache } from "../../src/server/catalog-cache";
import type { MusicCatalog } from "../../src/server/spotify";
import type { submitWrappedCore } from "../../src/server/upload";

const catalog: MusicCatalog = {
  async searchArtist() { return { status: "unavailable" }; },
  async searchTracks() { return { status: "unavailable" }; },
  blockedUntil: () => null,
};

const mocks = vi.hoisted(() => ({
  guardRequest: vi.fn(),
  submitWrappedCore: vi.fn<typeof submitWrappedCore>(),
  cookieSet: vi.fn(),
}));

vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: () => undefined, set: mocks.cookieSet }),
}));
vi.mock("next/server", () => ({ after: vi.fn() }));
vi.mock("../../src/server/request-guard", () => ({ guardRequest: mocks.guardRequest }));
vi.mock("../../src/server/upload", () => ({ submitWrappedCore: mocks.submitWrappedCore }));
vi.mock("../../src/server/db", () => ({ getDb: () => ({}) }));
vi.mock("../../src/server/bot-check", () => ({ getBotCheckVerifier: () => ({}) }));
vi.mock("../../src/server/covers", () => ({ getCoverFetcher: () => ({}) }));
vi.mock("../../src/server/spotify", () => ({ getMusicCatalog: () => catalog }));

const { submitWrapped } = await import("../../src/server/actions/upload");

beforeEach(() => {
  vi.clearAllMocks();
  mocks.guardRequest.mockResolvedValue({ ok: true, ip: "198.51.100.7" });
  // Çekirdek bu testin konusu değil; hata yolu yalnızca bağlamı yakalamak için.
  mocks.submitWrappedCore.mockRejectedValue(new Error("not under test"));
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("submitWrapped server action", () => {
  it("submits through the process-wide Spotify lookup cache shared with the cover preview", async () => {
    await submitWrapped({});
    expect(mocks.submitWrappedCore).toHaveBeenCalledTimes(1);
    const [context] = mocks.submitWrappedCore.mock.calls[0];
    expect(context.catalog).toBe(catalog);
    expect(context.lookupCache).toBe(getCatalogLookupCache());
  });
});
