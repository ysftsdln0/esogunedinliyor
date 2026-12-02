import "server-only";

import { createChallenge, randomInt, verifySolution } from "altcha-lib";
import { deriveKey } from "altcha-lib/algorithms/pbkdf2";
import { lte } from "drizzle-orm";
import { z } from "zod";
import {
  BOT_CHECK_ACTIONS, MAX_BOT_CHECK_PAYLOAD_LENGTH, type BotChallenge, type BotCheckAction,
} from "../lib/upload-contract";
import { isMockExternalEnabled } from "./config";
import { hmac, sha256 } from "./crypto";
import type { Db } from "./db";
import { botCheckReplays } from "./schema";

/**
 * Kendi sunucumuzda çalışan ALTCHA proof-of-work bot doğrulaması (Cloudflare
 * Turnstile yerine). Tarayıcı üçüncü bir tarafa bağlanmaz: meydan okuma bir Server
 * Action ile gelir, çözüm tarayıcıda Web Worker'larda hesaplanır ve gönderimle
 * birlikte geri döner. Anahtarlar `APP_SECRET`'tan türetilir.
 *
 * Deterministik mod: sunucu `[minCounter, maxCounter]` aralığından gizli bir sayaç
 * seçip o sayacın PBKDF2 anahtarının ilk 16 baytını `keyPrefix` yapar; tarayıcı
 * sayaçları 0'dan deneyerek bulur. İş miktarı böylece sınırlı ve tekdüzedir
 * (şans yok). Sunucu doğrulaması tek bir HMAC'tir (`keySignature`).
 */

export const BOT_CHECK_ALGORITHM = "PBKDF2/SHA-256";
/** Meydan okumanın geçerlilik süresi. */
export const BOT_CHECK_TTL_MS = 10 * 60_000;

export interface BotCheckDifficulty {
  /** PBKDF2 yineleme sayısı (deneme başına). */
  cost: number;
  minCounter: number;
  maxCounter: number;
}

/**
 * Üretim zorluğu: deneme başına PBKDF2-SHA256 1000 yineleme, gizli sayaç 1200–3000.
 *
 * Ölçüm (2026-12-02, Playwright Chromium, gerçek widget, Apple M3 Max, 1 worker,
 * 9 çözüm): en az 120 ms, ortalama 202 ms, en çok 283 ms. 4 worker'la 105/178/252 ms
 * (iş WebCrypto çağrısıyla sınırlı, worker sayısı az etki ediyor). CDP CPU
 * yavaşlatması worker'lara uygulanmadığı için düşük uç telefon doğrudan ölçülemedi;
 * tek çekirdek farkı (~8×, Cortex-A55 sınıfı) ile tahmin ~1,0 / 1,6 / 2,3 sn.
 * Ayrıntı ve yeniden ölçüm: deploy/README.md.
 */
export const BOT_CHECK_DIFFICULTY: BotCheckDifficulty = { cost: 1_000, minCounter: 1_200, maxCounter: 3_000 };
/** `MOCK_EXTERNAL=1` (yalnızca test/geliştirme): aynı doğrulama, anında çözülen zorluk. */
export const MOCK_BOT_CHECK_DIFFICULTY: BotCheckDifficulty = { cost: 10, minCounter: 1, maxCounter: 20 };

export function getBotCheckDifficulty(): BotCheckDifficulty {
  return isMockExternalEnabled() ? MOCK_BOT_CHECK_DIFFICULTY : BOT_CHECK_DIFFICULTY;
}

function secrets() {
  return {
    hmacSignatureSecret: hmac("altcha-challenge-signature", "v1").toString("hex"),
    hmacKeySignatureSecret: hmac("altcha-key-signature", "v1").toString("hex"),
  };
}

export interface CreateBotChallengeOptions {
  action?: BotCheckAction;
  difficulty?: BotCheckDifficulty;
  /** Milisaniye cinsinden şimdi; varsayılan gerçek saat (`NOW_OVERRIDE` kullanılmaz). */
  now?: number;
}

/** İmzalı, 10 dakika geçerli yeni bir meydan okuma. */
export async function createBotChallenge(options: CreateBotChallengeOptions = {}): Promise<BotChallenge> {
  const { action = BOT_CHECK_ACTIONS.submit, difficulty = getBotCheckDifficulty(), now = Date.now() } = options;
  const challenge = await createChallenge({
    algorithm: BOT_CHECK_ALGORITHM,
    cost: difficulty.cost,
    counter: randomInt(difficulty.maxCounter, difficulty.minCounter),
    deriveKey,
    data: { action },
    expiresAt: Math.floor((now + BOT_CHECK_TTL_MS) / 1000),
    ...secrets(),
  });
  if (!challenge.signature) throw new Error("ALTCHA meydan okuması imzalanamadı.");
  return { parameters: challenge.parameters, signature: challenge.signature };
}

