/**
 * Yükleme akışı ve yönetim paneli için sunucu ↔ arayüz sözleşmesi.
 *
 * Bu dosya istemci tarafından da içe aktarılabilir: yalnızca tipler, sabitler
 * ve Türkçe hata metinleri içerir; gizli bilgi veya sunucu kodu içermez.
 *
 * Server Action'lar:
 * - `parseScreenshots(formData)`  → `ParseResult`        (`src/server/actions/upload.ts`)
 * - `submitWrapped(input)`        → `SubmitResult`       (`src/server/actions/upload.ts`)
 * - `loginAdmin(prev, formData)`  → `LoginResult`        (`src/server/actions/admin.ts`)
 * - `logoutAdmin()`               → `void` (yönlendirir)  (`src/server/actions/admin.ts`)
 * - `setFlagged(input)`           → `SetFlaggedResult`   (`src/server/actions/admin.ts`)
 * - `fetchDashboard()`            → `DashboardResult`    (`src/server/actions/admin.ts`)
 *
 * Sunucu bileşenlerinden çağrılan (action olmayan) fonksiyonlar:
 * - `getUploadStatus()`, `getCardByToken(token)`, `getOwnCardPath()`,
 *   `getViewerPersonalStats()`                              (`src/server/card.ts`)
 * - `getAdminDashboard()`, `isAdminAuthenticated()`        (`src/server/admin-session.ts`)
 */

import type { PersonalStats } from "./types";

/** Tek seferde yüklenebilecek en fazla görsel. */
export const MAX_IMAGES = 5;
/** Tek görsel için üst sınır (bayt). */
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
/** Bir okuma isteğindeki tüm görsellerin toplam üst sınırı (bayt). */
export const MAX_TOTAL_IMAGE_BYTES = MAX_IMAGES * MAX_IMAGE_BYTES;
/**
 * `<input accept>` için kabul edilen türler. Asıl kontrol sunucuda sihirli baytlarla yapılır.
 * HEIC/HEIF desteklenmez; gönderilirse `unsupported_heic` döner.
 */
export const ACCEPTED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
/** Draft (okuma sonucu) geçerlilik süresi. */
export const DRAFT_TTL_MINUTES = 30;
/** Ad alanları için en fazla karakter. */
export const MAX_NAME_LENGTH = 120;
/** Tür alanı için en fazla karakter. */
export const MAX_GENRE_LENGTH = 60;
/** Yıllık dinleme dakikası üst sınırı (bir yıl = 525 600 dk). */
export const MAX_MINUTES = 525_600;
/** Kişisel listelerde en fazla öğe. */
export const MAX_LIST_ITEMS = 5;
/** Wrapped yılı; vision bunun dışında bir yıl okursa uyarı verilir. */
export const EXPECTED_WRAPPED_YEAR = 2026;

/** Form alan adları (`parseScreenshots` FormData). */
export const PARSE_FORM_FIELDS = {
  /** Birden fazla `File`; aynı ad tekrar eder. */
  images: "images",
  /** Cloudflare Turnstile yanıt tokenı (widget `action`: `TURNSTILE_ACTIONS.parse`). */
  turnstileToken: "turnstileToken",
  /** KVKK açık rıza onayı (`"true"`). Görseller yurt dışındaki Anthropic API'ye gönderilmeden önce zorunludur. */
  kvkkConsent: "kvkkConsent",
} as const;

/**
 * Cloudflare Turnstile widget'ına verilecek `action` (`data-action` / `action`
 * seçeneği). Sunucu Siteverify yanıtındaki `action`'ı bununla karşılaştırır;
 * okuma widget'ı `parse`, gönderim widget'ı `submit` kullanmalıdır. Üretimde
 * yanıttaki `hostname` de `APP_ORIGIN` hostu ile eşleşmelidir.
 *
 * Başarısız doğrulamalar (okuma ve gönderimde) okuma hız sınırından düşer
 * (`rate_limited`, 10/saat/IP).
 */
export const TURNSTILE_ACTIONS = { parse: "parse", submit: "submit" } as const;
export type TurnstileAction = (typeof TURNSTILE_ACTIONS)[keyof typeof TURNSTILE_ACTIONS];

/** Sahte (`MOCK_EXTERNAL=1`) Turnstile tokenlarının ön eki; gerçek tokenlar bu biçimde değildir. */
export const MOCK_TURNSTILE_TOKEN_PREFIX = "mock-turnstile:";

