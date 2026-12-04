import "server-only";

import { ExpiringLru } from "./bounded";
import {
  trackSearchQuery, type CatalogArtist, type CatalogLookup, type CatalogTrack, type MusicCatalog, type TrackSearch,
} from "./spotify";

/**
 * Spotify arama sonuçlarının süreç içi önbellek ömrü ve boyutu. Katalog verisi
 * (sanatçı/şarkı adı, Spotify kimliği, kapak adresi) gün içinde pek değişmez;
 * Spotify'ın geliştirme modu kotası geliştirici hesabı başına paylaşıldığından
 * bulundu ve bulunamadı sonuçları 24 saat tutulur. `unavailable` hiç tutulmaz.
 */
export const CATALOG_LOOKUP_TTL_MS = 24 * 60 * 60_000;
export const CATALOG_LOOKUP_MAX_ENTRIES = 5_000;

/**
 * Önbellek anahtarı için Spotify'a giden metnin katlanmış hâli: yalnızca Unicode
 * NFC, Türkçe küçük harf ve boşluk (art arda boşluklar tek boşluk, baş/son atılır).
 * Aksan, noktalama ve `(feat. …)` korunur: `Sam` ile `Şam`, `X (feat. Y)` ile `X`
 * Spotify'a farklı metin olarak gider, aynı anahtarı paylaşmamalı.
 */
export function catalogCacheText(value: string): string {
  return value.normalize("NFC").toLocaleLowerCase("tr").replace(/\s+/gu, " ").trim();
}

/** Tek türün (sanatçı veya şarkı) aramaları: LRU + uçuştaki aramaların paylaşımı. */
class CachedLookups<T> {
  private readonly lru: ExpiringLru<CatalogLookup<T>>;
  private readonly inFlight = new Map<string, Promise<CatalogLookup<T>>>();

  constructor(options: { ttlMs: number; maxEntries: number; now?: () => number }) {
    this.lru = new ExpiringLru(options);
  }

  get size(): number {
    return this.lru.size;
  }

  lookup(key: string, run: () => Promise<CatalogLookup<T>>): Promise<CatalogLookup<T>> {
    const hit = this.lru.get(key);
    if (hit) return Promise.resolve(hit);
    const pending = this.inFlight.get(key);
    if (pending) return pending;
    const promise = run()
      .catch((): CatalogLookup<T> => ({ status: "unavailable" }))
      .then((result) => {
        this.inFlight.delete(key);
        if (result.status !== "unavailable") this.lru.set(key, result);
        return result;
      });
    this.inFlight.set(key, promise);
    return promise;
  }
}

/**
 * Spotify aramalarının süreç içi önbelleği (katalog verisi; kişisel veri değil).
 * Ham arama sonucu, Spotify'a giden metin başına saklanır (`catalogCacheText`):
 * sanatçıda aranan ad, şarkıda arama türü + arama metni (`trackSearchQuery`). Kabul kuralları (`acceptArtist`,
 * `findCatalogTrack`) ham metne bağlı olduğundan her istekte önbellekten sonra
 * uygulanır. Aynı anahtar için uçuştaki arama paylaşılır; sonuç (bulundu veya
 * bulunamadı) arama bitince, çağıran çoktan dönmüş olsa bile yazılır.
 * `unavailable` önbelleğe alınmaz (bir sonraki istek yeniden dener).
 */
export class CatalogLookupCache {
  private readonly artists: CachedLookups<CatalogArtist>;
  private readonly trackSearches: CachedLookups<CatalogTrack[]>;

  constructor(options: { ttlMs?: number; maxEntries?: number; now?: () => number } = {}) {
    const lru = {
      ttlMs: options.ttlMs ?? CATALOG_LOOKUP_TTL_MS,
      maxEntries: options.maxEntries ?? CATALOG_LOOKUP_MAX_ENTRIES,
      now: options.now,
    };
    this.artists = new CachedLookups(lru);
    this.trackSearches = new CachedLookups(lru);
  }

  get size(): number {
    return this.artists.size + this.trackSearches.size;
  }

  artist(name: string, run: () => Promise<CatalogLookup<CatalogArtist>>): Promise<CatalogLookup<CatalogArtist>> {
    return this.artists.lookup(catalogCacheText(name), run);
  }

  tracks(search: TrackSearch, run: () => Promise<CatalogLookup<CatalogTrack[]>>): Promise<CatalogLookup<CatalogTrack[]>> {
    return this.trackSearches.lookup(`${search.kind}\u0000${catalogCacheText(trackSearchQuery(search))}`, run);
  }
}

/**
 * `catalog`'u önbellek üzerinden kullanan katalog: önbellekte olan veya uçuşta
 * olan arama `catalog`'a hiç gitmez. Engel bilgisi (`blockedUntil`) olduğu gibi
 * iletilir; engel sürerken önbellekteki sonuçlar yine döner.
 */
export function cachedCatalog(catalog: MusicCatalog, cache: CatalogLookupCache): MusicCatalog {
  return {
    searchArtist: (name) => cache.artist(name, () => catalog.searchArtist(name)),
    searchTracks: (search) => cache.tracks(search, () => catalog.searchTracks(search)),
    blockedUntil: () => catalog.blockedUntil(),
  };
}

const globalCache = globalThis as typeof globalThis & { wrappedSpotifyLookupCache?: CatalogLookupCache };

/**
 * Süreç geneli önbellek: kontrol ekranı önizlemesi ve gönderim aynı önbelleği
 * kullanır, böylece kontrol ekranında aranan ad gönderimde yeniden aranmaz.
 * Yeniden eşleştirme (`covers:backfill`) bunu kullanmaz.
 */
export function getCatalogLookupCache(): CatalogLookupCache {
  globalCache.wrappedSpotifyLookupCache ??= new CatalogLookupCache();
  return globalCache.wrappedSpotifyLookupCache;
}
