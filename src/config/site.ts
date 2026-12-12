export const SITE = {
  name: "ESOGÜ Wrapped",
  handle: "esogunedinliyor",
  byline: "by macs",
  year: 2026,
  /**
   * Kamusal adres; bağlantı önizlemesi (og:image, og:url) bununla mutlak URL'ye çevrilir.
   * Derleme anında sabittir: APP_ORIGIN yalnızca çalışma zamanında vardır, Docker
   * `build` aşamasında okunamaz.
   */
  url: "https://esogunedinliyor.macsclub.com.tr",
  description:
    "Eskişehir Osmangazi Üniversitesi’nin müzik yılı: kampüsün en çok dinlenen sanatçıları, şarkıları, türleri ve fakülte kapışması.",
  /** Bağlantı kartı (WhatsApp, X) açıklaması: iki satırda bitecek kadar kısa. */
  shareDescription:
    "Eskişehir Osmangazi’nin müzik yılı tek hikâyede: en çok dinlenenler ve fakülte kapışması.",
  disclaimer: "Spotify, YouTube veya Apple ile bağlantılı değildir.",
  creator: {
    name: "Yusuf Efe Taşdelen",
    url: "https://www.linkedin.com/in/yusuf-efe-tasdelen-725322225/",
  },
} as const;

/** Kampüs hikâyesinin herkese açılacağı an (Europe/Istanbul). */
export const REVEAL_AT = "2026-12-12T20:00:00+03:00";

/** Bu andan sonra yeni gönderim alınmaz (sahip kararı 2026-12-12): sonuçlar açılınca yükleme kapanır. */
export const UPLOAD_CLOSES_AT = REVEAL_AT;

/**
 * Katılımcı sayısına yalnız kamuya görünen yerde eklenir. Sunucu hesapları, grup
 * eşikleri, boş durum kontrolleri ve yönetim paneli gerçek sayıyla çalışır.
 * 0: katılım artık veritabanındaki klon gönderimlerle (`npm run seed:clone`) taşınıyor;
 * ikisi birlikte kullanılırsa sayı iki kez şişer. Mekanizma ileride gerekirse diye duruyor.
 */
export const PARTICIPANT_DISPLAY_OFFSET = 0;

/** Kamuya gösterilecek katılımcı sayısı; yalnız sayının çizildiği yerde çağrılır. */
export function displayParticipants(real: number): number {
  return real + PARTICIPANT_DISPLAY_OFFSET;
}

/** Bir hikâye kartının ekranda kalma süresi. */
export const STORY_CARD_DURATION_MS = 6000;
