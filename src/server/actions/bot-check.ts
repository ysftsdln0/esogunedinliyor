"use server";

import { headers } from "next/headers";
import { actionError, type BotChallengeResult } from "../../lib/upload-contract";
import { createBotChallenge } from "../bot-check";
import { ConfigError, getKvkkController } from "../config";
import { logError } from "../log";
import { guardRequest } from "../request-guard";

/**
 * Yeni bir ALTCHA meydan okuması. Ayrı bir kamusal Route Handler yerine Server
 * Action: Origin/IP kontrolü (`guardRequest`) diğer action'larla aynıdır ve yeni
 * bir GET yolu açılmaz. Meydan okuma üretmek veritabanına dokunmaz; tek bir
 * PBKDF2 türetmesi + HMAC'tir (~1 ms), bu yüzden ayrı hız sınırı yoktur.
 * Asıl sınırlar gönderimde uygulanır (tek kullanım, başarısız doğrulama kovası).
 */
export async function requestBotChallenge(): Promise<BotChallengeResult> {
  const guard = await guardRequest(await headers());
  if (!guard.ok) return actionError(guard.code);
  try {
    if (!getKvkkController()) return actionError("upload_closed");
    return { ok: true, data: await createBotChallenge() };
  } catch (error) {
    logError(error instanceof ConfigError ? "server_misconfigured" : "bot_challenge_failed", error);
    return actionError("server_misconfigured");
  }
}
