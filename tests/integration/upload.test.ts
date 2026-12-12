import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
import { findLocalArtist, findLocalTrack, trigramSimilarity } from "../../src/server/canonical";
import { lookupCard, findSubmissionIdByToken } from "../../src/server/card-lookup";
import { sha256 } from "../../src/server/crypto";
import {
  artists, events, rateLimits, submissionArtists, submissionTracks, submissions, tracks,
} from "../../src/server/schema";
import { mockCatalog, type MusicCatalog } from "../../src/server/spotify";
import { cardPathFor, contentFingerprint, submitWrappedCore } from "../../src/server/upload";
import { computeCampusStats } from "../../src/server/stats";
import { REVEAL_AT, UPLOAD_CLOSES_AT } from "../../src/config/site";
import { getBotCheckVerifier } from "../../src/server/bot-check";
import { botCheckReplays } from "../../src/server/schema";
import { encodePayload, freshPayload } from "../support/altcha";
import { connectTestDb } from "./database";
import {
  BASE_NOW, FAIL_BOT_CHECK_PAYLOAD, resetUploadTables, stubBotCheckVerifier, stubUploadEnv, submitContext, submitInput,
  FALLBACK_TRACK, WRAPPED_CREDIT_TRACKS, spotifyCreditCatalog, spotifyFallbackCatalog, unavailableCatalogStub,
} from "./upload-fixtures";

const { db, close } = connectTestDb();
afterAll(() => close());

beforeEach(async () => {
  stubUploadEnv();
  await resetUploadTables(db);
});
afterEach(() => {
  vi.unstubAllEnvs();
});

async function eventCounts() {
  const rows = await db.select({ type: events.type, count: sql<number>`count(*)::int` }).from(events).groupBy(events.type);
  return Object.fromEntries(rows.map(({ type, count }) => [type, count]));
}

async function submitOk(overrides: Record<string, unknown> = {}, seed = 0, context: Parameters<typeof submitContext>[1] = {}) {
  const outcome = await submitWrappedCore(submitContext(db, context), submitInput(overrides, seed));
  if (!outcome.result.ok || !outcome.issuedToken) throw new Error(`submit failed: ${JSON.stringify(outcome.result)}`);
  return { ...outcome.result.data, token: outcome.issuedToken };
}

