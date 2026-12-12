/**
 * Yükleme akışı ve yönetim paneli için sunucu ↔ arayüz sözleşmesi.
 *
 * Bu dosya istemci tarafından da içe aktarılabilir: yalnızca tipler, sabitler
 * ve Türkçe hata metinleri içerir; gizli bilgi veya sunucu kodu içermez.
 *
 * Ekran görüntüleri tarayıcıda küçültülüp yeniden kodlanır (EXIF/konum atılır),
 * sunucumuza gönderilir ve sunucu onları yalnızca okumak için Google Gemini API'ye
 * iletir. Görsel diske, veritabanına veya günlüğe yazılmaz; okuma bitince bellekten
 * düşer. Kalıcı olarak yalnızca kontrol ekranında onaylanan metin kaydedilir.
 * Elle giriş kapalıdır: veri yalnızca görsel okumasıyla forma gelir. Görselden okunan
 * değer kilitlidir; öğrenci yalnızca okunan listelerdeki boş alanları (eksik sıra, şarkı
 * adı ya da sanatçısı; sondaki eksik sıralar dahil, en fazla `MAX_LIST_ITEMS`) tamamlar.
 * Hiç okunmayan bölüm (sanatçı, şarkı, dakika, tür) yazılamaz.
 *
 * Server Action'lar:
 * - `requestBotChallenge()`       → `BotChallengeResult` (`src/server/actions/bot-check.ts`)
 * - `submitWrapped(input)`        → `SubmitResult`       (`src/server/actions/upload.ts`)
 * - `loginAdmin(prev, formData)`  → `LoginResult`        (`src/server/actions/admin.ts`)
 * - `logoutAdmin()`               → `void` (yönlendirir)  (`src/server/actions/admin.ts`)
 * - `setFlagged(input)`           → `SetFlaggedResult`   (`src/server/actions/admin.ts`)
 * - `fetchDashboard()`            → `DashboardResult`    (`src/server/actions/admin.ts`)
 * - `listSubmissions(input)`      → `ListSubmissionsResult` (`src/server/actions/admin.ts`)
 * - `deleteSubmission(input)`     → `DeleteSubmissionResult` (`src/server/actions/admin.ts`)
 *
 * Route Handler'lar:
 * - `POST /api/kapak-onizleme` (`COVER_PREVIEW_PATH`) → `CoverPreviewResult`
 *   (`src/app/api/kapak-onizleme/route.ts`). Server Action değildir: Next action'ları
 *   istemcide sırayla gönderir; düzenleme sırasındaki önizlemeler gönderimi bekletmesin.
 * - `POST /api/gorsel-oku` (`IMAGE_READ_PATH`) → `ImageReadResult`
 *   (`src/app/api/gorsel-oku/route.ts`). Gövde tek görselin ham baytlarıdır
 *   (`READ_IMAGE_TYPES`, en fazla `MAX_READ_IMAGE_BYTES`); Server Action değildir,
 *   çünkü action gövdeleri küçük tutulur ve görseller paralel okunur.
 *
 * Sunucu bileşenlerinden çağrılan (action olmayan) fonksiyonlar:
 * - `getUploadStatus()`, `getCardByToken(token)`, `getOwnCardPath()`,
 *   `getViewerPersonalStats()`                              (`src/server/card.ts`)
 * - `getAdminDashboard()`, `isAdminAuthenticated()`        (`src/server/admin-session.ts`)
 */

import type { DepartmentVisibility } from "./departments";
import type { PersonalStats } from "./types";
import type { ReadPage } from "./wrapped-read/types";

/** Okunmak üzere seçilebilecek en fazla görsel. */
export const MAX_IMAGES = 5;
/**
 * `<input accept>` için seçilebilen türler. Görsel önce tarayıcıda çözülüp JPEG'e
 * çevrilir; HEIC/HEIF tarayıcıların çoğunda çözülemediği için listede yoktur.
 */
export const ACCEPTED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;

/** Görsel okuma isteğinin aynı origin yolu. */
export const IMAGE_READ_PATH = "/api/gorsel-oku";
/**
 * Okumaya giden tek görselin en fazla boyutu. Nginx `client_max_body_size 1m`
 * altında kalır; tarayıcı görseli bu sınıra sığana kadar küçültür.
 */
