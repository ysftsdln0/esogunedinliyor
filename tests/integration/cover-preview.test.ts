import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
import { TrySemaphore } from "../../src/server/bounded";
import { CATALOG_LOOKUP_TTL_MS, CatalogLookupCache } from "../../src/server/catalog-cache";
import { COVER_PREVIEW_BUDGET_MS, previewCoversCore, type CoverPreviewContext } from "../../src/server/cover-preview";
import {
  coverResponse, createCoverQueue, mockCoverFetcher, type CoverQueue,
} from "../../src/server/covers";
import { COVER_PREVIEW_BURST, TokenBucketLimiter } from "../../src/server/memory-rate-limit";
import { previewCoverResponse } from "../../src/server/preview-covers";
import { rateLimitKey } from "../../src/server/rate-limit";
import { artists, coverImages, coverPreviews, events, rateLimits, submissions, tracks } from "../../src/server/schema";
import { mockCatalog, type MusicCatalog } from "../../src/server/spotify";
import { computeCampusStats } from "../../src/server/stats";
import { submitWrappedCore } from "../../src/server/upload";
import { connectTestDb } from "./database";
import {
  BASE_NOW, FALLBACK_TRACK, WRAPPED_CREDIT_TRACKS, resetUploadTables, spotifyCreditCatalog, spotifyFallbackCatalog,
  stubUploadEnv, submitContext, submitInput, unavailableCatalogStub,
} from "./upload-fixtures";

const { db, close } = connectTestDb();
afterAll(() => close());

const IP = "198.51.100.21";
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const PREVIEW_PATH = new RegExp(`^/kapak/onizleme/${UUID}$`);
const CANONICAL_PATH = new RegExp(`^/kapak/${UUID}$`);

/** Her test kendi süreç içi sınırlarını kullanır (testler birbirini etkilemesin). */
let burstLimiter: TokenBucketLimiter;
let slots: TrySemaphore;
let lookupCache: CatalogLookupCache;
let coverQueue: CoverQueue;

