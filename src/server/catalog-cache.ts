import "server-only";

import { ExpiringLru } from "./bounded";
import { normalizeName } from "./normalize";
import type { CatalogArtist, CatalogLookup, CatalogTrack, MusicCatalog, TrackSearch } from "./spotify";

/**
 * Spotify arama sonuçlarının süreç içi önbellek ömrü ve boyutu. Katalog verisi
 * (sanatçı/şarkı adı, Spotify kimliği, kapak adresi) gün içinde pek değişmez;
 * Spotify'ın geliştirme modu kotası geliştirici hesabı başına paylaşıldığından
 * bulundu ve bulunamadı sonuçları 24 saat tutulur. `unavailable` hiç tutulmaz.
 */
export const CATALOG_LOOKUP_TTL_MS = 24 * 60 * 60_000;
export const CATALOG_LOOKUP_MAX_ENTRIES = 5_000;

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
 * Ham arama sonucu saklanır: sanatçıda normalize ad, şarkıda arama türü +
 * normalize ad + normalize sanatçı başına. Kabul kuralları (`acceptArtist`,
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
    return this.artists.lookup(normalizeName(name), run);
  }

  tracks(search: TrackSearch, run: () => Promise<CatalogLookup<CatalogTrack[]>>): Promise<CatalogLookup<CatalogTrack[]>> {
    const key = `${search.kind}\u0000${normalizeName(search.title)}\u0000${normalizeName(search.artist)}`;
    return this.trackSearches.lookup(key, run);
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
