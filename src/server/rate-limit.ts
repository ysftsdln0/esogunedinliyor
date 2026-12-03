import "server-only";

import { isIPv4, isIPv6 } from "node:net";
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
 * - `cover_preview`: kontrol ekranındaki kapak önizlemesi (3000 ad/saat). İstek
 *   değil, istekteki farklı ad sayısı düşer (sanatçı + şarkı; istek başına en fazla
 *   10). OCR'dan gelen ilk istek ~10 ad, sonraki her düzenleme 1–2 ad, bulunamayan
 *   ad bir kez yeniden sorulur: bir öğrenci tipik olarak 15–40 ad harcar. 3000,
 *   kampüs NAT'ında bir IP'nin arkasındaki ~75–200 öğrencinin bir saatte önizleme
 *   almasına yeter; bundan sonrası Spotify'a gitmez. Dakikalık ani yük ayrıca süreç
 *   içinde sınırlanır (`COVER_PREVIEW_BURST`, dakikada 20 istek). Bu kovanın konusu
 *   `rateLimitSubject` ile IPv6'da /64 önekidir. Dolunca önizleme kapaksız
 *   (desenli) kalır, gönderim etkilenmez.
 * - `image_read`: görsel okuma isteği (1000/saat, IP başına; IPv6'da /64). Kampüs
 *   NAT'ında bir IP'nin arkasında çok öğrenci olduğu için cömerttir; bir öğrenci en
 *   fazla 5 görsel okur. Dakikalık ani yük ayrıca süreç içinde sınırlanır
 *   (`IMAGE_READ_BURST`). Dolunca `rate_limited`.
 * - `image_read_daily`: tüm sitenin günlük Gemini çağrısı bütçesi (tek sabit konu,
 *   kişiye bağlı değil). Her gerçek çağrı bir sayılır; yedek model denemesi ayrıca
 *   sayılır. Sınır `GEMINI_DAILY_IMAGE_LIMIT` ile verilir (`caps`);
 *   buradaki değer varsayılandır. Dolunca okuma `read_unavailable` döner; öğrenci
 *   biraz sonra yeniden dener (elle giriş yoktur).
 */
export const RATE_LIMITS = {
  submit: { limit: 1000, windowMs: 24 * HOUR },
  rejected: { limit: 60, windowMs: HOUR },
  bot_check: { limit: 10, windowMs: HOUR },
  login: { limit: 5, windowMs: 15 * MINUTE },
  cover_preview: { limit: 3000, windowMs: HOUR },
  image_read: { limit: 1000, windowMs: HOUR },
  image_read_daily: { limit: 10_000, windowMs: 24 * HOUR },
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

/** IPv6 adresinin sekiz 16 bitlik parçası; geçersizse `null`. Bölge (`%eth0`) atılır. */
export function ipv6Hextets(value: string): number[] | null {
  const address = value.split("%", 1)[0] ?? "";
  if (!isIPv6(address)) return null;
  let head = address;
  const tail: number[] = [];
  const embedded = /(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(address);
  if (embedded) {
    const [a, b, c, d] = embedded.slice(1).map(Number);
    tail.push((a << 8) | b, (c << 8) | d);
    head = address.slice(0, -embedded[0].length);
    if (head.endsWith(":") && !head.endsWith("::")) head = head.slice(0, -1);
  }
  const parts = (part: string) => (part === "" ? [] : part.split(":").map((hextet) => Number.parseInt(hextet, 16)));
  const gap = head.indexOf("::");
  if (gap < 0) {
    const all = [...parts(head), ...tail];
    return all.length === 8 ? all : null;
  }
  const left = parts(head.slice(0, gap));
  const right = parts(head.slice(gap + 2));
  const missing = 8 - left.length - right.length - tail.length;
  return missing >= 0 ? [...left, ...new Array<number>(missing).fill(0), ...right, ...tail] : null;
}

/**
 * Hız sınırı konusu: IPv4 olduğu gibi; IPv6'da /64 öneki (`2001:db8:1:2::/64`).
 * Tek bir IPv6 abonesi genelde bütün bir /64 alır; adres başına sayılsa her istek
 * yeni bir adresten gelip sınırı aşabilirdi. IPv4'e eşlenmiş IPv6 (`::ffff:a.b.c.d`)
 * IPv4 sayılır. IP olmayan değer (geliştirmedeki ortak kova) olduğu gibi kalır.
 */
export function rateLimitSubject(ip: string): string {
  if (isIPv4(ip)) return ip;
  const hextets = ipv6Hextets(ip);
  if (!hextets) return ip;
  if (hextets.slice(0, 5).every((hextet) => hextet === 0) && hextets[5] === 0xffff) {
    return [hextets[6] >> 8, hextets[6] & 0xff, hextets[7] >> 8, hextets[7] & 0xff].join(".");
  }
  return `${hextets.slice(0, 4).map((hextet) => hextet.toString(16)).join(":")}::/64`;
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

/**
 * `cost` kadar hak tüketir (varsayılan 1). Sayaç tek bir atomik upsert ile artar;
 * eşzamanlı isteklerde de doğrudur. Sınırı aşan istek de sayılır (reddedilse bile).
 */
export async function consumeRateLimit(
  db: Pick<Db, "insert">,
  bucket: RateLimitBucket,
  subject: string,
  now: Date,
  caps: RateLimitCaps = {},
  cost = 1,
): Promise<RateLimitDecision> {
  if (!Number.isInteger(cost) || cost < 1) throw new RangeError("cost must be a positive integer");
  const { limit, windowStart, retryAfterSeconds } = windowOf(bucket, now, caps);
  const [{ count }] = await db.insert(rateLimits)
    .values({ key: rateLimitKey(bucket, subject), windowStart, count: cost })
    .onConflictDoUpdate({
      target: [rateLimits.key, rateLimits.windowStart],
      set: { count: sql`${rateLimits.count} + ${cost}` },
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
