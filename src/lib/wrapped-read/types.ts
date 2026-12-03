/**
 * Görselden okuma (sunucuda Gemini) ile kontrol ekranı arasındaki ortak tipler.
 * İstemci tarafından da içe aktarılır; gizli bilgi veya sunucu kodu içermez.
 *
 * Kilit kuralı: görselden okunan her boş olmayan değer `confidence: "high"` taşır
 * ve kontrol ekranında kilitlenir (`src/lib/upload-form.ts`). Okunamayan yuva boş
 * dizge (`""`) ya da `artist: null` olarak gelir ve öğrencinin doldurmasına açıktır.
 * `"low"` yalnızca eski taslak biçimiyle uyum için tipte durur; görsel okuması
 * hiçbir zaman `"low"` üretmez.
 */

export type FieldConfidence = "high" | "low";

export type RecognizedCardKind =
  | "top_artists"
  | "top_tracks"
  | "minutes"
  | "top_genre"
  | "summary";

export interface OcrArtistItem {
  value: string;
  confidence: FieldConfidence;
}

export interface OcrTrackItem {
  title: string;
  artist: string | null;
  confidence: FieldConfidence;
}

export interface OcrMinutesField {
  value: number;
  confidence: FieldConfidence;
}

export interface OcrGenreField {
  value: string;
  confidence: FieldConfidence;
}

/** Tüm görsellerin birleşik okuması; kontrol ekranı bununla doldurulur. */
export interface OcrDraft {
  topArtists: OcrArtistItem[]; // ≤5, sıralı; "" = okunamayan sıra
  topTracks: OcrTrackItem[]; // ≤5, sıralı; title "" = okunamayan başlık
  minutes: OcrMinutesField | null;
  topGenre: OcrGenreField | null;
  year: number | null;
  recognizedCards: RecognizedCardKind[];
  unreadableImages: number[]; // hiçbir Wrapped kartı tanınmayan görsellerin sırası
}

/** Tek görselin okuma sonucu (sunucu → tarayıcı). Dizi indeksi = sıra − 1. */
export interface ReadPage {
  isWrapped: boolean;
  cardKinds: RecognizedCardKind[];
  year: number | null;
  /** "" = bu sıra görselde var ama okunamadı. En fazla MAX_LIST_ITEMS. */
  topArtists: string[];
  /** title "" = okunamadı; artist null = okunamadı/yok. */
  topTracks: { title: string; artist: string | null }[];
  minutes: number | null;
  topGenre: string | null;
}

/** Hiçbir değer taşımayan sayfa (Wrapped değil, okunamadı ya da değer üretmeyen kart). */
export const EMPTY_READ_PAGE: ReadPage = Object.freeze({
  isWrapped: false,
  cardKinds: [],
  year: null,
  topArtists: [],
  topTracks: [],
  minutes: null,
  topGenre: null,
}) as ReadPage;

/**
 * Görseller arasındaki çelişki bilgisi. `mergeReadPages` çelişen değeri boşaltır;
 * kontrol ekranı zorunlu bölüm bu yüzden okunamadıysa "okunamadı" yerine çelişkiyi
 * söyler; isteğe bağlı bölümün (şarkı, tür) notu da aynı şekilde çelişkiyi söyler.
 * `*Read` alanları yalnızca bölüm okunmadığında anlam taşır: okuyan görsel varken
 * bölüm boşsa birleştirme değeri çelişki (ya da tekrar) yüzünden atmıştır. Engelleme
 * kuralı değişmez, yalnızca mesaj değişir.
 */
export interface ReadConflicts {
  /**
   * Dakika okuyan görseller farklı değer okuduysa her biri, görsel sırasıyla
   * (`image` = 2. adımdaki `#N` numarası). Uzlaştıysa ya da tek değer varsa boş.
   */
  minutes: { image: number; value: number }[];
  /** En az bir Wrapped görselinde sanatçı adı okundu mu? */
  artistsRead: boolean;
  /** En az bir Wrapped görselinde şarkı adı ya da şarkı sanatçısı okundu mu? */
  tracksRead: boolean;
  /** En az bir Wrapped görselinde top tür okundu mu? */
  genreRead: boolean;
}

export const NO_READ_CONFLICTS: ReadConflicts = Object.freeze({
  minutes: [],
  artistsRead: false,
  tracksRead: false,
  genreRead: false,
}) as ReadConflicts;
