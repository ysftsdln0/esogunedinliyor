import "server-only";

import { z } from "zod";
import { getSpotifyCredentials, isMockExternalEnabled } from "./config";
import { COVER_SOURCE_HOST, isAllowedCoverSource } from "./covers";
import { sha256 } from "./crypto";
import { logNotice } from "./log";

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

/**
 * Şarkı araması. `fielded`: `track:"<ad>" artist:"<sanatçı>"` (alan süzgeçli);
 * `text`: `<ad> <sanatçı>` serbest metin (boşluk/yazım farkını Spotify tolere eder).
 */
export interface TrackSearch {
  kind: "fielded" | "text";
  title: string;
  artist: string;
}

/** Bir şarkı aramasında Spotify'dan alınan en fazla aday sayısı. */
export const TRACK_SEARCH_LIMIT = 5;

export interface MusicCatalog {
  searchArtist(name: string): Promise<CatalogLookup<CatalogArtist>>;
  /** Spotify'ın sırasıyla en fazla `TRACK_SEARCH_LIMIT` aday; boş liste `not_found`. */
  searchTracks(search: TrackSearch): Promise<CatalogLookup<CatalogTrack[]>>;
  /**
   * Spotify `429` sonrası engel bitişi (epoch ms); engel yoksa `null`. Engel
   * sürerken her arama ağa çıkmadan `unavailable` döner. Salt okunur.
   */
  blockedUntil(): number | null;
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

/** Arama metni (`q`): alan süzgeçli veya serbest metin. */
export function trackSearchQuery({ kind, title, artist }: TrackSearch): string {
  if (kind === "fielded") return `track:${quoted(title)} artist:${quoted(artist)}`;
  return `${title} ${artist}`.replaceAll('"', " ").replace(/\s+/gu, " ").trim();
}

/** `429` yanıtında `Retry-After` yoksa engel süresi. */
export const SPOTIFY_BLOCK_DEFAULT_MS = 30_000;
/** Engel süresi bu aralığa sıkıştırılır (geçmiş tarih veya `0` en az 1 sn; en fazla 24 saat). */
export const SPOTIFY_BLOCK_MIN_MS = 1_000;
export const SPOTIFY_BLOCK_MAX_MS = 24 * 60 * 60_000;
/** Spotify'ın geliştirici hesabı kotası dolduğunda `error.reason` değeri. */
export const SPOTIFY_QUOTA_EXCEEDED = "QUOTA_EXCEEDED";

const rateLimitBody = z.object({ error: z.object({ reason: z.string() }) });

/** `429` gövdesindeki `error.reason`; gövde JSON değilse veya okunamazsa `null`. */
async function rateLimitReason(response: Response): Promise<string | null> {
  try {
    const parsed = rateLimitBody.safeParse(JSON.parse(await response.text()));
    return parsed.success ? parsed.data.error.reason : null;
  } catch {
    return null;
  }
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
  /**
   * Tek beklemenin üst sınırı. `Retry-After` bundan uzunsa veya neden
   * `QUOTA_EXCEEDED` ise beklenmez, yeniden denenmez: katalog engellenir.
   */
  maxDelayMs: number;
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });

const HTTP_DAY = "(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)";
const HTTP_LONG_DAY = "(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)";
const HTTP_MONTH = "(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)";
const HTTP_TIME = "\\d{2}:\\d{2}:\\d{2}";
/**
 * HTTP tarihi (RFC 9110 §5.6.7): IMF-fixdate (`Sun, 06 Nov 1994 08:49:37 GMT`)
 * veya eski RFC 850 biçimi (`Sunday, 06-Nov-94 08:49:37 GMT`). asctime biçimi
 * saat dilimi taşımadığından kabul edilmez.
 */
const HTTP_DATE = new RegExp(
  `^(?:${HTTP_DAY}, \\d{2} ${HTTP_MONTH} \\d{4} ${HTTP_TIME} GMT|${HTTP_LONG_DAY}, \\d{2}-${HTTP_MONTH}-\\d{2} ${HTTP_TIME} GMT)$`,
  "u",
);

/**
 * `Retry-After`: negatif olmayan tam sayı saniye veya HTTP tarihi. Başka her
 * değer (`1.5`, `-1`, serbest tarih metni) okunamaz sayılır: `null` (engel
 * varsayılan süreyle uygulanır).
 */
export function retryAfterMs(header: string | null, nowMs: number): number | null {
  if (!header) return null;
  const value = header.trim();
  if (/^\d+$/u.test(value)) return Number(value) * 1000;
  if (!HTTP_DATE.test(value)) return null;
  const date = Date.parse(value);
  return Number.isNaN(date) ? null : Math.max(0, date - nowMs);
}

