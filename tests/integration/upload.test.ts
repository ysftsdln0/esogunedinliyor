import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
import { findLocalArtist, findLocalTrack, trigramSimilarity } from "../../src/server/canonical";
import { lookupCard, findSubmissionIdByToken } from "../../src/server/card-lookup";
import { sha256 } from "../../src/server/crypto";
import {
  artists, drafts, events, imageHashes, rateLimits, submissionArtists, submissionTracks, submissions, tracks,
} from "../../src/server/schema";
import type { MusicCatalog } from "../../src/server/spotify";
import { cardPathFor, parseScreenshotsCore, submitWrappedCore } from "../../src/server/upload";
import { mockTurnstileVerifier } from "../../src/server/turnstile";
import { VisionError, type VisionClient } from "../../src/server/vision";
import type { ParseSuccess } from "../../src/lib/upload-contract";
import { connectTestDb } from "./database";
import {
  BASE_NOW, MOCK_TURNSTILE_FAIL_TOKEN, resetUploadTables, screenshots, stubUploadEnv, submitContext, submitInput,
  unavailableCatalogStub, uploadContext,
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

async function parseOk(seeds: number[], overrides: Parameters<typeof uploadContext>[1] = {}): Promise<ParseSuccess> {
  const result = await parseScreenshotsCore(uploadContext(db, overrides), {
    images: await screenshots(...seeds), turnstileToken: "ok", kvkkConsent: true,
  });
  if (!result.ok) throw new Error(`parse failed: ${result.error.code}`);
  return result.data;
}

describe("parse → submit happy path", () => {
  it("reads screenshots, stores a draft and writes the submission atomically", async () => {
    const parsed = await parseOk([101, 102]);
    expect(parsed.parsed.topArtists).toHaveLength(5);
    expect(parsed.rejectedImages).toEqual([]);
    expect(parsed.warnings).toEqual(["missing_fields"]);
    expect(Date.parse(parsed.expiresAt) - BASE_NOW.getTime()).toBe(30 * 60_000);
    const [draftRow] = await db.select().from(drafts);
    expect(draftRow.hashes).toHaveLength(2);
    expect(JSON.stringify(draftRow.payload)).not.toContain("base64");

    const { result, issuedToken } = await submitWrappedCore(submitContext(db), submitInput(parsed.draftToken));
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
    expect(row).toMatchObject({ classYear: "3", minutes: 42_000, flagged: false });
    expect(await db.select().from(submissionArtists)).toHaveLength(5);
    expect(await db.select().from(submissionTracks)).toHaveLength(2);
    expect(await db.select().from(imageHashes)).toHaveLength(2);
    expect(await db.select().from(drafts)).toHaveLength(0);
    expect(await eventCounts()).toEqual({ parse_ok: 1, submit_ok: 1 });

    const [submitEvent] = await db.select().from(events).where(eq(events.type, "submit_ok"));
    expect(submitEvent.meta).toEqual({ spotifyLookups: 7, spotifyMisses: 0, flagged: false });
  });

  it("still returns the card link when the personal stats read fails after commit", async () => {
    const parsed = await parseOk([105]);
    const failingStats = vi.fn(async () => { throw new Error("connection terminated unexpectedly"); });
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const { result, issuedToken } = await submitWrappedCore(
      submitContext(db, { personalStats: failingStats }),
      submitInput(parsed.draftToken),
    );
    logged.mockRestore();

    expect(failingStats).toHaveBeenCalledOnce();
    if (!issuedToken) throw new Error("token was not issued");
    expect(result).toEqual({ ok: true, data: { cardPath: cardPathFor(issuedToken), personal: null } });
    expect(await findSubmissionIdByToken(db, issuedToken)).not.toBeNull();
    expect(await lookupCard(db, issuedToken, BASE_NOW)).toMatchObject({ source: "live", minutes: 42_000 });
    expect(await db.select().from(drafts)).toHaveLength(0);
  });

  it("serves the personal card by token and rejects unknown or malformed tokens", async () => {
    const parsed = await parseOk([111]);
    const { issuedToken } = await submitWrappedCore(submitContext(db), submitInput(parsed.draftToken));
    if (!issuedToken) throw new Error("submit failed");

    expect(await lookupCard(db, issuedToken, BASE_NOW)).toMatchObject({ minutes: 42_000, source: "live" });
    expect(await findSubmissionIdByToken(db, issuedToken)).toMatch(/^[0-9a-f-]{36}$/);
    const wrong = `${issuedToken.slice(0, -1)}${issuedToken.endsWith("A") ? "B" : "A"}`;
    expect(await lookupCard(db, wrong, BASE_NOW)).toBeNull();
    expect(await lookupCard(db, "kısa", BASE_NOW)).toBeNull();
    expect(await lookupCard(db, `${issuedToken}' or 1=1 --`, BASE_NOW)).toBeNull();
  });

  it("reuses canonical artists across spellings and keeps the draft single-use", async () => {
    const first = await parseOk([121]);
    await submitWrappedCore(submitContext(db), submitInput(first.draftToken));
    const second = await parseOk([122]);
    const input = submitInput(second.draftToken, { topArtists: ["SEZEN AKSU", "tarkan"], topTracks: [] });
    const { result } = await submitWrappedCore(submitContext(db, { ip: "198.51.100.8" }), input);
    expect(result.ok).toBe(true);
    expect(await db.select().from(artists)).toHaveLength(5);
    expect(await db.select().from(tracks)).toHaveLength(2);

    const replay = await submitWrappedCore(submitContext(db, { ip: "198.51.100.9" }), input);
    expect(replay.result).toMatchObject({ ok: false, error: { code: "draft_expired" } });
  });

  it("canonicalizes topGenre whitespace and Turkish casing on write", async () => {
    const parsed = await parseOk([125]);
    const { result } = await submitWrappedCore(
      submitContext(db),
      submitInput(parsed.draftToken, { topGenre: "  türkçe   İNDİE  " }),
    );
    expect(result.ok).toBe(true);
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

  it("continues without Spotify and records spotify_miss", async () => {
    const parsed = await parseOk([131]);
    const { result } = await submitWrappedCore(
      submitContext(db, { catalog: unavailableCatalogStub }),
      submitInput(parsed.draftToken, { topArtists: ["Yerel Grup"], topTracks: [{ title: "Demo", artist: "Yerel Grup" }] }),
    );
    expect(result.ok).toBe(true);
    expect(await eventCounts()).toMatchObject({ spotify_miss: 2, submit_ok: 1 });
    const [artist] = await db.select().from(artists);
    expect(artist).toMatchObject({ name: "Yerel Grup", nameNorm: "yerel grup", spotifyId: null });
  });

  it("does not attach a Spotify track whose primary artist differs from the user's artist", async () => {
    const parsed = await parseOk([135]);
    const catalog: MusicCatalog = {
      async searchArtist(name) {
        return { status: "found", item: { spotifyId: "artist-yerel", name, imageUrl: "https://i.scdn.co/image/artist" } };
      },
      async searchTrack(title, artist) {
        return title === "Demo"
          ? { status: "found", item: { spotifyId: "track-cover", title: "Demo", primaryArtist: "Başka Sanatçı", imageUrl: "https://i.scdn.co/image/wrong" } }
          : { status: "found", item: { spotifyId: "track-ok", title, primaryArtist: artist, imageUrl: "https://i.scdn.co/image/ok" } };
      },
    };
    const { result } = await submitWrappedCore(submitContext(db, { catalog }), submitInput(parsed.draftToken, {
      topArtists: ["Yerel Grup"],
      topTracks: [{ title: "Demo", artist: "Yerel Grup" }, { title: "Prova", artist: "Yerel Grup" }],
    }));
    expect(result.ok).toBe(true);
    const rows = await db.select({ title: tracks.title, spotifyId: tracks.spotifyId, imageUrl: tracks.imageUrl }).from(tracks);
    expect(rows.sort((a, b) => a.title.localeCompare(b.title))).toEqual([
      { title: "Demo", spotifyId: null, imageUrl: null },
      { title: "Prova", spotifyId: "track-ok", imageUrl: "https://i.scdn.co/image/ok" },
    ]);
    const misses = await db.select({ meta: events.meta }).from(events).where(eq(events.type, "spotify_miss"));
    expect(misses.map(({ meta }) => meta)).toEqual([{ kind: "track", reason: "mismatch" }]);
  });

  it("flags outliers but still returns the personal card", async () => {
    const parsed = await parseOk([141]);
    const { result } = await submitWrappedCore(submitContext(db), submitInput(parsed.draftToken, { minutes: 400_000 }));
    expect(result.ok).toBe(true);
    const [row] = await db.select().from(submissions);
    expect(row.flagged).toBe(true);
    const [flaggedEvent] = await db.select().from(events).where(eq(events.type, "flagged"));
    expect(flaggedEvent.meta).toEqual({ source: "auto", reasons: "minutes" });
  });
});

describe("duplicate images", () => {
  it("rejects a screenshot that was already submitted, even re-encoded", async () => {
    const parsed = await parseOk([201]);
    await submitWrappedCore(submitContext(db), submitInput(parsed.draftToken));

    const again = await parseScreenshotsCore(uploadContext(db), { images: await screenshots(201), turnstileToken: "ok", kvkkConsent: true });
    expect(again).toMatchObject({ ok: false, error: { code: "duplicate_image" } });

    const mixed = await parseOk([202, 201]);
    expect(mixed.rejectedImages).toEqual([{ index: 1, reason: "duplicate" }]);
    expect(await eventCounts()).toMatchObject({ duplicate_rejected: 2 });
  });

  it("rejects duplicates inside one upload and at submit time", async () => {
    const inBatch = await parseOk([211, 211]);
    expect(inBatch.rejectedImages).toEqual([{ index: 1, reason: "duplicate" }]);

    const first = await parseOk([212]);
    const second = await parseOk([212]);
    expect((await submitWrappedCore(submitContext(db), submitInput(first.draftToken))).result.ok).toBe(true);
    const late = await submitWrappedCore(submitContext(db, { ip: "198.51.100.20" }), submitInput(second.draftToken));
    expect(late.result).toMatchObject({ ok: false, error: { code: "duplicate_image" } });
    expect(await db.select().from(submissions)).toHaveLength(1);
  });
});

describe("rate limits", () => {
  it("allows 10 parses per IP per hour", async () => {
    const images = await screenshots(301);
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const result = await parseScreenshotsCore(uploadContext(db), { images, turnstileToken: "ok", kvkkConsent: true });
      expect(result.ok).toBe(true);
    }
    const blocked = await parseScreenshotsCore(uploadContext(db), { images, turnstileToken: "ok", kvkkConsent: true });
    expect(blocked).toMatchObject({ ok: false, error: { code: "rate_limited", retryAfterSeconds: 3600 } });
    expect(await eventCounts()).toMatchObject({ rate_limited: 1, parse_ok: 10 });

    expect((await parseScreenshotsCore(uploadContext(db, { ip: "198.51.100.99" }), { images, turnstileToken: "ok", kvkkConsent: true })).ok).toBe(true);
    const nextHour = new Date(BASE_NOW.getTime() + 3_600_000);
    expect((await parseScreenshotsCore(uploadContext(db, { now: nextHour }), { images, turnstileToken: "ok", kvkkConsent: true })).ok).toBe(true);

    const keys = await db.select({ key: rateLimits.key }).from(rateLimits);
    expect(keys.every(({ key }) => !key.includes("198.51.100"))).toBe(true);
  });

  it("allows 3 submissions per IP per day", async () => {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const parsed = await parseOk([310 + attempt]);
      expect((await submitWrappedCore(submitContext(db), submitInput(parsed.draftToken))).result.ok).toBe(true);
    }
    const parsed = await parseOk([320]);
    const blocked = await submitWrappedCore(submitContext(db), submitInput(parsed.draftToken));
    expect(blocked.result).toMatchObject({ ok: false, error: { code: "rate_limited" } });
    expect(blocked.issuedToken).toBeNull();
  });
});

describe("refusals", () => {
  it("rejects failed turnstile without reading images and counts it toward the parse limit", async () => {
    const vision: VisionClient = { read: vi.fn() };
    const images = await screenshots(401);
    const result = await parseScreenshotsCore(uploadContext(db, { vision }), {
      images, turnstileToken: MOCK_TURNSTILE_FAIL_TOKEN, kvkkConsent: true,
    });
    expect(result).toMatchObject({ ok: false, error: { code: "turnstile_failed" } });
    expect(vision.read).not.toHaveBeenCalled();
    expect(await db.select().from(rateLimits)).toHaveLength(1);

    const parsed = await parseOk([402]);
    const submit = await submitWrappedCore(submitContext(db), submitInput(parsed.draftToken, { turnstileToken: "" }));
    expect(submit.result).toMatchObject({ ok: false, error: { code: "turnstile_failed" } });
    const rejected = await submitWrappedCore(submitContext(db), submitInput(parsed.draftToken, { turnstileToken: MOCK_TURNSTILE_FAIL_TOKEN }));
    expect(rejected.result).toMatchObject({ ok: false, error: { code: "turnstile_failed" } });
    expect(await eventCounts()).toMatchObject({ turnstile_fail: 3 });

    // 1 başarısız okuma + 1 başarılı okuma + 2 başarısız gönderim = 4; kalan 6 başarısız deneme kotayı doldurur.
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const failed = await parseScreenshotsCore(uploadContext(db, { vision }), { images, turnstileToken: MOCK_TURNSTILE_FAIL_TOKEN, kvkkConsent: true });
      expect(failed).toMatchObject({ ok: false, error: { code: "turnstile_failed" } });
    }
    const turnstile = { verify: vi.fn(mockTurnstileVerifier.verify) };
    const blocked = await parseScreenshotsCore(uploadContext(db, { vision, turnstile }), { images, turnstileToken: "ok", kvkkConsent: true });
    expect(blocked).toMatchObject({ ok: false, error: { code: "rate_limited" } });
    expect(turnstile.verify).not.toHaveBeenCalled();
    expect(vision.read).not.toHaveBeenCalled();
    const blockedSubmit = await submitWrappedCore(submitContext(db), submitInput(parsed.draftToken, { turnstileToken: MOCK_TURNSTILE_FAIL_TOKEN }));
    expect(blockedSubmit.result).toMatchObject({ ok: false, error: { code: "rate_limited" } });
    expect(await eventCounts()).toMatchObject({ turnstile_fail: 10, rate_limited: 2 });
  });

  it("passes the parse and submit actions to turnstile", async () => {
    const turnstile = { verify: vi.fn(mockTurnstileVerifier.verify) };
    const parsed = await parseOk([403], { turnstile });
    await submitWrappedCore(submitContext(db, { turnstile }), submitInput(parsed.draftToken));
    expect(turnstile.verify.mock.calls).toEqual([["ok", "parse"], ["ok", "submit"]]);
  });

  it("requires KVKK consent before parse and at submit", async () => {
    const vision: VisionClient = { read: vi.fn() };
    const refusedParse = await parseScreenshotsCore(uploadContext(db, { vision }), {
      images: await screenshots(410), turnstileToken: "ok", kvkkConsent: false,
    });
    expect(refusedParse).toMatchObject({ ok: false, error: { code: "consent_required" } });
    expect(vision.read).not.toHaveBeenCalled();
    expect(await db.select().from(rateLimits)).toHaveLength(0);

    const parsed = await parseOk([411]);
    const { result } = await submitWrappedCore(submitContext(db), submitInput(parsed.draftToken, { kvkkConsent: false }));
    expect(result).toMatchObject({ ok: false, error: { code: "consent_required" } });
    const missing = await submitWrappedCore(submitContext(db), submitInput(parsed.draftToken, { kvkkConsent: undefined }));
    expect(missing.result).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(await db.select().from(submissions)).toHaveLength(0);
  });

  it("keeps upload closed while the KVKK controller is not configured", async () => {
    const parsed = await parseOk([421]);
    vi.stubEnv("KVKK_CONTACT", "");
    expect(await parseScreenshotsCore(uploadContext(db), { images: await screenshots(422), turnstileToken: "ok", kvkkConsent: true }))
      .toMatchObject({ ok: false, error: { code: "upload_closed", message: "Yükleme henüz açılmadı." } });
    expect((await submitWrappedCore(submitContext(db), submitInput(parsed.draftToken))).result)
      .toMatchObject({ ok: false, error: { code: "upload_closed" } });
  });

  it("expires drafts after 30 minutes and rejects forged draft tokens", async () => {
    const parsed = await parseOk([431]);
    const [id] = parsed.draftToken.split(".");
    const forged = `${id}.${Buffer.alloc(32).toString("base64url")}`;
    expect((await submitWrappedCore(submitContext(db), submitInput(forged))).result)
      .toMatchObject({ ok: false, error: { code: "draft_expired" } });
    expect(await db.select().from(drafts)).toHaveLength(1);

    const late = new Date(BASE_NOW.getTime() + 30 * 60_000 + 1);
    expect((await submitWrappedCore(submitContext(db, { now: late }), submitInput(parsed.draftToken))).result)
      .toMatchObject({ ok: false, error: { code: "draft_expired" } });
    expect(await db.select().from(drafts)).toHaveLength(0);

    const valid = await parseOk([432]);
    expect((await submitWrappedCore(submitContext(db), submitInput(valid.draftToken))).result.ok).toBe(true);
  });

  it("deletes expired drafts at the start of a later parse, even a failed one", async () => {
    await parseOk([435]);
    const fresh = new Date(BASE_NOW.getTime() + 20 * 60_000);
    await parseOk([436], { now: fresh });
    expect(await db.select().from(drafts)).toHaveLength(2);

    const late = new Date(BASE_NOW.getTime() + 31 * 60_000);
    const failed = await parseScreenshotsCore(uploadContext(db, { now: late }), { images: [], turnstileToken: "ok", kvkkConsent: true });
    expect(failed).toMatchObject({ ok: false, error: { code: "no_images" } });
    const remaining = await db.select({ expiresAt: drafts.expiresAt }).from(drafts);
    expect(remaining.map(({ expiresAt }) => expiresAt.getTime())).toEqual([fresh.getTime() + 30 * 60_000]);

    const muchLater = new Date(BASE_NOW.getTime() + 2 * 3_600_000);
    const rejected = await submitWrappedCore(submitContext(db, { now: muchLater }), { draftToken: "x" });
    expect(rejected.result).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(await db.select().from(drafts)).toHaveLength(0);
  });

  it("returns the existing card when this device already submitted", async () => {
    const parsed = await parseOk([441]);
    const { issuedToken } = await submitWrappedCore(submitContext(db), submitInput(parsed.draftToken));
    if (!issuedToken) throw new Error("submit failed");
    const next = await parseOk([442]);
    const { result } = await submitWrappedCore(submitContext(db, { existingCardToken: issuedToken }), submitInput(next.draftToken));
    expect(result).toMatchObject({ ok: false, error: { code: "already_submitted", cardPath: cardPathFor(issuedToken) } });

    const stale = await submitWrappedCore(submitContext(db, { existingCardToken: "x".repeat(43) }), submitInput(next.draftToken));
    expect(stale.result.ok).toBe(true);
  });

  it("validates edited fields with Turkish field errors", async () => {
    const parsed = await parseOk([451]);
    const { result } = await submitWrappedCore(submitContext(db), submitInput(parsed.draftToken, {
      minutes: 600_000,
      topArtists: [],
      topTracks: [{ title: "x".repeat(121), artist: "Tarkan" }],
      classYear: "5",
    }));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe("invalid_input");
    expect(result.error.fieldErrors).toMatchObject({
      minutes: "Dakika en fazla 525.600 olabilir.",
      topArtists: "En az bir sanatçı gir.",
      "topTracks.0.title": "En fazla 120 karakter olabilir.",
      classYear: "Geçerli bir sınıf seç.",
    });

    const badFaculty = await submitWrappedCore(submitContext(db), submitInput(parsed.draftToken, { facultyId: "yok" }));
    expect(badFaculty.result).toMatchObject({ ok: false, error: { code: "invalid_input", fieldErrors: { facultyId: "Geçerli bir fakülte seç." } } });
    const punctuation = await submitWrappedCore(submitContext(db), submitInput(parsed.draftToken, { topArtists: ["!!!"] }));
    expect(punctuation.result).toMatchObject({ ok: false, error: { fieldErrors: { "topArtists.0": "Geçerli bir ad gir." } } });
  });

  it("reports vision failures and unreadable screenshots", async () => {
    const failing: VisionClient = { read: async () => { throw new VisionError("timeout"); } };
    expect(await parseScreenshotsCore(uploadContext(db, { vision: failing }), { images: await screenshots(461), turnstileToken: "ok", kvkkConsent: true }))
      .toMatchObject({ ok: false, error: { code: "vision_failed" } });

    const empty: VisionClient = {
      read: async () => ({ cards: ["unknown"], topArtists: [], topTracks: [], minutes: null, topGenre: null, year: null, confidence: "low" }),
    };
    expect(await parseScreenshotsCore(uploadContext(db, { vision: empty }), { images: await screenshots(462), turnstileToken: "ok", kvkkConsent: true }))
      .toMatchObject({ ok: false, error: { code: "nothing_read" } });

    const corrupt = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])]);
    expect(await parseScreenshotsCore(uploadContext(db), { images: [corrupt], turnstileToken: "ok", kvkkConsent: true }))
      .toMatchObject({ ok: false, error: { code: "image_unreadable", imageIndex: 0 } });

    const failEvents = await db.select({ meta: events.meta }).from(events).where(eq(events.type, "parse_fail"));
    expect(failEvents.map(({ meta }) => meta.reason).sort()).toEqual(["image_unreadable", "nothing_read", "vision_timeout"]);
    expect(await db.select().from(drafts)).toHaveLength(0);
  });

  it("warns about old Wrapped years and low confidence", async () => {
    const old: VisionClient = {
      read: async () => ({
        cards: ["top_artists"], topArtists: ["A", "B", "C", "D", "E"], topTracks: [], minutes: 100, topGenre: null, year: 2024, confidence: "low",
      }),
    };
    const parsed = await parseOk([471], { vision: old });
    expect(parsed.warnings).toEqual(["old_year", "low_confidence", "missing_fields"]);
  });
});