describe("submit happy path", () => {
  it("writes a browser-read (ocr) submission atomically with its content fingerprint", async () => {
    const { result, issuedToken } = await submitWrappedCore(submitContext(db), submitInput());
    expect(result.ok).toBe(true);
    if (!result.ok || !issuedToken) throw new Error("submit failed");
    expect(result.data.cardPath).toBe(cardPathFor(issuedToken));
    expect(result.data.personal).toMatchObject({
      source: "live", facultyId: "muhendislik-mimarlik", minutes: 42_000, topGenre: "Türkçe Pop",
      topArtists: [{ name: "Sezen Aksu" }, { name: "Tarkan" }, { name: "Duman" }, { name: "Manga" }, { name: "Mor ve Ötesi" }],
      topTracks: [{ title: "Gülümse", artist: "Sezen Aksu" }, { title: "Kuzu Kuzu", artist: "Tarkan" }],
      campusPending: true,
    });

    const [row] = await db.select().from(submissions);
    expect(row.tokenHash.equals(sha256(issuedToken))).toBe(true);
    expect(row.tokenHash.toString("latin1")).not.toContain(issuedToken);
    expect(row).toMatchObject({
      facultyId: "muhendislik-mimarlik", departmentId: "bilgisayar-muhendisligi",
      classYear: "3", minutes: 42_000, flagged: false, entryMethod: "ocr", ocrCorrections: 2,
    });
    const input = submitInput();
    expect(row.contentHash?.equals(contentFingerprint(input))).toBe(true);
    expect(row.contentHash?.toString("latin1")).not.toContain("Sezen");
    expect(await db.select().from(submissionArtists)).toHaveLength(5);
    expect(await db.select().from(submissionTracks)).toHaveLength(2);
    expect(await eventCounts()).toEqual({ submit_ok: 1 });

    const [submitEvent] = await db.select().from(events).where(eq(events.type, "submit_ok"));
    expect(submitEvent.meta).toEqual({ spotifyLookups: 7, spotifyMisses: 0, flagged: false, entryMethod: "ocr" });
  });

  it("accepts an image-read entry with zero corrections and no tracks or genre", async () => {
    const { token } = await submitOk({ ocrCorrections: 0, topTracks: [], topGenre: null });
    const [row] = await db.select().from(submissions);
    expect(row).toMatchObject({ entryMethod: "ocr", ocrCorrections: 0, topGenre: null });
    expect(await findSubmissionIdByToken(db, token)).toBe(row.id);
  });

  it("accepts a department from the chosen faculty, including its catch-all row", async () => {
    await submitOk({ facultyId: "fen", departmentId: "kimya" }, 1);
    await submitOk({ facultyId: "tip", departmentId: "tip-diger" }, 2, { ip: "198.51.100.8" });
    const rows = await db.select({ facultyId: submissions.facultyId, departmentId: submissions.departmentId })
      .from(submissions).orderBy(submissions.facultyId);
    expect(rows).toEqual([
      { facultyId: "fen", departmentId: "kimya" },
      { facultyId: "tip", departmentId: "tip-diger" },
    ]);
  });

  it("still returns the card link when the personal stats read fails after commit", async () => {
    const failingStats = vi.fn(async () => { throw new Error("connection terminated unexpectedly"); });
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const { result, issuedToken } = await submitWrappedCore(
      submitContext(db, { personalStats: failingStats }),
      submitInput(),
    );
    logged.mockRestore();

    expect(failingStats).toHaveBeenCalledOnce();
    if (!issuedToken) throw new Error("token was not issued");
    expect(result).toEqual({ ok: true, data: { cardPath: cardPathFor(issuedToken), personal: null } });
    expect(await findSubmissionIdByToken(db, issuedToken)).not.toBeNull();
    expect(await lookupCard(db, issuedToken, BASE_NOW)).toMatchObject({ source: "live", minutes: 42_000 });
  });

  it("serves the personal card by token and rejects unknown or malformed tokens", async () => {
    const { token } = await submitOk();
    expect(await lookupCard(db, token, BASE_NOW)).toMatchObject({ minutes: 42_000, source: "live" });
    expect(await findSubmissionIdByToken(db, token)).toMatch(/^[0-9a-f-]{36}$/);
    const wrong = `${token.slice(0, -1)}${token.endsWith("A") ? "B" : "A"}`;
    expect(await lookupCard(db, wrong, BASE_NOW)).toBeNull();
    expect(await lookupCard(db, "kısa", BASE_NOW)).toBeNull();
    expect(await lookupCard(db, `${token}' or 1=1 --`, BASE_NOW)).toBeNull();
  });

  it("reuses canonical artists across spellings", async () => {
    await submitOk();
    await submitOk({ topArtists: ["SEZEN AKSU", "tarkan"], topTracks: [] }, 0, { ip: "198.51.100.8" });
    expect(await db.select().from(artists)).toHaveLength(5);
    expect(await db.select().from(tracks)).toHaveLength(2);
    expect(await db.select().from(submissions)).toHaveLength(2);
  });

  it("canonicalizes topGenre whitespace and Turkish casing on write", async () => {
    await submitOk({ topGenre: "  türkçe   İNDİE  " });
    const [row] = await db.select({ topGenre: submissions.topGenre }).from(submissions);
    expect(row.topGenre).toBe("Türkçe İndie");
  });

  it("matches local artists and tracks at >= 0.85 without leaking pg_trgm threshold", async () => {
    const [artist] = await db.insert(artists)
      .values({ name: "Mor ve Ötesi İstanbul", nameNorm: "mor ve otesi istanbul" })
      .returning();
    const [otherArtist] = await db.insert(artists)
      .values({ name: "Diğer Sanatçı", nameNorm: "diger sanatci" })
      .returning();
    const [track] = await db.insert(tracks)
      .values({ title: "Bir Derdim Var İstanbul", titleNorm: "bir derdim var istanbul", artistId: artist.id })
      .returning();
    await db.insert(tracks)
      .values({ title: "Alev Alev", titleNorm: "alev alev", artistId: otherArtist.id });

    expect(trigramSimilarity("mor ve otesi istanbul", "mor ve otesi istanbull")).toBeGreaterThanOrEqual(0.85);
    expect(trigramSimilarity("mor ve otesi istanbul", "mor ve otesi")).toBeLessThan(0.85);
    expect(trigramSimilarity("bir derdim var istanbul", "bir derdim var istanbull")).toBeGreaterThanOrEqual(0.85);
    expect(trigramSimilarity("bir derdim var istanbul", "bir derdim var")).toBeLessThan(0.85);

    expect(await findLocalArtist(db, "mor ve otesi istanbull")).toBe(artist.id);
    expect(await findLocalArtist(db, "mor ve otesi")).toBeNull();
    expect(await findLocalTrack(db, artist.id, "bir derdim var istanbull")).toBe(track.id);
    expect(await findLocalTrack(db, artist.id, "bir derdim var")).toBeNull();
    expect(await findLocalTrack(db, artist.id, "alev alev")).toBeNull();

    const [setting] = await db.execute<{ value: string }>(
      sql`select current_setting('pg_trgm.similarity_threshold') as value`,
    );
    expect(Number(setting.value)).toBeCloseTo(0.3, 2);
  });

  it("keeps local tracks that differ only in a number or roman numeral apart", async () => {
    const [artist] = await db.insert(artists)
      .values({ name: "Senfoni Grubu", nameNorm: "senfoni grubu" })
      .returning();
    const [bolum1] = await db.insert(tracks)
      .values({ title: "Yalnızlık Senfonisi Bölüm 1", titleNorm: "yalnizlik senfonisi bolum 1", artistId: artist.id })
      .returning();
    const [hikaye2] = await db.insert(tracks)
      .values({ title: "Uzun Hikaye II", titleNorm: "uzun hikaye ii", artistId: artist.id })
      .returning();

    expect(trigramSimilarity("yalnizlik senfonisi bolum 1", "yalnizlik senfonisi bolum 2")).toBeGreaterThanOrEqual(0.85);
    expect(await findLocalTrack(db, artist.id, "yalnizlik senfonisi bolum 2")).toBeNull();
    expect(await findLocalTrack(db, artist.id, "yalnizlik senfonisi bolum")).toBeNull();
    expect(await findLocalTrack(db, artist.id, "uzun hikaye iii")).toBeNull();
    // Yalnızca boşluk/büyük-küçük harf/aksan farkı aynı satırdır.
    expect(await findLocalTrack(db, artist.id, "yalnizlik senfonisi bolum 1")).toBe(bolum1.id);
    expect(await findLocalTrack(db, artist.id, "yalnizlik senfonisi bolum1")).toBe(bolum1.id);
    expect(await findLocalTrack(db, artist.id, "uzun hikaye ii")).toBe(hikaye2.id);
    // Sözcüğe yapışık Roma rakamı (`HikayeII`) aynı satırdır; farklı sayı değildir.
    expect(await findLocalTrack(db, artist.id, "uzun hikayeii")).toBe(hikaye2.id);
    expect(await findLocalTrack(db, artist.id, "uzun hikayeiii")).toBeNull();

    await submitOk({
      topArtists: ["Senfoni Grubu"],
      topTracks: [
        { title: "Yalnızlık Senfonisi Bölüm 1", artist: "Senfoni Grubu" },
        { title: "Yalnızlık Senfonisi Bölüm 2", artist: "Senfoni Grubu" },
        { title: "YALNIZLIK SENFONİSİ BÖLÜM1", artist: "Senfoni Grubu" },
        { title: "Uzun Hikaye III", artist: "Senfoni Grubu" },
      ],
    }, 0, { catalog: unavailableCatalogStub });
    const rows = await db.select({ titleNorm: tracks.titleNorm }).from(tracks).where(eq(tracks.artistId, artist.id));
    expect(rows.map(({ titleNorm }) => titleNorm).sort()).toEqual([
      "uzun hikaye ii", "uzun hikaye iii", "yalnizlik senfonisi bolum 1", "yalnizlik senfonisi bolum 2",
    ]);
  });

  it("matches local tracks whose numbers differ only in thousands separators or leading zeros", async () => {
    const [artist] = await db.insert(artists)
      .values({ name: "Sayı Grubu", nameNorm: "sayi grubu" })
      .returning();
    const [hours] = await db.insert(tracks)
      .values({ title: "10,000 Hours", titleNorm: "10 000 hours", artistId: artist.id })
      .returning();
    const [gece] = await db.insert(tracks)
      .values({ title: "Gece 03", titleNorm: "gece 03", artistId: artist.id })
      .returning();

    expect(await findLocalTrack(db, artist.id, "10000 hours")).toBe(hours.id);
    expect(await findLocalTrack(db, artist.id, "10 000 hours")).toBe(hours.id);
    expect(await findLocalTrack(db, artist.id, "gece 3")).toBe(gece.id);
    expect(await findLocalTrack(db, artist.id, "gece3")).toBe(gece.id);
    expect(await findLocalTrack(db, artist.id, "1000 hours")).toBeNull();
    expect(await findLocalTrack(db, artist.id, "gece 30")).toBeNull();
    expect(await findLocalTrack(db, artist.id, "gece 13")).toBeNull();
  });

  it("keeps spaceless-equal local tracks apart when their digits differ", async () => {
    const [artist] = await db.insert(artists)
      .values({ name: "Gece Grubu", nameNorm: "gece grubu" })
      .returning();
    await db.insert(tracks).values({ title: "Gece 1.05", titleNorm: "gece 1 05", artistId: artist.id });

    // Aynı boşluksuz anahtar (`gece105`), trigram eşiğinin altında: yalnızca boşluksuz yedek sorgu bulur.
    expect(trigramSimilarity("gece 1 05", "gece 10 5")).toBeLessThan(0.85);
    expect(await findLocalTrack(db, artist.id, "gece 10 5")).toBeNull();

    await submitOk({
      topArtists: ["Gece Grubu"],
      topTracks: [{ title: "Gece 10 5", artist: "Gece Grubu" }],
    }, 0, { catalog: unavailableCatalogStub });
    const rows = await db.select({ titleNorm: tracks.titleNorm }).from(tracks).where(eq(tracks.artistId, artist.id));
    expect(rows.map(({ titleNorm }) => titleNorm).sort()).toEqual(["gece 1 05", "gece 10 5"]);
  });

  it("continues without Spotify and records spotify_miss", async () => {
    await submitOk(
      { topArtists: ["Yerel Grup"], topTracks: [{ title: "Demo", artist: "Yerel Grup" }] },
      0,
      { catalog: unavailableCatalogStub },
    );
    expect(await eventCounts()).toMatchObject({ spotify_miss: 2, submit_ok: 1 });
    const [artist] = await db.select().from(artists);
    expect(artist).toMatchObject({ name: "Yerel Grup", nameNorm: "yerel grup", spotifyId: null });
  });

  it("does not attach a Spotify track whose primary artist differs from the user's artist", async () => {
    const catalog: MusicCatalog = {
      blockedUntil: () => null,
      async searchArtist(name) {
        return { status: "found", item: { spotifyId: "artist-yerel", name, imageUrl: "https://i.scdn.co/image/artist" } };
      },
      async searchTracks({ title, artist }) {
        return title === "Demo"
          ? { status: "found", item: [{ spotifyId: "track-cover", title: "Demo", primaryArtist: "Başka Sanatçı", artists: ["Başka Sanatçı"], imageUrl: "https://i.scdn.co/image/wrong" }] }
          : { status: "found", item: [{ spotifyId: "track-ok", title, primaryArtist: artist, artists: [artist], imageUrl: "https://i.scdn.co/image/ok" }] };
      },
    };
    await submitOk({
      topArtists: ["Yerel Grup"],
      topTracks: [{ title: "Demo", artist: "Yerel Grup" }, { title: "Prova", artist: "Yerel Grup" }],
    }, 0, { catalog });
    const rows = await db.select({ title: tracks.title, spotifyId: tracks.spotifyId, imageUrl: tracks.imageUrl }).from(tracks);
    expect(rows.sort((a, b) => a.title.localeCompare(b.title))).toEqual([
      { title: "Demo", spotifyId: null, imageUrl: null },
      { title: "Prova", spotifyId: "track-ok", imageUrl: "https://i.scdn.co/image/ok" },
    ]);
    const misses = await db.select({ meta: events.meta }).from(events).where(eq(events.type, "spotify_miss"));
    expect(misses.map(({ meta }) => meta)).toEqual([{ kind: "track", reason: "mismatch" }]);
  });

  it("logs an unavailable miss when the fielded candidate is rejected and the text search is unavailable", async () => {
    const catalog: MusicCatalog = {
      blockedUntil: () => null,
      async searchArtist(name) {
        return { status: "found", item: { spotifyId: "artist-yerel", name, imageUrl: "https://i.scdn.co/image/artist" } };
      },
      async searchTracks({ kind }) {
        return kind === "fielded"
          ? { status: "found", item: [{ spotifyId: "track-remix", title: "Demo - Remix", primaryArtist: "Yerel Grup", artists: ["Yerel Grup"], imageUrl: "https://i.scdn.co/image/remix" }] }
          : { status: "unavailable" };
      },
    };
    await submitOk({ topArtists: ["Yerel Grup"], topTracks: [{ title: "Demo", artist: "Yerel Grup" }] }, 0, { catalog });
    const rows = await db.select({ title: tracks.title, spotifyId: tracks.spotifyId }).from(tracks);
    expect(rows).toEqual([{ title: "Demo", spotifyId: null }]);
    const misses = await db.select({ meta: events.meta }).from(events).where(eq(events.type, "spotify_miss"));
    expect(misses.map(({ meta }) => meta)).toEqual([{ kind: "track", reason: "unavailable" }]);
  });

  it("attaches Spotify tracks for a Wrapped credit line and a dash-suffixed Spotify title, with covers", async () => {
    const { personal } = await submitOk({ topTracks: WRAPPED_CREDIT_TRACKS }, 0, { catalog: spotifyCreditCatalog });
    const rows = await db.select({ title: tracks.title, spotifyId: tracks.spotifyId }).from(tracks);
    expect(rows.sort((a, b) => a.title.localeCompare(b.title))).toEqual([
      { title: "It's Up (feat. Young Thug & 21 Savage)", spotifyId: "sp-its-up" },
      { title: "muamma - ulubatlı", spotifyId: "sp-muamma" },
    ]);
    expect(personal?.topTracks.map(({ imageUrl }) => imageUrl)).toEqual([
      expect.stringMatching(/^\/kapak\/[0-9a-f-]{36}$/), expect.stringMatching(/^\/kapak\/[0-9a-f-]{36}$/),
    ]);
    const trackMisses = await db.select({ meta: events.meta }).from(events).where(eq(events.type, "spotify_miss"));
    expect(trackMisses.map(({ meta }) => meta)).not.toContainEqual(expect.objectContaining({ kind: "track" }));
  });

  it("attaches a Spotify track found only by the free-text fallback", async () => {
    const searchTracks = vi.fn<MusicCatalog["searchTracks"]>(spotifyFallbackCatalog.searchTracks);
    const catalog: MusicCatalog = { searchArtist: spotifyFallbackCatalog.searchArtist, searchTracks, blockedUntil: () => null };
    const { personal } = await submitOk({ topTracks: [FALLBACK_TRACK] }, 0, { catalog });
    const [row] = await db.select({ title: tracks.title, spotifyId: tracks.spotifyId }).from(tracks);
    expect(row).toEqual({ title: "muamma - ulubatlı", spotifyId: "sp-muamma" });
    expect(personal?.topTracks.map(({ imageUrl }) => imageUrl)).toEqual([expect.stringMatching(/^\/kapak\/[0-9a-f-]{36}$/)]);
    expect(searchTracks.mock.calls.map(([search]) => search.kind)).toEqual(["fielded", "text"]);
    const [ok] = await db.select({ meta: events.meta }).from(events).where(eq(events.type, "submit_ok"));
    // Altı sanatçı araması (beş liste + şarkının sanatçısı `LilZey`) + iki şarkı araması.
    expect(ok?.meta).toMatchObject({ spotifyLookups: 8, spotifyMisses: 0 });
    const trackMisses = await db.select({ meta: events.meta }).from(events).where(eq(events.type, "spotify_miss"));
    expect(trackMisses).toEqual([]);
  });

  it("flags outliers but still returns the personal card", async () => {
    const { personal } = await submitOk({ minutes: 400_000 });
    expect(personal).not.toBeNull();
    const [row] = await db.select().from(submissions);
    expect(row.flagged).toBe(true);
    const [flaggedEvent] = await db.select().from(events).where(eq(events.type, "flagged"));
    expect(flaggedEvent.meta).toEqual({ source: "auto", reasons: "minutes" });
  });
});

