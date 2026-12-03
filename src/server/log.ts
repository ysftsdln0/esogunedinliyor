import "server-only";

/**
 * Sunucu günlüğüne yazılabilecek hata kodları. Günlüğe yalnızca bu kodlardan biri,
 * hatanın sınıf adı (`err.name`) ve varsa Postgres SQLSTATE kodu yazılır.
 *
 * `error.message` asla yazılmaz: Drizzle sorgu hatalarında SQL ve bağlı
 * parametreler (token özeti, ad, IP anahtarı) mesajın içindedir.
 */
export const LOG_CODES = [
  "submit_failed",
  "personal_stats_failed",
  "login_failed",
  "flag_failed",
  "dashboard_failed",
  "card_read_failed",
  "cleanup_failed",
  "campus_stats_failed",
  "upload_page_read_failed",
  "event_write_failed",
  "server_misconfigured",
  "cover_sync_failed",
  "cover_read_failed",
  "covers_backfill_failed",
  "spotify_rematch_failed",
  "bot_challenge_failed",
  "submission_list_failed",
  "submission_delete_failed",
  "cover_preview_failed",
  "image_read_failed",
  "gemini_free_tier_key",
  "spotify_blocked",
] as const;
export type LogCode = (typeof LOG_CODES)[number];

/** Hata sınıf adı yalnızca tanımlayıcı karakterlerden oluşuyorsa yazılır. */
const SAFE_NAME = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
/** Postgres SQLSTATE: 5 karakter, rakam veya büyük harf. */
const SQLSTATE = /^[0-9A-Z]{5}$/;

function errorName(error: unknown): string {
  if (!(error instanceof Error)) return "NonError";
  return SAFE_NAME.test(error.name) ? error.name : "Error";
}

function readCode(value: unknown): string | null {
  if (typeof value !== "object" || value === null || !("code" in value)) return null;
  const { code } = value;
  return typeof code === "string" && SQLSTATE.test(code) ? code : null;
}

/** Hata zincirinde (`cause`) bulunan ilk SQLSTATE kodu. */
function sqlState(error: unknown): string | null {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && typeof current === "object" && current !== null; depth += 1) {
    const code = readCode(current);
    if (code) return code;
    current = "cause" in current ? current.cause : null;
  }
  return null;
}

/** Hata ayrıntısı (mesaj, parametre, yığın) olmadan tek satır günlük yazar. */
export function logError(code: LogCode, error: unknown): void {
  const state = sqlState(error);
  console.error(`[esoguwrapped] ${code} ${errorName(error)}${state ? ` sqlstate=${state}` : ""}`);
}

/** Bildirim alanı değeri: kısa tanımlayıcı metin; aksi hâlde `other` yazılır. */
const SAFE_VALUE = /^[A-Za-z0-9_.-]{1,64}$/;

function noticeValue(value: string | number | null): string {
  if (value === null) return "none";
  if (typeof value === "number") return Number.isFinite(value) ? String(Math.round(value)) : "nan";
  return SAFE_VALUE.test(value) ? value : "other";
}

/**
 * Hata olmayan olay için tek satır günlük (ör. Spotify engeli). Yalnızca çağıranın
 * seçtiği alan adları ve güvenli biçimli değerler yazılır; serbest metin `other` olur.
 * Token, anahtar veya kullanıcı verisi buraya verilmez.
 */
export function logNotice(code: LogCode, fields: Readonly<Record<string, string | number | null>>): void {
  const details = Object.entries(fields).map(([key, value]) => `${key}=${noticeValue(value)}`).join(" ");
  console.warn(`[esoguwrapped] ${code}${details ? ` ${details}` : ""}`);
}