export const MAX_READ_IMAGE_BYTES = 900 * 1024;
/** Okuma isteğinin kabul ettiği `Content-Type` değerleri (sihirli baytlarla da doğrulanır). */
export const READ_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export type ReadImageType = (typeof READ_IMAGE_TYPES)[number];
/** Ad alanları için en fazla karakter. */
export const MAX_NAME_LENGTH = 120;
/** Tür alanı için en fazla karakter. */
export const MAX_GENRE_LENGTH = 60;
/** Yıllık dinleme dakikası üst sınırı (bir yıl = 525 600 dk). */
export const MAX_MINUTES = 525_600;
/** Kişisel listelerde en fazla öğe. */
export const MAX_LIST_ITEMS = 5;
/** Wrapped yılı; görselde bunun dışında bir yıl okunursa arayüz uyarı verir. */
export const EXPECTED_WRAPPED_YEAR = 2026;
/** `ocrCorrections` üst sınırı: düzenlenebilir alan sayısının üstü (5 sanatçı + 5×2 şarkı + dakika + tür = 17). */
export const MAX_OCR_CORRECTIONS = 20;

/**
 * Kayıtlı gönderimin forma nasıl geldiği: görselden okunup kontrol edildi mi
 * (`ocr`; değer geriye uyum için korunur), tamamen elle mi girildi (`manual`).
 * Elle giriş kapatıldı; `manual` yalnızca eski kayıtlar ve yönetici istatistikleri
 * için tanınır, yeni gönderimde `manual_entry_closed` ile reddedilir.
 */
export const ENTRY_METHODS = ["ocr", "manual"] as const;
export type EntryMethod = (typeof ENTRY_METHODS)[number];
/** Yeni gönderimlerin kabul edilen tek giriş yöntemi. */
export const SUBMIT_ENTRY_METHOD = "ocr" satisfies EntryMethod;
export type SubmitEntryMethod = typeof SUBMIT_ENTRY_METHOD;

/**
 * Kendi sunucumuzda çalışan ALTCHA proof-of-work bot doğrulaması. Meydan okuma
 * `requestBotChallenge()` Server Action'ı ile gelir (yeni bir kamusal API yolu
 * yok), tarayıcıda çözülür ve çözüm yükü gönderimle birlikte döner. Meydan
 * okumanın `data.action` alanı imzalıdır; sunucu bunu beklenen işle karşılaştırır.
 *
 * Her meydan okuma 10 dakika geçerlidir ve yalnızca bir kez kullanılabilir;
 * başarısız bir gönderimden sonra arayüz yenisini ister. Başarısız doğrulamalar
 * ayrı bir kovadan düşer (`rate_limited`, 10/saat/IP); başarılı gönderim
 * kotasına (1000/gün/IP) dokunmaz.
 */
export const BOT_CHECK_ACTIONS = { submit: "submit" } as const;
/** Çözüm yükünün (base64 JSON) en fazla uzunluğu; gerçek yük ~700 karakterdir. */
export const MAX_BOT_CHECK_PAYLOAD_LENGTH = 4096;
export type BotCheckAction = (typeof BOT_CHECK_ACTIONS)[keyof typeof BOT_CHECK_ACTIONS];

