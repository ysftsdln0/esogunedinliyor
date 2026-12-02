/**
 * ESOGÜ Wrapped veri sözleşmesi.
 *
 * Bu tipler hikâye kartlarının ihtiyaç duyduğu her şeyi tanımlar ve Faz 2'de
 * API yanıtlarının birebir şekli olacaktır. Tüm oranlar 0–1 aralığındadır,
 * tüm süreler dakika cinsindendir.
 */

/** Verinin kaynağı: örnek (önizleme) veri mi, gerçek katılım verisi mi. */
export type DataSource = "demo" | "live";

/** Kampüs genelinde sıralanmış bir sanatçı. */
export interface RankedArtist {
  /** 1'den başlayan sıra. */
  rank: number;
  name: string;
  /** Kapak yolu: kendi sunucumuzdaki `/kapak/<id>` (Spotify adresi değil); yoksa deterministik poster yedeği. */
  imageUrl?: string;
  /** Bu sanatçıyı kişisel top listesine koyan katılımcı sayısı. */
  listeners: number;
  /** `listeners / participants` (0–1). */
  topListShare: number;
  /** Bu sanatçıyı kişisel listesinde 1 numaraya koyan katılımcı sayısı. */
  firstPlaceCount: number;
}

/** Kampüs genelinde sıralanmış bir şarkı. */
export interface RankedTrack {
  rank: number;
  title: string;
  artist: string;
  /** Kapak yolu: kendi sunucumuzdaki `/kapak/<id>` (Spotify adresi değil); yoksa deterministik poster yedeği. */
  imageUrl?: string;
  /** Bu şarkıyı kişisel top listesine koyan katılımcı sayısı. */
  listeners: number;
  /** `listeners / participants` (0–1). */
  topListShare: number;
}

/** Bir müzik türünün kampüs dinlemelerindeki payı. */
export interface GenreShare {
  name: string;
  /** 0–1; tüm türlerin toplamı 1'dir. */
  share: number;
}

/** Fakülte bazında özet. */
export interface FacultyStats {
  /** Kalıcı, URL-dostu kimlik (ör. "muhendislik-mimarlik"). */
  id: string;
  /** Tam ad (ör. "Mühendislik-Mimarlık Fakültesi"). */
  name: string;
  /** Kartlarda kullanılan kısa ad (ör. "Mühendislik"). */
  shortName: string;
  /** Katılımcı başına ortalama yıllık dinleme dakikası. */
  avgMinutes: number;
  /** Fakültenin en çok dinlediği sanatçı. */
  topArtist: string;
  /** Fakültenin 1 numaralı sanatçısının opsiyonel görseli. */
  topArtistImageUrl?: string;
}

/**
 * Bölüm bazında özet. Fakülteyle aynı 10 kişilik gizlilik eşiğine ek olarak
 * tamamlayıcı gizleme uygulanır (`departmentVisibility`); fakültelerin "Diğer bölüm"
 * satırları burada yer almaz. Katılımcı sayısı fark saldırısını önlemek için yoktur.
 */
export interface DepartmentStats {
  /** Kalıcı, URL-dostu kimlik (ör. "bilgisayar-muhendisligi"). */
  id: string;
  /** Tam ad (ör. "Bilgisayar Mühendisliği"). */
  name: string;
  /** Kartlarda kullanılan kısa ad (ör. "Bilgisayar Müh."). */
  shortName: string;
  /** Bağlı olduğu fakültenin kısa adı (ör. "Mühendislik"). */
  facultyShortName: string;
  /** Katılımcı başına ortalama yıllık dinleme dakikası. */
  avgMinutes: number;
  /** Bölümün en çok dinlediği sanatçı. */
  topArtist: string;
  /** Bölümün 1 numaralı sanatçısının opsiyonel görseli. */
  topArtistImageUrl?: string;
}

/** Yalnızca çok az kişinin top listesinde görünen sanatçı. */
export interface NicheArtist {
  name: string;
  /** Kapak yolu: kendi sunucumuzdaki `/kapak/<id>` (Spotify adresi değil); yoksa deterministik poster yedeği. */
  imageUrl?: string;
  /** Bu sanatçıyı listesine koyan kişi sayısı (1 veya 2). */
  listeners: number;
}

/** Kampüs hikâyesinin tamamı. */
export interface CampusStats {
  source: DataSource;
  /** Wrapped yılı. */
  year: number;
  /** Verinin üretildiği an (ISO 8601). */
  generatedAt: string;
  participants: number;
  /** Tüm katılımcıların toplam dinleme dakikası. */
  totalMinutes: number;
  /** Katılımcı başına ortalama dinleme dakikası. */
  avgMinutes: number;
  /** Sıraya göre, en fazla 10 sanatçı. */
  topArtists: RankedArtist[];
  /** Sıraya göre, en fazla 10 şarkı. */
  topTracks: RankedTrack[];
  /** Paya göre azalan sırada türler. */
  genres: GenreShare[];
  faculties: FacultyStats[];
  /** Ortalama dakikaya göre azalan; eşik altı ve "Diğer bölüm" satırları hariç. */
  departments: DepartmentStats[];
  nicheArtists: NicheArtist[];
}

/** Kişisel özet kartındaki sanatçı satırı. */
export interface PersonalArtistItem {
  name: string;
  imageUrl?: string;
}

/** Kişisel özet kartındaki şarkı satırı. */
export interface PersonalTrackItem {
  title: string;
  artist: string;
  imageUrl?: string;
}

/** Katılımcının kendi Wrapped'ı ile kampüs arasındaki karşılaştırma. */
export interface PersonalStats {
  source: DataSource;
  /** Açılıştan önce karşılaştırmalar mevcut katılımla hesaplanır. */
  campusPending?: boolean;
  /** Kampüs karşılaştırması için en az 10 uygun gönderim var. */
  comparisonAvailable?: boolean;
  /** Fakülte kimliği; `CampusStats.faculties[].id` ile eşleşir. */
  facultyId: string;
  /** Kişinin yıllık dinleme dakikası. */
  minutes: number;
  /**
   * Dinleme süresine göre üst yüzdelik dilim (1–100).
   * 12 → "Top %12 dinleyici". Karşılaştırma yoksa 100.
   */
  listenerTopPercent: number;
  /** Kişinin kendi 1 numaralı sanatçısı. */
  topArtist: {
    name: string;
    imageUrl?: string;
    /** Kampüs sıralamasındaki yeri; kampüs listesinde yoksa `null`. */
    campusRank: number | null;
  };
  /** Kişinin en çok dinlediği ilk 5 sanatçı. */
  topArtists: PersonalArtistItem[];
  /** Kişinin en çok dinlediği ilk 5 şarkı. */
  topTracks: PersonalTrackItem[];
  /** Kişinin en çok dinlediği müzik türü. */
  topGenre: string;
  /**
   * Zevkin kampüs ortalamasından ne kadar farklı olduğu, üst yüzdelik dilim
   * olarak (1–100). 5 → "üst %5 farklı zevk". Sanatçı örneklemi yetersizse 100.
   */
  tasteDistinctTopPercent: number;
}
