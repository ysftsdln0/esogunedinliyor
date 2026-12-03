import { randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RATE_LIMITS, consumeRateLimit } from "../../src/server/rate-limit";
import { cleanupExpiredData } from "../../src/server/retention";
import {
  botCheckReplays, events, rateLimits, submissionArtists, submissions, submissionTracks, artists, tracks,
} from "../../src/server/schema";
import { lockSubmissions } from "../../src/server/submit-lock";
import { advisoryWaiters, connectTestDb, waitFor } from "./database";
import { stubUploadEnv } from "./upload-fixtures";

const { db, close } = connectTestDb();
const now = new Date("2027-12-08T00:00:00Z");
const day = 86_400_000;
const ago = (ms: number) => new Date(now.getTime() - ms);

beforeEach(async () => {
  await db.execute(sql`truncate rate_limits, events, bot_check_replays, cover_previews,
    submission_artists, submission_tracks, submissions, tracks, artists`);
});
afterEach(() => {
  vi.unstubAllEnvs();
});
afterAll(close);

describe("scheduled data retention", () => {
  it.each(Object.entries(RATE_LIMITS))("honors the %s rate-limit window", async (bucket, { windowMs }) => {
    const key = `${bucket}:test`;
    const expired = { key, windowStart: ago(windowMs + 1), count: 1 };
    const boundary = { key, windowStart: ago(windowMs), count: 1 };
    const active = { key, windowStart: ago(windowMs - 1), count: 1 };
    await db.insert(rateLimits).values([expired, boundary, active]);
    await cleanupExpiredData(db, now);
    expect(await db.select().from(rateLimits)).toEqual([active]);
  });

  it("takes the submit lock before pruning rate limits, so a submission at the day boundary cannot deadlock it", async () => {
    stubUploadEnv();
    const ip = "198.51.100.7";
    // Gönderim gün bitmeden başladı; temizlik gün döndüğünde bu sayacı süresi dolmuş sayar.
    const submittedAt = ago(1);
    await consumeRateLimit(db, "submit", ip, submittedAt);

    let cleanup: Promise<PromiseSettledResult<void>[]> | undefined;
    await db.transaction(async (tx) => {
      await lockSubmissions(tx);
      cleanup = Promise.allSettled([cleanupExpiredData(db, now)]);
      await waitFor(async () => await advisoryWaiters(db) > 0);
      // Kilitte bekleyen temizlik sayaca dokunmamış olmalı; dokunduysa bu upsert deadlock olur.
      await consumeRateLimit(tx, "submit", ip, submittedAt);
    });

    expect(await cleanup).toEqual([{ status: "fulfilled", value: undefined }]);
    expect(await db.select().from(rateLimits)).toEqual([]);
  });

  it("forgets used ALTCHA signatures once their challenge has expired", async () => {
    const active = { signatureHash: randomBytes(32), expiresAt: new Date(now.getTime() + 1) };
    await db.insert(botCheckReplays).values([
      { signatureHash: randomBytes(32), expiresAt: ago(1) },
      { signatureHash: randomBytes(32), expiresAt: now },
      active,
    ]);
    await cleanupExpiredData(db, now);
    expect(await db.select().from(botCheckReplays)).toEqual([active]);
  });

  it("deletes events at 30 days and keeps newer ones", async () => {
    const [, , recent] = await db.insert(events).values([
      { type: "parse_fail", createdAt: ago(30 * day + 1) },
      { type: "parse_fail", createdAt: ago(30 * day) },
      { type: "parse_ok", createdAt: ago(30 * day - 1) },
    ]).returning({ id: events.id });
    await cleanupExpiredData(db, now);
    expect(await db.select({ id: events.id }).from(events)).toEqual([recent]);
  });

  it("deletes year-old submissions with their content fingerprint, artists and tracks", async () => {
    const template = { facultyId: "fen", minutes: 1000, entryMethod: "ocr" as const, ocrCorrections: 1 };
    const fingerprint = randomBytes(32);
    const [expired, active] = await db.insert(submissions).values([
      { ...template, tokenHash: randomBytes(32), contentHash: fingerprint, createdAt: ago(365 * day) },
      { ...template, tokenHash: randomBytes(32), contentHash: randomBytes(32), createdAt: ago(365 * day - 1) },
    ]).returning({ id: submissions.id });
    const [{ id: artistId }] = await db.insert(artists)
      .values({ name: "Retention Artist", nameNorm: "retention artist" }).returning();
    const [{ id: trackId }] = await db.insert(tracks)
      .values({ title: "Retention Track", titleNorm: "retention track", artistId }).returning();
    await db.insert(submissionArtists).values({ submissionId: expired.id, artistId, rank: 1 });
    await db.insert(submissionTracks).values({ submissionId: expired.id, trackId, rank: 1 });

    await cleanupExpiredData(db, now);
    expect(await db.select({ id: submissions.id }).from(submissions)).toEqual([active]);
    // Parmak izi satırla birlikte gittiği için aynı içerik yeniden gönderilebilir.
    await db.insert(submissions).values({ ...template, tokenHash: randomBytes(32), contentHash: fingerprint, createdAt: now });
    expect(await db.select().from(submissionArtists)).toEqual([]);
    expect(await db.select().from(submissionTracks)).toEqual([]);
  });

  it("deletes the optional submitter name together with the year-old submission", async () => {
    const template = { facultyId: "fen", minutes: 1000, entryMethod: "manual" as const };
    await db.insert(submissions).values([
      { ...template, tokenHash: randomBytes(32), firstName: "Saklamaz", lastName: "Süreaşan", createdAt: ago(365 * day) },
      { ...template, tokenHash: randomBytes(32), firstName: "Kalır", lastName: null, createdAt: ago(365 * day - 1) },
    ]);

    await cleanupExpiredData(db, now);
    expect(await db.select({ firstName: submissions.firstName, lastName: submissions.lastName }).from(submissions))
      .toEqual([{ firstName: "Kalır", lastName: null }]);
  });
});
