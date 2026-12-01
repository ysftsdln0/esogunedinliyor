import "server-only";

import { and, like, lte, or, sql } from "drizzle-orm";
import type { Db } from "./db";
import { hmac } from "./crypto";
import { rateLimits } from "./schema";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/**
 * Sabit pencereli sınırlar: gönderim 3/gün, panel girişi 5/15 dk. `turnstile`
 * yalnızca başarısız bot doğrulamalarını sayar (10/saat); bot denemeleri sınırsız kalmaz.
 */
export const RATE_LIMITS = {
  submit: { limit: 3, windowMs: 24 * HOUR },
  turnstile: { limit: 10, windowMs: HOUR },
  login: { limit: 5, windowMs: 15 * MINUTE },
} as const;

export type RateLimitBucket = keyof typeof RATE_LIMITS;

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

/** Bir hak tüketir. Sayaç tek bir atomik upsert ile artar; eşzamanlı isteklerde de doğrudur. */
export async function consumeRateLimit(
  db: Pick<Db, "insert">,
  bucket: RateLimitBucket,
  subject: string,
  now: Date,
): Promise<RateLimitDecision> {
  const { limit, windowMs } = RATE_LIMITS[bucket];
  const windowStart = new Date(Math.floor(now.getTime() / windowMs) * windowMs);
  const [{ count }] = await db.insert(rateLimits)
    .values({ key: rateLimitKey(bucket, subject), windowStart, count: 1 })
    .onConflictDoUpdate({
      target: [rateLimits.key, rateLimits.windowStart],
      set: { count: sql`${rateLimits.count} + 1` },
    })
    .returning({ count: rateLimits.count });

  const retryAfterSeconds = Math.max(1, Math.ceil((windowStart.getTime() + windowMs - now.getTime()) / 1000));
  return { allowed: count <= limit, remaining: Math.max(0, limit - count), retryAfterSeconds };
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
