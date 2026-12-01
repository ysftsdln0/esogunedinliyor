import "server-only";

/** `events` kaydına yazılabilen yapılandırma hatası nedenleri (gizli bilgi içermez). */
export type ConfigErrorReason = "missing_config" | "app_origin" | "trust_proxy" | "client_ip";

/** Sunucu yapılandırması eksik veya güvensiz olduğunda fırlatılır; kullanıcıya `server_misconfigured` döner. */
export class ConfigError extends Error {
  readonly reason: ConfigErrorReason;

  constructor(message: string, reason: ConfigErrorReason = "missing_config") {
    super(message);
    this.name = "ConfigError";
    this.reason = reason;
  }
}

/** Üretimde vekil/origin ayarları kapalı kalır (fail closed); geliştirme ve test esnektir. */
export function isProduction(): boolean {
  return process.env.NODE_ENV === "production";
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

/**
 * Nginx gibi güvenilen bir vekil `X-Real-IP` başlığını yazıyorsa `true`.
 * Üretimde zorunludur: `TRUST_PROXY=1` değilse `ConfigError` fırlatır; aksi hâlde
 * tüm istemciler hız sınırında tek bir ortak kovayı paylaşırdı.
 */
export function trustProxy(): boolean {
  if (process.env.TRUST_PROXY === "1") return true;
  if (isProduction()) throw new ConfigError("Üretimde TRUST_PROXY=1 olmalı.", "trust_proxy");
  return false;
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

function parseOrigin(value: string): URL | null {
  try {
    const url = new URL(value);
    const bare = url.pathname === "/" && !url.search && !url.hash && !url.username && !url.password;
    return bare && (url.protocol === "https:" || url.protocol === "http:") ? url : null;
  } catch {
    return null;
  }
}

/**
 * Origin kontrolü için kamusal adres (ör. `https://esoguwrapped.com`); şema,
 * host ve port içeren tam origin döner. Yol, sorgu veya kimlik bilgisi içeremez.
 *
 * Üretimde zorunludur ve `https://` olmalıdır; aksi hâlde `ConfigError`.
 * Geliştirmede boşsa `null` döner ve Host başlığı kullanılır.
 */
export function getAppOrigin(): string | null {
  const value = read("APP_ORIGIN");
  if (!value) {
    if (isProduction()) throw new ConfigError("Üretimde APP_ORIGIN tanımlı olmalı.", "app_origin");
    return null;
  }
  const url = parseOrigin(value);
  if (!url || (isProduction() && url.protocol !== "https:")) {
    throw new ConfigError("APP_ORIGIN tam bir origin olmalı (üretimde https://).", "app_origin");
  }
  return url.origin;
}
