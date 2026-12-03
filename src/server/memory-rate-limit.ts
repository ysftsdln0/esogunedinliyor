import "server-only";

import { hmac } from "./crypto";

export interface TokenBucketOptions {
  /** Kovanın alabileceği en fazla hak (ani yük). */
  capacity: number;
  /** Dakikada yenilenen hak. */
  refillPerMinute: number;
  /** Bellekte tutulacak en fazla anahtar; aşılınca dolu ve en eski kovalar atılır. */
  maxKeys: number;
}

export interface TokenBucketDecision {
  allowed: boolean;
  /** Reddedildiyse bir hak yenilenene kadar beklenecek saniye; izin verildiyse 0. */
  retryAfterSeconds: number;
}

interface Bucket {
  tokens: number;
  updatedAt: number;
}

/**
 * Süreç içi token bucket. Veritabanına yazmaz; süreç yeniden başlarsa sıfırlanır.
 * Ucuz ama kaba bir iç katmandır: dış sınır Nginx `limit_req`'tir.
 */
export class TokenBucketLimiter {
  private readonly buckets = new Map<string, Bucket>();
  private readonly refillPerMs: number;

  constructor(private readonly options: TokenBucketOptions) {
    if (!(options.capacity >= 1) || !(options.refillPerMinute > 0) || !(options.maxKeys >= 1)) {
      throw new RangeError("invalid token bucket options");
    }
    this.refillPerMs = options.refillPerMinute / 60_000;
  }

  /** Bellekteki anahtar sayısı. */
  get size(): number {
    return this.buckets.size;
  }

  private level(bucket: Bucket, nowMs: number): number {
    const elapsed = Math.max(0, nowMs - bucket.updatedAt);
    return Math.min(this.options.capacity, bucket.tokens + elapsed * this.refillPerMs);
  }

  /** `key` için bir hak tüketmeyi dener. */
  take(key: string, nowMs: number): TokenBucketDecision {
    const existing = this.buckets.get(key);
    const tokens = existing ? this.level(existing, nowMs) : this.options.capacity;
    if (tokens < 1) {
      if (existing) {
        existing.tokens = tokens;
        existing.updatedAt = nowMs;
      }
      return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((1 - tokens) / this.refillPerMs / 1000)) };
    }
    // Son kullanılan sona gelsin (Map ekleme sırası en eskiyi başta tutar).
    this.buckets.delete(key);
    this.buckets.set(key, { tokens: tokens - 1, updatedAt: nowMs });
    if (this.buckets.size > this.options.maxKeys) this.evict(nowMs);
    return { allowed: true, retryAfterSeconds: 0 };
  }

  /** Önce yeniden dolmuş kovaları (bilgi taşımaz), yetmezse en eskileri atar. */
  private evict(nowMs: number): void {
    for (const [key, bucket] of this.buckets) {
      if (this.level(bucket, nowMs) >= this.options.capacity) this.buckets.delete(key);
    }
    for (const key of this.buckets.keys()) {
      if (this.buckets.size <= this.options.maxKeys) break;
      this.buckets.delete(key);
    }
  }
}

/**
 * `requestBotChallenge` için IP başına sınır: dakikada 60 hak, 60'lık ani yük.
 * Kampüs NAT'ında bir IP'nin arkasında çok öğrenci olduğu için cömerttir; meydan
 * okuma üretmek ucuzdur (~1 ms) ve asıl sınırlar gönderimdedir.
 */
export const BOT_CHALLENGE_LIMIT: TokenBucketOptions = { capacity: 60, refillPerMinute: 60, maxKeys: 10_000 };

const globalLimits = globalThis as typeof globalThis & { wrappedBotChallengeLimiter?: TokenBucketLimiter };

function botChallengeLimiter(): TokenBucketLimiter {
  globalLimits.wrappedBotChallengeLimiter ??= new TokenBucketLimiter(BOT_CHALLENGE_LIMIT);
  return globalLimits.wrappedBotChallengeLimiter;
}

/** Ham IP bellekte de tutulmaz; anahtar `HMAC(IP)`'dir. */
export function takeBotChallengeToken(ip: string, nowMs: number, limiter = botChallengeLimiter()): TokenBucketDecision {
  return limiter.take(hmac("bot-challenge-limit", ip).toString("base64url"), nowMs);
}

/**
 * Kapak önizlemesinde IP başına ani yük sınırı: dakikada 20 istek, 20'lik ani yük.
 * İstemci düzenleme durunca (500 ms) tek istek atar; tek öğrenci bunu nadiren aşar.
 * Saatlik ad bütçesi (`RATE_LIMITS.cover_preview`) ayrıca veritabanında tutulur.
 * Konu `rateLimitSubject` çıktısıdır (IPv6'da /64).
 */
export const COVER_PREVIEW_BURST: TokenBucketOptions = { capacity: 20, refillPerMinute: 20, maxKeys: 10_000 };

const globalPreviewLimits = globalThis as typeof globalThis & { wrappedCoverPreviewLimiter?: TokenBucketLimiter };

export function coverPreviewBurstLimiter(): TokenBucketLimiter {
  globalPreviewLimits.wrappedCoverPreviewLimiter ??= new TokenBucketLimiter(COVER_PREVIEW_BURST);
  return globalPreviewLimits.wrappedCoverPreviewLimiter;
}

/** Ham IP bellekte de tutulmaz; anahtar `HMAC(konu)`'dur. */
export function takeCoverPreviewToken(subject: string, nowMs: number, limiter = coverPreviewBurstLimiter()): TokenBucketDecision {
  return limiter.take(hmac("cover-preview-burst", subject).toString("base64url"), nowMs);
}

/**
 * Görsel okumada IP (IPv6'da /64) başına ani yük sınırı: dakikada 120 görsel, 120'lik
 * ani yük. Kampüs NAT'ında tek IP'nin arkasında çok öğrenci olur ve her öğrenci en
 * fazla 5 görsel okutur; bu yüzden cömerttir. Asıl korumalar saatlik IP sınırı
 * (`RATE_LIMITS.image_read`, veritabanı), günlük site bütçesi ve süreç
 * eşzamanlılık sınırıdır. Konu `rateLimitSubject` çıktısıdır.
 */
export const IMAGE_READ_BURST: TokenBucketOptions = { capacity: 120, refillPerMinute: 120, maxKeys: 10_000 };

const globalImageReadLimits = globalThis as typeof globalThis & { wrappedImageReadLimiter?: TokenBucketLimiter };

export function imageReadBurstLimiter(): TokenBucketLimiter {
  globalImageReadLimits.wrappedImageReadLimiter ??= new TokenBucketLimiter(IMAGE_READ_BURST);
  return globalImageReadLimits.wrappedImageReadLimiter;
}

/** Ham IP bellekte de tutulmaz; anahtar `HMAC(konu)`'dur. */
export function takeImageReadToken(subject: string, nowMs: number, limiter = imageReadBurstLimiter()): TokenBucketDecision {
  return limiter.take(hmac("image-read-burst", subject).toString("base64url"), nowMs);
}
