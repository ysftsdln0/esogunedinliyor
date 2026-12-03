export const SITE = {
  name: "ESOGÜ Wrapped",
  handle: "esogunedinliyor",
  byline: "by macs",
  year: 2026,
  description:
    "Eskişehir Osmangazi Üniversitesi’nin müzik yılı: kampüsün en çok dinlenen sanatçıları, şarkıları, türleri ve fakülte kapışması.",
  disclaimer: "Spotify ile bağlantılı değildir.",
  creator: {
    name: "Yusuf Efe Taşdelen",
    url: "https://www.linkedin.com/in/yusuf-efe-tasdelen-725322225/",
  },
} as const;

/** Kampüs hikâyesinin herkese açılacağı an (Europe/Istanbul). */
export const REVEAL_AT = "2026-12-12T20:00:00+03:00";

/** Bir hikâye kartının ekranda kalma süresi. */
export const STORY_CARD_DURATION_MS = 6000;
