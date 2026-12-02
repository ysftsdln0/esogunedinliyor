import "server-only";

import { deflateSync, crc32 } from "node:zlib";
import { and, eq, inArray, isNotNull, sql, type SQL, type SQLWrapper } from "drizzle-orm";
import type { Db } from "./db";
import { isMockExternalEnabled } from "./config";
import { sha256 } from "./crypto";
import { recordEvent } from "./events";
import { logError } from "./log";
import {
  MAX_COVER_BYTES, artists, coverImages, submissionArtists, submissionTracks, tracks,
  type coverContentTypes, type coverKinds,
} from "./schema";

export { MAX_COVER_BYTES };

export type CoverKind = (typeof coverKinds)[number];
export type CoverContentType = (typeof coverContentTypes)[number];

// ---------------------------------------------------------------------------
// Kaynak adresi izin listesi
// ---------------------------------------------------------------------------

/** Kapakların indirilebildiği tek host. */
export const COVER_SOURCE_HOST = "i.scdn.co";
/** Spotify görsel kimliği: `/image/` + onaltılık karakterler (bugün 40 karakter). */
const COVER_SOURCE_PATH = /^\/image\/[0-9a-f]{16,64}$/;
/** Tek indirme için üst süre (bağlantı + gövde). */
export const COVER_FETCH_TIMEOUT_MS = 4_000;

/**
 * Yalnızca `https://i.scdn.co/image/<hex>` kabul edilir: başka şema, host, port,
 * kullanıcı bilgisi, sorgu veya parça içeren adres reddedilir. Sunucu yalnızca bu
 * biçimdeki adreslere bağlanır (SSRF sınırı).
 */
export function isAllowedCoverSource(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return url.protocol === "https:"
    && url.hostname === COVER_SOURCE_HOST
    && url.port === ""
    && url.username === ""
    && url.password === ""
    && url.search === ""
    && url.hash === ""
    && COVER_SOURCE_PATH.test(url.pathname)
    && url.href === value;
}

// ---------------------------------------------------------------------------
// Magic byte doğrulaması
// ---------------------------------------------------------------------------

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function startsWith(bytes: Uint8Array, signature: readonly number[], offset = 0): boolean {
  if (bytes.length < offset + signature.length) return false;
  return signature.every((byte, index) => bytes[offset + index] === byte);
}

/** Baytların gerçek biçimi; JPEG, PNG veya WebP değilse `null`. */
export function sniffImageType(bytes: Uint8Array): CoverContentType | null {
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith(bytes, PNG_SIGNATURE)) return "image/png";
  // RIFF....WEBP
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)) return "image/webp";
  return null;
}

function headerContentType(value: string | null): CoverContentType | null {
  const type = value?.split(";", 1)[0]?.trim().toLowerCase();
  return type === "image/jpeg" || type === "image/png" || type === "image/webp" ? type : null;
}

// ---------------------------------------------------------------------------
// İndirme
// ---------------------------------------------------------------------------

export type CoverFetchFailure =
  | "invalid_url" | "redirect" | "http_status" | "too_large" | "content_type"
  | "magic_bytes" | "empty" | "timeout" | "network";

export type CoverFetchResult =
  | { ok: true; contentType: CoverContentType; bytes: Buffer }
  | { ok: false; reason: CoverFetchFailure };

export interface CoverFetcher {
  fetch(url: string): Promise<CoverFetchResult>;
}

export interface CoverFetcherOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxBytes?: number;
}

/** Gövdeyi `maxBytes`'ı aşmadan okur; aşarsa akışı iptal eder. */
async function readCapped(body: ReadableStream<Uint8Array>, maxBytes: number): Promise<Buffer | null> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks, total);
}

/**
 * Kapak indirici. Yönlendirme izlenmez (`redirect: "manual"`, her 3xx reddedilir),
 * çerez/kimlik gönderilmez, istek tek bir süre sınırıyla (bağlantı + gövde) biter,
 * gövde 1 MiB'ı geçemez ve hem `Content-Type` hem de magic byte JPEG/PNG/WebP olmalı.
 */
