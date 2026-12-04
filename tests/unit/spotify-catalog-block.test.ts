import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import {
  createSpotifyCatalog, mockCatalog, REMATCH_RETRY, SPOTIFY_BLOCK_MAX_MS, unavailableCatalog,
  type CatalogRetryOptions,
} from "../../src/server/spotify";

const T0 = Date.parse("2026-12-03T17:28:00Z");
const CREDENTIALS = { clientId: "client-id", clientSecret: "s3cret-value" };
const ARTIST_BODY = { artists: { items: [{ id: "a1", name: "Tarkan", images: [] }] } };
const TRACK_BODY = { tracks: { items: [{ id: "t1", name: "Kuzu Kuzu", artists: [{ name: "Tarkan" }] }] } };
const QUOTA_BODY = { error: { status: 429, message: "Too many requests", reason: "QUOTA_EXCEEDED" } };
const TRACK_SEARCH = { kind: "fielded", title: "Kuzu Kuzu", artist: "Tarkan" } as const;

function isTokenRequest(input: Parameters<typeof fetch>[0]): boolean {
  return String(input).startsWith("https://accounts.spotify.com");
}

function quota(retryAfter: string | null): Response {
  return Response.json(QUOTA_BODY, { status: 429, headers: retryAfter === null ? {} : { "Retry-After": retryAfter } });
}

function rateLimited(retryAfter: string | null, body: string | null = null): Response {
  return new Response(body, { status: 429, headers: retryAfter === null ? {} : { "Retry-After": retryAfter } });
}

/** Sahte Spotify: token isteği `token()` ile, aramalar sırayla `searches` ile yanıtlanır (sonuncusu tekrar eder). */
function fakeSpotify(searches: (() => Response)[], token: () => Response = () => Response.json({ access_token: "tok-abc", expires_in: 3600 })) {
  let index = 0;
  const fetchImpl = vi.fn<typeof fetch>(async (input) => {
    if (isTokenRequest(input)) return token();
    const next = searches[Math.min(index, searches.length - 1)];
    index += 1;
    return next();
  });
  const searchCalls = () => fetchImpl.mock.calls.filter(([input]) => !isTokenRequest(input)).length;
  return { fetchImpl, searchCalls };
}

let clock = T0;
const now = () => clock;
let warn: MockInstance<typeof console.warn>;