describe("optional submitter name", () => {
  // Hiçbir sanatçı, şarkı, fakülte veya bölüm adıyla çakışmayan ayırt edici değerler.
  const FIRST = "Zümrütnaz";
  const LAST = "Karaçelikoğlu-Vüs'at";
  const containsName = (value: unknown) => {
    const text = JSON.stringify(value) ?? "";
    return text.includes("Zümrütnaz") || text.includes("Karaçelikoğlu");
  };

  it("stores the normalized name but never returns it in the card, campus stats, events or server logs", async () => {
    const logged: string[] = [];
    const capture = (...args: unknown[]) => { logged.push(args.map(String).join(" ")); };
    const spies = (["log", "info", "warn", "error", "debug"] as const)
      .map((method) => vi.spyOn(console, method).mockImplementation(capture));
    try {
      const outcome = await submitWrappedCore(
        submitContext(db),
        submitInput({ firstName: `  ${FIRST.normalize("NFD")} `, lastName: LAST }),
      );
      // Kart hesabı hata verirse günlüğe düşen satırda da isim olmamalı.
      const failing = await submitWrappedCore(
        submitContext(db, {
          ip: "198.51.100.40",
          personalStats: async () => { throw new Error(`${FIRST} ${LAST}`); },
        }),
        submitInput({ firstName: FIRST, lastName: LAST }, 1),
      );
      expect(outcome.result.ok && failing.result.ok).toBe(true);
      if (!outcome.result.ok || !outcome.issuedToken) throw new Error("submit failed");
      expect(containsName(outcome.result)).toBe(false);
      expect(containsName(failing.result)).toBe(false);

      const [row] = await db.select({ firstName: submissions.firstName, lastName: submissions.lastName })
        .from(submissions).where(eq(submissions.tokenHash, sha256(outcome.issuedToken)));
      expect(row).toEqual({ firstName: FIRST, lastName: LAST });

      const card = await lookupCard(db, outcome.issuedToken, BASE_NOW);
      expect(card).not.toBeNull();
      expect(containsName(card)).toBe(false);
      expect(containsName(await computeCampusStats(db, new Date(REVEAL_AT)))).toBe(false);
      expect(containsName(await db.select().from(events))).toBe(false);
      expect(logged.some((line) => line.includes("personal_stats_failed"))).toBe(true);
      expect(logged.filter((line) => line.includes("Zümrütnaz") || line.includes("Karaçelikoğlu"))).toEqual([]);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });

  it("stores NULL when the name is left empty, omitted or only one part is given", async () => {
    await submitOk({ firstName: "", lastName: "   " }, 0);
    await submitOk({}, 1);
    await submitOk({ firstName: "Ece", lastName: null }, 2);
    await submitOk({ firstName: null, lastName: "Kaya" }, 3);
    const rows = await db.select({ firstName: submissions.firstName, lastName: submissions.lastName, minutes: submissions.minutes })
      .from(submissions).orderBy(submissions.minutes);
    expect(rows.map(({ firstName, lastName }) => [firstName, lastName])).toEqual([
      [null, null], [null, null], ["Ece", null], [null, "Kaya"],
    ]);
  });

  it("rejects invalid names with per-field Turkish errors and writes nothing", async () => {
    const { result } = await submitWrappedCore(
      submitContext(db),
      submitInput({ firstName: "https://spam.example", lastName: "Kaya7" }),
    );
    expect(result).toMatchObject({
      ok: false,
      error: {
        code: "invalid_input",
        fieldErrors: { firstName: "Ad bağlantı veya e-posta içeremez.", lastName: "Soyad rakam içeremez." },
      },
    });
    expect(await db.select({ id: submissions.id }).from(submissions)).toHaveLength(0);
  });
});

describe("manual entry is closed", () => {
  it("rejects a manual submission with manual_entry_closed and stores nothing", async () => {
    const catalog: MusicCatalog = { searchArtist: vi.fn(mockCatalog.searchArtist), searchTracks: vi.fn(mockCatalog.searchTracks), blockedUntil: () => null };
    const outcome = await submitWrappedCore(
      submitContext(db, { catalog }),
      submitInput({ entryMethod: "manual", ocrCorrections: 0 }),
    );
    expect(outcome).toEqual({
      result: {
        ok: false,
        error: {
          code: "manual_entry_closed",
          message: "Elle giriş kapatıldı. Wrapped ekran görüntülerini yükleyip okut.",
        },
      },
      issuedToken: null,
    });
    expect(catalog.searchArtist).not.toHaveBeenCalled();
    expect(catalog.searchTracks).not.toHaveBeenCalled();
    expect(await db.select().from(submissions)).toHaveLength(0);
    expect(await db.select().from(submissionArtists)).toHaveLength(0);
    expect(await db.select().from(submissionTracks)).toHaveLength(0);
    expect(await db.select().from(artists)).toHaveLength(0);
    expect(await db.select().from(tracks)).toHaveLength(0);
    expect(await eventCounts()).toEqual({});
    // Ret, başarı kotasına değil `rejected` kovasına yazılır.
    const buckets = await db.select({ key: rateLimits.key, count: rateLimits.count }).from(rateLimits);
    expect(buckets).toHaveLength(1);
    expect(buckets[0].key.startsWith("rejected:")).toBe(true);
    expect(buckets[0].count).toBe(1);
  });

  it("names the closed manual path even when the stale payload is otherwise invalid", async () => {
    const outcome = await submitWrappedCore(submitContext(db), submitInput({
      entryMethod: "manual", ocrCorrections: 3, topArtists: [], minutes: -1,
    }));
    expect(outcome.result).toMatchObject({ ok: false, error: { code: "manual_entry_closed" } });
    expect(await db.select().from(submissions)).toHaveLength(0);
  });

  it("still checks consent and the bot check before the manual rejection", async () => {
    const noConsent = await submitWrappedCore(submitContext(db), submitInput({ entryMethod: "manual", kvkkConsent: false }));
    expect(noConsent.result).toMatchObject({ ok: false, error: { code: "consent_required" } });
    const botFail = await submitWrappedCore(
      submitContext(db),
      submitInput({ entryMethod: "manual", botCheckPayload: FAIL_BOT_CHECK_PAYLOAD }),
    );
    expect(botFail.result).toMatchObject({ ok: false, error: { code: "bot_check_failed" } });
    expect(await db.select().from(submissions)).toHaveLength(0);
  });
});

describe("duplicate content", () => {
  it("rejects the same ordered content from another device before any Spotify lookup", async () => {
    await submitOk();
    const catalog: MusicCatalog = { searchArtist: vi.fn(mockCatalog.searchArtist), searchTracks: vi.fn(mockCatalog.searchTracks), blockedUntil: () => null };
    // Fakülte, sınıf, tür ve düzeltme sayısı parmak izine girmez; yazım farkları normalize edilir.
    const again = await submitWrappedCore(submitContext(db, { ip: "198.51.100.20", catalog }), submitInput({
      facultyId: "tip", departmentId: "tip", classYear: null, topGenre: "Rock", ocrCorrections: 0,
      topArtists: ["SEZEN  AKSU", "tarkan", "Duman", "Manga", "Mor ve Ötesi"],
    }));
    expect(again).toEqual({
      result: { ok: false, error: { code: "duplicate_submission", message: "Bu Wrapped daha önce gönderilmiş." } },
      issuedToken: null,
    });
    expect(catalog.searchArtist).not.toHaveBeenCalled();
    expect(catalog.searchTracks).not.toHaveBeenCalled();
    expect(await db.select().from(submissions)).toHaveLength(1);
    const rejected = await db.select({ meta: events.meta }).from(events).where(eq(events.type, "duplicate_rejected"));
    expect(rejected.map(({ meta }) => meta)).toEqual([{ stage: "check" }]);
  });

  it("accepts the same names in a different order or with different minutes", async () => {
    await submitOk();
    await submitOk({ topArtists: ["Tarkan", "Sezen Aksu", "Duman", "Manga", "Mor ve Ötesi"] }, 0, { ip: "198.51.100.21" });
    await submitOk({
      topTracks: [{ title: "Kuzu Kuzu", artist: "Tarkan" }, { title: "Gülümse", artist: "Sezen Aksu" }],
    }, 0, { ip: "198.51.100.22" });
    await submitOk({}, 1, { ip: "198.51.100.23" });
    expect(await db.select().from(submissions)).toHaveLength(4);
    expect(await eventCounts()).not.toHaveProperty("duplicate_rejected");
  });

  it("lets the unique index reject the loser of a concurrent race", async () => {
    // İki gönderim de ön kontrolü geçer, sonra Spotify aramasında buluşur; ikisi de yazmaya çalışır.
    let arrived = 0;
    let release: () => void = () => {};
    const bothChecked = new Promise<void>((resolve) => { release = resolve; });
    const catalog: MusicCatalog = {
      blockedUntil: () => null,
      async searchArtist(name) {
        if (name === "Yarış Grubu") {
          arrived += 1;
          if (arrived === 2) release();
          await bothChecked;
        }
        return mockCatalog.searchArtist(name);
      },
      searchTracks: mockCatalog.searchTracks,
    };
    const input = submitInput({ topArtists: ["Yarış Grubu"], topTracks: [] });
    const outcomes = await Promise.all([
      submitWrappedCore(submitContext(db, { catalog, ip: "198.51.100.30" }), input),
      submitWrappedCore(submitContext(db, { catalog, ip: "198.51.100.31" }), input),
    ]);

    expect(arrived).toBe(2);
    expect(outcomes.filter(({ result }) => result.ok)).toHaveLength(1);
    expect(outcomes.filter(({ result }) => !result.ok).map(({ result, issuedToken }) => ({ result, issuedToken }))).toEqual([{
      result: { ok: false, error: { code: "duplicate_submission", message: "Bu Wrapped daha önce gönderilmiş." } },
      issuedToken: null,
    }]);
    expect(await db.select().from(submissions)).toHaveLength(1);
    expect(await db.select().from(submissionArtists)).toHaveLength(1);
    expect(await db.select().from(artists)).toHaveLength(1);
    const rejected = await db.select({ meta: events.meta }).from(events).where(eq(events.type, "duplicate_rejected"));
    expect(rejected.map(({ meta }) => meta)).toEqual([{ stage: "insert" }]);
  });
});

describe("rate limits", () => {
  async function bucketCounts() {
    const rows = await db.select({ key: rateLimits.key, count: rateLimits.count }).from(rateLimits);
    const counts: Record<string, number> = {};
    for (const { key, count } of rows) {
      const bucket = key.slice(0, key.indexOf(":"));
      counts[bucket] = (counts[bucket] ?? 0) + count;
    }
    return counts;
  }

  async function rateLimitedBuckets() {
    const rows = await db.select({ meta: events.meta }).from(events).where(eq(events.type, "rate_limited"));
    return rows.map(({ meta }) => meta.bucket);
  }

  it("lets 20 students behind one campus IP all submit", async () => {
    for (let student = 1; student <= 20; student += 1) await submitOk({}, student);
    expect(await db.select().from(submissions)).toHaveLength(20);
    expect(await bucketCounts()).toEqual({ submit: 20 });
    expect(await eventCounts()).toEqual({ submit_ok: 20 });

    const keys = await db.select({ key: rateLimits.key }).from(rateLimits);
    expect(keys.every(({ key }) => !key.includes("198.51.100"))).toBe(true);
  });

  it("does not spend the success quota on invalid, already-submitted or duplicate attempts", async () => {
    const rateLimitCaps = { submit: 2 };
    const { token } = await submitOk({}, 1, { rateLimitCaps });

    const invalid = await submitWrappedCore(submitContext(db, { rateLimitCaps }), submitInput({ topArtists: [] }, 2));
    expect(invalid.result).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    const badFaculty = await submitWrappedCore(submitContext(db, { rateLimitCaps }), submitInput({ facultyId: "yok" }, 2));
    expect(badFaculty.result).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    const duplicate = await submitWrappedCore(submitContext(db, { rateLimitCaps }), submitInput({}, 1));
    expect(duplicate.result).toMatchObject({ ok: false, error: { code: "duplicate_submission" } });
    const already = await submitWrappedCore(
      submitContext(db, { rateLimitCaps, existingCardToken: token }),
      submitInput({}, 2),
    );
    expect(already.result).toMatchObject({ ok: false, error: { code: "already_submitted" } });
    expect(await bucketCounts()).toEqual({ submit: 1, rejected: 4 });

    await submitOk({}, 2, { rateLimitCaps });
    expect(await bucketCounts()).toEqual({ submit: 2, rejected: 4 });

    const catalog: MusicCatalog = { searchArtist: vi.fn(mockCatalog.searchArtist), searchTracks: vi.fn(mockCatalog.searchTracks), blockedUntil: () => null };
    const capped = await submitWrappedCore(submitContext(db, { rateLimitCaps, catalog }), submitInput({}, 3));
    expect(capped).toEqual({
      result: {
        ok: false,
        error: { code: "rate_limited", message: "Çok fazla deneme yapıldı. Biraz sonra tekrar dene.", retryAfterSeconds: 43_200 },
      },
      issuedToken: null,
    });
    expect(catalog.searchArtist).not.toHaveBeenCalled();
    expect(await rateLimitedBuckets()).toEqual(["submit"]);
    expect(await db.select().from(submissions)).toHaveLength(2);

    expect((await submitWrappedCore(submitContext(db, { rateLimitCaps, ip: "198.51.100.99" }), submitInput({}, 4))).result.ok).toBe(true);
    const nextDay = new Date(BASE_NOW.getTime() + 24 * 3_600_000);
    expect((await submitWrappedCore(submitContext(db, { rateLimitCaps, now: nextDay }), submitInput({}, 5))).result.ok).toBe(true);
  });

  it("enforces the success cap inside the write transaction when submissions race", async () => {
    // İki gönderim de baştaki kontrolü boş kotayla geçer; kayıt sırasında yalnızca biri sığar.
    let arrived = 0;
    let release: () => void = () => {};
    const bothChecked = new Promise<void>((resolve) => { release = resolve; });
    const catalog: MusicCatalog = {
      blockedUntil: () => null,
      async searchArtist(name) {
        arrived += 1;
        if (arrived === 2) release();
        await bothChecked;
        return mockCatalog.searchArtist(name);
      },
      searchTracks: mockCatalog.searchTracks,
    };
    const rateLimitCaps = { submit: 1 };
    const outcomes = await Promise.all([
      submitWrappedCore(submitContext(db, { catalog, rateLimitCaps }), submitInput({ topArtists: ["Yarış Bir"], topTracks: [] })),
      submitWrappedCore(submitContext(db, { catalog, rateLimitCaps }), submitInput({ topArtists: ["Yarış İki"], topTracks: [] })),
    ]);

    expect(arrived).toBe(2);
    expect(outcomes.filter(({ result }) => result.ok)).toHaveLength(1);
    expect(outcomes.filter(({ result }) => !result.ok)).toEqual([{
      result: {
        ok: false,
        error: { code: "rate_limited", message: "Çok fazla deneme yapıldı. Biraz sonra tekrar dene.", retryAfterSeconds: 43_200 },
      },
      issuedToken: null,
    }]);
    expect(await db.select().from(submissions)).toHaveLength(1);
    expect(await db.select().from(submissionArtists)).toHaveLength(1);
    expect(await bucketCounts()).toEqual({ submit: 1 });
    expect(await rateLimitedBuckets()).toEqual(["submit"]);
    expect(await eventCounts()).toEqual({ submit_ok: 1, rate_limited: 1 });
  });

  it("stops bursts of rejected attempts at 60 per hour per IP", async () => {
    for (let attempt = 0; attempt < 60; attempt += 1) {
      const invalid = await submitWrappedCore(submitContext(db), submitInput({ topArtists: [] }));
      expect(invalid.result).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    }
    const catalog: MusicCatalog = { searchArtist: vi.fn(mockCatalog.searchArtist), searchTracks: vi.fn(mockCatalog.searchTracks), blockedUntil: () => null };
    const blocked = await submitWrappedCore(submitContext(db, { catalog }), submitInput());
    expect(blocked.result).toMatchObject({ ok: false, error: { code: "rate_limited", retryAfterSeconds: 3600 } });
    expect(catalog.searchArtist).not.toHaveBeenCalled();
    expect(await rateLimitedBuckets()).toEqual(["rejected"]);
    expect(await bucketCounts()).toEqual({ rejected: 60 });

    expect((await submitWrappedCore(submitContext(db, { ip: "198.51.100.99" }), submitInput({}, 1))).result.ok).toBe(true);
    const nextHour = new Date(BASE_NOW.getTime() + 3_600_000);
    expect((await submitWrappedCore(submitContext(db, { now: nextHour }), submitInput({}, 2))).result.ok).toBe(true);
  });

  it("limits failed bot checks to 10 per hour without spending the submit quota", async () => {
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const failed = await submitWrappedCore(submitContext(db), submitInput({ botCheckPayload: FAIL_BOT_CHECK_PAYLOAD }));
      expect(failed.result).toMatchObject({
        ok: false, error: { code: "bot_check_failed", message: "Doğrulama başarısız oldu. Tekrar dene." },
      });
    }
    const blocked = await submitWrappedCore(submitContext(db), submitInput({ botCheckPayload: FAIL_BOT_CHECK_PAYLOAD }));
    expect(blocked.result).toMatchObject({ ok: false, error: { code: "rate_limited", retryAfterSeconds: 3600 } });
    expect(await eventCounts()).toEqual({ bot_check_fail: 11, rate_limited: 1 });

    const [failedBucket] = await db.select({ key: rateLimits.key }).from(rateLimits);
    expect(failedBucket.key.startsWith("bot_check:")).toBe(true);
    expect((await submitWrappedCore(submitContext(db), submitInput())).result.ok).toBe(true);
  });
});