/** ALTCHA v2 meydan okuması (widget'a `configure({ challenge })` ile verilir). Gizli bilgi içermez. */
export interface BotChallenge {
  parameters: {
    algorithm: string;
    nonce: string;
    salt: string;
    cost: number;
    keyLength: number;
    keyPrefix: string;
    keySignature?: string;
    memoryCost?: number;
    parallelism?: number;
    /** Unix saniyesi. */
    expiresAt?: number;
    data?: Record<string, string | number | boolean | null>;
  };
  signature: string;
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
  bot_check_failed: "Doğrulama başarısız oldu. Tekrar dene.",
  rate_limited: "Çok fazla deneme yapıldı. Biraz sonra tekrar dene.",
  invalid_input: "Bazı alanlar geçersiz. İşaretli alanları düzelt.",
  consent_required: "Devam etmek için KVKK aydınlatma metnini onaylaman gerekiyor.",
  already_submitted: "Bu cihazdan zaten gönderim yaptın. Kartın burada.",
  duplicate_submission: "Bu Wrapped daha önce gönderilmiş.",
  submit_failed: "Gönderim kaydedilemedi. Lütfen tekrar dene.",
  manual_entry_closed: "Elle giriş kapatıldı. Wrapped ekran görüntülerini yükleyip okut.",
  unauthorized: "Bu işlem için giriş yapmalısın.",
  invalid_credentials: "Parola hatalı.",
  admin_disabled: "Panel girişi yapılandırılmamış.",
  not_found: "Kayıt bulunamadı.",
  invalid_image: "Bu görsel okunamadı. JPEG, PNG veya WebP biçiminde bir ekran görüntüsü seç.",
  read_unavailable: "Görsel okuma şu an kullanılamıyor. Biraz sonra tekrar dene.",
  read_failed: "Görsel okunurken bir sorun oluştu. Tekrar dene ya da farklı bir görsel seç.",
  read_busy: "Şu an çok yoğun. Birkaç saniye sonra tekrar dene.",
} as const;
export type ErrorCode = keyof typeof ERROR_MESSAGES;

