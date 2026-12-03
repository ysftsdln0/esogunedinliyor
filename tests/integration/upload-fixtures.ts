import { eq, sql } from "drizzle-orm";
import { vi } from "vitest";
import { mockCoverFetcher } from "../../src/server/covers";
import { sha256 } from "../../src/server/crypto";
import type { Db } from "../../src/server/db";
import type { BotCheckVerifier } from "../../src/server/bot-check";
import { submissions } from "../../src/server/schema";
import { mockCatalog, type MusicCatalog } from "../../src/server/spotify";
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
  async searchTrack() { return { status: "unavailable" }; },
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
