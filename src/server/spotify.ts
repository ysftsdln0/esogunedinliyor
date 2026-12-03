import "server-only";

import { z } from "zod";
import { getSpotifyCredentials, isMockExternalEnabled } from "./config";
import { COVER_SOURCE_HOST, isAllowedCoverSource } from "./covers";
import { sha256 } from "./crypto";

export interface CatalogArtist {
  spotifyId: string;
  name: string;
  /** Kapak kaynağı (`https://i.scdn.co/image/<hex>`); yalnızca sunucu indirir. */
  imageUrl: string | null;
}

export interface CatalogTrack {
  spotifyId: string;
  title: string;
  /** Spotify'daki birincil (ilk) sanatçı; eşleşme kontrolü için (`artists[0]`). */
  primaryArtist: string | null;
  /** Spotify'ın sırasıyla tüm sanatçılar (Wrapped'ın künye satırıyla karşılaştırılır). */
  artists: string[];
  imageUrl: string | null;
}

export type CatalogLookup<T> =
  | { status: "found"; item: T }
  | { status: "not_found" }
  /** Spotify'a ulaşılamadı, zaman aşımı oldu veya anahtar yok; gönderim yine de sürer. */
  | { status: "unavailable" };

export interface MusicCatalog {
  searchArtist(name: string): Promise<CatalogLookup<CatalogArtist>>;
  searchTrack(title: string, artist: string): Promise<CatalogLookup<CatalogTrack>>;
}

const TOKEN_URL = "https://accounts.spotify.com/api/token";
const SEARCH_URL = "https://api.spotify.com/v1/search";
const TIMEOUT_MS = 4_000;
/** Token süresi dolmadan bu kadar önce yenilenir. */
const TOKEN_REFRESH_MARGIN_MS = 60_000;

const tokenResponse = z.object({ access_token: z.string().min(1), expires_in: z.number().positive() });
const image = z.object({ url: z.string() });

/** Yalnızca Spotify görsel CDN'inden (`https://i.scdn.co/`) gelen kapaklar kabul edilir. */
export const ARTWORK_ORIGIN = `https://${COVER_SOURCE_HOST}`;

/**
 * İzin listesine (`isAllowedCoverSource`: `https://i.scdn.co/image/<hex>`) uyan ilk
 * görsel. Bu adres tarayıcıya gönderilmez; kapağı sunucu indirip `/kapak/<id>` sunar.
 */
export function safeArtworkUrl(images: readonly { url: string }[]): string | null {
  return images.find(({ url }) => isAllowedCoverSource(url))?.url ?? null;
}
const artistSearch = z.object({
  artists: z.object({
    items: z.array(z.object({ id: z.string(), name: z.string(), images: z.array(image).default([]) }).nullable()),
  }),
});
const trackSearch = z.object({
  tracks: z.object({
    items: z.array(z.object({
      id: z.string(),
      name: z.string(),
      artists: z.array(z.object({ name: z.string() })).default([]),
      album: z.object({ images: z.array(image).default([]) }).optional(),
    }).nullable()),
  }),
});

/** Spotify arama sözdizimindeki tırnakları temizler. */
function quoted(value: string): string {
  return `"${value.replaceAll('"', " ").trim()}"`;
}

/**
 * Geçici hatalarda (429, 5xx, ağ/zaman aşımı) yeniden deneme. Gönderim akışı
 * kullanmaz (kullanıcı beklemez, hata `unavailable` olur); yalnızca arka plandaki
 * yeniden eşleştirme (`covers:backfill`) kullanır.
 */
export interface CatalogRetryOptions {
  /** İlk denemeden sonra en fazla kaç kez daha denenir. */
  retries: number;
  /** `Retry-After` yoksa ilk bekleme; her denemede ikiye katlanır. */
  baseDelayMs: number;
  /** Tek beklemenin üst sınırı (`Retry-After` dahil). */
  maxDelayMs: number;
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });

/** `Retry-After` saniye veya HTTP tarihi olabilir; okunamazsa `null`. */
export function retryAfterMs(header: string | null, nowMs: number): number | null {
  if (!header) return null;
  const value = header.trim();
  if (/^\d+$/.test(value)) return Number(value) * 1000;
  const date = Date.parse(value);
  return Number.isNaN(date) ? null : Math.max(0, date - nowMs);
}

function isTransientStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

/**
 * Client credentials akışı: token bellekte önbelleğe alınır, süresi dolmadan
 * yenilenir. Kullanıcı verisine erişilmez; yalnızca katalog araması yapılır.
 */
export function createSpotifyCatalog(
  credentials: { clientId: string; clientSecret: string },
  options: { fetchImpl?: typeof fetch; now?: () => number; retry?: CatalogRetryOptions } = {},
): MusicCatalog {
  const now = options.now ?? Date.now;
  const retry = options.retry ?? null;
  const sleep = retry?.sleep ?? defaultSleep;
  const baseFetch = options.fetchImpl ?? fetch;

  /**
   * `retry` verildiyse geçici hatalarda bekleyip yeniden dener; son yanıtı (veya
   * son ağ hatasını) olduğu gibi döndürür. `retry` yoksa tek istek.
   */
  async function fetchImpl(input: Parameters<typeof fetch>[0], init: () => RequestInit): Promise<Response> {
    const attempts = 1 + (retry?.retries ?? 0);
    for (let attempt = 1; ; attempt += 1) {
      let response: Response;
      try {
        response = await baseFetch(input, init());
      } catch (error) {
        if (!retry || attempt >= attempts) throw error;
        await sleep(Math.min(retry.baseDelayMs * 2 ** (attempt - 1), retry.maxDelayMs));
        continue;
      }
      if (!retry || attempt >= attempts || !isTransientStatus(response.status)) return response;
      const hinted = retryAfterMs(response.headers.get("retry-after"), now());
      await response.body?.cancel().catch(() => {});
      await sleep(Math.min(hinted ?? retry.baseDelayMs * 2 ** (attempt - 1), retry.maxDelayMs));
    }
  }
  let cached: { token: string; expiresAt: number } | null = null;
  let pending: Promise<string | null> | null = null;

  async function requestToken(): Promise<string | null> {
    const basic = Buffer.from(`${credentials.clientId}:${credentials.clientSecret}`).toString("base64");
    const response = await fetchImpl(TOKEN_URL, () => ({
      method: "POST",
      headers: { Authorization: `Basic ${basic}`, "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "client_credentials" }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }));
    if (!response.ok) return null;
    const parsed = tokenResponse.safeParse(await response.json());
    if (!parsed.success) return null;
    cached = { token: parsed.data.access_token, expiresAt: now() + parsed.data.expires_in * 1000 };
    return cached.token;
  }

  async function token(): Promise<string | null> {
    if (cached && cached.expiresAt - TOKEN_REFRESH_MARGIN_MS > now()) return cached.token;
    pending ??= requestToken().catch(() => null).finally(() => { pending = null; });
    return pending;
  }

  async function search(query: string, type: "artist" | "track"): Promise<unknown | null> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const accessToken = await token();
      if (!accessToken) return null;
      const url = new URL(SEARCH_URL);
      url.search = new URLSearchParams({ q: query, type, limit: "1", market: "TR" }).toString();
      const response = await fetchImpl(url, () => ({
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      }));
      if (response.status === 401 && attempt === 0) {
        cached = null;
        continue;
      }
      return response.ok ? response.json() : null;
    }
    return null;
  }

  return {
    async searchArtist(name) {
      try {
        const body = await search(name, "artist");
        if (body === null) return { status: "unavailable" };
        const parsed = artistSearch.safeParse(body);
        if (!parsed.success) return { status: "unavailable" };
        const [item] = parsed.data.artists.items;
        if (!item) return { status: "not_found" };
        return { status: "found", item: { spotifyId: item.id, name: item.name, imageUrl: safeArtworkUrl(item.images) } };
      } catch {
        return { status: "unavailable" };
      }
    },
    async searchTrack(title, artist) {
      try {
        const body = await search(`track:${quoted(title)} artist:${quoted(artist)}`, "track");
        if (body === null) return { status: "unavailable" };
        const parsed = trackSearch.safeParse(body);
        if (!parsed.success) return { status: "unavailable" };
        const [item] = parsed.data.tracks.items;
        if (!item) return { status: "not_found" };
        return {
          status: "found",
          item: {
            spotifyId: item.id,
            title: item.name,
            primaryArtist: item.artists[0]?.name ?? null,
            artists: item.artists.map(({ name }) => name),
            imageUrl: safeArtworkUrl(item.album?.images ?? []),
          },
        };
      } catch {
        return { status: "unavailable" };
      }
    },
  };
}

/** Anahtar tanımlı değilse her arama `unavailable` döner; gönderim kapaksız sürer. */
export const unavailableCatalog: MusicCatalog = {
  async searchArtist() { return { status: "unavailable" }; },
  async searchTrack() { return { status: "unavailable" }; },
};

function mockId(kind: string, value: string): string {
  return `mock${kind}${sha256(value.toLocaleLowerCase("tr")).toString("hex").slice(0, 16)}`;
}

/** Sahte kapak kaynağı: izin listesine uyan, ağda hiç istenmeyen deterministik adres. */
function mockImageUrl(value: string): string {
  return `${ARTWORK_ORIGIN}/image/${sha256(`mock-cover:${value}`).toString("hex").slice(0, 40)}`;
}

/**
 * Sahte katalog: ağ kullanmaz, adı olduğu gibi döndürür. Kapak adresi sahte
 * indiriciyle (`mockCoverFetcher`) eşleşir; ikisi de ağa çıkmaz.
 */
export const mockCatalog: MusicCatalog = {
  async searchArtist(name) {
    const spotifyId = mockId("artist", name);
    return { status: "found", item: { spotifyId, name: name.trim(), imageUrl: mockImageUrl(spotifyId) } };
  },
  async searchTrack(title, artist) {
    const spotifyId = mockId("track", `${title}\0${artist}`);
    return {
      status: "found",
      item: {
        spotifyId,
        title: title.trim(),
        primaryArtist: artist.trim(),
        artists: [artist.trim()],
        imageUrl: mockImageUrl(spotifyId),
      },
    };
  },
};

const globalCatalog = globalThis as typeof globalThis & { wrappedSpotifyCatalog?: MusicCatalog };

/** Yeniden eşleştirmenin geçici hata politikası: 4 ek deneme, en fazla 30 sn bekleme. */
export const REMATCH_RETRY: Omit<CatalogRetryOptions, "sleep"> = { retries: 4, baseDelayMs: 1_000, maxDelayMs: 30_000 };

/**
 * Yeniden eşleştirme (`covers:backfill`) için katalog. Gönderim akışından farklı
 * olarak 429/5xx/ağ hatalarında `Retry-After`'a uyarak bekleyip yeniden dener.
 * Spotify anahtarı yoksa (ve sahte mod kapalıysa) `null`: eşleştirme yapılamaz.
 */
export function getRematchCatalog(): MusicCatalog | null {
  if (isMockExternalEnabled()) return mockCatalog;
  const credentials = getSpotifyCredentials();
  return credentials ? createSpotifyCatalog(credentials, { retry: REMATCH_RETRY }) : null;
}

export function getMusicCatalog(): MusicCatalog {
  if (isMockExternalEnabled()) return mockCatalog;
  const credentials = getSpotifyCredentials();
  if (!credentials) return unavailableCatalog;
  globalCatalog.wrappedSpotifyCatalog ??= createSpotifyCatalog(credentials);
  return globalCatalog.wrappedSpotifyCatalog;
}
