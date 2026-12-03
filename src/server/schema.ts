import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  customType,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });
/**
 * Gönderim giriş yöntemleri. Şema araç imajında (migration/seed) istemci
 * sözleşmesinden bağımsız yüklenir; `ENTRY_METHODS` ile eşitliği testte doğrulanır.
 */
export const entryMethods = ["ocr", "manual"] as const;
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const faculties = pgTable("faculties", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  shortName: text("short_name").notNull(),
});

/**
 * Fakülteye bağlı bölümler. Her fakültede listede olmayan öğrenciler için bir
 * "Diğer bölüm" satırı vardır (`<fakülte-id>-diger`); bu satır panelde görünür,
 * kampüs hikâyesinde gösterilmez. `(id, faculty_id)` benzersizliği gönderimlerin
 * kompozit yabancı anahtarı içindir: bölümün fakültesi gönderimin fakültesiyle aynı olmalı.
 */
export const departments = pgTable("departments", {
  id: text("id").primaryKey(),
  facultyId: text("faculty_id").notNull().references(() => faculties.id),
  name: text("name").notNull(),
  shortName: text("short_name").notNull(),
}, (table) => [
  unique("departments_id_faculty_id_unique").on(table.id, table.facultyId),
  index("departments_faculty_id_idx").on(table.facultyId),
]);

export const artists = pgTable("artists", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  nameNorm: text("name_norm").notNull(),
  spotifyId: text("spotify_id").unique(),
  /**
   * Spotify'ın verdiği kapak kaynağı (`https://i.scdn.co/image/<hex>`). Yalnızca
   * sunucu indirmesi için saklanır; tarayıcıya asla gönderilmez (bkz. `cover_images`).
   */
  imageUrl: text("image_url"),
  /**
   * Spotify yeniden eşleştirmesinin (`covers:backfill`) bu satırı kesin sonuçla
   * aradığı an (bulundu, bulunamadı veya başka satırla çakıştı). Doluysa satır
   * tekrar aranmaz; ağ hatası veya anahtarsız çalışma bu alanı yazmaz.
   */
  spotifyCheckedAt: timestamp("spotify_checked_at", { withTimezone: true }),
}, (table) => [
  index("artists_name_norm_trgm_idx").using("gin", table.nameNorm.op("gin_trgm_ops")),
]);

export const tracks = pgTable("tracks", {
  id: uuid("id").primaryKey().defaultRandom(),
  title: text("title").notNull(),
  titleNorm: text("title_norm").notNull(),
  artistId: uuid("artist_id").notNull().references(() => artists.id),
  spotifyId: text("spotify_id").unique(),
  /** Spotify kapak kaynağı; yalnızca sunucu indirmesi için (bkz. `artists.imageUrl`). */
  imageUrl: text("image_url"),
  /** Bkz. `artists.spotifyCheckedAt`. */
  spotifyCheckedAt: timestamp("spotify_checked_at", { withTimezone: true }),
}, (table) => [
  index("tracks_title_norm_trgm_idx").using("gin", table.titleNorm.op("gin_trgm_ops")),
]);

