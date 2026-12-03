import { eq, sql } from "drizzle-orm";
import { vi } from "vitest";
import { mockCoverFetcher } from "../../src/server/covers";
import { sha256 } from "../../src/server/crypto";
import type { Db } from "../../src/server/db";
import type { BotCheckVerifier } from "../../src/server/bot-check";
import { submissions } from "../../src/server/schema";
import { mockCatalog, type CatalogTrack, type MusicCatalog } from "../../src/server/spotify";
import type { SubmitContext } from "../../src/server/upload";

export const TEST_SECRET = "integration-secret-0123456789-abcdefgh";
export const BASE_NOW = new Date("2026-12-05T12:00:00Z");
/** `stubBotCheckVerifier` bu yükü her zaman reddeder (hata yolu testleri için). */
export const FAIL_BOT_CHECK_PAYLOAD = "bot-check-fail";

/**
 * Akış testleri için ALTCHA yerine geçen doğrulayıcı: boş olmayan her yükü kabul
 * eder. Gerçek ALTCHA doğrulaması (imza, süre, tekrar oynatma) `tests/unit/bot-check`
 * ve bu klasördeki uçtan uca gönderim testlerinde denenir.
 */
export const stubBotCheckVerifier: BotCheckVerifier = {
  async verify(payload) {
    if (!payload) return { ok: false, reason: "missing" };
    if (payload === FAIL_BOT_CHECK_PAYLOAD) return { ok: false, reason: "rejected" };
    return { ok: true };
  },
};

export function stubUploadEnv() {
  vi.stubEnv("APP_SECRET", TEST_SECRET);
  vi.stubEnv("KVKK_CONTROLLER_NAME", "ESOGÜ Müzik Kulübü");
  vi.stubEnv("KVKK_CONTACT", "kvkk@example.com");
}

export async function resetUploadTables(db: Db) {
  await db.execute(sql`truncate submissions, submission_artists, submission_tracks,
    artists, tracks, events, rate_limits, cover_images, cover_previews, bot_check_replays`);
}

export function submitContext(db: Db, overrides: Partial<SubmitContext> = {}): SubmitContext {
  return {
    db, now: BASE_NOW, ip: "198.51.100.7", botCheck: stubBotCheckVerifier, catalog: mockCatalog,
    covers: mockCoverFetcher, existingCardToken: null, ...overrides,
  };
}

/**
 * Geçerli bir `SubmitInput`. `seed` farklı içerik (dakika) üretir; aynı seed
 * aynı içerik parmak izini verir (`duplicate_submission`).
 */
export function submitInput(overrides: Record<string, unknown> = {}, seed = 0) {
  return {
    botCheckPayload: "ok",
    facultyId: "muhendislik-mimarlik",
    departmentId: "bilgisayar-muhendisligi",
    classYear: "3",
    topArtists: ["Sezen Aksu", "Tarkan", "Duman", "Manga", "Mor ve Ötesi"],
    topTracks: [
      { title: "Gülümse", artist: "Sezen Aksu" },
      { title: "Kuzu Kuzu", artist: "Tarkan" },
    ],
    minutes: 42_000 + seed,
    topGenre: "Türkçe Pop",
    kvkkConsent: true,
    entryMethod: "ocr",
    ocrCorrections: 2,
    ...overrides,
  };
}

export const unavailableCatalogStub: MusicCatalog = {
  async searchArtist() { return { status: "unavailable" }; },
  async searchTracks() { return { status: "unavailable" }; },
  blockedUntil: () => null,
};

/**
 * Elle giriş kapatıldı; yeni `manual` gönderim reddedilir. Yönetici istatistikleri ve
 * listesi eski `manual` kayıtları göstermeye devam eder. Testler o eski kaydı, normal
 * gönderimden sonra satırı doğrudan işaretleyerek üretir.
 */
export async function markLegacyManual(db: Db, cardToken: string) {
  const updated = await db.update(submissions)
    .set({ entryMethod: "manual", ocrCorrections: 0 })
    .where(eq(submissions.tokenHash, sha256(cardToken)))
    .returning({ id: submissions.id });
  if (updated.length !== 1) throw new Error("legacy manual submission not found");
}

/**
 * Wrapped görselinden okunan, eski kabul kuralının reddettiği iki gerçek satır:
 * künye satırı (`A, B, C`) ve Spotify'da ` - …` ekiyle duran ad.
 */
export const WRAPPED_CREDIT_TRACKS = [
  { title: "It's Up", artist: "Drake, Young Thug, 21 Savage" },
  { title: "muamma", artist: "Lil Zey" },
];

/** Spotify'ın bu satırlar için gerçek yanıtı (market=TR, ilk sonuç); kapak adresleri izin listesine uyar. */
const SPOTIFY_CREDIT_RESULTS: Record<string, CatalogTrack> = {
  "It's Up": {
    spotifyId: "sp-its-up",
    title: "It's Up (feat. Young Thug & 21 Savage)",
    primaryArtist: "Drake",
    artists: ["Drake", "Young Thug", "21 Savage"],
    imageUrl: "https://i.scdn.co/image/ab67616d0000b2731a2b3c4d5e6f708192a3b4c5",
  },
  muamma: {
    spotifyId: "sp-muamma",
    title: "muamma - ulubatlı",
    primaryArtist: "Lil Zey",
    artists: ["Lil Zey"],
    imageUrl: "https://i.scdn.co/image/ab67616d0000b2732b3c4d5e6f708192a3b4c5d6",
  },
};

/** Bu iki başlık için gerçek Spotify yanıtını, diğerleri için sahte kataloğu döndürür. */
export const spotifyCreditCatalog: MusicCatalog = {
  blockedUntil: () => null,
  searchArtist: mockCatalog.searchArtist,
  async searchTracks(search) {
    const item = SPOTIFY_CREDIT_RESULTS[search.title];
    return item ? { status: "found", item: [item] } : mockCatalog.searchTracks(search);
  },
};

/**
 * Üretimdeki gerçek satır: sanatçı bitişik yazılmış (`LilZey`). Spotify'ın alan
 * süzgeçli araması (`track:"muamma" artist:"LilZey"`) hiç sonuç döndürmez; serbest
 * metin araması (`muamma LilZey`) doğru şarkıyı ilk sırada verir.
 */
export const FALLBACK_TRACK = { title: "muamma", artist: "LilZey" };

/** `FALLBACK_TRACK` için Spotify'ın gerçek davranışı; diğer satırlar sahte kataloğa düşer. */
export const spotifyFallbackCatalog: MusicCatalog = {
  blockedUntil: () => null,
  searchArtist: mockCatalog.searchArtist,
  async searchTracks(search) {
    if (search.title !== FALLBACK_TRACK.title || search.artist !== FALLBACK_TRACK.artist) return mockCatalog.searchTracks(search);
    if (search.kind === "fielded") return { status: "not_found" };
    return {
      status: "found",
      item: [
        SPOTIFY_CREDIT_RESULTS.muamma,
        {
          spotifyId: "sp-muamma-sagopa",
          title: "Muamma",
          primaryArtist: "Sagopa Kajmer",
          artists: ["Sagopa Kajmer"],
          imageUrl: "https://i.scdn.co/image/ab67616d0000b2733c4d5e6f708192a3b4c5d6e7",
        },
      ],
    };
  },
};