export interface ActionError<C extends ErrorCode = ErrorCode> {
  code: C;
  /** Kullanıcıya gösterilecek Türkçe metin. */
  message: string;
  /** `rate_limited` ve `read_busy` için: tekrar denemeden önce beklenecek saniye. */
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
  | "upload_closed" | "server_misconfigured" | "origin_rejected" | "consent_required" | "bot_check_failed"
  | "rate_limited" | "invalid_input" | "already_submitted" | "duplicate_submission" | "submit_failed"
  | "manual_entry_closed";

/** Kullanıcının kontrol ekranında onayladığı son hâl. */
export interface SubmitInput {
  /**
   * ALTCHA widget'ının ürettiği çözüm yükü (base64 JSON), `BOT_CHECK_ACTIONS.submit`
   * için alınmış meydan okumadan. Tek kullanımlıktır.
   */
  botCheckPayload: string;
  /** `faculties.id` (ör. `muhendislik-mimarlik`). */
  facultyId: string;
  /**
   * `departments.id` (ör. `bilgisayar-muhendisligi`); zorunlu ve `facultyId`
   * fakültesine ait olmalı. Listede olmayanlar için `<fakülte-id>-diger`.
   */
  departmentId: string;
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
  /**
   * Her zaman `ocr`: veri görselden okunup kontrol edildi. Eski istemcilerden gelen
   * `manual` gönderimi `manual_entry_closed` ile reddedilir.
   */
  entryMethod: SubmitEntryMethod;
  /**
   * 0–`MAX_OCR_CORRECTIONS` tam sayı: görselden okunan taslaktaki alanlardan kullanıcının
   * değiştirdiği ve boşken doldurduğu alan sayısı.
   */
  ocrCorrections: number;
  /**
   * İsteğe bağlı ad ve soyad (`parsePersonName`, en fazla `MAX_PERSON_NAME_LENGTH`).
   * Boş veya eksikse `null` kaydedilir. YALNIZCA yönetici panelinde görünür; bu
   * yanıtta (`SubmitSuccess`), kişisel kartta, paylaşımda ve istatistikte yer almaz.
   */
  firstName?: string | null;
  lastName?: string | null;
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
// Kapak önizlemesi (kontrol ekranı)
// ---------------------------------------------------------------------------

/** Kontrol ekranındaki kapak önizlemesinin aynı origin yolu. */
export const COVER_PREVIEW_PATH = "/api/kapak-onizleme";

/**
 * Yalnızca adlar gider; adres (URL) hiçbir zaman istemciden alınmaz. Sınırlar
 * gönderimle aynıdır: en fazla `MAX_LIST_ITEMS` sanatçı ve şarkı, her ad
 * `MAX_NAME_LENGTH` karakter. Boş ad gönderilmez.
 */
export interface CoverPreviewInput {
  artists: string[];
  tracks: { title: string; artist: string }[];
}

/**
 * Girdiyle aynı sırada kapak yolları: yerel katalogdaki kayıt için kalıcı
 * `/kapak/<id>`, yalnızca Spotify'da bulunan kayıt için 24 saatlik önizleme kapağı
 * `/kapak/onizleme/<id>`, ya da `null` (bulunamadı, Spotify'a ulaşılamadı, süre
 * doldu, hız sınırı veya sunucu meşgul). Spotify kaynak adresi veya kimliği hiçbir
 * zaman dönmez. Hata durumunda da `null`'lar döner; dizi girdiden kısa olabilir
 * (geçersiz girdi), eksik öğe `null` sayılır.
 */
export interface CoverPreviewResult {
  artists: (string | null)[];
  tracks: (string | null)[];
}

// ---------------------------------------------------------------------------
// Görsel okuma (adım 2)
// ---------------------------------------------------------------------------

/**
 * - `upload_closed`, `server_misconfigured`, `origin_rejected`: yükleme ve istek kapısı.
 * - `rate_limited`: IP (IPv6'da /64) başına ani yük ya da saatlik sınır; `retryAfterSeconds` döner.
 * - `invalid_image`: tür, boyut veya sihirli baytlar geçersiz (yalnızca o görsel).
 * - `read_unavailable`: okuma kapalı, günlük bütçe doldu ya da kota.
 * - `read_failed`: okuma hizmeti hata verdi, zaman aşımı ya da geçersiz yanıt.
 * - `read_busy`: sunucu sırası doldu ya da sırada beklerken süre bitti; geçicidir,
 *   `retryAfterSeconds` (`IMAGE_READ_BUSY_RETRY_AFTER_SECONDS`) döner.
 */
export type ImageReadErrorCode =
  | "upload_closed" | "origin_rejected" | "server_misconfigured" | "rate_limited"
  | "invalid_image" | "read_unavailable" | "read_failed" | "read_busy";

/** `read_busy` yanıtındaki `Retry-After` (saniye). */
export const IMAGE_READ_BUSY_RETRY_AFTER_SECONDS = 5;

/** Tek görselin okuma sonucu. Kalıcı olarak hiçbir şey saklanmaz. */
export type ImageReadResult = ActionResult<{ page: ReadPage }, ImageReadErrorCode>;

// ---------------------------------------------------------------------------
// requestBotChallenge
// ---------------------------------------------------------------------------

/** `rate_limited`: IP başına süreç içi sınır (dakikada 60) aşıldı; `retryAfterSeconds` döner. */
export type BotChallengeResult = ActionResult<BotChallenge, "upload_closed" | "origin_rejected" | "server_misconfigured" | "rate_limited">;

// ---------------------------------------------------------------------------
// Yükleme durumu
// ---------------------------------------------------------------------------

export interface DepartmentOption {
  id: string;
  name: string;
  shortName: string;
}

export interface FacultyOption {
  id: string;
  name: string;
  shortName: string;
  /** Fakültenin bölümleri, ada göre sıralı; "Diğer bölüm" en sonda. */
  departments: DepartmentOption[];
}

export interface UploadStatus {
  /** Veri sorumlusu tanımlı değilse ya da süre dolduysa `false`; nedeni `ended` ayırır. */
  open: boolean;
  /** `UPLOAD_CLOSES_AT` geçtiyse `true`; sayfalar "Yüklemeler kapandı" gösterir. */
  ended: boolean;
  /** `/kvkk` sayfası için veri sorumlusu bilgisi; tanımlı değilse `null`. Süre dolunca da döner. */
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

// ---------------------------------------------------------------------------
// Gönderim listesi ve kalıcı silme
// ---------------------------------------------------------------------------

/** Panel gönderim listesinde sayfa başına satır (varsayılan ve üst sınır). */
export const SUBMISSION_PAGE_SIZE = 25;
export const MAX_SUBMISSION_PAGE_SIZE = 50;
/** Arama kutusu için en fazla karakter (`/sen/<token>` linki dahil). */
export const MAX_SUBMISSION_QUERY_LENGTH = 200;
/** Sayfa numarası üst sınırı (1 tabanlı). */
export const MAX_SUBMISSION_PAGE = 10_000;
export const SUBMISSION_FLAG_FILTERS = ["all", "flagged", "unflagged"] as const;
export type SubmissionFlagFilter = (typeof SUBMISSION_FLAG_FILTERS)[number];

/**
 * `listSubmissions` girdisi. `query`: sanatçı veya şarkı adı ya da gönderenin
 * adı / soyadı (normalize edilerek aranır) ya da bir `/sen/<token>` linki / token; token verilirse yalnızca o
 * gönderim döner ve diğer filtreler yok sayılır. Tarihler `YYYY-MM-DD`, İstanbul
 * saatiyle gün başı/sonu (ikisi de dahil).
 */
export interface ListSubmissionsInput {
  page?: number;
  pageSize?: number;
  facultyId?: string | null;
  departmentId?: string | null;
  query?: string | null;
  from?: string | null;
  to?: string | null;
  flagged?: SubmissionFlagFilter;
}

/** Panel listesindeki gönderim; token özeti, içerik parmak izi veya IP içermez. */
export interface SubmissionListItem {
  id: string;
  createdAt: string;
  /** İsteğe bağlı ad / soyad; yalnızca oturumlu yönetici yanıtlarında döner. Boşsa `null`. */
  firstName: string | null;
  lastName: string | null;
  facultyId: string;
  facultyShortName: string;
  departmentId: string | null;
  departmentShortName: string | null;
  classYear: string | null;
  minutes: number;
  topGenre: string | null;
  entryMethod: EntryMethod;
  flagged: boolean;
  /** Sırayla en fazla 5 sanatçı adı. */
  topArtists: string[];
  /** Sırayla en fazla 5 şarkı. */
  topTracks: { title: string; artist: string }[];
}

export interface SubmissionListPage {
  items: SubmissionListItem[];
  /** Filtreye uyan toplam gönderim. */
  total: number;
  page: number;
  pageSize: number;
  /** Arama bir `/sen/<token>` linki veya token olarak yorumlandıysa `true`. */
  matchedByToken: boolean;
}

export type ListSubmissionsResult = ActionResult<SubmissionListPage,
  "unauthorized" | "origin_rejected" | "invalid_input" | "server_misconfigured">;

/** Kalıcı silme; `confirm` arayüzdeki onay diyaloğundan gelir ve `true` olmalı. */
export interface DeleteSubmissionInput {
  submissionId: string;
  confirm: true;
}
export type DeleteSubmissionResult = ActionResult<{ submissionId: string },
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
  /** 5 kişilik fakülte gizlilik eşiğinin altında; kampüs hikâyesinde görünmez. */
  belowThreshold: boolean;
}

export interface DashboardDepartment {
  id: string;
  name: string;
  shortName: string;
  facultyId: string;
  facultyShortName: string;
  /** İşaretli olmayan gönderimler. */
  participants: number;
  /** Katılımcı yoksa `null`. */
  avgMinutes: number | null;
  /** Kampüs hikâyesindeki durum; hikâyeyle aynı `departmentVisibility` kuralı. */
  storyVisibility: DepartmentVisibility;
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
  /** Görselden okunarak gelen gönderimlerin payı. */
  ocrShare: number | null;
  /** Görselden okunan gönderimlerde kullanıcının doldurduğu/düzelttiği ortalama alan sayısı. */
  avgOcrCorrections: number | null;
  /** Aynı içerik (`duplicate_submission`) reddi. */
  duplicateRejected: number;
  rateLimited: number;
  /** Başarısız bot doğrulaması (ALTCHA; eski Turnstile kayıtları dahil). */
  botCheckFail: number;
  flagged: number;
  spotifyLookups: number;
  spotifyMisses: number;
  spotifyMatchRate: number | null;
  /** Son 24 saatte başarıyla okunan görseller (`parse_ok`). */
  imageReads: number;
  /** Son 24 saatte başarısız görsel okumaları (`parse_fail`; bütçe ve meşguliyet dahil). */
  imageReadFailures: number;
}

export interface RecentSubmission {
  id: string;
  createdAt: string;
  facultyShortName: string;
  /** Bölümü olmayan (bölüm alanından önceki) gönderimlerde `null`. */
  departmentShortName: string | null;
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
  /** Tüm bölümler, katılımcıya göre azalan ("Diğer bölüm" satırları dahil). */
  departments: DashboardDepartment[];
  /** Bölümü belirtilmemiş (bölüm alanından önceki) işaretli olmayan gönderimler. */
  departmentUnspecified: number;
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