beforeEach(() => {
  clock = T0;
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("spotify catalog block after 429", () => {
  it("makes no request at all until Retry-After passes, then calls Spotify again", async () => {
    const { fetchImpl } = fakeSpotify([() => quota("14480"), () => Response.json(ARTIST_BODY), () => Response.json(TRACK_BODY)]);
    const catalog = createSpotifyCatalog(CREDENTIALS, { fetchImpl, now });

    expect(catalog.blockedUntil()).toBeNull();
    expect(await catalog.searchArtist("Tarkan")).toEqual({ status: "unavailable" });
    expect(catalog.blockedUntil()).toBe(T0 + 14_480_000);
    const callsAtBlock = fetchImpl.mock.calls.length;

    clock = T0 + 14_480_000 - 1;
    expect(await catalog.searchArtist("Tarkan")).toEqual({ status: "unavailable" });
    expect(await catalog.searchTracks(TRACK_SEARCH)).toEqual({ status: "unavailable" });
    expect(fetchImpl).toHaveBeenCalledTimes(callsAtBlock);

    clock = T0 + 14_480_000;
    expect(catalog.blockedUntil()).toBeNull();
    expect(await catalog.searchArtist("Tarkan")).toMatchObject({ status: "found" });
    expect(await catalog.searchTracks(TRACK_SEARCH)).toMatchObject({ status: "found", item: [{ spotifyId: "t1" }] });
    expect(fetchImpl.mock.calls.length).toBeGreaterThan(callsAtBlock);
  });

  it("blocks for 30 s when Retry-After is missing", async () => {
    const { fetchImpl } = fakeSpotify([() => rateLimited(null), () => Response.json(ARTIST_BODY)]);
    const catalog = createSpotifyCatalog(CREDENTIALS, { fetchImpl, now });
    await catalog.searchArtist("Tarkan");
    expect(catalog.blockedUntil()).toBe(T0 + 30_000);
    clock = T0 + 29_999;
    const calls = fetchImpl.mock.calls.length;
    expect(await catalog.searchArtist("Tarkan")).toEqual({ status: "unavailable" });
    expect(fetchImpl).toHaveBeenCalledTimes(calls);
    clock = T0 + 30_000;
    expect(await catalog.searchArtist("Tarkan")).toMatchObject({ status: "found" });
  });

  it("blocks for the default 30 s when Retry-After is a fraction or negative", async () => {
    for (const retryAfter of ["1.5", "-1"]) {
      const { fetchImpl } = fakeSpotify([() => rateLimited(retryAfter)]);
      const catalog = createSpotifyCatalog(CREDENTIALS, { fetchImpl, now });
      await catalog.searchArtist("Tarkan");
      expect(catalog.blockedUntil(), retryAfter).toBe(T0 + 30_000);
    }
  });

  it("honors an HTTP-date Retry-After", async () => {
    const until = new Date(T0 + 2 * 60 * 60_000).toUTCString();
    const { fetchImpl } = fakeSpotify([() => rateLimited(until)]);
    const catalog = createSpotifyCatalog(CREDENTIALS, { fetchImpl, now });
    await catalog.searchTracks(TRACK_SEARCH);
    expect(catalog.blockedUntil()).toBe(T0 + 2 * 60 * 60_000);
  });

  it("caps the block at 24 h and keeps it at least 1 s", async () => {
    const long = fakeSpotify([() => rateLimited(String(10 * 24 * 60 * 60))]);
    const capped = createSpotifyCatalog(CREDENTIALS, { fetchImpl: long.fetchImpl, now });
    await capped.searchArtist("Tarkan");
    expect(capped.blockedUntil()).toBe(T0 + SPOTIFY_BLOCK_MAX_MS);
    expect(SPOTIFY_BLOCK_MAX_MS).toBe(24 * 60 * 60_000);

    const zero = fakeSpotify([() => rateLimited("0")]);
    const floored = createSpotifyCatalog(CREDENTIALS, { fetchImpl: zero.fetchImpl, now });
    await floored.searchArtist("Tarkan");
    expect(floored.blockedUntil()).toBe(T0 + 1_000);
  });

  it("blocks on a 429 from the token endpoint too", async () => {
    const { fetchImpl, searchCalls } = fakeSpotify([() => Response.json(ARTIST_BODY)], () => quota("600"));
    const catalog = createSpotifyCatalog(CREDENTIALS, { fetchImpl, now });
    expect(await catalog.searchArtist("Tarkan")).toEqual({ status: "unavailable" });
    expect(catalog.blockedUntil()).toBe(T0 + 600_000);
    expect(await catalog.searchTracks(TRACK_SEARCH)).toEqual({ status: "unavailable" });
    // Yalnızca ilk token isteği; arama ve ikinci token isteği yok.
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(searchCalls()).toBe(0);
  });

  it("does not throw on a non-JSON 429 body", async () => {
    const { fetchImpl } = fakeSpotify([() => rateLimited("60", "<html>Too Many Requests</html>")]);
    const catalog = createSpotifyCatalog(CREDENTIALS, { fetchImpl, now });
    await expect(catalog.searchArtist("Tarkan")).resolves.toEqual({ status: "unavailable" });
    expect(catalog.blockedUntil()).toBe(T0 + 60_000);
    expect(warn.mock.calls).toEqual([["[esoguwrapped] spotify_blocked reason=none wait_s=60"]]);
  });

  it("logs exactly once per block, with the reason and wait only", async () => {
    const { fetchImpl } = fakeSpotify([() => quota("14480")]);
    const catalog = createSpotifyCatalog(CREDENTIALS, { fetchImpl, now });
    // İki eşzamanlı arama da 429 alır: tek engel, tek günlük satırı.
    await Promise.all([catalog.searchArtist("Tarkan"), catalog.searchTracks(TRACK_SEARCH)]);
    await catalog.searchArtist("Sezen Aksu");
    expect(warn.mock.calls).toEqual([["[esoguwrapped] spotify_blocked reason=QUOTA_EXCEEDED wait_s=14480"]]);
    const line = String(warn.mock.calls[0]?.[0]);
    for (const secret of ["tok-abc", CREDENTIALS.clientId, CREDENTIALS.clientSecret, "Tarkan"]) expect(line).not.toContain(secret);

    // Engel bitip yeniden 429 gelirse yeni engel, yeni günlük satırı.
    clock = T0 + 14_480_000;
    await catalog.searchArtist("Tarkan");
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it("logs again when a concurrent longer 429 extends the block", async () => {
    let releaseLonger = () => {};
    const longerGate = new Promise<void>((resolve) => { releaseLonger = resolve; });
    let searches = 0;
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      if (isTokenRequest(input)) return Response.json({ access_token: "tok-abc", expires_in: 3600 });
      searches += 1;
      if (searches === 1) {
        await longerGate;
        return quota("14480");
      }
      return rateLimited("60");
    });
    const catalog = createSpotifyCatalog(CREDENTIALS, { fetchImpl, now });

    const longer = catalog.searchArtist("Tarkan");
    await vi.waitFor(() => expect(searches).toBe(1));
    await catalog.searchTracks(TRACK_SEARCH);
    expect(catalog.blockedUntil()).toBe(T0 + 60_000);
    clock = T0 + 10_000;
    releaseLonger();
    await longer;
    expect(catalog.blockedUntil()).toBe(T0 + 10_000 + 14_480_000);
    expect(warn.mock.calls).toEqual([
      ["[esoguwrapped] spotify_blocked reason=none wait_s=60"],
      ["[esoguwrapped] spotify_blocked reason=QUOTA_EXCEEDED wait_s=14480"],
    ]);
    for (const [line] of warn.mock.calls) {
      for (const secret of ["tok-abc", CREDENTIALS.clientId, CREDENTIALS.clientSecret, "Tarkan"]) {
        expect(String(line)).not.toContain(secret);
      }
    }
  });

  it("does not log again when a concurrent 429 does not extend the block", async () => {
    let releaseShorter = () => {};
    const shorterGate = new Promise<void>((resolve) => { releaseShorter = resolve; });
    let searches = 0;
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      if (isTokenRequest(input)) return Response.json({ access_token: "tok-abc", expires_in: 3600 });
      searches += 1;
      if (searches === 1) {
        await shorterGate;
        return rateLimited("60");
      }
      return quota("14480");
    });
    const catalog = createSpotifyCatalog(CREDENTIALS, { fetchImpl, now });

    const shorter = catalog.searchArtist("Tarkan");
    await vi.waitFor(() => expect(searches).toBe(1));
    await catalog.searchTracks(TRACK_SEARCH);
    clock = T0 + 10_000;
    releaseShorter();
    await shorter;
    expect(catalog.blockedUntil()).toBe(T0 + 14_480_000);
    expect(warn.mock.calls).toEqual([["[esoguwrapped] spotify_blocked reason=QUOTA_EXCEEDED wait_s=14480"]]);
  });

  it("does not search after a token refresh when another search was blocked meanwhile", async () => {
    let releaseSearch = () => {};
    const searchGate = new Promise<void>((resolve) => { releaseSearch = resolve; });
    let releaseToken = () => {};
    const tokenGate = new Promise<void>((resolve) => { releaseToken = resolve; });
    let tokens = 0;
    let searches = 0;
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      if (isTokenRequest(input)) {
        tokens += 1;
        if (tokens > 1) await tokenGate;
        return Response.json({ access_token: `tok-${tokens}`, expires_in: 3600 });
      }
      searches += 1;
      if (searches === 1) {
        await searchGate;
        return quota("14480");
      }
      return Response.json(ARTIST_BODY);
    });
    const catalog = createSpotifyCatalog(CREDENTIALS, { fetchImpl, now });

    const first = catalog.searchArtist("Tarkan");
    await vi.waitFor(() => expect(searches).toBe(1));
    // Token süresi doldu: ikinci arama yeni token bekliyor, bu sırada ilk arama 429 alıyor.
    clock = T0 + 3_600_000;
    const second = catalog.searchArtist("Sezen Aksu");
    await vi.waitFor(() => expect(tokens).toBe(2));
    releaseSearch();
    expect(await first).toEqual({ status: "unavailable" });
    releaseToken();
    expect(await second).toEqual({ status: "unavailable" });
    expect(searches).toBe(1);
  });

  it("does not fetch a new token for a 401 retry once another search was blocked", async () => {
    let releaseFirst = () => {};
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });
    let tokens = 0;
    let searches = 0;
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      if (isTokenRequest(input)) {
        tokens += 1;
        return Response.json({ access_token: `tok-${tokens}`, expires_in: 3600 });
      }
      searches += 1;
      if (searches === 1) {
        await firstGate;
        return new Response(null, { status: 401 });
      }
      return quota("14480");
    });
    const catalog = createSpotifyCatalog(CREDENTIALS, { fetchImpl, now });

    const first = catalog.searchArtist("Tarkan");
    await vi.waitFor(() => expect(searches).toBe(1));
    // İkinci arama 429 alır; ilk aramanın 401'i engel başladıktan sonra gelir.
    expect(await catalog.searchArtist("Sezen Aksu")).toEqual({ status: "unavailable" });
    expect(catalog.blockedUntil()).toBe(T0 + 14_480_000);
    releaseFirst();
    expect(await first).toEqual({ status: "unavailable" });
    // 401 sonrası yeniden deneme engelde token istemez, arama da yapmaz.
    expect(tokens).toBe(1);
    expect(searches).toBe(2);
  });

  it("reports null for the mock and unavailable catalogs", () => {
    expect(mockCatalog.blockedUntil()).toBeNull();
    expect(unavailableCatalog.blockedUntil()).toBeNull();
  });
});

