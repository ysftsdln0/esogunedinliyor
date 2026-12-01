import "server-only";

import sharp from "sharp";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { MAX_IMAGE_BYTES, MAX_IMAGES, MAX_TOTAL_IMAGE_BYTES } from "../lib/upload-contract";
import type { Db } from "./db";

/** İki görsel bu kadar veya daha az bit farklıysa aynı ekran görüntüsü sayılır. */
export const DUPLICATE_MAX_DISTANCE = 6;
/** Okuma için en uzun kenar. */
export const NORMALIZED_MAX_EDGE = 1600;
/** Sıkıştırma bombalarına karşı en fazla piksel (ekran görüntüleri ~4 MP). */
const MAX_INPUT_PIXELS = 40_000_000;

export type ImageKind = "jpeg" | "png" | "webp" | "heif";

export type ImageValidationError =
  | { code: "no_images" | "too_many_images" | "total_too_large" }
  | { code: "image_too_large" | "unsupported_image" | "unsupported_heic" | "image_unreadable"; imageIndex: number };

export interface NormalizedImage {
  /** EXIF'siz, en uzun kenarı ≤ 1600 px JPEG. Yalnızca bellekte tutulur. */
  jpeg: Buffer;
  width: number;
  height: number;
  /** 64 bit dHash, Postgres `bigint` ile uyumlu işaretli değer. */
  hash: bigint;
}

const HEIF_BRANDS = new Set(["heic", "heix", "hevc", "hevx", "heim", "heis", "mif1", "msf1"]);

/**
 * Dosya uzantısı veya istemcinin bildirdiği MIME türü yerine ilk baytlara bakar.
 * HEIC/HEIF yalnızca ayrı bir hata mesajı verebilmek için tanınır; kurulu sharp
 * HEVC çözücüsü içermediğinden kabul edilmez.
 */