describe("refusals", () => {
  it("verifies a real ALTCHA solution once and stores its signature against replay", async () => {
    const verifier = getBotCheckVerifier(db);
    const botCheck = { verify: vi.fn(verifier.verify) };
    const payload = await freshPayload();

    await submitOk({ botCheckPayload: payload }, 0, { botCheck });
    expect(botCheck.verify).toHaveBeenLastCalledWith(payload, "submit");
    const [replay] = await db.select().from(botCheckReplays);
    expect(replay.signatureHash).toHaveLength(32);
    expect(replay.expiresAt.getTime()).toBeGreaterThan(Date.now());

    // Aynı çözüm ikinci gönderimde (başka içerik, başka cihaz) geçmez.
    const replayed = await submitWrappedCore(submitContext(db, { botCheck }), submitInput({ botCheckPayload: payload }, 1));
    expect(replayed.result).toMatchObject({ ok: false, error: { code: "bot_check_failed" } });

    const forged = JSON.parse(Buffer.from(await freshPayload(), "base64").toString("utf8")) as {
      challenge: { parameters: { cost: number } };
    };
    forged.challenge.parameters.cost = 1;
    const tampered = await submitWrappedCore(submitContext(db, { botCheck }), submitInput({ botCheckPayload: encodePayload(forged) }, 2));
    expect(tampered.result).toMatchObject({ ok: false, error: { code: "bot_check_failed" } });
    const empty = await submitWrappedCore(submitContext(db, { botCheck }), submitInput({ botCheckPayload: "" }, 3));
    expect(empty.result).toMatchObject({ ok: false, error: { code: "bot_check_failed" } });
    const tooLong = await submitWrappedCore(submitContext(db, { botCheck }), submitInput({ botCheckPayload: "x".repeat(4097) }, 4));
    expect(tooLong.result).toMatchObject({ ok: false, error: { code: "bot_check_failed" } });

    const failures = await db.select({ meta: events.meta }).from(events).where(eq(events.type, "bot_check_fail"));
    expect(failures.map(({ meta }) => meta.reason)).toEqual(["replayed", "rejected", "missing", "missing"]);
    expect(failures.every(({ meta }) => meta.stage === "submit")).toBe(true);
    expect(await db.select().from(submissions)).toHaveLength(1);
    expect(await db.select().from(botCheckReplays)).toHaveLength(1);
  });

  it("requires KVKK consent before the bot check, rate limiting or validation", async () => {
    const botCheck = { verify: vi.fn(stubBotCheckVerifier.verify) };
    for (const input of [
      submitInput({ kvkkConsent: false }),
      submitInput({ kvkkConsent: undefined }),
      submitInput({ kvkkConsent: "true" }),
      null,
      "kvkkConsent=true",
    ]) {
      const { result } = await submitWrappedCore(submitContext(db, { botCheck }), input);
      expect(result).toMatchObject({ ok: false, error: { code: "consent_required" } });
    }
    expect(botCheck.verify).not.toHaveBeenCalled();
    expect(await db.select().from(rateLimits)).toHaveLength(0);
    expect(await db.select().from(submissions)).toHaveLength(0);
  });

  it("keeps upload closed while the KVKK controller is not configured", async () => {
    vi.stubEnv("KVKK_CONTACT", "");
    expect((await submitWrappedCore(submitContext(db), submitInput())).result)
      .toMatchObject({ ok: false, error: { code: "upload_closed", message: "Yükleme henüz açılmadı." } });
    expect(await db.select().from(rateLimits)).toHaveLength(0);
  });

  it("accepts a submission just before the closing time and rejects it from that moment on", async () => {
    const closesAt = Date.parse(UPLOAD_CLOSES_AT);
    const lastMoment = submitContext(db, { now: new Date(closesAt - 1) });
    expect((await submitWrappedCore(lastMoment, submitInput())).result.ok).toBe(true);

    for (const now of [new Date(closesAt), new Date(closesAt + 86_400_000)]) {
      const { result, issuedToken } = await submitWrappedCore(submitContext(db, { now }), submitInput({}, 1));
      expect(result).toMatchObject({ ok: false, error: { code: "upload_closed", message: "Yüklemeler kapandı." } });
      expect(issuedToken).toBeNull();
    }
    expect(await db.select().from(submissions)).toHaveLength(1);
  });

  it("returns the existing card when this device already submitted", async () => {
    const { token } = await submitOk();
    const { result } = await submitWrappedCore(submitContext(db, { existingCardToken: token }), submitInput({}, 1));
    expect(result).toMatchObject({ ok: false, error: { code: "already_submitted", cardPath: cardPathFor(token) } });

    const stale = await submitWrappedCore(submitContext(db, { existingCardToken: "x".repeat(43) }), submitInput({}, 1));
    expect(stale.result.ok).toBe(true);
  });

  it("validates edited fields with Turkish field errors", async () => {
    const { result } = await submitWrappedCore(submitContext(db), submitInput({
      minutes: 600_000,
      topArtists: [],
      topTracks: [{ title: "x".repeat(121), artist: "Tarkan" }, { title: "Yalnız", artist: "" }],
      classYear: "5",
      ocrCorrections: 21,
    }));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe("invalid_input");
    expect(result.error.fieldErrors).toEqual({
      minutes: "Dakika en fazla 525.600 olabilir.",
      topArtists: "En az bir sanatçı gir.",
      "topTracks.0.title": "En fazla 120 karakter olabilir.",
      "topTracks.1.artist": "Bu alan boş olamaz.",
      classYear: "Geçerli bir sınıf seç.",
      ocrCorrections: "Düzeltme sayısı en fazla 20 olabilir.",
    });

    const repeated = await submitWrappedCore(submitContext(db, { ip: "198.51.100.40" }), submitInput({
      topArtists: ["Tarkan", "TARKAN"], ocrCorrections: 1,
    }));
    expect(repeated.result).toMatchObject({
      ok: false,
      error: { code: "invalid_input", fieldErrors: { "topArtists.1": "Bu sanatçı listede zaten var." } },
    });
    const badFaculty = await submitWrappedCore(submitContext(db, { ip: "198.51.100.40" }), submitInput({ facultyId: "yok" }));
    expect(badFaculty.result).toMatchObject({ ok: false, error: { code: "invalid_input", fieldErrors: { facultyId: "Geçerli bir fakülte seç." } } });
    // Bölüm zorunlu; var olmalı ve gönderimin fakültesine ait olmalı.
    const departmentError = (message: string) => ({ ok: false, error: { code: "invalid_input", fieldErrors: { departmentId: message } } });
    const noDepartment = await submitWrappedCore(submitContext(db, { ip: "198.51.100.42" }), submitInput({ departmentId: "" }));
    expect(noDepartment.result).toMatchObject(departmentError("Bölüm seç."));
    const missingDepartment = await submitWrappedCore(
      submitContext(db, { ip: "198.51.100.42" }), submitInput({ departmentId: undefined }),
    );
    expect(missingDepartment.result).toMatchObject(departmentError("Bölüm seç."));
    const unknownDepartment = await submitWrappedCore(
      submitContext(db, { ip: "198.51.100.43" }), submitInput({ departmentId: "astroloji" }),
    );
    expect(unknownDepartment.result).toMatchObject(departmentError("Geçerli bir bölüm seç."));
    const foreignDepartment = await submitWrappedCore(
      submitContext(db, { ip: "198.51.100.43" }), submitInput({ facultyId: "fen", departmentId: "bilgisayar-muhendisligi" }),
    );
    expect(foreignDepartment.result).toMatchObject(departmentError("Geçerli bir bölüm seç."));
    const punctuation = await submitWrappedCore(submitContext(db, { ip: "198.51.100.41" }), submitInput({ topArtists: ["!!!"] }));
    expect(punctuation.result).toMatchObject({ ok: false, error: { fieldErrors: { "topArtists.0": "Geçerli bir ad gir." } } });
    expect(await db.select().from(submissions)).toHaveLength(0);
  });
});