describe("spotify catalog block in retry mode (re-match)", () => {
  function retry(sleep: (ms: number) => Promise<void>): CatalogRetryOptions {
    return { ...REMATCH_RETRY, sleep };
  }

  it("does not sleep or retry on QUOTA_EXCEEDED", async () => {
    const sleep = vi.fn(async () => {});
    const { fetchImpl, searchCalls } = fakeSpotify([() => quota("14480"), () => Response.json(ARTIST_BODY)]);
    const catalog = createSpotifyCatalog(CREDENTIALS, { fetchImpl, now, retry: retry(sleep) });
    expect(await catalog.searchArtist("Tarkan")).toEqual({ status: "unavailable" });
    expect(searchCalls()).toBe(1);
    expect(sleep).not.toHaveBeenCalled();
    expect(catalog.blockedUntil()).toBe(T0 + 14_480_000);
  });

  it("does not wait even a short Retry-After when the reason is QUOTA_EXCEEDED", async () => {
    const sleep = vi.fn(async () => {});
    const { searchCalls, fetchImpl } = fakeSpotify([() => quota("2"), () => Response.json(ARTIST_BODY)]);
    const catalog = createSpotifyCatalog(CREDENTIALS, { fetchImpl, now, retry: retry(sleep) });
    expect(await catalog.searchArtist("Tarkan")).toEqual({ status: "unavailable" });
    expect(searchCalls()).toBe(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it("does not wait a Retry-After longer than maxDelayMs", async () => {
    const sleep = vi.fn(async () => {});
    const { fetchImpl, searchCalls } = fakeSpotify([() => rateLimited("31"), () => Response.json(ARTIST_BODY)]);
    const catalog = createSpotifyCatalog(CREDENTIALS, { fetchImpl, now, retry: retry(sleep) });
    expect(await catalog.searchArtist("Tarkan")).toEqual({ status: "unavailable" });
    expect(searchCalls()).toBe(1);
    expect(sleep).not.toHaveBeenCalled();
    expect(catalog.blockedUntil()).toBe(T0 + 31_000);
  });

  it("still sleeps and retries a short 429 without blocking", async () => {
    const sleep = vi.fn(async () => {});
    const { fetchImpl, searchCalls } = fakeSpotify([() => rateLimited("2"), () => Response.json(ARTIST_BODY)]);
    const catalog = createSpotifyCatalog(CREDENTIALS, { fetchImpl, now, retry: retry(sleep) });
    expect(await catalog.searchArtist("Tarkan")).toMatchObject({ status: "found" });
    expect(sleep.mock.calls).toEqual([[2_000]]);
    expect(searchCalls()).toBe(2);
    expect(catalog.blockedUntil()).toBeNull();
    expect(warn).not.toHaveBeenCalled();
  });

  it("blocks after the last short 429 when the retries run out", async () => {
    const sleep = vi.fn(async () => {});
    const { fetchImpl, searchCalls } = fakeSpotify([() => rateLimited("2")]);
    const catalog = createSpotifyCatalog(CREDENTIALS, { fetchImpl, now, retry: retry(sleep) });
    expect(await catalog.searchArtist("Tarkan")).toEqual({ status: "unavailable" });
    expect(searchCalls()).toBe(1 + REMATCH_RETRY.retries);
    expect(sleep).toHaveBeenCalledTimes(REMATCH_RETRY.retries);
    expect(catalog.blockedUntil()).toBe(T0 + 2_000);
  });
});
