import { sql } from "drizzle-orm";
import { vi } from "vitest";
import type { Db } from "../../src/server/db";
import { MOCK_TURNSTILE_FAIL_TOKEN, mockTurnstileVerifier } from "../../src/server/turnstile";
import { mockCatalog, type MusicCatalog } from "../../src/server/spotify";
import { mockVisionClient, type VisionClient } from "../../src/server/vision";
import type { SubmitContext, UploadContext } from "../../src/server/upload";
import { asBlob, makeScreenshot } from "../helpers/images";

export const TEST_SECRET = "integration-secret-0123456789-abcdefgh";
export const BASE_NOW = new Date("2026-12-05T12:00:00Z");
export { MOCK_TURNSTILE_FAIL_TOKEN };

export function stubUploadEnv() {
  vi.stubEnv("APP_SECRET", TEST_SECRET);
  vi.stubEnv("KVKK_CONTROLLER_NAME", "ESOGÜ Müzik Kulübü");
  vi.stubEnv("KVKK_CONTACT", "kvkk@example.com");
}

export async function resetUploadTables(db: Db) {
  await db.execute(sql`truncate submissions, submission_artists, submission_tracks, image_hashes,
    artists, tracks, events, drafts, rate_limits`);
}

export function uploadContext(
  db: Db,
  overrides: Partial<UploadContext & { vision: VisionClient }> = {},
): UploadContext & { vision: VisionClient } {
  return { db, now: BASE_NOW, ip: "198.51.100.7", turnstile: mockTurnstileVerifier, vision: mockVisionClient, ...overrides };
}

export function submitContext(db: Db, overrides: Partial<SubmitContext> = {}): SubmitContext {
  return {
    db, now: BASE_NOW, ip: "198.51.100.7", turnstile: mockTurnstileVerifier, catalog: mockCatalog,
    existingCardToken: null, ...overrides,
  };
}

export async function screenshots(...seeds: number[]): Promise<Blob[]> {
  return Promise.all(seeds.map(async (seed) => asBlob(await makeScreenshot(seed))));
}

export function submitInput(draftToken: string, overrides: Record<string, unknown> = {}) {
  return {
    draftToken,
    turnstileToken: "ok",
    facultyId: "muhendislik-mimarlik",
    classYear: "3",
    topArtists: ["Sezen Aksu", "Tarkan", "Duman", "Manga", "Mor ve Ötesi"],
    topTracks: [
      { title: "Gülümse", artist: "Sezen Aksu" },
      { title: "Kuzu Kuzu", artist: "Tarkan" },
    ],
    minutes: 42_000,
    topGenre: "Türkçe Pop",
    kvkkConsent: true,
    ...overrides,
  };
}

export const unavailableCatalogStub: MusicCatalog = {
  async searchArtist() { return { status: "unavailable" }; },
  async searchTrack() { return { status: "unavailable" }; },
};
