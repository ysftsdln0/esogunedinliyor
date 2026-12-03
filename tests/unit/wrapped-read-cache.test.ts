import { describe, expect, it } from "vitest";
import { cacheReadPage, evictReadRun, isReadablePage, type ReadCache } from "@/lib/wrapped-read/read-cache";
import { EMPTY_READ_PAGE, type ReadPage } from "@/lib/wrapped-read/types";

function page(overrides: Partial<ReadPage>): ReadPage {
  return { ...EMPTY_READ_PAGE, isWrapped: true, cardKinds: ["summary"], ...overrides };
}

/** Kart tanındı ama hiçbir değer okunamadı (ör. bulanık ekran görüntüsü). */
const BLURRED = page({ cardKinds: ["summary"], year: 2026, topArtists: ["", ""], topTracks: [{ title: "", artist: null }] });
const ARTISTS = page({ cardKinds: ["top_artists"], topArtists: ["Kuzey Rüzgarı"] });

describe("read cache rules", () => {
  it("caches only Wrapped pages that carry a value", () => {
    expect(isReadablePage(ARTISTS)).toBe(true);
    expect(isReadablePage(BLURRED)).toBe(false);
    expect(isReadablePage({ ...ARTISTS, isWrapped: false })).toBe(false);

    const cache: ReadCache = new Map();
    cacheReadPage(cache, "img-1", ARTISTS);
    cacheReadPage(cache, "img-2", BLURRED);
    cacheReadPage(cache, "img-3", EMPTY_READ_PAGE);
    expect([...cache.keys()]).toEqual(["img-1"]);
    expect(cache.get("img-1")).toBe(ARTISTS);
  });

  it("drops a stale entry when the same image is re-read without a value", () => {
    const cache: ReadCache = new Map([["img-1", ARTISTS]]);
    cacheReadPage(cache, "img-1", BLURRED);
    expect(cache.has("img-1")).toBe(false);
  });

  it("evicts every image of a nothing_read run and keeps the others", () => {
    const cache: ReadCache = new Map([
      ["img-1", page({ minutes: 12_345 })],
      ["img-2", page({ minutes: 12_346 })],
      ["img-3", ARTISTS],
    ]);
    evictReadRun(cache, ["img-1", "img-2", "img-missing"]);
    expect([...cache.keys()]).toEqual(["img-3"]);
  });
});
