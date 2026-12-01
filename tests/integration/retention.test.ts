import { randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { RATE_LIMITS } from "../../src/server/rate-limit";
import { cleanupExpiredData } from "../../src/server/retention";
import {
  drafts, events, imageHashes, rateLimits, submissionArtists, submissions, submissionTracks, artists, tracks,
} from "../../src/server/schema";
import { connectTestDb } from "./database";

const { db, close } = connectTestDb();
const now = new Date("2027-12-08T00:00:00Z");
const day = 86_400_000;
const ago = (ms: number) => new Date(now.getTime() - ms);

beforeEach(async () => {
  await db.execute(sql`truncate drafts, rate_limits, events, image_hashes,
    submission_artists, submission_tracks, submissions, tracks, artists`);
});
afterAll(close);

describe("scheduled data retention", () => {
  it("deletes expired drafts, including the exact expiry boundary", async () => {
    const [expired, boundary, active] = await db.insert(drafts).values([
      { payload: {}, hashes: [], expiresAt: ago(1) },
      { payload: {}, hashes: [], expiresAt: now },
      { payload: {}, hashes: [], expiresAt: ago(-1) },
    ]).returning({ id: drafts.id });
    await cleanupExpiredData(db, now);
    const remaining = await db.select({ id: drafts.id }).from(drafts);
    expect(remaining).toEqual([active]);
    expect(remaining).not.toContainEqual(expired);
    expect(remaining).not.toContainEqual(boundary);
  });

  it.each(Object.entries(RATE_LIMITS))("honors the %s rate-limit window", async (bucket, { windowMs }) => {
    const key = `${bucket}:test`;
    const expired = { key, windowStart: ago(windowMs + 1), count: 1 };
    const boundary = { key, windowStart: ago(windowMs), count: 1 };
    const active = { key, windowStart: ago(windowMs - 1), count: 1 };
    await db.insert(rateLimits).values([expired, boundary, active]);
    await cleanupExpiredData(db, now);
    expect(await db.select().from(rateLimits)).toEqual([active]);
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

  it("deletes year-old fingerprints, including legacy unlinked rows", async () => {
    await db.insert(imageHashes).values([
      { hash: BigInt(1), createdAt: ago(365 * day + 1) },
      { hash: BigInt(2), createdAt: ago(365 * day) },
      { hash: BigInt(3), createdAt: ago(365 * day - 1) },
    ]);
    await cleanupExpiredData(db, now);
    expect(await db.select({ hash: imageHashes.hash }).from(imageHashes)).toEqual([{ hash: BigInt(3) }]);
  });

  it("deletes year-old submissions and cascades their fingerprints, artists and tracks", async () => {
    const template = { facultyId: "fen", minutes: 1000 };
    const [expired, active] = await db.insert(submissions).values([
      { ...template, tokenHash: randomBytes(32), createdAt: ago(365 * day) },
      { ...template, tokenHash: randomBytes(32), createdAt: ago(365 * day - 1) },
    ]).returning({ id: submissions.id });
    const [{ id: artistId }] = await db.insert(artists)
      .values({ name: "Retention Artist", nameNorm: "retention artist" }).returning();
    const [{ id: trackId }] = await db.insert(tracks)
      .values({ title: "Retention Track", titleNorm: "retention track", artistId }).returning();
    await db.insert(submissionArtists).values({ submissionId: expired.id, artistId, rank: 1 });
    await db.insert(submissionTracks).values({ submissionId: expired.id, trackId, rank: 1 });
    await db.insert(imageHashes).values([
      { hash: BigInt(1), submissionId: expired.id, createdAt: now },
      { hash: BigInt(2), submissionId: active.id, createdAt: now },
    ]);

    await cleanupExpiredData(db, now);
    expect(await db.select({ id: submissions.id }).from(submissions)).toEqual([active]);
    expect(await db.select({ hash: imageHashes.hash }).from(imageHashes)).toEqual([{ hash: BigInt(2) }]);
    expect(await db.select().from(submissionArtists)).toEqual([]);
    expect(await db.select().from(submissionTracks)).toEqual([]);
  });
});
