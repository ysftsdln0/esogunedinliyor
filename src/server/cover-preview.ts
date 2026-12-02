import "server-only";

import { and, eq, inArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import { MAX_LIST_ITEMS, type CoverPreviewResult } from "../lib/upload-contract";
import {
  ensureArtist, ensureTrack, findLocalArtist, findLocalTrack, planCanonical,
  type ArtistPlan, type TrackPlan,
} from "./canonical";
import { getKvkkController } from "./config";
import { coverPath, syncSubmissionCovers, type CoverFetcher, type CoverQueue } from "./covers";
import type { Db } from "./db";
import { logError } from "./log";
import { consumeRateLimit, type RateLimitCaps } from "./rate-limit";
import { coverImages } from "./schema";
import type { MusicCatalog } from "./spotify";
import { nameSchema, waitAtMost } from "./upload";

/**
 * Kontrol ekranındaki kapak önizlemesi.
 *
 * Tarayıcı yalnızca adları gönderir ve yalnızca aynı origin `/kapak/<id>` yollarını
 * alır; Spotify'a veya `i.scdn.co`'ya hiç bağlanmaz, kaynak adres istemciye gitmez.
 * Adlar gönderimle aynı yoldan çözülür (`planCanonical`: önce yerel katalog, yoksa
 * Spotify araması; `ensureArtist` / `ensureTrack`) ve kapaklar aynı kuyrukla indirilir
 * (`syncSubmissionCovers`). Böylece önizlemede görülen kapak, gönderimden sonra
 * kartta görülenle aynıdır.
 *
 * Kanonik satır kararı: önizleme `artists` / `tracks` satırı YALNIZCA Spotify'da
 * doğrulanmış (eşleşme eşiğini geçmiş) kayıtlar için yaratır; kullanıcının yazdığı
 * ham metinle (bulunamadı, Spotify'a ulaşılamadı) hiçbir satır yazılmaz, o sıra
 * `null` döner. Yerelde zaten olan kayıtlar yalnızca okunur. Bu satırlar kişisel
 * veri değildir ve gönderim de zaten aynı satırları yaratırdı; önceden yaratılması
 * gönderimde Spotify aramasını atlatır.
 *
 * - İstatistik: `stats.ts` sanatçı/şarkıları yalnızca `submission_artists` /
 *   `submission_tracks` birleşimleriyle sayar; gönderimsiz katalog satırı hiçbir
 *   sayıma veya listeye girmez. Yeniden eşleştirme (`spotify-rematch.ts`) ve
 *   toplu kapak tamamlama da yalnızca bir gönderimin başvurduğu satırlara bakar.
 * - Saklama: önizlemenin indirdiği kapak, gönderim gelene kadar hiçbir gönderimin
 *   başvurmadığı kapaktır; saatlik saklama işi (`pruneUnreferencedCovers`) onu
 *   silebilir. Bu bilinçli: terk edilen önizlemeler birikmez. Silme ile sonraki
 *   gönderim yarışırsa gönderim kendi kapak senkronunda (`syncSubmissionCovers`)
 *   eksik kapağı yeniden indirir; en kötü durumda önizlemedeki `<img>` 404 alır ve
 *   arayüz desene döner. Katalog satırları (`artists` / `tracks`) silinmez.
 * - Kilit: satır yaratma, gönderimle aynı `pg_advisory_xact_lock` altında yapılır;
 *   aynı yeni sanatçı iki kez yaratılmaz.
 */

/**
 * Önizlemenin toplam süre bütçesi (Spotify araması + kapak indirme). Bitmeyen
 * kapak indirmesi `waitUntil` ile yanıttan sonra tamamlanır; o sıra bu yanıtta
 * `null` döner. Tek Spotify isteği ve tek kapak indirmesi ayrıca 4 sn ile sınırlıdır.
 */
export const COVER_PREVIEW_BUDGET_MS = 4_000;

export const coverPreviewSchema = z.object({
  artists: z.array(nameSchema).max(MAX_LIST_ITEMS),
  tracks: z.array(z.object({ title: nameSchema, artist: nameSchema })).max(MAX_LIST_ITEMS),
});

export type CoverPreviewInput = z.output<typeof coverPreviewSchema>;

export interface CoverPreviewContext {
  db: Db;
  now: Date;
  /** `getClientIp` çıktısı; hız sınırı anahtarında yalnızca HMAC'lenmiş hâli saklanır. */
  ip: string;
  catalog: MusicCatalog;
  covers: CoverFetcher;
  coverQueue?: CoverQueue;
  /** Bütçede bitmeyen kapak indirmelerini platforma bırakır (Next `after`). */
  waitUntil?: (work: Promise<unknown>) => void;
  /** Varsayılan `COVER_PREVIEW_BUDGET_MS`. */
  budgetMs?: number;
  rateLimitCaps?: RateLimitCaps;
}

const NO_COVERS: CoverPreviewResult = { artists: [], tracks: [] };

/** `work` bütçede biterse sonucu, bitmezse `null` döner; `work` iptal edilmez. */
async function withinBudget<T>(work: Promise<T>, budgetMs: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), budgetMs); });
  // Bütçe dolduktan sonra gelen hata yutulmazsa işlenmemiş ret olur.
  work.catch(() => {});
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** Spotify'da doğrulanmış ya da yerelde var olan kayıt mı (ham metin değil). */
function isVerified(plan: { lookup: { status: string } | null }): boolean {
  return plan.lookup === null || plan.lookup.status === "found";
}

