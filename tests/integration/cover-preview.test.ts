import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { COVER_PREVIEW_BUDGET_MS, previewCoversCore, type CoverPreviewContext } from "../../src/server/cover-preview";
import { coverResponse, createCoverQueue, mockCoverFetcher, pruneUnreferencedCovers } from "../../src/server/covers";
import { rateLimitKey } from "../../src/server/rate-limit";
import { artists, coverImages, rateLimits, submissions, tracks } from "../../src/server/schema";
import { mockCatalog, type MusicCatalog } from "../../src/server/spotify";
import { computeCampusStats } from "../../src/server/stats";
import { submitWrappedCore } from "../../src/server/upload";
import { connectTestDb } from "./database";
import {
  BASE_NOW, resetUploadTables, stubUploadEnv, submitContext, submitInput, unavailableCatalogStub,
} from "./upload-fixtures";

const { db, close } = connectTestDb();
afterAll(() => close());

beforeEach(async () => {
  stubUploadEnv();
  await resetUploadTables(db);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const IP = "198.51.100.21";
const COVER_PATH = /^\/kapak\/[0-9a-f-]{36}$/;

function previewContext(overrides: Partial<CoverPreviewContext> = {}): CoverPreviewContext {
  return {
    db, now: BASE_NOW, ip: IP, catalog: mockCatalog, covers: mockCoverFetcher,
    coverQueue: createCoverQueue(), ...overrides,
  };
}

const sampleInput = {
  artists: ["Sezen Aksu", "Tarkan"],
  tracks: [{ title: "Gülümse", artist: "Sezen Aksu" }],
};

function spyCatalog(base: MusicCatalog = mockCatalog) {
  return {
    searchArtist: vi.fn(base.searchArtist),
    searchTrack: vi.fn(base.searchTrack),
  } satisfies MusicCatalog;
}

async function previewCount(): Promise<number> {
  const [row] = await db.select({ count: rateLimits.count }).from(rateLimits)
    .where(eq(rateLimits.key, rateLimitKey("cover_preview", IP)));
  return row?.count ?? 0;
}

describe("cover preview (mock catalog)", () => {
  it("returns same-origin /kapak paths in input order and never a Spotify URL", async () => {
    const result = await previewCoversCore(previewContext(), sampleInput);
    expect(result.artists).toHaveLength(2);
    expect(result.tracks).toHaveLength(1);
    for (const path of [...result.artists, ...result.tracks]) expect(path).toMatch(COVER_PATH);
    expect(new Set([...result.artists, ...result.tracks]).size).toBe(3);
    expect(JSON.stringify(result)).not.toMatch(/scdn|https?:/);

    const cover = await coverResponse(() => db, result.artists[0]!.split("/").pop()!, null);
    expect(cover.status).toBe(200);
    expect(cover.headers.get("content-type")).toBe("image/png");
  });

  it("serves the same cover the submission later uses, without a second Spotify lookup or download", async () => {
    const preview = await previewCoversCore(previewContext(), {
      artists: ["Sezen Aksu", "Tarkan", "Duman", "Manga", "Mor ve Ötesi"],
      tracks: [{ title: "Gülümse", artist: "Sezen Aksu" }, { title: "Kuzu Kuzu", artist: "Tarkan" }],
    });
    const catalog = spyCatalog();
    const fetcher = { fetch: vi.fn(mockCoverFetcher.fetch) };
    const outcome = await submitWrappedCore(submitContext(db, { catalog, covers: fetcher }), submitInput());
    if (!outcome.result.ok) throw new Error(JSON.stringify(outcome.result));

    expect(catalog.searchArtist).not.toHaveBeenCalled();
    expect(catalog.searchTrack).not.toHaveBeenCalled();
    expect(fetcher.fetch).not.toHaveBeenCalled();
    expect(outcome.result.data.personal?.topArtists.map(({ imageUrl }) => imageUrl)).toEqual(preview.artists);
    expect(outcome.result.data.personal?.topTracks.map(({ imageUrl }) => imageUrl)).toEqual(preview.tracks);
  });

  it("reuses local catalog rows and stored covers on repeat previews", async () => {
    const first = await previewCoversCore(previewContext(), sampleInput);
    const catalog = spyCatalog();
    const fetcher = { fetch: vi.fn(mockCoverFetcher.fetch) };
    const second = await previewCoversCore(previewContext({ catalog, covers: fetcher }), {
      artists: ["SEZEN AKSU", "tarkan"],
      tracks: [{ title: "gülümse", artist: "sezen aksu" }],
    });
    expect(second).toEqual(first);
    expect(catalog.searchArtist).not.toHaveBeenCalled();
    expect(catalog.searchTrack).not.toHaveBeenCalled();
    expect(fetcher.fetch).not.toHaveBeenCalled();
    expect(await db.select().from(artists)).toHaveLength(2);
  });

  it("does not change campus statistics or create submissions", async () => {
    await submitWrappedCore(submitContext(db), submitInput());
    const before = await computeCampusStats(db, BASE_NOW);
    await previewCoversCore(previewContext(), {
      artists: ["Teoman", "Athena", "Barış Manço"],
      tracks: [{ title: "Paramparça", artist: "Teoman" }],
    });
    expect(await db.select({ id: artists.id }).from(artists)).toHaveLength(8);
    expect(await db.select({ id: submissions.id }).from(submissions)).toHaveLength(1);
    expect(await computeCampusStats(db, BASE_NOW)).toEqual(before);
  });

  it("lets retention prune unsubmitted preview covers; a later submit downloads them again", async () => {
    const preview = await previewCoversCore(previewContext(), sampleInput);
    expect(await pruneUnreferencedCovers(db)).toBe(3);
    expect((await coverResponse(() => db, preview.artists[0]!.split("/").pop()!, null)).status).toBe(404);

    const outcome = await submitWrappedCore(submitContext(db), submitInput({
      topArtists: ["Sezen Aksu", "Tarkan"], topTracks: [{ title: "Gülümse", artist: "Sezen Aksu" }],
    }));
    if (!outcome.result.ok) throw new Error(JSON.stringify(outcome.result));
    const personal = outcome.result.data.personal;
    for (const { imageUrl } of [...(personal?.topArtists ?? []), ...(personal?.topTracks ?? [])]) {
      expect(imageUrl).toMatch(COVER_PATH);
    }
    expect(await db.select().from(coverImages)).toHaveLength(3);
  });
});

describe("cover preview fallbacks", () => {
  it("returns nulls and writes no catalog rows when Spotify is unavailable", async () => {
    const result = await previewCoversCore(previewContext({ catalog: unavailableCatalogStub }), sampleInput);
    expect(result).toEqual({ artists: [null, null], tracks: [null] });
    expect(await db.select().from(artists)).toEqual([]);
    expect(await db.select().from(tracks)).toEqual([]);
    expect(await db.select().from(coverImages)).toEqual([]);
  });

  it("never stores raw user text: not-found and mismatched names stay null", async () => {
    const catalog: MusicCatalog = {
      async searchArtist(name) {
        if (name === "Tarkan") return mockCatalog.searchArtist(name);
        if (name === "Yanlış Eşleşme") return mockCatalog.searchArtist("Tamamen Başka Biri");
        return { status: "not_found" };
      },
      searchTrack: mockCatalog.searchTrack,
    };
    const result = await previewCoversCore(previewContext({ catalog }), {
      artists: ["Tarkan", "Yok Böyle Biri", "Yanlış Eşleşme"],
      // Şarkı bulunsa da sanatçısı doğrulanamadı: satır yaratılmaz.
      tracks: [{ title: "Bir Şarkı", artist: "Yok Böyle Biri" }, { title: "Kuzu Kuzu", artist: "Tarkan" }],
    });
    expect(result.artists[0]).toMatch(COVER_PATH);
    expect(result.artists.slice(1)).toEqual([null, null]);
    expect(result.tracks[0]).toBeNull();
    expect(result.tracks[1]).toMatch(COVER_PATH);
    expect((await db.select({ name: artists.name }).from(artists)).map(({ name }) => name)).toEqual(["Tarkan"]);
    expect((await db.select({ title: tracks.title }).from(tracks)).map(({ title }) => title)).toEqual(["Kuzu Kuzu"]);
  });

  it("answers within the budget when Spotify hangs", async () => {
    const hanging: MusicCatalog = {
      searchArtist: () => new Promise(() => {}),
      searchTrack: () => new Promise(() => {}),
    };
    const started = performance.now();
    const result = await previewCoversCore(previewContext({ catalog: hanging, budgetMs: 50 }), sampleInput);
    expect(performance.now() - started).toBeLessThan(1_000);
    expect(result).toEqual({ artists: [null, null], tracks: [null] });
    expect(COVER_PREVIEW_BUDGET_MS).toBe(4_000);
  });

  it("returns null for covers still downloading and finishes them after the response", async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const deferred: Promise<unknown>[] = [];
    const result = await previewCoversCore(previewContext({
      budgetMs: 200,
      covers: { async fetch(url) { await gate; return mockCoverFetcher.fetch(url); } },
      waitUntil: (work) => { deferred.push(work); },
    }), sampleInput);
    expect(result).toEqual({ artists: [null, null], tracks: [null] });
    release();
    await Promise.all(deferred);
    expect(await db.select().from(coverImages)).toHaveLength(3);
    const again = await previewCoversCore(previewContext(), sampleInput);
    for (const path of [...again.artists, ...again.tracks]) expect(path).toMatch(COVER_PATH);
  });

  it("returns empty results when the upload is closed, without consuming the rate limit", async () => {
    vi.stubEnv("KVKK_CONTROLLER_NAME", "");
    const catalog = spyCatalog();
    expect(await previewCoversCore(previewContext({ catalog }), sampleInput)).toEqual({ artists: [], tracks: [] });
    expect(catalog.searchArtist).not.toHaveBeenCalled();
    expect(await previewCount()).toBe(0);
  });

  it("swallows database errors and returns empty results", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const broken = { ...db, transaction: () => Promise.reject(new Error("boom")) } as unknown as typeof db;
    const result = await previewCoversCore(previewContext({ db: broken }), sampleInput);
    expect(result).toEqual({ artists: [], tracks: [] });
  });
});

