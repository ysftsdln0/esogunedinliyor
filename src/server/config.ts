import "server-only";

/** Sunucu yapılandırması eksik veya güvensiz olduğunda fırlatılır; kullanıcıya `server_misconfigured` döner. */
export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

const MIN_SECRET_LENGTH = 32;

function read(name: string): string | null {
  const value = process.env[name]?.trim();
  return value ? value : null;
}

/** HMAC anahtarlarının kökü (IP anahtarı, draft imzası, panel oturumu). En az 32 karakter. */
export function getAppSecret(): string {
  const secret = read("APP_SECRET");
  if (!secret || secret.length < MIN_SECRET_LENGTH) {
    throw new ConfigError(`APP_SECRET en az ${MIN_SECRET_LENGTH} karakter olmalı.`);
  }
  return secret;
}

/**
 * Sahte dış istemciler (vision, Spotify, Turnstile) yalnızca test/geliştirmede açılabilir.
 * Üretimde `MOCK_EXTERNAL=1` görülürse kapalı kalmak için hata fırlatır.
 */
export function isMockExternalEnabled(): boolean {
  if (process.env.MOCK_EXTERNAL !== "1") return false;
  if (process.env.NODE_ENV === "production") {
    throw new ConfigError("MOCK_EXTERNAL üretim ortamında kullanılamaz.");
  }
  return true;
}

/**
 * Sunucu "şimdi" saati. Yalnızca `MOCK_EXTERNAL=1` ve `NODE_ENV !== "production"`
 * iken `NOW_OVERRIDE` (ISO 8601) okunur; aksi hâlde gerçek saat döner.
 */
export function getNow(): Date {
  if (isMockExternalEnabled()) {
    const override = read("NOW_OVERRIDE");
    if (override) {
      const parsed = Date.parse(override);
      if (!Number.isNaN(parsed)) return new Date(parsed);
    }
  }
  return new Date();
}

/** Nginx gibi güvenilen bir vekil `X-Real-IP` başlığını yazıyorsa `true`. */
export function trustProxy(): boolean {
  return process.env.TRUST_PROXY === "1";
}

/** Veri sorumlusu bilgisi; ikisi de yoksa yükleme kapalıdır. */
export function getKvkkController(): { name: string; contact: string } | null {
  const name = read("KVKK_CONTROLLER_NAME");
  const contact = read("KVKK_CONTACT");
  return name && contact ? { name, contact } : null;
}

export function getTurnstileConfig() {
  return { siteKey: read("TURNSTILE_SITE_KEY"), secretKey: read("TURNSTILE_SECRET_KEY") };
}

export function getSpotifyCredentials(): { clientId: string; clientSecret: string } | null {
  const clientId = read("SPOTIFY_CLIENT_ID");
  const clientSecret = read("SPOTIFY_CLIENT_SECRET");
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

export const DEFAULT_VISION_MODEL = "claude-haiku-5-5";

export function getVisionModel(): string {
  return read("VISION_MODEL") ?? DEFAULT_VISION_MODEL;
}

export function getAnthropicApiKey(): string | null {
  return read("ANTHROPIC_API_KEY");
}

/** scrypt biçimli panel parola özeti (`npm run admin:hash`); yoksa panel girişi kapalıdır. */
export function getAdminPasswordHash(): string | null {
  return read("ADMIN_PASSWORD_HASH");
}

/** Origin kontrolü için kamusal adres (ör. `https://esoguwrapped.com`); yoksa Host başlığı kullanılır. */
export function getAppOrigin(): string | null {
  return read("APP_ORIGIN");
}
