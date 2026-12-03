import "server-only";

import { and, eq, inArray, or } from "drizzle-orm";
import { z } from "zod";
import { MAX_LIST_ITEMS, type CoverPreviewResult } from "../lib/upload-contract";
import { ExpiringLru, TrySemaphore } from "./bounded";
import {
  acceptArtist, artistPartsNorm, findCatalogTrack, findLocalArtist, findLocalTrack, hasTrailingEllipsis,
} from "./canonical";
import { getKvkkController } from "./config";
import {
  coverPath, createCoverQueue, findMissingCovers, runCoverJob,
  type CoverFetcher, type CoverJobOutcome, type CoverQueue,
} from "./covers";
import type { Db } from "./db";
import { logError } from "./log";
import { takeCoverPreviewToken, type TokenBucketLimiter } from "./memory-rate-limit";
import { normalizeName } from "./normalize";
import {
  findPreviewCoverPaths, previewKeyString, runPreviewCoverJob, type PreviewCoverKey,
} from "./preview-covers";
import { consumeRateLimit, rateLimitSubject, type RateLimitCaps } from "./rate-limit";
import { coverImages } from "./schema";
import type { CatalogArtist, CatalogLookup, CatalogTrack, MusicCatalog, TrackSearch } from "./spotify";
import { nameSchema, waitAtMost } from "./upload";

/**
 * Kontrol ekranındaki kapak önizlemesi.
 *
 * Tarayıcı yalnızca adları gönderir ve yalnızca aynı origin `/kapak/<id>` veya
 * `/kapak/onizleme/<id>` yollarını alır; Spotify'a veya `i.scdn.co`'ya hiç bağlanmaz,
 * Spotify adresi veya kimliği istemciye gitmez.
 *
 * Katalog kararı: önizleme HİÇBİR ZAMAN `artists` / `tracks` satırı yaratmaz.
 * Kataloğu yalnızca ALTCHA'dan geçen gönderim büyütür; böylece yarım yazılmış adlar
 * veya betikli istekler, sonraki gönderimlerin yerel eşleşmesini (trigram ≥ 0.85)
 * yönlendiren benzer satırlar ekleyemez.
 *
 * - Yerel katalogda varsa (`findLocalArtist` / `findLocalTrack`, gönderimle aynı
 *   eşleşme): o satırın kalıcı kapağı `/kapak/<id>`. Kapak eksikse indirilir; bu,
 *   gönderimin de göreceği kapaktır.
 * - Yerelde yoksa Spotify'da aranır (gönderimle aynı kabul eşiği). Bulunursa kapak
 *   ayrı, süreli önbelleğe (`cover_previews`, 24 saat) `(tür, spotify_id)` ile yazılır
 *   ve `/kapak/onizleme/<id>` döner. Gönderim bu önbelleği kullanmaz; satırı ve
 *   kalıcı kapağı her zamanki gibi kendisi yaratır.
 * - Şarkının sanatçısı için ayrıca sanatçı araması yapılmaz: şarkı araması sanatçı
 *   adıyla yapılır ve sonuç sanatçı benzerliğiyle doğrulanır (`findCatalogTrack`:
 *   alan süzgeçli arama, kabul edilen aday yoksa serbest metin araması). Bir istek
 *   en fazla 10 ad (5 sanatçı + 5 şarkı) ve en fazla 15 Spotify araması demektir.
 * - Bulunamadı, Spotify'a ulaşılamadı, süre doldu, sınır veya meşguliyet: `null`.
 *
 * Kaynak koruması:
 * - Ani yük: IP (IPv6'da /64) başına dakikada 20 istek (`COVER_PREVIEW_BURST`).
 * - Saatlik bütçe: istek değil ad sayısı düşer (`RATE_LIMITS.cover_preview`).
 * - Süreç başına en fazla `COVER_PREVIEW_CONCURRENCY` önizleme aynı anda işlenir;
 *   dolunca istek beklemeden `null`'larla döner (bağlantı havuzu tükenmez).
 * - Spotify aramaları ~5 dk süreç içi LRU'da tutulur (bulunamadı dahil); aynı veya
 *   yarım yazılıp tekrarlanan adlar Spotify'a yeniden gitmez. Bütçeyi aşan arama
 *   arka planda biter ve sonucu yine LRU'ya yazılır.
 * - Kapaklar ayrı, küçük bir kuyrukla indirilir (`PREVIEW_COVER_CONCURRENCY`,
 *   `PREVIEW_COVER_MAX_PENDING`); gönderimlerin kapak kuyruğunu doldurmaz. Kuyruk
 *   doluysa indirme atlanır, o sıra `null` kalır.
 * - Hiçbir veritabanı transaction'ı veya kilidi Spotify beklemesi boyunca tutulmaz.
 */

