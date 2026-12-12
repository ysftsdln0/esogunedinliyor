import "server-only";

import { and, eq, inArray, or } from "drizzle-orm";
import { z } from "zod";
import { MAX_LIST_ITEMS, type CoverPreviewResult } from "../lib/upload-contract";
import { TrySemaphore } from "./bounded";
import {
  acceptArtist, findCatalogTrack, findLocalArtist, findLocalTrack,
} from "./canonical";
import { cachedCatalog, catalogCacheText, getCatalogLookupCache, type CatalogLookupCache } from "./catalog-cache";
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
import type { MusicCatalog } from "./spotify";
import { nameSchema, waitAtMost } from "./upload";
import { uploadClosedError } from "./upload-window";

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
 * - Spotify aramaları 24 saat süreç içi önbellekte tutulur (bulunamadı dahil;
 *   `getCatalogLookupCache`, gönderimle ortak); aynı veya yarım yazılıp tekrarlanan
 *   adlar Spotify'a yeniden gitmez, gönderim de kontrol ekranında aranan adları
 *   yeniden aramaz. Bütçeyi aşan arama arka planda biter ve sonucu yine önbelleğe
 *   yazılır. Spotify engelliyse (`429`, bkz. `createSpotifyCatalog`) önbellekte
 *   olmayan adlar ağa çıkmadan `null` kalır.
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

export const coverPreviewSchema = z.object({
  artists: z.array(nameSchema).max(MAX_LIST_ITEMS),
  tracks: z.array(z.object({ title: nameSchema, artist: nameSchema })).max(MAX_LIST_ITEMS),
});

export type CoverPreviewInput = z.output<typeof coverPreviewSchema>;

const globalPreview = globalThis as typeof globalThis & {
  wrappedCoverPreviewSlots?: TrySemaphore;
  wrappedCoverPreviewQueue?: CoverQueue;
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
  /** Varsayılan süreç geneli Spotify arama önbelleği (`getCatalogLookupCache`; gönderimle ortak). */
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
 * Aynı sanatçı sayılma anahtarı: ortak Spotify önbelleğinin anahtarı
 * (`catalogCacheText`). `normalizeName` aksanı attığından `Sam` ve `Şam` aynı
 * norma düşer ama Spotify'da ayrı aranır; biri ötekinin kapağını almasın.
 */
function artistKey(name: string): string {
  return catalogCacheText(name);
}

/**
 * Aynı satır sayılma anahtarı: ham başlık ve sanatçı, ortak önbellekteki gibi
 * yalnızca büyük/küçük harf ve boşluk farkı katlanarak (`catalogCacheText`).
 * Kabul (`acceptTrack`) ham metne de bağlıdır (künyenin ayraçları, başlığın
 * `...`/`…` ile kısaltılması); bunlar ve aksanlar anahtarda korunur.
 */
function trackKey(title: string, artist: string): string {
  return `${catalogCacheText(title)}\u0000${catalogCacheText(artist)}`;
}

/** Farklı adlar (`artistKey`, `trackKey`); hız sınırında bunların sayısı düşer. */
function distinctRequests(input: CoverPreviewInput) {
  const artists = new Map<string, ArtistRequest>();
  for (const name of input.artists) {
    const key = artistKey(name);
    if (!artists.has(key)) artists.set(key, { name, norm: normalizeName(name) });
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
  const { db, now } = context;
  const catalog = cachedCatalog(context.catalog, context.lookupCache ?? getCatalogLookupCache());
  const queue = context.coverQueue ?? getPreviewCoverQueue();
  const remaining = () => Math.max(0, deadline - Date.now());

  // 1) Yerel katalog (yalnızca okuma).
  const localArtists = new Map<string, string | null>();
  const localArtist = async (norm: string) => {
    if (!localArtists.has(norm)) localArtists.set(norm, await findLocalArtist(db, norm));
    return localArtists.get(norm) ?? null;
  };
  const artistSources = new Map<string, Source>();
  for (const [key, { norm }] of requests.artists) {
    const id = await localArtist(norm);
    if (id) artistSources.set(key, { type: "local", kind: "artist", refId: id });
  }
  const trackSources = new Map<string, Source>();
  for (const [key, track] of requests.tracks) {
    const artistId = await localArtist(track.artistNorm);
    const id = artistId ? await findLocalTrack(db, artistId, track.titleNorm) : null;
    if (id) trackSources.set(key, { type: "local", kind: "track", refId: id });
  }

  // 2) Spotify (yerelde olmayanlar), ortak önbellek üzerinden ve bütçeyle.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<typeof TIMED_OUT>((resolve) => { timer = setTimeout(() => resolve(TIMED_OUT), remaining()); });
  try {
    await Promise.all([
      ...[...requests.artists].filter(([key]) => !artistSources.has(key)).map(async ([key, { name, norm }]) => {
        const work = catalog.searchArtist(name).then((raw) => acceptArtist(norm, raw));
        const result = await Promise.race([work, timeout]);
        artistSources.set(key, result !== TIMED_OUT && result.status === "found" && result.item.imageUrl
          ? { type: "preview", key: { kind: "artist", spotifyId: result.item.spotifyId }, sourceUrl: result.item.imageUrl }
          : null);
      }),
      ...[...requests.tracks].filter(([key]) => !trackSources.has(key)).map(async ([key, track]) => {
        const work = findCatalogTrack((search) => catalog.searchTracks(search), track)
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
  for (const [key, source] of artistSources) {
    const path = source ? paths.get(sourceKey(source)) : undefined;
    if (path) result.set(`artist:${key}`, path);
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
    if (uploadClosedError(context.now)) return NO_COVERS;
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
        artists: input.artists.map((name) => paths.get(`artist:${artistKey(name)}`) ?? null),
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
