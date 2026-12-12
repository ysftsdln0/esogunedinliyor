import "server-only";

import {
  IMAGE_READ_BUSY_RETRY_AFTER_SECONDS, MAX_READ_IMAGE_BYTES, READ_IMAGE_TYPES, actionError, type ImageReadResult,
  type ReadImageType,
} from "../lib/upload-contract";
import { WaitingSemaphore } from "./bounded";
import { uploadClosedError } from "./upload-window";
import type { Db } from "./db";
import { recordEvent } from "./events";
import { ImageReaderError, type ImageReaderFailure, type WrappedImageReaderBundle } from "./gemini";
import { logError } from "./log";
import { takeImageReadToken, type TokenBucketLimiter } from "./memory-rate-limit";
import { consumeRateLimit, rateLimitSubject, type RateLimitCaps } from "./rate-limit";
import { sanitizeWrappedRead } from "./wrapped-read-sanitize";

/**
 * Tek ekran görüntüsünün sunucu tarafı okuması (`POST /api/gorsel-oku`).
 *
 * Görsel yalnızca bellekte, bu istek boyunca tutulur: diske, veritabanına,
 * günlüğe veya olaya yazılmaz; Gemini'ye yalnızca görsel ve sabit talimat gider
 * (ad, fakülte, IP gibi bilgi gitmez). Olaylarda yalnızca model, süre ve neden
 * kodu durur; okunan değerler asla.
 */

/** Okuyucu çağrısının toplam süre sınırı (birincil + yedek model denemesi dahil). */
export const IMAGE_READ_DEADLINE_MS = 30_000;
/**
 * Süreç başına aynı anda en fazla Gemini çağrısı. Lansman yükü: her öğrenci en fazla
 * 5 görsel; ücretli katman bu eşzamanlılığı rahat taşır, bellek ise görsel başına
 * ≤ 900 KB + base64 ile sınırlı kalır.
 */
export const IMAGE_READ_CONCURRENCY = 48;
/** Yuva bekleyebilecek en fazla istek ve en uzun bekleme; aşılınca `read_busy`. */
export const IMAGE_READ_MAX_WAITING = 200;
export const IMAGE_READ_MAX_WAIT_MS = 15_000;
/** Günlük bütçenin tek, sabit konusu (kişiye bağlı değil). */
export const DAILY_BUDGET_SUBJECT = "all";

/** Günlük Gemini çağrısı bütçesi doldu (okuyucu çağrı yapmadan durur). */
class DailyBudgetExhausted extends Error {
  constructor() {
    super("image_read_daily_budget");
    this.name = "DailyBudgetExhausted";
  }
}

const globalSlots = globalThis as typeof globalThis & { wrappedImageReadSlots?: WaitingSemaphore };

function imageReadSlots(): WaitingSemaphore {
  globalSlots.wrappedImageReadSlots ??= new WaitingSemaphore(IMAGE_READ_CONCURRENCY, IMAGE_READ_MAX_WAITING);
  return globalSlots.wrappedImageReadSlots;
}

export interface ImageReadContext {
  db: Db;
  now: Date;
  /** `getClientIp` çıktısı; yalnızca HMAC'lenmiş hâli kullanılır. */
  ip: string;
  /** Yapılandırılmış okuyucu; görsel okuma kapalıysa `null`. */
  reader: WrappedImageReaderBundle | null;
  /** Hız sınırı üst sınırları (testler için); `image_read_daily` varsayılanı okuyucunun günlük bütçesidir. */
  caps?: RateLimitCaps;
  burstLimiter?: TokenBucketLimiter;
  slots?: WaitingSemaphore;
  deadlineMs?: number;
  maxWaitMs?: number;
  clock?: () => number;
}

export interface ImageReadInput {
  bytes: Uint8Array;
  /** İsteğin `Content-Type` değeri (parametresiz, küçük harf). */
  mimeType: string;
  /** İstemci bağlantıyı kapatırsa iptal edilir; Gemini çağrısı da durur. */
  signal: AbortSignal;
}

/** Sihirli baytlardan görsel türü; tanınmazsa `null`. */
export function sniffImageType(bytes: Uint8Array): ReadImageType | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length >= png.length && png.every((byte, index) => bytes[index] === byte)) return "image/png";
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
  if (bytes.length >= 12 && ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  return null;
}

export function isReadImageType(value: string): value is ReadImageType {
  return (READ_IMAGE_TYPES as readonly string[]).includes(value);
}

type FailureReason = ImageReaderFailure | "busy" | "daily_budget";

