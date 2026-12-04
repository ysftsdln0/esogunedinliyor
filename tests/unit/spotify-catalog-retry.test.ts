import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createSpotifyCatalog, getRematchCatalog, mockCatalog, retryAfterMs, type CatalogRetryOptions,
} from "../../src/server/spotify";

const ARTIST_BODY = { artists: { items: [{ id: "a1", name: "Tarkan", images: [] }] } };

function retryOptions(sleep: (ms: number) => Promise<void>): CatalogRetryOptions {
  return { retries: 3, baseDelayMs: 1_000, maxDelayMs: 30_000, sleep };
}

/** Token isteğini yanıtlar; arama isteklerini sırayla `searches`'ten verir. */
function scriptedFetch(searches: (() => Response)[]) {
  let index = 0;
  return vi.fn<typeof fetch>(async (input) => {
    if (String(input).startsWith("https://accounts.spotify.com")) return Response.json({ access_token: "tok", expires_in: 3600 });
    const next = searches[Math.min(index, searches.length - 1)];
    index += 1;
    return next();
  });
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("spotify catalog retries (re-match only)", () => {
  it("waits for Retry-After on 429 and then succeeds", async () => {
    const sleep = vi.fn(async () => {});
    const fetchImpl = scriptedFetch([
      () => new Response(null, { status: 429, headers: { "Retry-After": "7" } }),
      () => Response.json(ARTIST_BODY),
    ]);
    const catalog = createSpotifyCatalog({ clientId: "id", clientSecret: "secret" }, { fetchImpl, retry: retryOptions(sleep) });
    expect(await catalog.searchArtist("Tarkan")).toEqual({ status: "found", item: { spotifyId: "a1", name: "Tarkan", imageUrl: null } });
    expect(sleep.mock.calls).toEqual([[7_000]]);
  });

  it("backs off exponentially on 5xx and network errors", async () => {
    const sleep = vi.fn(async () => {});
    const fetchImpl = scriptedFetch([
      () => new Response(null, { status: 503 }),
      () => { throw new TypeError("fetch failed"); },
      () => new Response(null, { status: 503 }),
      () => Response.json(ARTIST_BODY),
    ]);
    const catalog = createSpotifyCatalog({ clientId: "id", clientSecret: "secret" }, { fetchImpl, retry: retryOptions(sleep) });
    expect(await catalog.searchArtist("Tarkan")).toMatchObject({ status: "found" });
    expect(sleep.mock.calls).toEqual([[1_000], [2_000], [4_000]]);
  });

  it("gives up as unavailable after the retry budget without throwing", async () => {
    const sleep = vi.fn(async () => {});
    const fetchImpl = scriptedFetch([() => new Response(null, { status: 429 })]);
    const catalog = createSpotifyCatalog({ clientId: "id", clientSecret: "secret" }, { fetchImpl, retry: retryOptions(sleep) });
    expect(await catalog.searchArtist("Tarkan")).toEqual({ status: "unavailable" });
    expect(sleep).toHaveBeenCalledTimes(3);
    // 1 token + 4 arama denemesi.
    expect(fetchImpl).toHaveBeenCalledTimes(5);
  });

  it("does not retry without the retry option (submission path stays fast)", async () => {
    const fetchImpl = scriptedFetch([() => new Response(null, { status: 429, headers: { "Retry-After": "1" } })]);
    const catalog = createSpotifyCatalog({ clientId: "id", clientSecret: "secret" }, { fetchImpl });
    expect(await catalog.searchArtist("Tarkan")).toEqual({ status: "unavailable" });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("sends only the searched name to Spotify, never the client secret in the URL", async () => {
    const fetchImpl = scriptedFetch([() => Response.json({ tracks: { items: [] } })]);
    const catalog = createSpotifyCatalog({ clientId: "id", clientSecret: "s3cret" }, { fetchImpl, retry: retryOptions(async () => {}) });
    await catalog.searchTracks({ kind: "fielded", title: "Kuzu Kuzu", artist: "Tarkan" });
    const searchUrl = new URL(String(fetchImpl.mock.calls[1][0]));
    expect(searchUrl.searchParams.get("q")).toBe('track:"Kuzu Kuzu" artist:"Tarkan"');
    expect(searchUrl.href).not.toContain("s3cret");
  });

  it("retries the free-text track search the same way", async () => {
    const sleep = vi.fn(async () => {});
    const fetchImpl = scriptedFetch([
      () => new Response(null, { status: 503 }),
      () => Response.json({ tracks: { items: [{ id: "t1", name: "Kuzu Kuzu", artists: [{ name: "Tarkan" }] }] } }),
    ]);
    const catalog = createSpotifyCatalog({ clientId: "id", clientSecret: "secret" }, { fetchImpl, retry: retryOptions(sleep) });
    expect(await catalog.searchTracks({ kind: "text", title: "Kuzu Kuzu", artist: "Tarkan" })).toMatchObject({
      status: "found", item: [{ spotifyId: "t1" }],
    });
    expect(sleep.mock.calls).toEqual([[1_000]]);
    expect(new URL(String(fetchImpl.mock.calls[2][0])).searchParams.get("q")).toBe("Kuzu Kuzu Tarkan");
  });

  it("parses Retry-After as seconds or an HTTP date", () => {
    const now = Date.parse("2026-12-05T12:00:00Z");
    expect(retryAfterMs("5", now)).toBe(5_000);
    expect(retryAfterMs("Sat, 05 Dec 2026 12:00:10 GMT", now)).toBe(10_000);
    expect(retryAfterMs("Sat, 05 Dec 2026 11:00:00 GMT", now)).toBe(0);
    expect(retryAfterMs("Saturday, 05-Dec-26 12:00:20 GMT", now)).toBe(20_000);
    expect(retryAfterMs("soon", now)).toBeNull();
    expect(retryAfterMs(null, now)).toBeNull();
  });

  it("rejects Retry-After values that are neither whole seconds nor an HTTP date", () => {
    const now = Date.parse("2026-12-05T12:00:00Z");
    // `Date.parse` bunları bir tarih olarak okur; saniye/HTTP tarihi değildir.
    for (const value of ["1.5", "-1", "+5", "2026-12-05T12:00:10Z", "12/05/2026", "Sat Dec  5 12:00:10 2026"]) {
      expect(retryAfterMs(value, now), value).toBeNull();
    }
  });
});

describe("getRematchCatalog", () => {
  it("returns null when the Spotify keys are missing", () => {
    vi.stubEnv("MOCK_EXTERNAL", "");
    vi.stubEnv("SPOTIFY_CLIENT_ID", "");
    vi.stubEnv("SPOTIFY_CLIENT_SECRET", "");
    expect(getRematchCatalog()).toBeNull();
    vi.stubEnv("SPOTIFY_CLIENT_ID", "id");
    expect(getRematchCatalog()).toBeNull();
  });

  it("builds a catalog when keys exist and uses the mock catalog in mock mode", () => {
    vi.stubEnv("MOCK_EXTERNAL", "");
    vi.stubEnv("SPOTIFY_CLIENT_ID", "id");
    vi.stubEnv("SPOTIFY_CLIENT_SECRET", "secret");
    expect(getRematchCatalog()).not.toBeNull();
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("MOCK_EXTERNAL", "1");
    expect(getRematchCatalog()).toBe(mockCatalog);
  });
});
