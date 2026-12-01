import "server-only";

import { z } from "zod";
import { ConfigError, getTurnstileConfig, isMockExternalEnabled } from "./config";

/** Sahte modda bu token her zaman reddedilir (hata yolu testleri için). */
export const MOCK_TURNSTILE_FAIL_TOKEN = "mock-turnstile-fail";

const VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const TIMEOUT_MS = 5_000;
const MAX_TOKEN_LENGTH = 2048;

export type TurnstileOutcome =
  | { ok: true }
  | { ok: false; reason: "missing" | "rejected" | "unavailable" };

export interface TurnstileVerifier {
  verify(token: string): Promise<TurnstileOutcome>;
}

const siteverifyResponse = z.object({ success: z.boolean() });

/** Cloudflare siteverify. Ağ hatası veya zaman aşımında kapalı kalır (reddeder). */
export function createTurnstileVerifier(secretKey: string, fetchImpl: typeof fetch = fetch): TurnstileVerifier {
  return {
    async verify(token) {
      if (!token || token.length > MAX_TOKEN_LENGTH) return { ok: false, reason: "missing" };
      try {
        const response = await fetchImpl(VERIFY_URL, {
          method: "POST",
          body: new URLSearchParams({ secret: secretKey, response: token }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (!response.ok) return { ok: false, reason: "unavailable" };
        const parsed = siteverifyResponse.safeParse(await response.json());
        if (!parsed.success) return { ok: false, reason: "unavailable" };
        return parsed.data.success ? { ok: true } : { ok: false, reason: "rejected" };
      } catch {
        return { ok: false, reason: "unavailable" };
      }
    },
  };
}

export const mockTurnstileVerifier: TurnstileVerifier = {
  async verify(token) {
    if (!token) return { ok: false, reason: "missing" };
    return token === MOCK_TURNSTILE_FAIL_TOKEN ? { ok: false, reason: "rejected" } : { ok: true };
  },
};

export function getTurnstileVerifier(): TurnstileVerifier {
  if (isMockExternalEnabled()) return mockTurnstileVerifier;
  const { secretKey } = getTurnstileConfig();
  if (!secretKey) throw new ConfigError("TURNSTILE_SECRET_KEY tanımlı değil.");
  return createTurnstileVerifier(secretKey);
}