/**
 * Sahte widget'ın ürettiği token: `mock-turnstile:<action>:<nonce>`. Sahte doğrulayıcı
 * gerçek Siteverify gibi tokendaki action'ı beklenen action ile karşılaştırır.
 */
export function mockTurnstileToken(action: TurnstileAction, nonce: number): string {
  return `${MOCK_TURNSTILE_TOKEN_PREFIX}${action}:${nonce}`;
}

/** Sınıf seçenekleri; değer DB'ye yazılır, etiket arayüzde gösterilir. */
export const CLASS_YEARS = [
  { value: "hazirlik", label: "Hazırlık" },
  { value: "1", label: "1. sınıf" },
  { value: "2", label: "2. sınıf" },
  { value: "3", label: "3. sınıf" },
  { value: "4", label: "4. sınıf" },
  { value: "yuksek-lisans", label: "Yüksek lisans" },
  { value: "doktora", label: "Doktora" },
] as const;
export type ClassYear = (typeof CLASS_YEARS)[number]["value"];

/** Vision'ın tanıdığı Wrapped kart türleri. */
export const WRAPPED_CARD_KINDS = ["top_artists", "top_tracks", "minutes", "top_genre", "summary", "unknown"] as const;
export type WrappedCardKind = (typeof WRAPPED_CARD_KINDS)[number];

/** Tüm hata kodları. Arayüz `message` alanını doğrudan gösterebilir. */
export const ERROR_MESSAGES = {
  upload_closed: "Yükleme henüz açılmadı.",
  server_misconfigured: "Sunucu yapılandırması eksik. Lütfen daha sonra tekrar dene.",
  origin_rejected: "İstek doğrulanamadı. Sayfayı yenileyip tekrar dene.",
  turnstile_failed: "Bot doğrulaması başarısız oldu. Doğrulamayı yenileyip tekrar dene.",
  rate_limited: "Çok fazla deneme yapıldı. Biraz sonra tekrar dene.",
  no_images: "En az bir ekran görüntüsü seç.",
  too_many_images: `En fazla ${MAX_IMAGES} ekran görüntüsü yükleyebilirsin.`,
  image_too_large: "Bir görsel 8 MB sınırını aşıyor.",
  total_too_large: "Görsellerin toplam boyutu çok büyük.",
  unsupported_image: "Bu dosya desteklenen bir görsel değil (JPEG, PNG veya WebP).",
  unsupported_heic: "HEIC desteklenmiyor. Ekran görüntüsünü PNG ya da JPEG olarak yükle.",
  image_unreadable: "Görsel açılamadı. Ekran görüntüsünü JPEG veya PNG olarak kaydedip tekrar dene.",
  duplicate_image: "Bu ekran görüntüsü daha önce yüklenmiş.",
  vision_failed: "Görseller şu an okunamadı. Birkaç saniye sonra tekrar dene.",
  nothing_read: "Görsellerde Wrapped bilgisi bulamadık. Sanatçı, şarkı ve dakika kartlarının ekran görüntülerini yükle.",
  invalid_input: "Bazı alanlar geçersiz. İşaretli alanları düzelt.",
  draft_expired: "Okuma sonucunun süresi doldu. Ekran görüntülerini yeniden yükle.",
  consent_required: "Devam etmek için KVKK aydınlatma metnini onaylaman gerekiyor.",
  already_submitted: "Bu cihazdan zaten gönderim yaptın. Kartın burada.",
  submit_failed: "Gönderim kaydedilemedi. Lütfen tekrar dene.",
  unauthorized: "Bu işlem için giriş yapmalısın.",
  invalid_credentials: "Parola hatalı.",
  admin_disabled: "Panel girişi yapılandırılmamış.",
  not_found: "Kayıt bulunamadı.",
} as const;
export type ErrorCode = keyof typeof ERROR_MESSAGES;

export interface ActionError<C extends ErrorCode = ErrorCode> {
  code: C;
  /** Kullanıcıya gösterilecek Türkçe metin. */
  message: string;
  /** `rate_limited` için: tekrar denemeden önce beklenecek saniye. */
  retryAfterSeconds?: number;
  /** `invalid_input` için: alan yolu (ör. `topTracks.2.title`) → Türkçe hata. */
  fieldErrors?: Record<string, string>;
  /** Görselle ilgili hatalarda sorunlu görselin 0 tabanlı sırası. */
  imageIndex?: number;
  /** `already_submitted` için: kişinin kendi kart yolu (`/sen/<token>`). */
  cardPath?: string;
}