/** Okuyucu ve kapasite hataları → kullanıcıya dönen kod. */
export function resultCodeFor(reason: FailureReason): "read_unavailable" | "read_failed" | "read_busy" {
  if (reason === "busy") return "read_busy";
  return reason === "quota" || reason === "config" || reason === "daily_budget"
    ? "read_unavailable"
    : "read_failed";
}

/**
 * Sıra: yükleme açık mı → okuyucu var mı → bayt sınırı + sihirli bayt (bildirilen
 * türle aynı olmalı) → IP ani yük sınırı (süreç içi) → IP saatlik sınırı
 * (`image_read`, istek başına) → süreç eşzamanlılık yuvası (en fazla ~15 sn bekler;
 * dolarsa `read_busy`) → okuyucu (~30 sn; birincil + yedek model) → temizleme
 * (`sanitizeWrappedRead`) → olay. Günlük site bütçesi (`image_read_daily`) her
 * gerçek Gemini çağrısından hemen önce birer birer harcanır (yedek deneme ayrı
 * sayılır); meşgul, iptal edilen ya da geçersiz istek bütçeden düşmez.
 */
export async function readWrappedImageCore(context: ImageReadContext, input: ImageReadInput): Promise<ImageReadResult> {
  const { db, now } = context;
  const clock = context.clock ?? Date.now;
  const closed = uploadClosedError(now);
  if (closed) return closed;
  const bundle = context.reader;
  // Okuma kapalıyken olay yazılmaz (her görsel için olay yığılmasın).
  if (!bundle) return actionError("read_unavailable");

  const { bytes, mimeType } = input;
  if (bytes.length < 1 || bytes.length > MAX_READ_IMAGE_BYTES) return actionError("invalid_image");
  if (!isReadImageType(mimeType) || sniffImageType(bytes) !== mimeType) return actionError("invalid_image");

  const subject = rateLimitSubject(context.ip);
  const burst = takeImageReadToken(subject, clock(), context.burstLimiter);
  if (!burst.allowed) return actionError("rate_limited", { retryAfterSeconds: burst.retryAfterSeconds });

  const caps: RateLimitCaps = { image_read_daily: bundle.dailyImageLimit, ...context.caps };
  const hourly = await consumeRateLimit(db, "image_read", subject, now, caps);
  if (!hourly.allowed) {
    await recordEvent(db, "rate_limited", { bucket: "image_read" }, now);
    return actionError("rate_limited", { retryAfterSeconds: hourly.retryAfterSeconds });
  }

  const fail = async (reason: FailureReason): Promise<ImageReadResult> => {
    await recordEvent(db, "parse_fail", { reason }, now);
    const code = resultCodeFor(reason);
    return code === "read_busy"
      ? actionError(code, { retryAfterSeconds: IMAGE_READ_BUSY_RETRY_AFTER_SECONDS })
      : actionError(code);
  };

  const release = await (context.slots ?? imageReadSlots())
    .acquire(context.maxWaitMs ?? IMAGE_READ_MAX_WAIT_MS, input.signal);
  if (!release) {
    // İstemci beklerken vazgeçtiyse olay yazılmaz; yanıtı okuyan yok.
    if (input.signal.aborted) return actionError("read_failed");
    return fail("busy");
  }

  const started = clock();
  const deadlineAt = started + (context.deadlineMs ?? IMAGE_READ_DEADLINE_MS);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(0, deadlineAt - started));
  const onClientAbort = () => controller.abort();
  if (input.signal.aborted) controller.abort();
  else input.signal.addEventListener("abort", onClientAbort, { once: true });
  try {
    const outcome = await bundle.reader.read({ bytes, mimeType }, controller.signal, {
      deadlineAt,
      beforeCall: async () => {
        const daily = await consumeRateLimit(db, "image_read_daily", DAILY_BUDGET_SUBJECT, now, caps);
        if (!daily.allowed) throw new DailyBudgetExhausted();
      },
    });
    const page = sanitizeWrappedRead(outcome.read);
    await recordEvent(db, "parse_ok", {
      model: outcome.model,
      fallback: outcome.fallback,
      ms: Math.max(0, clock() - started),
      wrapped: page.isWrapped,
    }, now);
    return { ok: true, data: { page } };
  } catch (error) {
    if (input.signal.aborted) return actionError("read_failed");
    if (error instanceof DailyBudgetExhausted) return fail("daily_budget");
    const reason: ImageReaderFailure = error instanceof ImageReaderError
      ? error.reason
      : controller.signal.aborted ? "timeout" : "upstream";
    logError("image_read_failed", error);
    return fail(reason);
  } finally {
    clearTimeout(timer);
    input.signal.removeEventListener("abort", onClientAbort);
    release();
  }
}
