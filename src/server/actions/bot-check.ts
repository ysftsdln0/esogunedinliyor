"use server";

import { headers } from "next/headers";
import { actionError, type BotChallengeResult } from "../../lib/upload-contract";
import { createBotChallenge } from "../bot-check";
import { ConfigError, getNow } from "../config";
import { logError } from "../log";
import { takeBotChallengeToken } from "../memory-rate-limit";
import { guardRequest } from "../request-guard";
import { uploadClosedError } from "../upload-window";

/**
 * Yeni bir ALTCHA meydan okuması. Ayrı bir kamusal Route Handler yerine Server
 * Action: Origin/IP kontrolü (`guardRequest`) diğer action'larla aynıdır ve yeni
 * bir GET yolu açılmaz. Meydan okuma üretmek veritabanına dokunmaz; tek bir
 * PBKDF2 türetmesi + HMAC'tir (~1 ms).
 *
 * Hız sınırı katmanları: dışta Nginx `limit_req` (tüm POST'lar), içte süreç içi
 * token bucket (`BOT_CHALLENGE_LIMIT`, HMAC(IP) başına; veritabanına yazmaz,
 * olay kaydı da yazmaz). Asıl sınırlar gönderimde uygulanır (tek kullanım,
 * başarısız doğrulama kovası).
 */
export async function requestBotChallenge(): Promise<BotChallengeResult> {
  const guard = await guardRequest(await headers());
  if (!guard.ok) return actionError(guard.code);
  try {
    const limit = takeBotChallengeToken(guard.ip, Date.now());
    if (!limit.allowed) return actionError("rate_limited", { retryAfterSeconds: limit.retryAfterSeconds });
    const closed = uploadClosedError(getNow());
    if (closed) return closed;
    return { ok: true, data: await createBotChallenge() };
  } catch (error) {
    logError(error instanceof ConfigError ? "server_misconfigured" : "bot_challenge_failed", error);
    return actionError("server_misconfigured");
  }
}