describe("cover preview validation and rate limit", () => {
  it.each([
    ["six artists", { artists: ["a", "b", "c", "d", "e", "f"], tracks: [] }],
    ["six tracks", { artists: [], tracks: Array.from({ length: 6 }, (_, i) => ({ title: `t${i}`, artist: "a" })) }],
    ["a name over the length limit", { artists: ["x".repeat(121)], tracks: [] }],
    ["a blank name", { artists: ["   "], tracks: [] }],
    ["a track without artist", { artists: [], tracks: [{ title: "Gülümse" }] }],
    ["a non-string name", { artists: [42], tracks: [] }],
    ["a non-object body", "Sezen Aksu"],
    ["null", null],
  ])("rejects %s with empty results and no lookups", async (_label, input) => {
    const catalog = spyCatalog();
    expect(await previewCoversCore(previewContext({ catalog }), input)).toEqual({ artists: [], tracks: [] });
    expect(catalog.searchArtist).not.toHaveBeenCalled();
    expect(catalog.searchTrack).not.toHaveBeenCalled();
    expect(await previewCount()).toBe(1);
  });

  it("ignores client-supplied URLs (no SSRF surface)", async () => {
    const fetcher = { fetch: vi.fn(mockCoverFetcher.fetch) };
    const result = await previewCoversCore(previewContext({ covers: fetcher }), {
      artists: ["Tarkan"],
      tracks: [],
      imageUrl: "http://169.254.169.254/latest/meta-data",
      urls: ["https://i.scdn.co/image/ab67616d0000b273deadbeef"],
    });
    expect(result.artists[0]).toMatch(COVER_PATH);
    for (const [url] of fetcher.fetch.mock.calls) {
      expect(url).toMatch(/^https:\/\/i\.scdn\.co\/image\/[0-9a-f]{40}$/);
      expect(url).not.toContain("deadbeef");
    }
  });

  it("consumes one hit per request and returns empty results past the cap", async () => {
    const caps = { cover_preview: 2 };
    expect((await previewCoversCore(previewContext({ rateLimitCaps: caps }), sampleInput)).artists).toHaveLength(2);
    expect((await previewCoversCore(previewContext({ rateLimitCaps: caps }), sampleInput)).artists).toHaveLength(2);
    const catalog = spyCatalog();
    expect(await previewCoversCore(previewContext({ rateLimitCaps: caps, catalog }), sampleInput))
      .toEqual({ artists: [], tracks: [] });
    expect(catalog.searchArtist).not.toHaveBeenCalled();
    expect(await previewCount()).toBe(3);

    // Başka IP kendi kovasını kullanır.
    const other = await previewCoversCore(previewContext({ rateLimitCaps: caps, ip: "198.51.100.99" }), sampleInput);
    expect(other.artists).toHaveLength(2);
  });

  it("returns aligned nulls for an empty but valid request", async () => {
    expect(await previewCoversCore(previewContext(), { artists: [], tracks: [] })).toEqual({ artists: [], tracks: [] });
  });

  it("keys the counter by HMAC(IP), never the raw IP", async () => {
    await previewCoversCore(previewContext(), sampleInput);
    const keys = await db.select({ key: rateLimits.key }).from(rateLimits);
    expect(keys.map(({ key }) => key)).toEqual([rateLimitKey("cover_preview", IP)]);
    expect(JSON.stringify(keys)).not.toContain(IP);
  });
});