export const submissions = pgTable("submissions", {
  id: uuid("id").primaryKey().defaultRandom(),
  tokenHash: bytea("token_hash").notNull().unique(),
  facultyId: text("faculty_id").notNull().references(() => faculties.id),
  /**
   * `departments.id`. Bölüm alanından önceki gönderimlerde `NULL` ("Belirtilmemiş").
   * Kompozit yabancı anahtar (`department_id`, `faculty_id`) bölümün bu fakülteye ait
   * olmasını DB'de de zorunlu kılar; MATCH SIMPLE gereği `NULL` bölüm kontrol edilmez.
   */
  departmentId: text("department_id"),
  classYear: text("class_year"),
  minutes: integer("minutes").notNull(),
  topGenre: text("top_genre"),
  flagged: boolean("flagged").notNull().default(false),
  /**
   * `ocr` (görselden okunup kontrol edildi) veya `manual` (tamamen elle). Elle giriş
   * kapatıldı; `manual` yalnızca eski kayıtlarda bulunur ve yönetici istatistiğinde sayılır.
   */
  entryMethod: text("entry_method", { enum: entryMethods }).notNull(),
  /** OCR'nin doldurduğu alanlardan kullanıcının düzelttiği alan sayısı; `manual` için 0. */
  ocrCorrections: integer("ocr_corrections").notNull().default(0),
  /**
   * İçerik parmak izi: HMAC-SHA256(APP_SECRET, normalize sıralı sanatçılar + şarkılar + dakika).
   * Aynı içeriğin ikinci kez gönderilmesini engeller; eski satırlarda `NULL` (benzersizliği bozmaz).
   */
  contentHash: bytea("content_hash").unique(),
  /**
   * İsteğe bağlı ad ve soyad (NFC, kırpılmış; boşsa `NULL`). YALNIZCA yönetici
   * paneli okur: kişisel kart, paylaşım, kampüs istatistiği ve günlükler bu
   * sütunları asla seçmez. Satırla birlikte silinir (saklama / KVKK silme).
   */
  firstName: text("first_name"),
  lastName: text("last_name"),
  createdAt: createdAt(),
}, (table) => [
  check("submissions_minutes_range", sql`${table.minutes} between 0 and 525600`),
  check("submissions_token_hash_length", sql`octet_length(${table.tokenHash}) = 32`),
  check("submissions_entry_method_values", sql`${table.entryMethod} in ('ocr', 'manual')`),
  check("submissions_ocr_corrections_range", sql`${table.ocrCorrections} between 0 and 20`),
  check("submissions_manual_without_corrections", sql`${table.entryMethod} = 'ocr' or ${table.ocrCorrections} = 0`),
  check("submissions_content_hash_length", sql`${table.contentHash} is null or octet_length(${table.contentHash}) = 32`),
  check("submissions_first_name_valid", sql`${table.firstName} is null or (char_length(${table.firstName}) between 1 and 50 and ${table.firstName} !~ '[[:cntrl:]]')`),
  check("submissions_last_name_valid", sql`${table.lastName} is null or (char_length(${table.lastName}) between 1 and 50 and ${table.lastName} !~ '[[:cntrl:]]')`),
  index("submissions_created_at_idx").on(table.createdAt),
  index("submissions_faculty_id_idx").on(table.facultyId),
  index("submissions_department_id_idx").on(table.departmentId),
  foreignKey({
    name: "submissions_department_faculty_fk",
    columns: [table.departmentId, table.facultyId],
    foreignColumns: [departments.id, departments.facultyId],
  }),
]);

export const submissionArtists = pgTable("submission_artists", {
  submissionId: uuid("submission_id").notNull().references(() => submissions.id, { onDelete: "cascade" }),
  rank: integer("rank").notNull(),
  artistId: uuid("artist_id").notNull().references(() => artists.id),
}, (table) => [
  primaryKey({ columns: [table.submissionId, table.rank] }),
  check("submission_artists_rank_range", sql`${table.rank} between 1 and 5`),
]);

export const submissionTracks = pgTable("submission_tracks", {
  submissionId: uuid("submission_id").notNull().references(() => submissions.id, { onDelete: "cascade" }),
  rank: integer("rank").notNull(),
  trackId: uuid("track_id").notNull().references(() => tracks.id),
}, (table) => [
  primaryKey({ columns: [table.submissionId, table.rank] }),
  check("submission_tracks_rank_range", sql`${table.rank} between 1 and 5`),
]);

export const rateLimits = pgTable("rate_limits", {
  key: text("key").notNull(),
  windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
  count: integer("count").notNull(),
}, (table) => [
  primaryKey({ columns: [table.key, table.windowStart] }),
]);

/** Kapak görseli sahibi: sanatçı (`artists.id`) veya şarkı (`tracks.id`). */
export const coverKinds = ["artist", "track"] as const;
/** Sunucunun sakladığı ve sunduğu görsel türleri (magic byte ile doğrulanır). */
export const coverContentTypes = ["image/jpeg", "image/png", "image/webp"] as const;
/** Tek kapak için en fazla bayt (1 MiB). */
export const MAX_COVER_BYTES = 1_048_576;

/**
 * Sunucunun Spotify görsel CDN'inden indirip sakladığı kapaklar. Tarayıcı kapakları
 * yalnızca `/kapak/<id>` yolundan, kendi sunucumuzdan alır. Satır yazıldıktan sonra
 * değişmez (aynı `id` hep aynı bayt); bu yüzden yanıt `immutable` önbelleklenir.
 * Hiçbir gönderimin başvurmadığı kapaklar saklama işinde silinir.
 */
