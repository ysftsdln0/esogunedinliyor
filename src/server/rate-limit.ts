import "server-only";

import { and, eq, like, lte, or, sql } from "drizzle-orm";
import type { Db } from "./db";
import { hmac } from "./crypto";
import { rateLimits } from "./schema";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/**
 * Sabit pencereli sınırlar. Anahtar `kova:HMAC(IP)`; kampüs Wi-Fi'ı ve operatör
 * CGNAT'ı yüzünden çok sayıda öğrenci aynı IP'yi paylaşır, bu yüzden gönderim
 * kovaları kişi değil IP başına cömerttir:
 *
 * - `submit`: yalnızca başarıyla kaydedilen gönderimler (1000/gün). Kayıt
 *   transaction'ında, gönderim satırıyla birlikte artar.
 * - `rejected`: `invalid_input`, `already_submitted` ve `duplicate_submission`
 *   ile biten denemeler (60/saat). Betikli denemeleri durdurur; başarı kotasına dokunmaz.
 * - `bot_check`: başarısız ALTCHA bot doğrulamaları (10/saat).
 * - `login`: panel girişi (5/15 dk).
 * - `cover_preview`: kontrol ekranındaki kapak önizlemesi (600/saat). Her istek
 *   bir hak düşer; arayüz yalnızca henüz sorulmamış adları, düzenleme durunca
 *   (debounce) sorar, bu yüzden bir öğrenci tipik olarak 5–20 istek yapar.
 *   Sınır, paylaşılan IP'de bile Spotify aramasını ve kapak indirmesini sınırlar;
 *   dolunca önizleme kapaksız (desenli) kalır, gönderim etkilenmez.
 */
export const RATE_LIMITS = {
  submit: { limit: 1000, windowMs: 24 * HOUR },
  rejected: { limit: 60, windowMs: HOUR },
  bot_check: { limit: 10, windowMs: HOUR },
  login: { limit: 5, windowMs: 15 * MINUTE },
  cover_preview: { limit: 600, windowMs: HOUR },
} as const;

export type RateLimitBucket = keyof typeof RATE_LIMITS;

/** Kova başına üst sınır değişikliği (testlerde küçük sınır vermek için). Pencere değişmez. */
export type RateLimitCaps = Partial<Record<RateLimitBucket, number>>;

export interface RateLimitDecision {
  allowed: boolean;
  /** Pencerede kalan hak (0 veya üstü). */
  remaining: number;
  retryAfterSeconds: number;
}

/** Ham IP saklanmaz; anahtar `kova:HMAC(IP)` olur. */
export function rateLimitKey(bucket: RateLimitBucket, subject: string): string {
  return `${bucket}:${hmac("rate-limit", subject).toString("base64url")}`;
}

function windowOf(bucket: RateLimitBucket, now: Date, caps: RateLimitCaps) {
  const { limit, windowMs } = RATE_LIMITS[bucket];
  const windowStart = new Date(Math.floor(now.getTime() / windowMs) * windowMs);
  const retryAfterSeconds = Math.max(1, Math.ceil((windowStart.getTime() + windowMs - now.getTime()) / 1000));
  return { limit: caps[bucket] ?? limit, windowStart, retryAfterSeconds };
}

/** Bir hak tüketir. Sayaç tek bir atomik upsert ile artar; eşzamanlı isteklerde de doğrudur. */
export async function consumeRateLimit(
  db: Pick<Db, "insert">,
  bucket: RateLimitBucket,
  subject: string,
  now: Date,
  caps: RateLimitCaps = {},
): Promise<RateLimitDecision> {
  const { limit, windowStart, retryAfterSeconds } = windowOf(bucket, now, caps);
  const [{ count }] = await db.insert(rateLimits)
    .values({ key: rateLimitKey(bucket, subject), windowStart, count: 1 })
    .onConflictDoUpdate({
      target: [rateLimits.key, rateLimits.windowStart],
      set: { count: sql`${rateLimits.count} + 1` },
    })
    .returning({ count: rateLimits.count });

  return { allowed: count <= limit, remaining: Math.max(0, limit - count), retryAfterSeconds };
}

/**
 * Hak tüketmeden bakar: pencerede en az bir hak kaldı mı. Eşzamanlı istekler
 * aynı anda geçebilir; kesin sınır gereken yerde ardından `consumeRateLimit` gelir.
 */
export async function peekRateLimit(
  db: Pick<Db, "select">,
  bucket: RateLimitBucket,
  subject: string,
  now: Date,
  caps: RateLimitCaps = {},
): Promise<RateLimitDecision> {
  const { limit, windowStart, retryAfterSeconds } = windowOf(bucket, now, caps);
  const [row] = await db.select({ count: rateLimits.count }).from(rateLimits)
    .where(and(eq(rateLimits.key, rateLimitKey(bucket, subject)), eq(rateLimits.windowStart, windowStart)));
  const count = row?.count ?? 0;
  return { allowed: count < limit, remaining: Math.max(0, limit - count), retryAfterSeconds };
}

/** Her kovanın süresi dolmuş sayaçlarını siler. */
export async function pruneRateLimits(db: Pick<Db, "delete">, now: Date): Promise<void> {
  await db.delete(rateLimits).where(or(
    ...Object.entries(RATE_LIMITS).map(([bucket, { windowMs }]) => and(
      like(rateLimits.key, `${bucket}:%`),
      lte(rateLimits.windowStart, new Date(now.getTime() - windowMs)),
    )),
  ));
}