export function createCoverFetcher(options: CoverFetcherOptions = {}): CoverFetcher {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? COVER_FETCH_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? MAX_COVER_BYTES;
  return {
    async fetch(url) {
      if (!isAllowedCoverSource(url)) return { ok: false, reason: "invalid_url" };
      try {
        const response = await fetchImpl(url, {
          redirect: "manual",
          credentials: "omit",
          referrerPolicy: "no-referrer",
          headers: { Accept: "image/jpeg,image/png,image/webp" },
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400)) {
          await response.body?.cancel().catch(() => {});
          return { ok: false, reason: "redirect" };
        }
        if (response.status !== 200) {
          await response.body?.cancel().catch(() => {});
          return { ok: false, reason: "http_status" };
        }
        const declaredType = headerContentType(response.headers.get("content-type"));
        if (!declaredType) {
          await response.body?.cancel().catch(() => {});
          return { ok: false, reason: "content_type" };
        }
        const declaredLength = Number(response.headers.get("content-length") ?? "NaN");
        if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
          await response.body?.cancel().catch(() => {});
          return { ok: false, reason: "too_large" };
        }
        if (!response.body) return { ok: false, reason: "empty" };
        const bytes = await readCapped(response.body, maxBytes);
        if (!bytes) return { ok: false, reason: "too_large" };
        if (bytes.length === 0) return { ok: false, reason: "empty" };
        const actualType = sniffImageType(bytes);
        if (actualType === null || actualType !== declaredType) return { ok: false, reason: "magic_bytes" };
        return { ok: true, contentType: actualType, bytes };
      } catch (error) {
        const name = error instanceof Error ? error.name : "";
        return { ok: false, reason: name === "TimeoutError" || name === "AbortError" ? "timeout" : "network" };
      }
    },
  };
}

// ---------------------------------------------------------------------------
// Sahte indirici (MOCK_EXTERNAL=1)
// ---------------------------------------------------------------------------

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const typed = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typed));
  return Buffer.concat([length, typed, crc]);
}