export function detectImageKind(bytes: Uint8Array): ImageKind | null {
  const ascii = (start: number, end: number) => Buffer.from(bytes.subarray(start, end)).toString("latin1");
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpeg";
  if (bytes.length >= 8 && ascii(0, 8) === "\x89PNG\r\n\x1a\n") return "png";
  if (bytes.length >= 12 && ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "webp";
  if (bytes.length >= 12 && ascii(4, 8) === "ftyp" && HEIF_BRANDS.has(ascii(8, 12))) return "heif";
  return null;
}

const uploadList = z.array(z.instanceof(Blob));

/** Kabul edilen türler: JPEG, PNG, WebP. */
const ACCEPTED_KINDS: ReadonlySet<ImageKind> = new Set(["jpeg", "png", "webp"]);

/**
 * Sayı ve boyut sınırlarını, ardından sihirli baytları doğrular. İçerik
 * okunmadan önce boyut kontrol edilir; sınırı aşan dosya belleğe alınmaz.
 * HEIC/HEIF `unsupported_heic` ile reddedilir.
 */
export async function readUploads(
  entries: unknown[],
  signal?: AbortSignal,
): Promise<{ ok: true; images: Buffer[] } | { ok: false; error: ImageValidationError }> {
  const parsed = uploadList.safeParse(entries.filter((entry) => !(entry instanceof Blob && entry.size === 0)));
  if (!parsed.success) return { ok: false, error: { code: "unsupported_image", imageIndex: 0 } };
  const blobs = parsed.data;
  if (blobs.length === 0) return { ok: false, error: { code: "no_images" } };
  if (blobs.length > MAX_IMAGES) return { ok: false, error: { code: "too_many_images" } };
  const oversized = blobs.findIndex((blob) => blob.size > MAX_IMAGE_BYTES);
  if (oversized >= 0) return { ok: false, error: { code: "image_too_large", imageIndex: oversized } };
  if (blobs.reduce((sum, blob) => sum + blob.size, 0) > MAX_TOTAL_IMAGE_BYTES) {
    return { ok: false, error: { code: "total_too_large" } };
  }

  const images: Buffer[] = [];
  for (const [index, blob] of blobs.entries()) {
    const bytes = Buffer.from(await blob.arrayBuffer());
    signal?.throwIfAborted();
    const kind = detectImageKind(bytes);
    if (kind === "heif") return { ok: false, error: { code: "unsupported_heic", imageIndex: index } };
    if (!kind || !ACCEPTED_KINDS.has(kind)) return { ok: false, error: { code: "unsupported_image", imageIndex: index } };
    images.push(bytes);
  }
  return { ok: true, images };
}

function decode(bytes: Buffer) {
  return sharp(bytes, { limitInputPixels: MAX_INPUT_PIXELS, failOn: "error" }).rotate();
}

/**
 * Fark hash'i (dHash): 9×8 gri tonlamalı küçültmede her satırdaki komşu
 * piksellerin karşılaştırması. Ölçek ve sıkıştırma farklarına dayanıklıdır.
 */
export async function computeDHash(bytes: Buffer): Promise<bigint> {
  const pixels = await decode(bytes)
    .greyscale()
    .resize(9, 8, { fit: "fill", kernel: "lanczos3" })
    .raw()
    .toBuffer();
  let hash = BigInt(0);
  for (let row = 0; row < 8; row += 1) {
    for (let column = 0; column < 8; column += 1) {
      const left = pixels[row * 9 + column];
      const right = pixels[row * 9 + column + 1];
      hash = (hash << BigInt(1)) | (left > right ? BigInt(1) : BigInt(0));
    }
  }
  return BigInt.asIntN(64, hash);
}

export function hammingDistance(a: bigint, b: bigint): number {
  let diff = BigInt.asUintN(64, a ^ b);
  let count = 0;
  while (diff > BigInt(0)) {
    diff &= diff - BigInt(1);
    count += 1;
  }
  return count;
}

/** EXIF ve diğer metadata atılır (sharp varsayılanı), yön düzeltilir, ≤ 1600 px JPEG üretilir. */
export async function normalizeImage(bytes: Buffer): Promise<NormalizedImage> {
  const { data, info } = await decode(bytes)
    .resize({ width: NORMALIZED_MAX_EDGE, height: NORMALIZED_MAX_EDGE, fit: "inside", withoutEnlargement: true })
    .flatten({ background: "#ffffff" })
    .jpeg({ quality: 85, mozjpeg: true })
    .toBuffer({ resolveWithObject: true });
  return { jpeg: data, width: info.width, height: info.height, hash: await computeDHash(bytes) };
}

/** Görselleri sırayla işler; açılamayan ilk görselin sırasını döner. */
export async function normalizeImages(
  images: Buffer[],
  signal?: AbortSignal,
): Promise<{ ok: true; images: NormalizedImage[] } | { ok: false; error: ImageValidationError }> {
  const normalized: NormalizedImage[] = [];
  for (const [index, bytes] of images.entries()) {
    try {
      normalized.push(await normalizeImage(bytes));
    } catch {
      signal?.throwIfAborted();
      return { ok: false, error: { code: "image_unreadable", imageIndex: index } };
    }
    signal?.throwIfAborted();
  }
  return { ok: true, images: normalized };
}

function bigintArray(hashes: readonly bigint[]) {
  return sql`array[${sql.join(hashes.map((hash) => sql`${hash.toString()}::bigint`), sql`, `)}]::bigint[]`;
}

/**
 * Daha önce gönderilmiş görsellere Hamming mesafesi ≤ 6 olan veya aynı
 * istekte bir öncekinin kopyası olan görsellerin sıralarını döner.
 */
export async function findDuplicateIndexes(
  db: Pick<Db, "execute">,
  hashes: readonly bigint[],
  maxDistance = DUPLICATE_MAX_DISTANCE,
): Promise<Set<number>> {
  const duplicates = new Set<number>();
  if (hashes.length === 0) return duplicates;

  const rows = await db.execute<{ idx: string }>(sql`
    select h.idx::int as idx
    from unnest(${bigintArray(hashes)}) with ordinality as h(hash, idx)
    where exists (
      select 1 from image_hashes i
      where bit_count((i.hash # h.hash)::bit(64)) <= ${maxDistance}
    )`);
  for (const { idx } of rows) duplicates.add(Number(idx) - 1);

  hashes.forEach((hash, index) => {
    if (hashes.slice(0, index).some((earlier) => hammingDistance(earlier, hash) <= maxDistance)) {
      duplicates.add(index);
    }
  });
  return duplicates;
}