/**
 * Client credentials akışı: token bellekte önbelleğe alınır, süresi dolmadan
 * yenilenir. Kullanıcı verisine erişilmez; yalnızca katalog araması yapılır.
 *
 * Kota koruması: token veya arama ucundan gelen her `429` katalogu
 * `Retry-After` kadar (yoksa 30 sn; 1 sn–24 saat aralığında) engeller. Engel
 * sürerken aramalar token isteği dahil hiç ağa çıkmadan `unavailable` döner.
 * Spotify'ın geliştirme modu kotası geliştirici hesabı başınadır; engelde
 * istek göndermeye devam etmek yalnızca kotayı yakar. Her yeni engel bir kez,
 * eşzamanlı daha uzun bir `429` engeli uzatınca yeniden günlüğe yazılır
 * (`spotify_blocked`: neden ve kalan bekleme saniyesi).
 * Yeniden deneme modunda kısa `429` (bekleme ≤ `maxDelayMs`) beklenip yeniden
 * denenir; `QUOTA_EXCEEDED` veya daha uzun bekleme beklenmeden engellenir.
 */
export function createSpotifyCatalog(
  credentials: { clientId: string; clientSecret: string },
  options: { fetchImpl?: typeof fetch; now?: () => number; retry?: CatalogRetryOptions } = {},
): MusicCatalog {
  const now = options.now ?? Date.now;
  const retry = options.retry ?? null;
  const sleep = retry?.sleep ?? defaultSleep;
  const baseFetch = options.fetchImpl ?? fetch;
  /** Engel bitişi (epoch ms); geçmişteyse engel yok. */
  let blockedUntilMs = 0;

  const isBlocked = () => now() < blockedUntilMs;

  /**
   * Engeli uzatır (kısaltmaz). Engelsiz durumdan geçişte ve eşzamanlı daha uzun
   * bir `429` engeli en az `SPOTIFY_BLOCK_MIN_MS` uzattığında günlüğe yazar;
   * `wait_s` her zaman engelin o andan kalan toplam süresidir. Token, anahtar
   * veya aranan ad günlüğe yazılmaz.
   */
  function block(hintedMs: number | null, reason: string | null): void {
    const current = now();
    const waitMs = Math.min(Math.max(hintedMs ?? SPOTIFY_BLOCK_DEFAULT_MS, SPOTIFY_BLOCK_MIN_MS), SPOTIFY_BLOCK_MAX_MS);
    const isNew = blockedUntilMs <= current;
    const extendsBlock = !isNew && current + waitMs - blockedUntilMs >= SPOTIFY_BLOCK_MIN_MS;
    blockedUntilMs = Math.max(blockedUntilMs, current + waitMs);
    if (isNew || extendsBlock) {
      logNotice("spotify_blocked", { reason, wait_s: Math.ceil((blockedUntilMs - current) / 1000) });
    }
  }

  /**
   * `retry` verildiyse geçici hatalarda bekleyip yeniden dener; son yanıtı (veya
   * son ağ hatasını) olduğu gibi döndürür. `retry` yoksa tek istek. Yeniden
   * denenmeyen her `429` katalogu engeller (bkz. `block`).
   */
  async function fetchImpl(input: Parameters<typeof fetch>[0], init: () => RequestInit): Promise<Response> {
    const attempts = 1 + (retry?.retries ?? 0);
    for (let attempt = 1; ; attempt += 1) {
      const backoffMs = retry ? Math.min(retry.baseDelayMs * 2 ** (attempt - 1), retry.maxDelayMs) : 0;
      let response: Response;
      try {
        response = await baseFetch(input, init());
      } catch (error) {
        if (!retry || attempt >= attempts) throw error;
        await sleep(backoffMs);
        continue;
      }
      if (response.status === 429) {
        const hinted = retryAfterMs(response.headers.get("retry-after"), now());
        const reason = await rateLimitReason(response);
        const waitMs = retry && attempt < attempts && reason !== SPOTIFY_QUOTA_EXCEEDED
          && (hinted === null || hinted <= retry.maxDelayMs)
          ? hinted ?? backoffMs
          : null;
        if (waitMs === null) {
          block(hinted, reason);
          return response;
        }
        await sleep(waitMs);
        continue;
      }
      if (!retry || attempt >= attempts || response.status < 500) return response;
      await response.body?.cancel().catch(() => {});
      await sleep(backoffMs);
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

  async function search(query: string, type: "artist" | "track", limit: number): Promise<unknown | null> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      // Engel sürerken (başka bir istekte `429` gelmiş olabilir) token dahil hiçbir istek gitmez.
      if (isBlocked()) return null;
      const accessToken = await token();
      if (!accessToken || isBlocked()) return null;
      const url = new URL(SEARCH_URL);
      url.search = new URLSearchParams({ q: query, type, limit: String(limit), market: "TR" }).toString();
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
    blockedUntil: () => (isBlocked() ? blockedUntilMs : null),
    async searchArtist(name) {
      if (isBlocked()) return { status: "unavailable" };
      try {
        const body = await search(name, "artist", 1);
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
    async searchTracks(query) {
      if (isBlocked()) return { status: "unavailable" };
      try {
        const body = await search(trackSearchQuery(query), "track", TRACK_SEARCH_LIMIT);
        if (body === null) return { status: "unavailable" };
        const parsed = trackSearch.safeParse(body);
        if (!parsed.success) return { status: "unavailable" };
        const items = parsed.data.tracks.items
          .filter((item) => item !== null)
          .slice(0, TRACK_SEARCH_LIMIT)
          .map((item): CatalogTrack => ({
            spotifyId: item.id,
            title: item.name,
            primaryArtist: item.artists[0]?.name ?? null,
            artists: item.artists.map(({ name }) => name),
            imageUrl: safeArtworkUrl(item.album?.images ?? []),
          }));
        return items.length > 0 ? { status: "found", item: items } : { status: "not_found" };
      } catch {
        return { status: "unavailable" };
      }
    },
  };
}

/** Anahtar tanımlı değilse her arama `unavailable` döner; gönderim kapaksız sürer. */
export const unavailableCatalog: MusicCatalog = {
  async searchArtist() { return { status: "unavailable" }; },
  async searchTracks() { return { status: "unavailable" }; },
  blockedUntil: () => null,
};

function mockId(kind: string, value: string): string {
  return `mock${kind}${sha256(value.toLocaleLowerCase("tr")).toString("hex").slice(0, 16)}`;
}

/** Sahte kapak kaynağı: izin listesine uyan, ağda hiç istenmeyen deterministik adres. */
function mockImageUrl(value: string): string {
  return `${ARTWORK_ORIGIN}/image/${sha256(`mock-cover:${value}`).toString("hex").slice(0, 40)}`;
}

/**
 * Sahte katalog: ağ kullanmaz, adı olduğu gibi döndürür (şarkıda yalnızca alan
 * süzgeçli arama sonuç verir). Kapak adresi sahte indiriciyle (`mockCoverFetcher`)
 * eşleşir; ikisi de ağa çıkmaz.
 */
export const mockCatalog: MusicCatalog = {
  async searchArtist(name) {
    const spotifyId = mockId("artist", name);
    return { status: "found", item: { spotifyId, name: name.trim(), imageUrl: mockImageUrl(spotifyId) } };
  },
  async searchTracks({ kind, title, artist }) {
    // Serbest metin araması hiç sonuç döndürmez: e2e/MOCK akışı deterministik kalır.
    if (kind === "text") return { status: "not_found" };
    const spotifyId = mockId("track", `${title}\0${artist}`);
    return {
      status: "found",
      item: [{
        spotifyId,
        title: title.trim(),
        primaryArtist: artist.trim(),
        artists: [artist.trim()],
        imageUrl: mockImageUrl(spotifyId),
      }],
    };
  },
  blockedUntil: () => null,
};

const globalCatalog = globalThis as typeof globalThis & { wrappedSpotifyCatalog?: MusicCatalog };

/**
 * Yeniden eşleştirmenin geçici hata politikası: 4 ek deneme, en fazla 30 sn
 * bekleme. Daha uzun `Retry-After` veya `QUOTA_EXCEEDED` beklenmez: katalog
 * engellenir ve eşleştirme durur (bkz. `rematchSpotify`).
 */
export const REMATCH_RETRY: Omit<CatalogRetryOptions, "sleep"> = { retries: 4, baseDelayMs: 1_000, maxDelayMs: 30_000 };

/**
 * Yeniden eşleştirme (`covers:backfill`) için katalog. Gönderim akışından farklı
 * olarak 5xx/ağ hatalarında ve kısa 429'da (`Retry-After` ≤ 30 sn) bekleyip
 * yeniden dener. Önbelleksizdir: her satır Spotify'da güncel hâliyle aranır.
 * Spotify anahtarı yoksa (ve sahte mod kapalıysa) `null`: eşleştirme yapılamaz.
 */
export function getRematchCatalog(): MusicCatalog | null {
  if (isMockExternalEnabled()) return mockCatalog;
  const credentials = getSpotifyCredentials();
  return credentials ? createSpotifyCatalog(credentials, { retry: REMATCH_RETRY }) : null;
}

/**
 * Önizleme ve gönderimin katalog tekili: Spotify engeli (`blockedUntil`) süreç
 * genelinde paylaşılır. İkisi de bunu `cachedCatalog` ile ortak önbellekten kullanır.
 */
export function getMusicCatalog(): MusicCatalog {
  if (isMockExternalEnabled()) return mockCatalog;
  const credentials = getSpotifyCredentials();
  if (!credentials) return unavailableCatalog;
  globalCatalog.wrappedSpotifyCatalog ??= createSpotifyCatalog(credentials);
  return globalCatalog.wrappedSpotifyCatalog;
}