/**
 * Önizlemenin toplam süre bütçesi (Spotify araması + kapak indirme). Bitmeyen
 * kapak indirmesi `waitUntil` ile yanıttan sonra tamamlanır; o sıra bu yanıtta
 * `null` döner. Tek Spotify isteği ve tek kapak indirmesi ayrıca 4 sn ile sınırlıdır.
 */
export const COVER_PREVIEW_BUDGET_MS = 4_000;
/** Süreç başına aynı anda işlenen en fazla önizleme isteği. */
export const COVER_PREVIEW_CONCURRENCY = 4;
/** Önizleme kapak kuyruğu: aynı anda en fazla 2 indirme, sırada en fazla 50 hedef. */
export const PREVIEW_COVER_CONCURRENCY = 2;
export const PREVIEW_COVER_MAX_PENDING = 50;
/** Spotify arama sonuçlarının süreç içi önbellek ömrü ve boyutu. */
export const CATALOG_LOOKUP_TTL_MS = 5 * 60_000;
export const CATALOG_LOOKUP_MAX_ENTRIES = 5_000;

export const coverPreviewSchema = z.object({
  artists: z.array(nameSchema).max(MAX_LIST_ITEMS),
  tracks: z.array(z.object({ title: nameSchema, artist: nameSchema })).max(MAX_LIST_ITEMS),
});

export type CoverPreviewInput = z.output<typeof coverPreviewSchema>;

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
 * Aynı anahtar için uçuştaki arama paylaşılır; sonuç (bulundu veya bulunamadı)
 * arama bitince, yanıt çoktan dönmüş olsa bile LRU'ya yazılır. `unavailable`
 * önbelleğe alınmaz (bir sonraki istek yeniden dener). Şarkılarda ham arama
 * sonucu (aday listesi) arama türü ve normalize sorgu başına saklanır: kabul
 * (`acceptTrack`) ham başlığa ve ham sanatçı metnine bağlı olduğundan her
 * istekte önbellekten sonra uygulanır.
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

  artist(norm: string, run: () => Promise<CatalogLookup<CatalogArtist>>): Promise<CatalogLookup<CatalogArtist>> {
    return this.artists.lookup(norm, run);
  }

  tracks(search: TrackSearch, run: () => Promise<CatalogLookup<CatalogTrack[]>>): Promise<CatalogLookup<CatalogTrack[]>> {
    const key = `${search.kind}\u0000${normalizeName(search.title)}\u0000${normalizeName(search.artist)}`;
    return this.trackSearches.lookup(key, run);
  }
}

const globalPreview = globalThis as typeof globalThis & {
  wrappedCoverPreviewSlots?: TrySemaphore;
  wrappedCoverPreviewQueue?: CoverQueue;
  wrappedCatalogLookupCache?: CatalogLookupCache;
};

function previewSlots(): TrySemaphore {
  globalPreview.wrappedCoverPreviewSlots ??= new TrySemaphore(COVER_PREVIEW_CONCURRENCY);
  return globalPreview.wrappedCoverPreviewSlots;
}

/** Önizlemenin kendi kapak kuyruğu (gönderimlerin `getCoverQueue`'sundan ayrı). */
export function getPreviewCoverQueue(): CoverQueue {
  globalPreview.wrappedCoverPreviewQueue ??= createCoverQueue({
    concurrency: PREVIEW_COVER_CONCURRENCY,
    maxPending: PREVIEW_COVER_MAX_PENDING,
  });
  return globalPreview.wrappedCoverPreviewQueue;
}