// ---------------------------------------------------------------------------
// Doğrulama
// ---------------------------------------------------------------------------

export type BotCheckFailure = "missing" | "malformed" | "expired" | "rejected" | "replayed";
export type BotCheckOutcome = { ok: true } | { ok: false; reason: BotCheckFailure };

export interface BotCheckVerifier {
  /** `payload`: widget'ın ürettiği base64 JSON (`{ challenge, solution }`). */
  verify(payload: string, action: BotCheckAction): Promise<BotCheckOutcome>;
}

/** Kullanılmış imzaları süreleri dolana kadar tutar; ilk kullanımda `true` döner. */
export interface ReplayStore {
  claim(signatureHash: Buffer, expiresAt: Date): Promise<boolean>;
}

export function dbReplayStore(db: Pick<Db, "insert">): ReplayStore {
  return {
    async claim(signatureHash, expiresAt) {
      const inserted = await db.insert(botCheckReplays).values({ signatureHash, expiresAt })
        .onConflictDoNothing({ target: botCheckReplays.signatureHash })
        .returning({ signatureHash: botCheckReplays.signatureHash });
      return inserted.length === 1;
    },
  };
}

/** Saklama: süresi dolan imzalar artık tekrar kullanılamaz (meydan okuma da geçersiz), silinir. */
export async function pruneBotCheckReplays(db: Pick<Db, "delete">, now: Date): Promise<void> {
  await db.delete(botCheckReplays).where(lte(botCheckReplays.expiresAt, now));
}

const hex = (length: string) => z.string().regex(new RegExp(`^(?:[0-9a-f]{2})${length}$`));
const payloadSchema = z.object({
  challenge: z.object({
    parameters: z.object({
      algorithm: z.string(),
      nonce: hex("{1,64}"),
      salt: hex("{1,64}"),
      cost: z.number().int().positive(),
      keyLength: z.number().int().positive().max(64),
      keyPrefix: hex("{1,64}"),
      keySignature: hex("{1,64}").optional(),
      expiresAt: z.number().int().positive(),
      data: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])).optional(),
    }).strict(),
    signature: hex("{32}"),
  }).strict(),
  solution: z.object({
    counter: z.number().int().min(0).max(0xffffffff),
    derivedKey: hex("{1,64}"),
    time: z.number().nonnegative().optional(),
  }).strict(),
}).strict();

function decode(payload: string): unknown {
  try {
    return JSON.parse(Buffer.from(payload, "base64").toString("utf8"));
  } catch {
    return null;
  }
}

export interface BotCheckVerifierOptions {
  replays: ReplayStore;
  /** Milisaniye cinsinden şimdi; varsayılan gerçek saat. */
  clock?: () => number;
}

/**
 * Sıra: biçim → algoritma → süre → imzalı `action` → ALTCHA imza ve çözüm
 * doğrulaması → tekrar oynatma (imza özeti ilk kez görülmeli). Her hata kapalı
 * kalır (reddeder); kütüphane hatası da `rejected` sayılır.
 */
export function createBotCheckVerifier({ replays, clock = Date.now }: BotCheckVerifierOptions): BotCheckVerifier {
  return {
    async verify(payload, action) {
      if (!payload || payload.length > MAX_BOT_CHECK_PAYLOAD_LENGTH) return { ok: false, reason: "missing" };
      const parsed = payloadSchema.safeParse(decode(payload));
      if (!parsed.success) return { ok: false, reason: "malformed" };
      const { challenge, solution } = parsed.data;
      const { parameters } = challenge;
      if (parameters.algorithm !== BOT_CHECK_ALGORITHM) return { ok: false, reason: "rejected" };
      if (parameters.expiresAt * 1000 <= clock()) return { ok: false, reason: "expired" };

      try {
        const result = await verifySolution({ challenge, solution, deriveKey, ...secrets() });
        if (result.expired) return { ok: false, reason: "expired" };
        if (!result.verified) return { ok: false, reason: "rejected" };
      } catch {
        return { ok: false, reason: "rejected" };
      }
      // `data` imzanın kapsamındadır; başka bir iş için üretilmiş meydan okuma geçmez.
      if (parameters.data?.action !== action) return { ok: false, reason: "rejected" };

      const fresh = await replays.claim(sha256(challenge.signature), new Date(parameters.expiresAt * 1000));
      return fresh ? { ok: true } : { ok: false, reason: "replayed" };
    },
  };
}

export function getBotCheckVerifier(db: Pick<Db, "insert">): BotCheckVerifier {
  return createBotCheckVerifier({ replays: dbReplayStore(db) });
}