export type ActionResult<T, C extends ErrorCode = ErrorCode> =
  | { ok: true; data: T }
  | { ok: false; error: ActionError<C> };

// ---------------------------------------------------------------------------
// parseScreenshots
// ---------------------------------------------------------------------------

export type ParseErrorCode =
  | "upload_closed" | "server_misconfigured" | "origin_rejected" | "consent_required" | "turnstile_failed" | "rate_limited"
  | "no_images" | "too_many_images" | "image_too_large" | "total_too_large" | "unsupported_image"
  | "unsupported_heic" | "image_unreadable" | "duplicate_image" | "vision_failed" | "nothing_read";

export interface ParsedTrack {
  title: string;
  /** Okunamadıysa `null`; kullanıcı doldurmalı. */
  artist: string | null;
}

/** Ekran görüntülerinden okunan, kullanıcıya düzenlemesi için gösterilen veri. */
export interface ParsedWrapped {
  cards: WrappedCardKind[];
  /** En fazla 5, sırayla. Okunamayan sıra listede yer almaz. */
  topArtists: string[];
  /** En fazla 5, sırayla. */
  topTracks: ParsedTrack[];
  /** Okunamadıysa `null`. */
  minutes: number | null;
  topGenre: string | null;
  year: number | null;
  confidence: "high" | "medium" | "low";
}

export type ParseWarning =
  /** Okunan yıl `EXPECTED_WRAPPED_YEAR` değil (eski Wrapped). */
  | "old_year"
  /** Model düşük güvenle okudu; kullanıcı dikkatle kontrol etmeli. */
  | "low_confidence"
  /** Dakika, sanatçı veya şarkılardan biri okunamadı; boş alanlar işaretlenmeli. */
  | "missing_fields";

export interface RejectedImage {
  /** Gönderilen görsellerdeki 0 tabanlı sıra. */
  index: number;
  reason: "duplicate";
}

export interface ParseSuccess {
  /** `submitWrapped`'a aynen geri gönderilecek imzalı draft kimliği. */
  draftToken: string;
  /** ISO 8601; bu andan sonra `draft_expired` döner. */
  expiresAt: string;
  parsed: ParsedWrapped;
  warnings: ParseWarning[];
  /** Reddedilen (ör. daha önce yüklenmiş) görseller; kalanlar okunmuştur. */
  rejectedImages: RejectedImage[];
}

export type ParseResult = ActionResult<ParseSuccess, ParseErrorCode>;

// ---------------------------------------------------------------------------
// submitWrapped
// ---------------------------------------------------------------------------

export type SubmitErrorCode =
  | "upload_closed" | "server_misconfigured" | "origin_rejected" | "turnstile_failed" | "rate_limited"
  | "invalid_input" | "draft_expired" | "consent_required" | "already_submitted" | "duplicate_image"
  | "submit_failed";

/** Kullanıcının onay ekranında düzenlediği son hâl. */
export interface SubmitInput {
  draftToken: string;
  /** Widget `action`: `TURNSTILE_ACTIONS.submit`. */
  turnstileToken: string;
  /** `faculties.id` (ör. `muhendislik-mimarlik`). */
  facultyId: string;
  classYear: ClassYear | null;
  /** 1–5 sanatçı adı, sırayla. */
  topArtists: string[];
  /** 0–5 şarkı, sırayla; sanatçı zorunlu. */
  topTracks: { title: string; artist: string }[];
  /** 0–525 600 tam sayı. */
  minutes: number;
  topGenre: string | null;
  /** KVKK aydınlatma kutusu; `true` olmalı. */
  kvkkConsent: boolean;
}

export interface SubmitSuccess {
  /** Kişisel kart yolu (`/sen/<token>`); "kartının linki" olarak gösterilir. */
  cardPath: string;
  /**
   * Kişisel kart verisi (Faz 1 `PersonalStats` şekli). Gönderim kaydedildikten
   * sonra kart hesaplanamazsa `null` olur; gönderim yine başarılıdır ve kart
   * çerezi yazılmıştır. Bu durumda arayüz `cardPath`'e yönlendirmelidir
   * (`/sen/<token>` kartı kendisi hesaplar).
   */
  personal: PersonalStats | null;
}

export type SubmitResult = ActionResult<SubmitSuccess, SubmitErrorCode>;

// ---------------------------------------------------------------------------
// Yükleme durumu
// ---------------------------------------------------------------------------

export interface FacultyOption {
  id: string;
  name: string;
  shortName: string;
}