function catalogLookupCache(): CatalogLookupCache {
  globalPreview.wrappedCatalogLookupCache ??= new CatalogLookupCache();
  return globalPreview.wrappedCatalogLookupCache;
}

export interface CoverPreviewContext {
  db: Db;
  now: Date;
  /** `getClientIp` çıktısı; sınırlarda yalnızca HMAC'lenmiş konu (`rateLimitSubject`) kullanılır. */
  ip: string;
  catalog: MusicCatalog;
  covers: CoverFetcher;
  /** Varsayılan `getPreviewCoverQueue()`. */
  coverQueue?: CoverQueue;
  /** Bütçede bitmeyen kapak indirmelerini platforma bırakır (Next `after`). */
  waitUntil?: (work: Promise<unknown>) => void;
  /** Varsayılan `COVER_PREVIEW_BUDGET_MS`. */
  budgetMs?: number;
  rateLimitCaps?: RateLimitCaps;
  /** Varsayılan süreç geneli `COVER_PREVIEW_BURST` kovası. */
  burstLimiter?: TokenBucketLimiter;
  /** Varsayılan süreç geneli `COVER_PREVIEW_CONCURRENCY` semaforu. */
  slots?: TrySemaphore;
  /** Varsayılan süreç geneli Spotify arama önbelleği. */
  lookupCache?: CatalogLookupCache;
}

const NO_COVERS: CoverPreviewResult = { artists: [], tracks: [] };

interface ArtistRequest {
  name: string;
  norm: string;
}

interface TrackRequest {
  title: string;
  titleNorm: string;
  artist: string;
  artistNorm: string;
}

/**
 * Aynı satır sayılma anahtarı. Kabul (`acceptTrack`) ham metne de bağlıdır:
 * künyenin sanatçıları (ayraçlar) ve başlığın `...`/`…` ile kısaltılıp
 * kısaltılmadığı da anahtardadır; normalize ad aynı olsa bile bunlar farklı
 * satırlar ayrı değerlendirilir.
 */
function trackKey(title: string, artist: string): string {
  const parts = artistPartsNorm(artist).join("\u0001");
  const ellipsis = hasTrailingEllipsis(title) ? "1" : "0";
  return `${normalizeName(title)}\u0000${normalizeName(artist)}\u0000${parts}\u0000${ellipsis}`;
}

/** Farklı adlar (normalize); hız sınırında bunların sayısı düşer. */
function distinctRequests(input: CoverPreviewInput) {
  const artists = new Map<string, ArtistRequest>();
  for (const name of input.artists) {
    const norm = normalizeName(name);
    if (!artists.has(norm)) artists.set(norm, { name, norm });
  }
  const tracks = new Map<string, TrackRequest>();
  for (const { title, artist } of input.tracks) {
    const key = trackKey(title, artist);
    if (!tracks.has(key)) tracks.set(key, { title, titleNorm: normalizeName(title), artist, artistNorm: normalizeName(artist) });
  }
  return { artists, tracks };
}

/** Bir adın kapak kaynağı: yerel satır (kalıcı kapak) veya Spotify sonucu (önizleme önbelleği). */
type Source =
  | { type: "local"; kind: "artist" | "track"; refId: string }
  | { type: "preview"; key: PreviewCoverKey; sourceUrl: string }
  | null;

const TIMED_OUT = Symbol("timed_out");

async function storedCoverPaths(db: Pick<Db, "select">, ids: { artistIds: string[]; trackIds: string[] }) {
  const scopes = [
    ids.artistIds.length > 0 ? and(eq(coverImages.kind, "artist"), inArray(coverImages.refId, ids.artistIds)) : undefined,
    ids.trackIds.length > 0 ? and(eq(coverImages.kind, "track"), inArray(coverImages.refId, ids.trackIds)) : undefined,
  ].filter((scope) => scope !== undefined);
  if (scopes.length === 0) return new Map<string, string>();
  const rows = await db.select({ id: coverImages.id, kind: coverImages.kind, refId: coverImages.refId })
    .from(coverImages).where(or(...scopes));
  return new Map(rows.map(({ id, kind, refId }) => [`${kind}:${refId}`, coverPath(id)]));
}

