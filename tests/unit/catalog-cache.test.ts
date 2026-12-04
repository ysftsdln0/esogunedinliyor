import { describe, expect, it, vi } from "vitest";
import {
  CATALOG_LOOKUP_TTL_MS, CatalogLookupCache, cachedCatalog, getCatalogLookupCache,
} from "../../src/server/catalog-cache";
import { mockCatalog, type CatalogLookup, type CatalogTrack, type MusicCatalog } from "../../src/server/spotify";

const DAY_MS = 24 * 60 * 60_000;
const TRACK = { kind: "fielded", title: "Kuzu Kuzu", artist: "Tarkan" } as const;

function spyCatalog(overrides: Partial<MusicCatalog> = {}) {
  return {
    searchArtist: vi.fn<MusicCatalog["searchArtist"]>(overrides.searchArtist ?? mockCatalog.searchArtist),
    searchTracks: vi.fn<MusicCatalog["searchTracks"]>(overrides.searchTracks ?? mockCatalog.searchTracks),
    blockedUntil: vi.fn<MusicCatalog["blockedUntil"]>(overrides.blockedUntil ?? (() => null)),
  } satisfies MusicCatalog;
}

describe("catalog lookup cache", () => {
  it("keeps found and not-found results for 24 hours", async () => {
    expect(CATALOG_LOOKUP_TTL_MS).toBe(DAY_MS);
    let clock = 0;
    const base = spyCatalog({ async searchTracks() { return { status: "not_found" }; } });
    const catalog = cachedCatalog(base, new CatalogLookupCache({ now: () => clock }));

    await catalog.searchArtist("Tarkan");
    await catalog.searchTracks(TRACK);
    clock = DAY_MS - 1;
    expect(await catalog.searchArtist("Tarkan")).toMatchObject({ status: "found" });
    expect(await catalog.searchTracks(TRACK)).toEqual({ status: "not_found" });
    expect(base.searchArtist).toHaveBeenCalledTimes(1);
    expect(base.searchTracks).toHaveBeenCalledTimes(1);

    clock = DAY_MS;
    await catalog.searchArtist("Tarkan");
    await catalog.searchTracks(TRACK);
    expect(base.searchArtist).toHaveBeenCalledTimes(2);
    expect(base.searchTracks).toHaveBeenCalledTimes(2);
  });

  it("does not cache unavailable results", async () => {
    const base = spyCatalog({ async searchArtist() { return { status: "unavailable" }; } });
    const catalog = cachedCatalog(base, new CatalogLookupCache());
    await catalog.searchArtist("Tarkan");
    await catalog.searchArtist("Tarkan");
    expect(base.searchArtist).toHaveBeenCalledTimes(2);
  });

  it("keys by the text sent, folding only case and whitespace, and shares in-flight searches", async () => {
    let finish = () => {};
    const gate = new Promise<void>((resolve) => { finish = resolve; });
    const base = spyCatalog({
      async searchTracks(search): Promise<CatalogLookup<CatalogTrack[]>> {
        await gate;
        return mockCatalog.searchTracks(search);
      },
    });
    const catalog = cachedCatalog(base, new CatalogLookupCache());
    const first = catalog.searchTracks(TRACK);
    const second = catalog.searchTracks({ ...TRACK, title: "  KUZU kuzu " });
    finish();
    expect(await second).toEqual(await first);
    await catalog.searchTracks({ ...TRACK, kind: "text" });
    await catalog.searchArtist("Tarkan");
    await catalog.searchArtist("TARKAN");
    expect(base.searchTracks.mock.calls.map(([search]) => search.kind)).toEqual(["fielded", "text"]);
    expect(base.searchArtist).toHaveBeenCalledTimes(1);
  });

  it("does not answer a plain title from a feat-suffixed miss", async () => {
    const base = spyCatalog({
      async searchTracks(search) {
        return search.title.includes("qqqzzz") ? { status: "not_found" } : mockCatalog.searchTracks(search);
      },
    });
    const catalog = cachedCatalog(base, new CatalogLookupCache());
    expect(await catalog.searchTracks({ ...TRACK, title: "Kuzu Kuzu (feat. qqqzzz)" })).toEqual({ status: "not_found" });
    expect(await catalog.searchTracks(TRACK)).toMatchObject({ status: "found" });
    expect(await catalog.searchTracks({ ...TRACK, title: "Kuzu Kuzu (feat. Qqqzzz) - Remix" }))
      .toMatchObject({ status: "found" });
    expect(base.searchTracks).toHaveBeenCalledTimes(3);
  });

  it("keeps diacritics apart: Sam and Şam are separate entries", async () => {
    const base = spyCatalog();
    const catalog = cachedCatalog(base, new CatalogLookupCache());
    const sam = await catalog.searchArtist("Sam");
    const sham = await catalog.searchArtist("Şam");
    await catalog.searchArtist("şam");
    await catalog.searchTracks({ ...TRACK, title: "Sam" });
    await catalog.searchTracks({ ...TRACK, title: "Şam" });
    expect(sam).not.toEqual(sham);
    expect(base.searchArtist.mock.calls.map(([name]) => name)).toEqual(["Sam", "Şam"]);
    expect(base.searchTracks).toHaveBeenCalledTimes(2);
  });

  it("serves cached results during a Spotify block and passes the block through", async () => {
    let blocked = false;
    const base = spyCatalog({
      async searchArtist(name) { return blocked ? { status: "unavailable" } : mockCatalog.searchArtist(name); },
      blockedUntil: () => (blocked ? 1_000 : null),
    });
    const catalog = cachedCatalog(base, new CatalogLookupCache());
    await catalog.searchArtist("Tarkan");
    blocked = true;
    expect(catalog.blockedUntil()).toBe(1_000);
    expect(await catalog.searchArtist("Tarkan")).toMatchObject({ status: "found" });
    expect(await catalog.searchArtist("Sezen Aksu")).toEqual({ status: "unavailable" });
  });

  it("returns one process-wide cache", () => {
    expect(getCatalogLookupCache()).toBe(getCatalogLookupCache());
  });
});