export const coverImages = pgTable("cover_images", {
  id: uuid("id").primaryKey().defaultRandom(),
  kind: text("kind", { enum: coverKinds }).notNull(),
  refId: uuid("ref_id").notNull(),
  contentType: text("content_type", { enum: coverContentTypes }).notNull(),
  bytes: bytea("bytes").notNull(),
  sha256: bytea("sha256").notNull(),
  fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  unique("cover_images_kind_ref_unique").on(table.kind, table.refId),
  check("cover_images_kind_values", sql`${table.kind} in ('artist', 'track')`),
  check("cover_images_content_type_values", sql`${table.contentType} in ('image/jpeg', 'image/png', 'image/webp')`),
  check("cover_images_bytes_size", sql`octet_length(${table.bytes}) between 1 and ${sql.raw(String(MAX_COVER_BYTES))}`),
  check("cover_images_sha256_length", sql`octet_length(${table.sha256}) = 32`),
]);

/**
 * Kontrol ekranı önizlemesi için geçici kapak önbelleği. Yerel katalogda olmayan,
 * Spotify'da bulunan sanatçı/şarkının kapağı burada tutulur; önizleme hiçbir zaman
 * `artists` / `tracks` satırı yaratmaz (katalogu yalnızca gönderim büyütür).
 *
 * Anahtar `(kind, spotify_id)`; tarayıcı yalnızca rastgele `id` ile
 * `/kapak/onizleme/<id>` yolunu görür, Spotify kimliği veya adresi istemciye gitmez.
 * Süresi dolan (`expires_at`) satır sunulmaz ve saatlik saklama işinde silinir.
 * Süresi dolmuş satır yenilenirken yeni `id` alır; aynı `id` hep aynı bayttır.
 * Bayt kısıtları `cover_images` ile aynıdır.
 */
export const coverPreviews = pgTable("cover_previews", {
  id: uuid("id").primaryKey().defaultRandom(),
  kind: text("kind", { enum: coverKinds }).notNull(),
  spotifyId: text("spotify_id").notNull(),
  contentType: text("content_type", { enum: coverContentTypes }).notNull(),
  bytes: bytea("bytes").notNull(),
  sha256: bytea("sha256").notNull(),
  fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
}, (table) => [
  unique("cover_previews_kind_spotify_id_unique").on(table.kind, table.spotifyId),
  check("cover_previews_kind_values", sql`${table.kind} in ('artist', 'track')`),
  check("cover_previews_content_type_values", sql`${table.contentType} in ('image/jpeg', 'image/png', 'image/webp')`),
  check("cover_previews_bytes_size", sql`octet_length(${table.bytes}) between 1 and ${sql.raw(String(MAX_COVER_BYTES))}`),
  check("cover_previews_sha256_length", sql`octet_length(${table.sha256}) = 32`),
  check("cover_previews_spotify_id_length", sql`char_length(${table.spotifyId}) between 1 and 64`),
  index("cover_previews_expires_at_idx").on(table.expiresAt),
]);

/**
 * Kullanılmış ALTCHA meydan okumaları (tekrar oynatma koruması). Anahtar imzanın
 * SHA-256 özetidir; satır meydan okumanın süresi dolunca saklama işinde silinir.
 */
export const botCheckReplays = pgTable("bot_check_replays", {
  signatureHash: bytea("signature_hash").primaryKey(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
}, (table) => [
  check("bot_check_replays_signature_hash_length", sql`octet_length(${table.signatureHash}) = 32`),
  index("bot_check_replays_expires_at_idx").on(table.expiresAt),
]);

/**
 * Veritabanındaki olay türleri. `parse_ok`/`parse_fail` sunucu tarafı görsel
 * okumasına aittir (Gemini; meta yalnızca model, süre ve neden kodu taşır, içerik
 * asla). `turnstile_fail` Cloudflare Turnstile'dan kalmıştır; artık yazılmaz,
 * eski satırlar 30 günlük saklama ile silinir. Postgres enum değeri güvenle
 * kaldırılamadığı için listede kalır.
 */
export const eventTypes = [
  "parse_ok", "parse_fail", "duplicate_rejected", "rate_limited",
  "turnstile_fail", "submit_ok", "spotify_miss", "flagged", "server_misconfigured",
  "cover_fetch_fail", "bot_check_fail", "submission_deleted",
] as const;
export const eventType = pgEnum("event_type", eventTypes);

export const events = pgTable("events", {
  id: uuid("id").primaryKey().defaultRandom(),
  type: eventType("type").notNull(),
  createdAt: createdAt(),
  meta: jsonb("meta").$type<Record<string, JsonValue>>().notNull().default({}),
}, (table) => [
  index("events_type_created_at_idx").on(table.type, table.createdAt),
]);