type WriteTx = Parameters<Parameters<Db["transaction"]>[0]>[0];

async function resolveArtist(tx: WriteTx, plan: ArtistPlan): Promise<string | null> {
  if (plan.lookup === null) return findLocalArtist(tx, plan.norm);
  return plan.lookup.status === "found" ? ensureArtist(tx, plan) : null;
}

async function resolveTrack(tx: WriteTx, plan: TrackPlan): Promise<string | null> {
  if (plan.lookup === null) {
    const artistId = await findLocalArtist(tx, plan.artist.norm);
    return artistId ? findLocalTrack(tx, artistId, plan.titleNorm) : null;
  }
  if (plan.lookup.status !== "found" || !isVerified(plan.artist)) return null;
  const artistId = await resolveArtist(tx, plan.artist);
  return artistId ? ensureTrack(tx, plan, artistId) : null;
}

async function storedCoverPaths(db: Db, ids: { artistIds: string[]; trackIds: string[] }) {
  const scopes = [
    ids.artistIds.length > 0 ? and(eq(coverImages.kind, "artist"), inArray(coverImages.refId, ids.artistIds)) : undefined,
    ids.trackIds.length > 0 ? and(eq(coverImages.kind, "track"), inArray(coverImages.refId, ids.trackIds)) : undefined,
  ].filter((scope) => scope !== undefined);
  if (scopes.length === 0) return new Map<string, string>();
  const rows = await db.select({ id: coverImages.id, kind: coverImages.kind, refId: coverImages.refId })
    .from(coverImages).where(or(...scopes));
  return new Map(rows.map(({ id, kind, refId }) => [`${kind}:${refId}`, coverPath(id)]));
}

/**
 * Sıra: yükleme açık mı → hız sınırı (`cover_preview`, her istek bir hak) → zod →
 * kanonik plan (bütçe içinde) → doğrulanmış satırlar → kapak indirme (kalan bütçe)
 * → saklı kapak yolları. Hiçbir durumda fırlatmaz; her hata ve sınırda ilgili
 * sıralar `null` döner (geçersiz girdide boş diziler).
 */
export async function previewCoversCore(context: CoverPreviewContext, rawInput: unknown): Promise<CoverPreviewResult> {
  const { db, now } = context;
  const started = Date.now();
  const budgetMs = context.budgetMs ?? COVER_PREVIEW_BUDGET_MS;
  try {
    if (!getKvkkController()) return NO_COVERS;
    const limit = await consumeRateLimit(db, "cover_preview", context.ip, now, context.rateLimitCaps ?? {});
    if (!limit.allowed) return NO_COVERS;

    const parsed = coverPreviewSchema.safeParse(rawInput);
    if (!parsed.success) return NO_COVERS;
    const input = parsed.data;
    const empty: CoverPreviewResult = { artists: input.artists.map(() => null), tracks: input.tracks.map(() => null) };
    if (input.artists.length === 0 && input.tracks.length === 0) return empty;

    const plan = await withinBudget(
      planCanonical(db, context.catalog, { topArtists: input.artists, topTracks: input.tracks }),
      budgetMs,
    );
    if (!plan) return empty;

    const ids = await db.transaction(async (tx) => {
      // Gönderimle aynı kilit: aynı yeni sanatçı/şarkı iki kez yaratılmaz.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('esoguwrapped:submit'))`);
      const artistIds: (string | null)[] = [];
      for (const artistPlan of plan.artists) artistIds.push(await resolveArtist(tx, artistPlan));
      const trackIds: (string | null)[] = [];
      for (const trackPlan of plan.tracks) trackIds.push(await resolveTrack(tx, trackPlan));
      return { artistIds, trackIds };
    });

    const known = {
      artistIds: [...new Set(ids.artistIds.filter((id): id is string => id !== null))],
      trackIds: [...new Set(ids.trackIds.filter((id): id is string => id !== null))],
    };
    const coverWork = syncSubmissionCovers(db, context.covers, known, now, context.coverQueue);
    context.waitUntil?.(coverWork);
    await waitAtMost(coverWork, Math.max(0, budgetMs - (Date.now() - started)));

    const paths = await storedCoverPaths(db, known);
    return {
      artists: ids.artistIds.map((id) => (id ? paths.get(`artist:${id}`) ?? null : null)),
      tracks: ids.trackIds.map((id) => (id ? paths.get(`track:${id}`) ?? null : null)),
    };
  } catch (error) {
    logError("cover_preview_failed", error);
    return NO_COVERS;
  }
}