beforeEach(async () => {
  stubUploadEnv();
  await resetUploadTables(db);
  burstLimiter = new TokenBucketLimiter(COVER_PREVIEW_BURST);
  slots = new TrySemaphore(4);
  lookupCache = new CatalogLookupCache();
  coverQueue = createCoverQueue({ concurrency: 2, maxPending: 50 });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function previewContext(overrides: Partial<CoverPreviewContext> = {}): CoverPreviewContext {
  return {
    db, now: BASE_NOW, ip: IP, catalog: mockCatalog, covers: mockCoverFetcher,
    coverQueue, burstLimiter, slots, lookupCache, ...overrides,
  };
}

const sampleInput = {
  artists: ["Sezen Aksu", "Tarkan"],
  tracks: [{ title: "Gülümse", artist: "Sezen Aksu" }],
};

function spyCatalog(base: Omit<MusicCatalog, "blockedUntil"> = mockCatalog) {
  return {
    searchArtist: vi.fn(base.searchArtist),
    searchTracks: vi.fn(base.searchTracks),
    blockedUntil: () => null,
  } satisfies MusicCatalog;
}

async function previewCount(ip = IP): Promise<number> {
  const [row] = await db.select({ count: rateLimits.count }).from(rateLimits)
    .where(eq(rateLimits.key, rateLimitKey("cover_preview", ip)));
  return row?.count ?? 0;
}

async function catalogRows() {
  return { artists: await db.select().from(artists), tracks: await db.select().from(tracks) };
}

function idOf(path: string | null | undefined): string {
  if (!path) throw new Error("kapak yolu yok");
  return path.split("/").pop() ?? "";
}

describe("cover preview without catalog writes", () => {
  it("serves Spotify-only names from the TTL preview cache and never creates artists/tracks rows", async () => {
    const result = await previewCoversCore(previewContext(), sampleInput);
    expect(result.artists).toHaveLength(2);
    expect(result.tracks).toHaveLength(1);
    for (const path of [...result.artists, ...result.tracks]) expect(path).toMatch(PREVIEW_PATH);
    expect(new Set([...result.artists, ...result.tracks]).size).toBe(3);
    expect(JSON.stringify(result)).not.toMatch(/scdn|https?:|mock(artist|track)/);

    expect(await catalogRows()).toEqual({ artists: [], tracks: [] });
    expect(await db.select().from(coverImages)).toEqual([]);
    expect(await db.select({ id: coverPreviews.id }).from(coverPreviews)).toHaveLength(3);

    const cover = await previewCoverResponse(() => db, idOf(result.artists[0]), null, BASE_NOW);
    expect(cover.status).toBe(200);
    expect(cover.headers.get("content-type")).toBe("image/png");
  });

  it("returns the permanent /kapak cover for names already in the local catalog", async () => {
    const submitted = await submitWrappedCore(submitContext(db), submitInput());
    if (!submitted.result.ok) throw new Error(JSON.stringify(submitted.result));
    const personal = submitted.result.data.personal;
    const before = await catalogRows();

    const catalog = spyCatalog();
    const result = await previewCoversCore(previewContext({ catalog }), {
      artists: ["SEZEN AKSU", "tarkan"],
      tracks: [{ title: "gülümse", artist: "sezen aksu" }],
    });
    expect(result.artists).toEqual(personal?.topArtists.slice(0, 2).map(({ imageUrl }) => imageUrl));
    expect(result.tracks).toEqual([personal?.topTracks[0]?.imageUrl]);
    for (const path of [...result.artists, ...result.tracks]) expect(path).toMatch(CANONICAL_PATH);
    expect(catalog.searchArtist).not.toHaveBeenCalled();
    expect(catalog.searchTracks).not.toHaveBeenCalled();
    expect(await catalogRows()).toEqual(before);
    expect(await db.select().from(coverPreviews)).toEqual([]);
  });

  it("downloads a missing permanent cover for a local row through the preview queue", async () => {
    const [artist] = await db.insert(artists).values({
      name: "Duman", nameNorm: "duman", spotifyId: "local-duman",
      imageUrl: "https://i.scdn.co/image/ab67616d0000b2730a1b2c3d4e5f60718293a4b5",
    }).returning({ id: artists.id });
    const fetcher = { fetch: vi.fn(mockCoverFetcher.fetch) };
    const result = await previewCoversCore(previewContext({ covers: fetcher }), { artists: ["Duman"], tracks: [] });
    expect(result.artists[0]).toMatch(CANONICAL_PATH);
    expect(fetcher.fetch).toHaveBeenCalledTimes(1);
    const [stored] = await db.select({ refId: coverImages.refId }).from(coverImages);
    expect(stored).toEqual({ refId: artist.id });
    expect((await coverResponse(() => db, idOf(result.artists[0]), null)).status).toBe(200);
  });

  it("leaves the submission path unchanged: it still creates canonical rows and permanent covers", async () => {
    const preview = await previewCoversCore(previewContext(), sampleInput);
    const outcome = await submitWrappedCore(submitContext(db), submitInput({
      topArtists: ["Sezen Aksu", "Tarkan"], topTracks: [{ title: "Gülümse", artist: "Sezen Aksu" }],
    }));
    if (!outcome.result.ok) throw new Error(JSON.stringify(outcome.result));
    const personal = outcome.result.data.personal;
    const cardPaths = [...(personal?.topArtists ?? []), ...(personal?.topTracks ?? [])].map(({ imageUrl }) => imageUrl);
    expect(cardPaths).toHaveLength(3);
    for (const path of cardPaths) expect(path).toMatch(CANONICAL_PATH);
    expect((await catalogRows()).artists.map(({ name }) => name).sort()).toEqual(["Sezen Aksu", "Tarkan"]);

    // Gönderimden sonra aynı adlar kalıcı kapağa döner.
    const again = await previewCoversCore(previewContext(), sampleInput);
    expect([...again.artists, ...again.tracks]).toEqual(cardPaths);
    expect(again).not.toEqual(preview);
  });

  it("does not change campus statistics or create submissions", async () => {
    await submitWrappedCore(submitContext(db), submitInput());
    const before = await computeCampusStats(db, BASE_NOW);
    const catalogBefore = await catalogRows();
    await previewCoversCore(previewContext(), {
      artists: ["Teoman", "Athena", "Barış Manço"],
      tracks: [{ title: "Paramparça", artist: "Teoman" }],
    });
    expect(await catalogRows()).toEqual(catalogBefore);
    expect(await db.select({ id: submissions.id }).from(submissions)).toHaveLength(1);
    expect(await computeCampusStats(db, BASE_NOW)).toEqual(before);
  });
});

describe("cover preview fallbacks", () => {
  it("returns nulls and writes nothing when Spotify is unavailable", async () => {
    const result = await previewCoversCore(previewContext({ catalog: unavailableCatalogStub }), sampleInput);
    expect(result).toEqual({ artists: [null, null], tracks: [null] });
    expect(await catalogRows()).toEqual({ artists: [], tracks: [] });
    expect(await db.select().from(coverPreviews)).toEqual([]);
  });

  it("keeps not-found and mismatched names null", async () => {
    const catalog: MusicCatalog = {
      blockedUntil: () => null,
      async searchArtist(name) {
        if (name === "Tarkan") return mockCatalog.searchArtist(name);
        if (name === "Yanlış Eşleşme") return mockCatalog.searchArtist("Tamamen Başka Biri");
        return { status: "not_found" };
      },
      async searchTracks(search) {
        return mockCatalog.searchTracks(search.title === "Kuzu Kuzu" ? search : { ...search, artist: "Başka Sanatçı" });
      },
    };
    const result = await previewCoversCore(previewContext({ catalog }), {
      artists: ["Tarkan", "Yok Böyle Biri", "Yanlış Eşleşme"],
      tracks: [{ title: "Bir Şarkı", artist: "Yok Böyle Biri" }, { title: "Kuzu Kuzu", artist: "Tarkan" }],
    });
    expect(result.artists[0]).toMatch(PREVIEW_PATH);
    expect(result.artists.slice(1)).toEqual([null, null]);
    expect(result.tracks[0]).toBeNull();
    expect(result.tracks[1]).toMatch(PREVIEW_PATH);
    expect(await catalogRows()).toEqual({ artists: [], tracks: [] });
  });

  it("previews covers for a Wrapped credit line and a dash-suffixed Spotify title", async () => {
    const result = await previewCoversCore(previewContext({ catalog: spotifyCreditCatalog }), {
      artists: [], tracks: WRAPPED_CREDIT_TRACKS,
    });
    expect(result.tracks).toEqual([expect.stringMatching(PREVIEW_PATH), expect.stringMatching(PREVIEW_PATH)]);
    expect(new Set(result.tracks).size).toBe(2);
    expect(await catalogRows()).toEqual({ artists: [], tracks: [] });
  });

  it("previews a cover found only by the free-text fallback and caches both searches", async () => {
    const catalog = spyCatalog(spotifyFallbackCatalog);
    const first = await previewCoversCore(previewContext({ catalog }), { artists: [], tracks: [FALLBACK_TRACK] });
    expect(first.tracks).toEqual([expect.stringMatching(PREVIEW_PATH)]);
    const [preview] = await db.select({ spotifyId: coverPreviews.spotifyId }).from(coverPreviews);
    expect(preview).toEqual({ spotifyId: "sp-muamma" });
    expect(await catalogRows()).toEqual({ artists: [], tracks: [] });

    const second = await previewCoversCore(previewContext({ catalog }), { artists: [], tracks: [{ title: "MUAMMA", artist: "lilzey" }] });
    expect(second.tracks).toEqual(first.tracks);
    expect(catalog.searchTracks.mock.calls.map(([search]) => search)).toEqual([
      { kind: "fielded", title: "muamma", artist: "LilZey" },
      { kind: "text", title: "muamma", artist: "LilZey" },
    ]);
  });

  it("does not cache an unavailable free-text fallback", async () => {
    let textAvailable = false;
    const catalog = spyCatalog({
      searchArtist: mockCatalog.searchArtist,
      async searchTracks(search) {
        if (search.kind === "text" && !textAvailable) return { status: "unavailable" };
        return spotifyFallbackCatalog.searchTracks(search);
      },
    });
    const input = { artists: [], tracks: [FALLBACK_TRACK] };
    expect((await previewCoversCore(previewContext({ catalog }), input)).tracks).toEqual([null]);
    textAvailable = true;
    expect((await previewCoversCore(previewContext({ catalog }), input)).tracks).toEqual([expect.stringMatching(PREVIEW_PATH)]);
    // Alan süzgeçli sonuç (bulunamadı) önbellekten; serbest metin yeniden sorulur.
    expect(catalog.searchTracks.mock.calls.map(([search]) => search.kind)).toEqual(["fielded", "text", "text"]);
  });

  it("evaluates rows separately when only the trailing ellipsis differs", async () => {
    const anne = {
      spotifyId: "sp-anne", title: "ANNE OĞLUN RAPSTAR", primaryArtist: "Şam", artists: ["Şam", "EDIS"],
      imageUrl: "https://i.scdn.co/image/ab67616d0000b2734d5e6f708192a3b4c5d6e7f8",
    };
    const catalog = spyCatalog({
      searchArtist: mockCatalog.searchArtist,
      async searchTracks(search) {
        return search.title === "ANNE OĞLUN" ? { status: "found", item: [anne] } : mockCatalog.searchTracks(search);
      },
    });
    const result = await previewCoversCore(previewContext({ catalog }), {
      artists: [],
      tracks: [{ title: "ANNE OĞLUN", artist: "Şam" }, { title: "ANNE OĞLUN...", artist: "Şam" }],
    });
    // Aynı normalize başlık; yalnızca `...` ile kısaltılan satır önek kuralıyla kabul edilir.
    expect(result.tracks).toEqual([null, expect.stringMatching(PREVIEW_PATH)]);
  });

  it("searches names separately when they differ only in diacritics, like the shared cache", async () => {
    const image = (hex: string) => `https://i.scdn.co/image/${hex.repeat(40 / hex.length)}`;
    const catalog = spyCatalog({
      async searchArtist(name) {
        const id = name === "Şam" ? "sp-sam-tr" : "sp-sam";
        return { status: "found", item: { spotifyId: id, name, imageUrl: image(name === "Şam" ? "a1" : "b2") } };
      },
      async searchTracks(search) {
        const spotifyId = search.title === "Şam" ? "sp-track-tr" : "sp-track";
        return {
          status: "found",
          item: [{
            spotifyId, title: search.title, primaryArtist: "Grup", artists: ["Grup"],
            imageUrl: image(search.title === "Şam" ? "c3" : "d4"),
          }],
        };
      },
    });
    const result = await previewCoversCore(previewContext({ catalog }), {
      artists: ["Sam", "Şam", "SAM"],
      tracks: [{ title: "Sam", artist: "Grup" }, { title: "Şam", artist: "Grup" }],
    });

    expect(catalog.searchArtist.mock.calls.map(([name]) => name)).toEqual(["Sam", "Şam"]);
    expect(catalog.searchTracks.mock.calls.map(([search]) => search.title)).toEqual(["Sam", "Şam"]);
    expect(result.artists).toEqual([
      expect.stringMatching(PREVIEW_PATH), expect.stringMatching(PREVIEW_PATH), expect.stringMatching(PREVIEW_PATH),
    ]);
    expect(result.artists[0]).not.toBe(result.artists[1]);
    expect(result.artists[2]).toBe(result.artists[0]);
    expect(result.tracks).toEqual([expect.stringMatching(PREVIEW_PATH), expect.stringMatching(PREVIEW_PATH)]);
    expect(result.tracks[0]).not.toBe(result.tracks[1]);
    // `Sam`, `Şam` ve iki şarkı: 4 farklı ad.
    expect(await previewCount()).toBe(4);
  });

  it("answers within the budget when Spotify hangs", async () => {
    const hanging: MusicCatalog = {
      blockedUntil: () => null,
      searchArtist: () => new Promise(() => {}),
      searchTracks: () => new Promise(() => {}),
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
    expect(await db.select({ id: coverPreviews.id }).from(coverPreviews)).toHaveLength(3);
    const again = await previewCoversCore(previewContext(), sampleInput);
    for (const path of [...again.artists, ...again.tracks]) expect(path).toMatch(PREVIEW_PATH);
  });

  it("skips downloads when the preview queue is full instead of using the submission queue", async () => {
    const full = createCoverQueue({ concurrency: 1, maxPending: 0 });
    let release = () => {};
    const blocker = full.run("blocker", () => new Promise((resolve) => { release = () => resolve("skipped"); }));
    const fetcher = { fetch: vi.fn(mockCoverFetcher.fetch) };
    const result = await previewCoversCore(previewContext({ coverQueue: full, covers: fetcher, budgetMs: 200 }), sampleInput);
    expect(result).toEqual({ artists: [null, null], tracks: [null] });
    expect(fetcher.fetch).not.toHaveBeenCalled();
    release();
    await blocker;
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
    const broken = { ...db, insert: () => { throw new Error("boom"); } } as unknown as typeof db;
    const result = await previewCoversCore(previewContext({ db: broken }), sampleInput);
    expect(result).toEqual({ artists: [], tracks: [] });
    expect(slots.activeCount).toBe(0);
  });
});

describe("catalog lookup LRU", () => {
  it("does not hit Spotify again for repeated names, including not-found ones", async () => {
    const catalog = spyCatalog({
      searchArtist: async (name) => (name === "Tark" ? { status: "not_found" } : mockCatalog.searchArtist(name)),
      searchTracks: mockCatalog.searchTracks,
    });
    const input = { artists: ["Tark", "Tarkan"], tracks: [{ title: "Kuzu Kuzu", artist: "Tarkan" }] };
    const first = await previewCoversCore(previewContext({ catalog }), input);
    const second = await previewCoversCore(previewContext({ catalog }), {
      artists: ["TARK", " tarkan "], tracks: [{ title: "kuzu kuzu", artist: "TARKAN" }],
    });
    expect(second).toEqual(first);
    expect(first.artists[0]).toBeNull();
    expect(catalog.searchArtist).toHaveBeenCalledTimes(2);
    expect(catalog.searchTracks).toHaveBeenCalledTimes(1);
  });

  it("caches per text sent to Spotify and accepts each row by its own artist text", async () => {
    const catalog = spyCatalog(spotifyCreditCatalog);
    // Normalize hâlleri aynı (`drake future metro boomin`) ama Spotify'a farklı metin gider:
    // önbellek anahtarları ayrıdır. İlk künye `&` ile ayrılır (Drake Spotify künyesinde,
    // kabul), ikincisi ayrılmaz (bütün hâli hiçbir Spotify sanatçısına yetişmez).
    const accepted = { title: "It's Up", artist: "Drake & Future Metro Boomin" };
    const unsplit = { title: "It's Up", artist: "Drake/Future Metro Boomin" };
    const first = await previewCoversCore(previewContext({ catalog }), { artists: [], tracks: [accepted, unsplit] });
    expect(first.tracks).toEqual([expect.stringMatching(PREVIEW_PATH), null]);
    const calls = catalog.searchTracks.mock.calls.map(([search]) => `${search.kind}:${search.artist}`);
    // Reddedilen satır serbest metin aramasına da gider.
    expect(calls).toEqual([
      "fielded:Drake & Future Metro Boomin", "fielded:Drake/Future Metro Boomin", "text:Drake/Future Metro Boomin",
    ]);
    const second = await previewCoversCore(previewContext({ catalog }), {
      artists: [], tracks: [{ ...unsplit, title: "IT'S  UP" }, accepted],
    });
    expect(second.tracks).toEqual([null, first.tracks[0]]);
    // Yalnızca büyük/küçük harf ve boşluk farkı: üç arama da önbellekten.
    expect(catalog.searchTracks).toHaveBeenCalledTimes(3);
  });

  it("retries unavailable lookups and forgets entries after the TTL", async () => {
    let clock = 0;
    lookupCache = new CatalogLookupCache({ now: () => clock });
    let available = false;
    const catalog = spyCatalog({
      searchArtist: async (name) => (available ? mockCatalog.searchArtist(name) : { status: "unavailable" }),
      searchTracks: mockCatalog.searchTracks,
    });
    const input = { artists: ["Tarkan"], tracks: [] };
    expect((await previewCoversCore(previewContext({ catalog }), input)).artists).toEqual([null]);
    available = true;
    expect((await previewCoversCore(previewContext({ catalog }), input)).artists[0]).toMatch(PREVIEW_PATH);
    await previewCoversCore(previewContext({ catalog }), input);
    expect(catalog.searchArtist).toHaveBeenCalledTimes(2);
    clock += CATALOG_LOOKUP_TTL_MS;
    await previewCoversCore(previewContext({ catalog }), input);
    expect(catalog.searchArtist).toHaveBeenCalledTimes(3);
  });

  it("stores a lookup that finished after the budget so the next request does not search again", async () => {
    let finish = () => {};
    const gate = new Promise<void>((resolve) => { finish = resolve; });
    const slow = spyCatalog({
      searchArtist: async (name) => { await gate; return mockCatalog.searchArtist(name); },
      searchTracks: mockCatalog.searchTracks,
    });
    const input = { artists: ["Tarkan"], tracks: [] };
    expect((await previewCoversCore(previewContext({ catalog: slow, budgetMs: 50 }), input)).artists).toEqual([null]);
    finish();
    await vi.waitFor(() => expect(lookupCache.size).toBe(1));
    expect((await previewCoversCore(previewContext({ catalog: slow }), input)).artists[0]).toMatch(PREVIEW_PATH);
    expect(slow.searchArtist).toHaveBeenCalledTimes(1);
  });
});

describe("cover preview and submission share the Spotify lookup cache", () => {
  it("does not search again on submit for names the review screen already searched", async () => {
    const catalog = spyCatalog();
    const reviewed = await previewCoversCore(previewContext({ catalog }), sampleInput);
    expect(reviewed.artists).toEqual([expect.stringMatching(PREVIEW_PATH), expect.stringMatching(PREVIEW_PATH)]);
    expect(catalog.searchArtist.mock.calls.map(([name]) => name).sort()).toEqual(["Sezen Aksu", "Tarkan"]);
    expect(catalog.searchTracks).toHaveBeenCalledTimes(1);

    const outcome = await submitWrappedCore(submitContext(db, { catalog, lookupCache }), submitInput());
    expect(outcome.result.ok).toBe(true);

    // Her ad bir kez aranır: önizlemedeki iki sanatçı ve `Gülümse` gönderimde önbellekten gelir.
    expect(catalog.searchArtist.mock.calls.map(([name]) => name).sort())
      .toEqual(["Duman", "Manga", "Mor ve Ötesi", "Sezen Aksu", "Tarkan"]);
    expect(catalog.searchTracks.mock.calls.map(([search]) => search.title).sort()).toEqual(["Gülümse", "Kuzu Kuzu"]);
    // `lookups` yalnızca Spotify'a giden aramalar: 3 sanatçı + `Kuzu Kuzu` (önbellek isabetleri hariç).
    const [submitEvent] = await db.select().from(events).where(eq(events.type, "submit_ok"));
    expect(submitEvent.meta).toMatchObject({ spotifyLookups: 4, spotifyMisses: 0 });
    // Gönderim yine Spotify sonucunu yazar (önbellekten gelen ham sonuç).
    expect((await db.select().from(artists)).every(({ spotifyId }) => spotifyId?.startsWith("mockartist"))).toBe(true);
  });

  it("feeds the review screen with names a submission already searched", async () => {
    const catalog = spyCatalog();
    expect((await submitWrappedCore(submitContext(db, { catalog, lookupCache }), submitInput())).result.ok).toBe(true);
    expect(catalog.searchArtist).toHaveBeenCalledTimes(5);
    // Gönderimin yarattığı yerel satırlar değil, önbellek: yerel satırlar silinse de Spotify'a gidilmez.
    await resetUploadTables(db);
    await previewCoversCore(previewContext({ catalog }), sampleInput);
    expect(catalog.searchArtist).toHaveBeenCalledTimes(5);
    expect(catalog.searchTracks).toHaveBeenCalledTimes(2);
  });
});

describe("cover preview limits", () => {
  it.each([
    ["six artists", { artists: ["a", "b", "c", "d", "e", "f"], tracks: [] }],
    ["six tracks", { artists: [], tracks: Array.from({ length: 6 }, (_, i) => ({ title: `t${i}`, artist: "a" })) }],
    ["a name over the length limit", { artists: ["x".repeat(121)], tracks: [] }],
    ["a blank name", { artists: ["   "], tracks: [] }],
    ["a track without artist", { artists: [], tracks: [{ title: "Gülümse" }] }],
    ["a non-string name", { artists: [42], tracks: [] }],
    ["a non-object body", "Sezen Aksu"],
    ["null", null],
  ])("rejects %s with empty results, no lookups and no hourly cost", async (_label, input) => {
    const catalog = spyCatalog();
    expect(await previewCoversCore(previewContext({ catalog }), input)).toEqual({ artists: [], tracks: [] });
    expect(catalog.searchArtist).not.toHaveBeenCalled();
    expect(catalog.searchTracks).not.toHaveBeenCalled();
    expect(await previewCount()).toBe(0);
  });

  it("ignores client-supplied URLs (no SSRF surface)", async () => {
    const fetcher = { fetch: vi.fn(mockCoverFetcher.fetch) };
    const result = await previewCoversCore(previewContext({ covers: fetcher }), {
      artists: ["Tarkan"],
      tracks: [],
      imageUrl: "http://169.254.169.254/latest/meta-data",
      urls: ["https://i.scdn.co/image/ab67616d0000b273deadbeef"],
    });
    expect(result.artists[0]).toMatch(PREVIEW_PATH);
    expect(fetcher.fetch).toHaveBeenCalledTimes(1);
    for (const [url] of fetcher.fetch.mock.calls) {
      expect(url).toMatch(/^https:\/\/i\.scdn\.co\/image\/[0-9a-f]{40}$/);
      expect(url).not.toContain("deadbeef");
    }
  });

  it("charges the hourly budget per distinct name and returns nulls past the cap", async () => {
    // 2 sanatçı + 1 şarkı = 3 ad; tekrar eden ad bir kez sayılır.
    await previewCoversCore(previewContext(), { ...sampleInput, artists: ["Sezen Aksu", "Tarkan", "SEZEN AKSU"] });
    expect(await previewCount()).toBe(3);

    const caps = { cover_preview: 5 };
    const catalog = spyCatalog();
    const over = await previewCoversCore(previewContext({ rateLimitCaps: caps, catalog }), sampleInput);
    expect(over).toEqual({ artists: [null, null], tracks: [null] });
    expect(catalog.searchArtist).not.toHaveBeenCalled();
    expect(await previewCount()).toBe(6);

    // Başka IP kendi kovasını kullanır.
    const other = await previewCoversCore(previewContext({ rateLimitCaps: caps, ip: "198.51.100.99" }), sampleInput);
    expect(other.artists[0]).toMatch(PREVIEW_PATH);
  });

  it("limits bursts to 20 requests a minute per IP, before validation and the hourly budget", async () => {
    const catalog = spyCatalog();
    for (let index = 0; index < COVER_PREVIEW_BURST.capacity; index += 1) {
      await previewCoversCore(previewContext({ catalog }), { artists: [`Sanatçı ${index}`], tracks: [] });
    }
    expect(await previewCount()).toBe(20);
    expect(await previewCoversCore(previewContext({ catalog }), sampleInput)).toEqual({ artists: [], tracks: [] });
    expect(await previewCoversCore(previewContext({ catalog }), null)).toEqual({ artists: [], tracks: [] });
    expect(catalog.searchArtist).toHaveBeenCalledTimes(20);
    expect(await previewCount()).toBe(20);

    const other = await previewCoversCore(previewContext({ catalog, ip: "198.51.100.99" }), sampleInput);
    expect(other.artists[0]).toMatch(PREVIEW_PATH);
  });

  it("keys IPv6 clients by their /64 prefix for both the burst and hourly limits", async () => {
    const samePrefix = ["2001:db8:1:2::1", "2001:db8:1:2:ffff:ffff:ffff:fffe", "2001:0db8:0001:0002:0:0:0:9"];
    for (let index = 0; index < COVER_PREVIEW_BURST.capacity; index += 1) {
      await previewCoversCore(previewContext({ ip: samePrefix[index % 3] }), { artists: [`Ad ${index}`], tracks: [] });
    }
    expect(await previewCoversCore(previewContext({ ip: "2001:db8:1:2:abcd::5" }), sampleInput))
      .toEqual({ artists: [], tracks: [] });
    expect(await previewCount("2001:db8:1:2::/64")).toBe(20);
    expect(JSON.stringify(await db.select({ key: rateLimits.key }).from(rateLimits))).not.toContain("2001");

    const neighbour = await previewCoversCore(previewContext({ ip: "2001:db8:1:3::1" }), sampleInput);
    expect(neighbour.artists[0]).toMatch(PREVIEW_PATH);
  });

  it("returns nulls immediately when the process is busy, without lookups or hourly cost", async () => {
    const busy = new TrySemaphore(1);
    const held = busy.tryAcquire();
    const catalog = spyCatalog();
    const result = await previewCoversCore(previewContext({ slots: busy, catalog }), sampleInput);
    expect(result).toEqual({ artists: [null, null], tracks: [null] });
    expect(catalog.searchArtist).not.toHaveBeenCalled();
    expect(await previewCount()).toBe(0);
    held?.();
    expect((await previewCoversCore(previewContext({ slots: busy }), sampleInput)).artists[0]).toMatch(PREVIEW_PATH);
    expect(busy.activeCount).toBe(0);
  });

  it("holds no database transaction or lock while Spotify is searched", async () => {
    let finish = () => {};
    const gate = new Promise<void>((resolve) => { finish = resolve; });
    let searching = () => {};
    const started = new Promise<void>((resolve) => { searching = resolve; });
    const catalog: MusicCatalog = {
      blockedUntil: () => null,
      async searchArtist(name) { searching(); await gate; return mockCatalog.searchArtist(name); },
      searchTracks: mockCatalog.searchTracks,
    };
    const pending = previewCoversCore(previewContext({ catalog }), { artists: ["Tarkan"], tracks: [] });
    await started;
    // Bu sorgunun kendisi hariç, transaction içinde bekleyen bağlantı veya advisory kilit yok.
    const [open] = await db.execute<{ count: number }>(sql`select count(*)::int as count from pg_stat_activity
      where datname = current_database() and pid <> pg_backend_pid() and state like 'idle in transaction%'`);
    const [locks] = await db.execute<{ count: number }>(sql`select count(*)::int as count from pg_locks
      where locktype = 'advisory'`);
    finish();
    await pending;
    expect(open?.count).toBe(0);
    expect(locks?.count).toBe(0);
  });
});
