import "server-only";

import { z } from "zod";
import { MOCK_TURNSTILE_TOKEN_PREFIX, type TurnstileAction } from "../lib/upload-contract";
import { ConfigError, getAppOrigin, getTurnstileConfig, isMockExternalEnabled, isProduction } from "./config";

/** Sahte modda bu token her zaman reddedilir (hata yolu testleri için). */
export const MOCK_TURNSTILE_FAIL_TOKEN = "mock-turnstile-fail";

const VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const TIMEOUT_MS = 5_000;
const MAX_TOKEN_LENGTH = 2048;

export type TurnstileOutcome =
  | { ok: true }
  /** `mismatch`: token başka bir hostname veya action için üretilmiş. */
  | { ok: false; reason: "missing" | "rejected" | "mismatch" | "unavailable" };

export interface TurnstileVerifier {
  /** `action`, widget'a verilen `data-action` ile aynı olmalıdır (`TURNSTILE_ACTIONS`). */
  verify(token: string, action: TurnstileAction): Promise<TurnstileOutcome>;
}

export interface TurnstileVerifierOptions {
  fetchImpl?: typeof fetch;
  /** Siteverify `hostname` alanının eşleşmesi gereken değer; `null` ise kontrol edilmez. */
  expectedHostname?: string | null;
  /**
   * `true` ise yanıttaki `action` birebir eşleşmelidir (boş action reddedilir).
   * `false` iken (geliştirme, Cloudflare test anahtarları boş action döner) yalnızca
   * dolu ve farklı bir action reddedilir.
   */
  strictAction?: boolean;
}

const siteverifyResponse = z.object({
  success: z.boolean(),
  hostname: z.string().optional(),
  action: z.string().optional(),
});

/** Cloudflare siteverify. Ağ hatası veya zaman aşımında kapalı kalır (reddeder). */
export function createTurnstileVerifier(secretKey: string, options: TurnstileVerifierOptions = {}): TurnstileVerifier {
  const { fetchImpl = fetch, expectedHostname = null, strictAction = false } = options;
  return {
    async verify(token, action) {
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
        const result = parsed.data;
        if (!result.success) return { ok: false, reason: "rejected" };
        if (expectedHostname !== null && result.hostname !== expectedHostname) return { ok: false, reason: "mismatch" };
        const givenAction = result.action ?? "";
        if ((strictAction || givenAction !== "") && givenAction !== action) return { ok: false, reason: "mismatch" };
        return { ok: true };
      } catch {
        return { ok: false, reason: "unavailable" };
      }
    },
  };
}

/**
 * Sahte doğrulayıcı. Sahte widget tokenları (`mock-turnstile:<action>:<nonce>`) gerçek
 * Siteverify gibi action eşleşmesi ister; başka bir action için üretilmiş token `mismatch`
 * döner. Diğer boş olmayan tokenlar (birim/entegrasyon testleri) kabul edilir.
 */
export const mockTurnstileVerifier: TurnstileVerifier = {
  async verify(token, action) {
    if (!token) return { ok: false, reason: "missing" };
    if (token === MOCK_TURNSTILE_FAIL_TOKEN) return { ok: false, reason: "rejected" };
    if (token.startsWith(MOCK_TURNSTILE_TOKEN_PREFIX)) {
      const tokenAction = token.slice(MOCK_TURNSTILE_TOKEN_PREFIX.length).split(":", 1)[0];
      if (tokenAction !== action) return { ok: false, reason: "mismatch" };
    }
    return { ok: true };
  },
};

/** Üretimde Siteverify `hostname` alanı `APP_ORIGIN` hostu ile eşleşmelidir. */
function productionHostname(): string {
  const origin = getAppOrigin();
  if (!origin) throw new ConfigError("Üretimde APP_ORIGIN tanımlı olmalı.", "app_origin");
  return new URL(origin).hostname;
}

export function getTurnstileVerifier(): TurnstileVerifier {
  if (isMockExternalEnabled()) return mockTurnstileVerifier;
  const { secretKey } = getTurnstileConfig();
  if (!secretKey) throw new ConfigError("TURNSTILE_SECRET_KEY tanımlı değil.");
  const production = isProduction();
  return createTurnstileVerifier(secretKey, {
    expectedHostname: production ? productionHostname() : null,
    strictAction: production,
  });
}
