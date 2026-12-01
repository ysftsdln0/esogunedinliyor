/**
 * Yükleme akışı ve yönetim paneli için sunucu ↔ arayüz sözleşmesi.
 *
 * Bu dosya istemci tarafından da içe aktarılabilir: yalnızca tipler, sabitler
 * ve Türkçe hata metinleri içerir; gizli bilgi veya sunucu kodu içermez.
 *
 * Ekran görüntüleri sunucuya hiç gönderilmez: tarayıcıda okunur (OCR) veya
 * öğrenci alanları elle doldurur. Sunucuya yalnızca formda onaylanan metin gelir.
 *
 * Server Action'lar:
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

/** Tarayıcıda okunmak üzere seçilebilecek en fazla görsel (görseller sunucuya gitmez). */
export const MAX_IMAGES = 5;
/**
 * `<input accept>` için tarayıcıda okunabilen türler. Görseller yalnızca
 * cihazda işlenir; HEIC/HEIF tarayıcıda çözülemediği için listede yoktur.
 */
export const ACCEPTED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
/** Ad alanları için en fazla karakter. */
export const MAX_NAME_LENGTH = 120;
/** Tür alanı için en fazla karakter. */
export const MAX_GENRE_LENGTH = 60;
/** Yıllık dinleme dakikası üst sınırı (bir yıl = 525 600 dk). */
export const MAX_MINUTES = 525_600;
/** Kişisel listelerde en fazla öğe. */
export const MAX_LIST_ITEMS = 5;
/** Wrapped yılı; OCR bunun dışında bir yıl okursa arayüz uyarı verir. */
export const EXPECTED_WRAPPED_YEAR = 2026;
/** `ocrCorrections` üst sınırı: düzenlenebilir alan sayısının üstü (5 sanatçı + 5×2 şarkı + dakika + tür = 17). */
export const MAX_OCR_CORRECTIONS = 20;

/** Verinin forma nasıl geldiği: tarayıcıda OCR ile okunup kontrol edildi mi, tamamen elle mi girildi. */
export const ENTRY_METHODS = ["ocr", "manual"] as const;
export type EntryMethod = (typeof ENTRY_METHODS)[number];

/**
 * Cloudflare Turnstile widget'ına verilecek `action` (`data-action` / `action`
 * seçeneği). Sunucu Siteverify yanıtındaki `action`'ı bununla karşılaştırır;
 * gönderim widget'ı `submit` kullanmalıdır. Üretimde yanıttaki `hostname` de
 * `APP_ORIGIN` hostu ile eşleşmelidir.
 *
 * Başarısız doğrulamalar ayrı bir kovadan düşer (`rate_limited`, 10/saat/IP);
 * başarılı gönderim kotasına (1000/gün/IP) dokunmaz.
 */
export const TURNSTILE_ACTIONS = { submit: "submit" } as const;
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

/** Tüm hata kodları. Arayüz `message` alanını doğrudan gösterebilir. */
export const ERROR_MESSAGES = {
  upload_closed: "Yükleme henüz açılmadı.",
  server_misconfigured: "Sunucu yapılandırması eksik. Lütfen daha sonra tekrar dene.",
  origin_rejected: "İstek doğrulanamadı. Sayfayı yenileyip tekrar dene.",
  turnstile_failed: "Bot doğrulaması başarısız oldu. Doğrulamayı yenileyip tekrar dene.",
  rate_limited: "Çok fazla deneme yapıldı. Biraz sonra tekrar dene.",
  invalid_input: "Bazı alanlar geçersiz. İşaretli alanları düzelt.",
  consent_required: "Devam etmek için KVKK aydınlatma metnini onaylaman gerekiyor.",
  already_submitted: "Bu cihazdan zaten gönderim yaptın. Kartın burada.",
  duplicate_submission: "Bu Wrapped daha önce gönderilmiş.",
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
  /** `already_submitted` için: kişinin kendi kart yolu (`/sen/<token>`). */
  cardPath?: string;
}

export type ActionResult<T, C extends ErrorCode = ErrorCode> =
  | { ok: true; data: T }
  | { ok: false; error: ActionError<C> };

// ---------------------------------------------------------------------------
// submitWrapped
// ---------------------------------------------------------------------------

export type SubmitErrorCode =
  | "upload_closed" | "server_misconfigured" | "origin_rejected" | "consent_required" | "turnstile_failed"
  | "rate_limited" | "invalid_input" | "already_submitted" | "duplicate_submission" | "submit_failed";

/** Kullanıcının kontrol ekranında onayladığı son hâl. */
export interface SubmitInput {
  /** Widget `action`: `TURNSTILE_ACTIONS.submit`. */
  turnstileToken: string;
  /** `faculties.id` (ör. `muhendislik-mimarlik`). */
  facultyId: string;
  classYear: ClassYear | null;
  /** 1–5 sanatçı adı, sırayla; boş veya tekrarlı ad olamaz. */
  topArtists: string[];
  /** 0–5 şarkı, sırayla; sanatçı zorunlu, aynı şarkı iki kez olamaz. */
  topTracks: { title: string; artist: string }[];
  /** 0–525 600 tam sayı. */
  minutes: number;
  topGenre: string | null;
  /** KVKK aydınlatma kutusu; `true` olmalı. */
  kvkkConsent: boolean;
  /** `ocr`: görsel tarayıcıda okunup kontrol edildi; `manual`: tamamen elle girildi. */
  entryMethod: EntryMethod;
  /**
   * 0–`MAX_OCR_CORRECTIONS` tam sayı: OCR'nin doldurduğu alanlardan kullanıcının
   * değiştirdiği ve boşken doldurduğu alan sayısı. `manual` için 0 olmalı.
   */
  ocrCorrections: number;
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

/**
 * Son 24 saatin hat sağlığı. Gönderim sayıları `submissions` tablosundan, ret ve
 * Spotify sayıları `events` tablosundan gelir. Oranlar 0–1; veri yoksa `null`.
 */
export interface PipelineHealth {
  /** Son 24 saatteki gönderimler (işaretliler dahil). */
  submissions: number;
  ocrSubmissions: number;
  manualSubmissions: number;
  /** OCR ile gelen gönderimlerin payı. */
  ocrShare: number | null;
  /** OCR gönderimlerinde kullanıcının düzelttiği ortalama alan sayısı. */
  avgOcrCorrections: number | null;
  /** Aynı içerik (`duplicate_submission`) reddi. */
  duplicateRejected: number;
  rateLimited: number;
  turnstileFail: number;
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