function sourceKey(source: NonNullable<Source>): string {
  return source.type === "local" ? `local:${source.kind}:${source.refId}` : `preview:${previewKeyString(source.key)}`;
}

/**
 * Adları kapak kaynaklarına çözer, eksik kapakları önizleme kuyruğuna koyar ve
 * kalan bütçe kadar bekler. Veritabanı okumaları sıralı (tek bağlantı), Spotify
 * aramaları paralel ve transaction dışındadır.
 */
async function resolveCovers(
  context: CoverPreviewContext,
  requests: ReturnType<typeof distinctRequests>,
  deadline: number,
): Promise<Map<string, string>> {
  const { db, now, catalog } = context;
  const lookups = context.lookupCache ?? catalogLookupCache();
  const queue = context.coverQueue ?? getPreviewCoverQueue();
  const remaining = () => Math.max(0, deadline - Date.now());

  // 1) Yerel katalog (yalnızca okuma).
  const localArtists = new Map<string, string | null>();
  const localArtist = async (norm: string) => {
    if (!localArtists.has(norm)) localArtists.set(norm, await findLocalArtist(db, norm));
    return localArtists.get(norm) ?? null;
  };
  const artistSources = new Map<string, Source>();
  for (const { norm } of requests.artists.values()) {
    const id = await localArtist(norm);
    if (id) artistSources.set(norm, { type: "local", kind: "artist", refId: id });
  }
  const trackSources = new Map<string, Source>();
  for (const [key, track] of requests.tracks) {
    const artistId = await localArtist(track.artistNorm);
    const id = artistId ? await findLocalTrack(db, artistId, track.titleNorm) : null;
    if (id) trackSources.set(key, { type: "local", kind: "track", refId: id });
  }

  // 2) Spotify (yerelde olmayanlar), LRU üzerinden ve bütçeyle.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<typeof TIMED_OUT>((resolve) => { timer = setTimeout(() => resolve(TIMED_OUT), remaining()); });
  try {
    await Promise.all([
      ...[...requests.artists.values()].filter(({ norm }) => !artistSources.has(norm)).map(async ({ name, norm }) => {
        const work = lookups.artist(norm, async () => acceptArtist(norm, await catalog.searchArtist(name)));
        const result = await Promise.race([work, timeout]);
        artistSources.set(norm, result !== TIMED_OUT && result.status === "found" && result.item.imageUrl
          ? { type: "preview", key: { kind: "artist", spotifyId: result.item.spotifyId }, sourceUrl: result.item.imageUrl }
          : null);
      }),
      ...[...requests.tracks].filter(([key]) => !trackSources.has(key)).map(async ([key, track]) => {
        const work = findCatalogTrack((search) => lookups.tracks(search, () => catalog.searchTracks(search)), track)
          .then(({ lookup }) => lookup);
        const result = await Promise.race([work, timeout]);
        trackSources.set(key, result !== TIMED_OUT && result.status === "found" && result.item.imageUrl
          ? { type: "preview", key: { kind: "track", spotifyId: result.item.spotifyId }, sourceUrl: result.item.imageUrl }
          : null);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }

  const sources = [...artistSources.values(), ...trackSources.values()].filter((source) => source !== null);
  const localIds = {
    artistIds: [...new Set(sources.flatMap((s) => (s.type === "local" && s.kind === "artist" ? [s.refId] : [])))],
    trackIds: [...new Set(sources.flatMap((s) => (s.type === "local" && s.kind === "track" ? [s.refId] : [])))],
  };
  const previewKeys = sources.flatMap((s) => (s.type === "preview" ? [s] : []));

  const readPaths = async () => {
    const paths = new Map<string, string>();
    for (const [key, path] of await storedCoverPaths(db, localIds)) paths.set(`local:${key}`, path);
    for (const [key, path] of await findPreviewCoverPaths(db, previewKeys.map(({ key: k }) => k), now)) {
      paths.set(`preview:${key}`, path);
    }
    return paths;
  };

  // 3) Eksik kapaklar: önizlemenin kendi kuyruğu; doluysa atlanır.
  let paths = await readPaths();
  const jobs: Promise<CoverJobOutcome>[] = [];
  const missingLocal = await findMissingCovers(db, {
    artistIds: localIds.artistIds.filter((id) => !paths.has(`local:artist:${id}`)),
    trackIds: localIds.trackIds.filter((id) => !paths.has(`local:track:${id}`)),
  });
  for (const target of missingLocal) {
    const job = queue.run(`${target.kind}:${target.refId}`, () => runCoverJob(db, context.covers, target, now));
    if (job) jobs.push(job);
  }
  for (const source of previewKeys) {
    if (paths.has(sourceKey(source))) continue;
    const target = { ...source.key, sourceUrl: source.sourceUrl };
    const job = queue.run(`preview:${previewKeyString(source.key)}`, () => runPreviewCoverJob(db, context.covers, target, now));
    if (job) jobs.push(job);
  }
  if (jobs.length > 0) {
    const work = Promise.all(jobs);
    context.waitUntil?.(work);
    await waitAtMost(work, remaining());
    paths = await readPaths();
  }

  const result = new Map<string, string>();
  for (const [norm, source] of artistSources) {
    const path = source ? paths.get(sourceKey(source)) : undefined;
    if (path) result.set(`artist:${norm}`, path);
  }
  for (const [key, source] of trackSources) {
    const path = source ? paths.get(sourceKey(source)) : undefined;
    if (path) result.set(`track:${key}`, path);
  }
  return result;
}

/**
 * Sıra: yükleme açık mı → ani yük sınırı (IP/64 başına, süreç içi) → zod → süreç
 * semaforu (doluysa hemen `null`'lar) → saatlik ad bütçesi (`cover_preview`, farklı
 * ad sayısı kadar) → çözümleme ve kapaklar (bütçe içinde). Hiçbir durumda fırlatmaz;
 * sınırda, meşguliyette ve hatada ilgili sıralar `null` döner (geçersiz girdi, ani
 * yük sınırı veya beklenmeyen hatada boş diziler).
 */
export async function previewCoversCore(context: CoverPreviewContext, rawInput: unknown): Promise<CoverPreviewResult> {
  const started = Date.now();
  const deadline = started + (context.budgetMs ?? COVER_PREVIEW_BUDGET_MS);
  try {
    if (!getKvkkController()) return NO_COVERS;
    const subject = rateLimitSubject(context.ip);
    if (!takeCoverPreviewToken(subject, started, context.burstLimiter).allowed) return NO_COVERS;

    const parsed = coverPreviewSchema.safeParse(rawInput);
    if (!parsed.success) return NO_COVERS;
    const input = parsed.data;
    const empty: CoverPreviewResult = { artists: input.artists.map(() => null), tracks: input.tracks.map(() => null) };
    const requests = distinctRequests(input);
    const cost = requests.artists.size + requests.tracks.size;
    if (cost === 0) return empty;

    const release = (context.slots ?? previewSlots()).tryAcquire();
    if (!release) return empty;
    try {
      const limit = await consumeRateLimit(context.db, "cover_preview", subject, context.now, context.rateLimitCaps ?? {}, cost);
      if (!limit.allowed) return empty;
      const paths = await resolveCovers(context, requests, deadline);
      return {
        artists: input.artists.map((name) => paths.get(`artist:${normalizeName(name)}`) ?? null),
        tracks: input.tracks.map(({ title, artist }) => (
          paths.get(`track:${trackKey(title, artist)}`) ?? null
        )),
      };
    } finally {
      release();
    }
  } catch (error) {
    logError("cover_preview_failed", error);
    return NO_COVERS;
  }
}
