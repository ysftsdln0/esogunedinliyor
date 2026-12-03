import "server-only";

import { and, eq, gt, inArray, lte, or, sql } from "drizzle-orm";
import {
  storedImageResponse, type CoverContentType, type CoverFetcher, type CoverKind, type StoredCover,
} from "./covers";
import { sha256 } from "./crypto";
import type { Db } from "./db";
import { recordEvent } from "./events";
import { logError } from "./log";
import { coverPreviews } from "./schema";

/**
 * Önizleme önbelleğindeki bir kapağın ömrü. Kullanıcı kontrol ekranında en fazla
 * birkaç dakika kalır; gönderimden sonra kart kalıcı `cover_images` kapağını kullanır.
 * Bir gün, aynı adın gün içindeki tekrar önizlemelerini yeniden indirmeden karşılar.
 */
export const PREVIEW_COVER_TTL_MS = 24 * 60 * 60 * 1000;

/** Tarayıcının önizleme kapağı için kullandığı aynı origin yolu. */
export function previewCoverPath(id: string): string {
  return `/kapak/onizleme/${id}`;
}

/** Önbellek anahtarı: kapak türü + Spotify kimliği (yalnızca sunucuda). */
export interface PreviewCoverKey {
  kind: CoverKind;
  spotifyId: string;
}

export function previewKeyString({ kind, spotifyId }: PreviewCoverKey): string {
  return `${kind}:${spotifyId}`;
}

/** Süresi dolmamış önbellek satırlarının yolları; anahtar `previewKeyString`. */
export async function findPreviewCoverPaths(
  db: Pick<Db, "select">,
  keys: readonly PreviewCoverKey[],
  now: Date,
): Promise<Map<string, string>> {
  const paths = new Map<string, string>();
  const scopes = (["artist", "track"] as const).flatMap((kind) => {
    const ids = [...new Set(keys.filter((key) => key.kind === kind).map(({ spotifyId }) => spotifyId))];
    return ids.length > 0 ? [and(eq(coverPreviews.kind, kind), inArray(coverPreviews.spotifyId, ids))] : [];
  });
  if (scopes.length === 0) return paths;
  const rows = await db.select({ id: coverPreviews.id, kind: coverPreviews.kind, spotifyId: coverPreviews.spotifyId })
    .from(coverPreviews)
    .where(and(or(...scopes), gt(coverPreviews.expiresAt, now)));
  for (const row of rows) paths.set(previewKeyString(row), previewCoverPath(row.id));
  return paths;
}

/**
 * Kapağı önbelleğe yazar. Aynı anahtar için süresi dolmamış satır varsa dokunmaz;
 * süresi dolmuş (henüz silinmemiş) satır yeni `id` ve yeni sürelerle yenilenir.
 */
export async function storePreviewCover(
  db: Pick<Db, "insert">,
  key: PreviewCoverKey,
  image: { contentType: CoverContentType; bytes: Buffer },
  now: Date,
  ttlMs = PREVIEW_COVER_TTL_MS,
): Promise<void> {
  const values = {
    kind: key.kind,
    spotifyId: key.spotifyId,
    contentType: image.contentType,
    bytes: image.bytes,
    sha256: sha256(image.bytes),
    fetchedAt: now,
    expiresAt: new Date(now.getTime() + ttlMs),
  };
  await db.insert(coverPreviews).values(values).onConflictDoUpdate({
    target: [coverPreviews.kind, coverPreviews.spotifyId],
    set: {
      id: sql`gen_random_uuid()`,
      contentType: values.contentType,
      bytes: values.bytes,
      sha256: values.sha256,
      fetchedAt: values.fetchedAt,
      expiresAt: values.expiresAt,
    },
    setWhere: lte(coverPreviews.expiresAt, now),
  });
}

export type PreviewJobOutcome = "stored" | "failed" | "skipped";

/**
 * Tek önizleme kapağı: sırası gelince hâlâ geçerli satır yoksa indirir ve saklar.
 * İndirme `cover_images` ile aynı indiriciden geçer (izin listesi, 1 MiB, magic byte).
 * Asla fırlatmaz; başarısız indirme `cover_fetch_fail` (`source: preview`) yazar.
 */
export async function runPreviewCoverJob(
  db: Pick<Db, "select" | "insert">,
  fetcher: CoverFetcher,
  target: PreviewCoverKey & { sourceUrl: string },
  now: Date,
): Promise<PreviewJobOutcome> {
  try {
    const existing = await findPreviewCoverPaths(db, [target], now);
    if (existing.size > 0) return "skipped";
    const result = await fetcher.fetch(target.sourceUrl);
    if (result.ok) {
      await storePreviewCover(db, target, result, now);
      return "stored";
    }
    await recordEvent(db, "cover_fetch_fail", { kind: target.kind, reason: result.reason, source: "preview" }, now);
    return "failed";
  } catch (error) {
    logError("cover_preview_failed", error);
    return "failed";
  }
}

/** Saatlik saklama işi: süresi dolan önizleme kapaklarını siler; silinen sayıyı döner. */
export async function prunePreviewCovers(db: Pick<Db, "delete">, now: Date): Promise<number> {
  const removed = await db.delete(coverPreviews).where(lte(coverPreviews.expiresAt, now))
    .returning({ id: coverPreviews.id });
  return removed.length;
}

export async function readPreviewCover(db: Pick<Db, "select">, id: string, now: Date): Promise<StoredCover | null> {
  const [row] = await db.select({
    contentType: coverPreviews.contentType, bytes: coverPreviews.bytes, sha256: coverPreviews.sha256,
  }).from(coverPreviews).where(and(eq(coverPreviews.id, id), gt(coverPreviews.expiresAt, now))).limit(1);
  return row ?? null;
}

/**
 * Bir `id`'nin baytları değişmez (yenilenen satır yeni `id` alır); tarayıcı önbelleği
 * önbellek ömrüyle sınırlıdır.
 */
const PREVIEW_CACHE_CONTROL = `public, max-age=${PREVIEW_COVER_TTL_MS / 1000}, immutable`;

/** `/kapak/onizleme/<id>` yanıtı; süresi dolan satır 404. Bkz. `storedImageResponse`. */
export async function previewCoverResponse(
  getDatabase: () => Pick<Db, "select">,
  id: string,
  ifNoneMatch: string | null,
  now: Date,
): Promise<Response> {
  return storedImageResponse((coverId) => readPreviewCover(getDatabase(), coverId, now), id, ifNoneMatch, PREVIEW_CACHE_CONTROL);
}