/** Tek renkli, geçerli bir PNG (sahte kapaklar ve testler için). */
export function solidPng(size: number, [red, green, blue]: readonly [number, number, number]): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bit derinliği
  header[9] = 2; // RGB
  const row = Buffer.alloc(1 + size * 3);
  for (let x = 0; x < size; x += 1) row.set([red, green, blue], 1 + x * 3);
  const raw = Buffer.concat(Array.from({ length: size }, () => row));
  return Buffer.concat([
    Buffer.from(PNG_SIGNATURE),
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

/**
 * Sahte indirici: ağa çıkmaz. İzin listesine uyan adres için adresin özetinden
 * renklenen 64×64 PNG döner; böylece e2e kapak hattını uçtan uca dener.
 */
export const mockCoverFetcher: CoverFetcher = {
  async fetch(url) {
    if (!isAllowedCoverSource(url)) return { ok: false, reason: "invalid_url" };
    const [red, green, blue] = sha256(url);
    return { ok: true, contentType: "image/png", bytes: solidPng(64, [red, green, blue]) };
  },
};

const globalCovers = globalThis as typeof globalThis & { wrappedCoverFetcher?: CoverFetcher };

export function getCoverFetcher(): CoverFetcher {
  if (isMockExternalEnabled()) return mockCoverFetcher;
  globalCovers.wrappedCoverFetcher ??= createCoverFetcher();
  return globalCovers.wrappedCoverFetcher;
}

// ---------------------------------------------------------------------------
// Saklama ve sunma
// ---------------------------------------------------------------------------

/** Tarayıcının kapak için kullandığı aynı origin yolu. */
export function coverPath(id: string): string {
  return `/kapak/${id}`;
}

/**
 * İstatistik sorgularında `imageUrl` alanı: kapak saklıysa `/kapak/<id>`, yoksa `NULL`.
 * Spotify kaynak adresi hiçbir zaman istemciye gitmez.
 */
export function coverPathSql(kind: CoverKind, refId: SQLWrapper): SQL<string | null> {
  return sql<string | null>`(select '/kapak/' || ${coverImages.id}::text from ${coverImages}
    where ${coverImages.kind} = ${kind} and ${coverImages.refId} = ${refId})`;
}

export interface StoredCover {
  contentType: CoverContentType;
  bytes: Buffer;
  sha256: Buffer;
}

export async function readCover(db: Pick<Db, "select">, id: string): Promise<StoredCover | null> {
  const [row] = await db.select({
    contentType: coverImages.contentType, bytes: coverImages.bytes, sha256: coverImages.sha256,
  }).from(coverImages).where(eq(coverImages.id, id)).limit(1);
  return row ?? null;
}

const COVER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Bir `id`'nin baytları hiç değişmez (satır yalnızca eklenir), bu yüzden bir yıl `immutable`. */
const IMMUTABLE = "public, max-age=31536000, immutable";

function matchesEtag(header: string | null, etag: string): boolean {
  if (!header) return false;
  return header.split(",").some((value) => {
    const candidate = value.trim();
    return candidate === "*" || candidate === etag || candidate === `W/${etag}`;
  });
}

function emptyResponse(status: 404 | 503): Response {
  return new Response(null, { status, headers: { "Cache-Control": "no-store" } });
}

/**
 * `/kapak/<id>` yanıtı. Yalnızca kendi kimliğimizle arar; biçimsiz veya bilinmeyen
 * kimlik 404, veritabanı hatası 503 (ayrıntısız) döner. ETag baytların SHA-256'sıdır.
 */
export async function coverResponse(getDatabase: () => Pick<Db, "select">, id: string, ifNoneMatch: string | null): Promise<Response> {
  if (!COVER_ID.test(id)) return emptyResponse(404);
  let cover: StoredCover | null;
  try {
    cover = await readCover(getDatabase(), id);
  } catch (error) {
    logError("cover_read_failed", error);
    return emptyResponse(503);
  }
  if (!cover) return emptyResponse(404);

  const etag = `"${cover.sha256.toString("base64url")}"`;
  const headers = { "Cache-Control": IMMUTABLE, ETag: etag, "Cross-Origin-Resource-Policy": "same-origin" };
  if (matchesEtag(ifNoneMatch, etag)) return new Response(null, { status: 304, headers });
  return new Response(new Uint8Array(cover.bytes), {
    status: 200,
    headers: { ...headers, "Content-Type": cover.contentType, "Content-Length": String(cover.bytes.length) },
  });
}

export interface CoverTarget {
  kind: CoverKind;
  refId: string;
  sourceUrl: string;
}

/**
 * Kaynak adresi olan ama kapağı henüz saklanmamış sanatçı/şarkılar. `ids` verilirse
 * yalnızca onlar; verilmezse herhangi bir gönderimin başvurduğu tüm kayıtlar.
 */
export async function findMissingCovers(
  db: Pick<Db, "select">,
  ids?: { artistIds: readonly string[]; trackIds: readonly string[] },
): Promise<CoverTarget[]> {
  const noCover = (kind: CoverKind, refId: SQLWrapper) => sql`not exists (
    select 1 from ${coverImages} where ${coverImages.kind} = ${kind} and ${coverImages.refId} = ${refId})`;
  const artistScope = ids
    ? (ids.artistIds.length > 0 ? inArray(artists.id, [...ids.artistIds]) : sql`false`)
    : sql`exists (select 1 from ${submissionArtists} where ${submissionArtists.artistId} = ${artists.id})`;
  const trackScope = ids
    ? (ids.trackIds.length > 0 ? inArray(tracks.id, [...ids.trackIds]) : sql`false`)
    : sql`exists (select 1 from ${submissionTracks} where ${submissionTracks.trackId} = ${tracks.id})`;

  const [artistRows, trackRows] = await Promise.all([
    db.select({ refId: artists.id, sourceUrl: artists.imageUrl }).from(artists)
      .where(and(isNotNull(artists.imageUrl), artistScope, noCover("artist", artists.id))),
    db.select({ refId: tracks.id, sourceUrl: tracks.imageUrl }).from(tracks)
      .where(and(isNotNull(tracks.imageUrl), trackScope, noCover("track", tracks.id))),
  ]);
  const targets: CoverTarget[] = [];
  for (const { refId, sourceUrl } of artistRows) if (sourceUrl) targets.push({ kind: "artist", refId, sourceUrl });
  for (const { refId, sourceUrl } of trackRows) if (sourceUrl) targets.push({ kind: "track", refId, sourceUrl });
  return targets;
}

/** Kapağı yazar; aynı sahip için zaten varsa dokunmaz (satırlar değişmez). */
export async function storeCover(
  db: Pick<Db, "insert">,
  target: Pick<CoverTarget, "kind" | "refId">,
  image: { contentType: CoverContentType; bytes: Buffer },
): Promise<void> {
  await db.insert(coverImages).values({
    kind: target.kind,
    refId: target.refId,
    contentType: image.contentType,
    bytes: image.bytes,
    sha256: sha256(image.bytes),
  }).onConflictDoNothing({ target: [coverImages.kind, coverImages.refId] });
}

export interface CoverSyncSummary {
  stored: number;
  failed: number;
}

/** Aynı anda en fazla bu kadar indirme. */
const COVER_CONCURRENCY = 4;

/**
 * Hedefleri indirip saklar. Başarısız indirme kapaksız bırakılır (arayüz duotone
 * yedeğe düşer) ve `cover_fetch_fail` olayı yazılır; olayda adres veya ad yoktur.
 */
export async function fetchAndStoreCovers(
  db: Pick<Db, "insert">,
  fetcher: CoverFetcher,
  targets: readonly CoverTarget[],
  now: Date,
): Promise<CoverSyncSummary> {
  const summary: CoverSyncSummary = { stored: 0, failed: 0 };
  let next = 0;
  const worker = async () => {
    while (next < targets.length) {
      const target = targets[next];
      next += 1;
      const result = await fetcher.fetch(target.sourceUrl);
      if (result.ok) {
        await storeCover(db, target, result);
        summary.stored += 1;
      } else {
        summary.failed += 1;
        await recordEvent(db, "cover_fetch_fail", { kind: target.kind, reason: result.reason }, now);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(COVER_CONCURRENCY, targets.length) }, worker));
  return summary;
}

/** Bir gönderimin sanatçı/şarkılarından kapağı eksik olanları indirir. Asla fırlatmaz. */
export async function syncSubmissionCovers(
  db: Db,
  fetcher: CoverFetcher,
  ids: { artistIds: readonly string[]; trackIds: readonly string[] },
  now: Date,
): Promise<CoverSyncSummary> {
  try {
    return await fetchAndStoreCovers(db, fetcher, await findMissingCovers(db, ids), now);
  } catch (error) {
    logError("cover_sync_failed", error);
    return { stored: 0, failed: 0 };
  }
}

/** Mevcut satırlar için: gönderimlerin başvurduğu ve kapağı eksik tüm kayıtları indirir. */
export async function backfillCovers(db: Db, fetcher: CoverFetcher, now: Date): Promise<CoverSyncSummary & { targets: number }> {
  const targets = await findMissingCovers(db);
  const summary = await fetchAndStoreCovers(db, fetcher, targets, now);
  return { ...summary, targets: targets.length };
}

/** Saklama: hiçbir gönderimin başvurmadığı kapakları siler. */
export async function pruneUnreferencedCovers(db: Pick<Db, "delete">): Promise<void> {
  await db.delete(coverImages).where(sql`
    (${coverImages.kind} = 'artist' and not exists (
      select 1 from ${submissionArtists} where ${submissionArtists.artistId} = ${coverImages.refId}))
    or (${coverImages.kind} = 'track' and not exists (
      select 1 from ${submissionTracks} where ${submissionTracks.trackId} = ${coverImages.refId}))`);
}