export interface UploadStatus {
  /** KVKK veri sorumlusu bilgisi tanımlı değilse `false`; form "Yükleme henüz açılmadı" gösterir. */
  open: boolean;
  /** Cloudflare Turnstile site anahtarı (gizli değil); yoksa `null`. */
  turnstileSiteKey: string | null;
  /** Yalnızca geliştirme/e2e'de `MOCK_EXTERNAL=1` iken `true`; sahte Turnstile widget'ı gösterir. */
  mockExternal: boolean;
  /** `/kvkk` sayfası için veri sorumlusu bilgisi; kapalıysa `null`. */
  controller: { name: string; contact: string } | null;
}

// ---------------------------------------------------------------------------
// Yönetim paneli
// ---------------------------------------------------------------------------

export const ADMIN_FORM_FIELDS = { password: "password" } as const;

export type LoginErrorCode = "origin_rejected" | "rate_limited" | "invalid_credentials" | "admin_disabled" | "server_misconfigured";
/** `useActionState` ile kullanılır; başarıda action `/panel`'e yönlendirir. */
export type LoginResult = { ok: false; error: ActionError<LoginErrorCode> } | null;

export interface SetFlaggedInput {
  submissionId: string;
  flagged: boolean;
}
export type SetFlaggedResult = ActionResult<{ submissionId: string; flagged: boolean },
  "unauthorized" | "origin_rejected" | "invalid_input" | "not_found" | "server_misconfigured">;

export interface DashboardCounters {
  /** İşaretliler dahil tüm gönderimler. */
  total: number;
  last24h: number;
  last1h: number;
  flagged: number;
  /** ISO 8601 açılış anı. */
  revealAt: string;
  /** Açılışa kalan milisaniye; açıldıysa 0. */
  msUntilReveal: number;
}

export interface HourlyBucket {
  /** Saat başlangıcı, ISO 8601 (UTC). */
  hour: string;
  count: number;
}

export interface DashboardFaculty {
  id: string;
  name: string;
  shortName: string;
  /** İşaretli olmayan gönderimler. */
  participants: number;
  /** Katılımcı yoksa `null`. */
  avgMinutes: number | null;
  /** 10 kişilik gizlilik eşiğinin altında; kampüs hikâyesinde görünmez. */
  belowThreshold: boolean;
}

export interface DashboardClassYear {
  /** `null` = belirtilmemiş. */
  classYear: string | null;
  count: number;
}

export interface DashboardRankedArtist {
  rank: number;
  name: string;
  listeners: number;
  firstPlaceCount: number;
}

export interface DashboardRankedTrack {
  rank: number;
  title: string;
  artist: string;
  listeners: number;
  firstPlaceCount: number;
}

/** Son 24 saatin hat sağlığı (`events` tablosundan). Oranlar 0–1; veri yoksa `null`. */
export interface PipelineHealth {
  parseOk: number;
  parseFail: number;
  parseSuccessRate: number | null;
  duplicateRejected: number;
  rateLimited: number;
  turnstileFail: number;
  submitOk: number;
  flagged: number;
  spotifyLookups: number;
  spotifyMisses: number;
  spotifyMatchRate: number | null;
}

export interface RecentSubmission {
  id: string;
  createdAt: string;
  facultyShortName: string;
  classYear: string | null;
  minutes: number;
  /** 1. sıradaki sanatçı; yoksa `null`. */
  topArtist: string | null;
  flagged: boolean;
}

export interface Dashboard {
  generatedAt: string;
  counters: DashboardCounters;
  /** Son 72 saat, eskiden yeniye, 72 öğe (boş saatler 0). */
  hourly: HourlyBucket[];
  /** Tüm fakülteler, katılımcıya göre azalan. */
  faculties: DashboardFaculty[];
  classYears: DashboardClassYear[];
  /** Açılış kapısından bağımsız canlı sıralama; yalnızca panelde gösterilir. */
  topArtists: DashboardRankedArtist[];
  topTracks: DashboardRankedTrack[];
  pipeline: PipelineHealth;
  /** En yeni 50 gönderim. */
  recent: RecentSubmission[];
}

export type DashboardResult = ActionResult<Dashboard, "unauthorized" | "origin_rejected" | "server_misconfigured">;

export function actionError<C extends ErrorCode>(
  code: C,
  extra: Omit<ActionError<C>, "code" | "message"> = {},
): { ok: false; error: ActionError<C> } {
  return { ok: false, error: { code, message: ERROR_MESSAGES[code], ...extra } };
}
