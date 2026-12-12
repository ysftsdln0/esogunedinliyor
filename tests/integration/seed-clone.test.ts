import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { count, eq, sql } from "drizzle-orm";
import { REVEAL_AT } from "../../src/config/site";
import { cloneSubmissions, undoClones } from "../../scripts/seed-clone-data";
import { CLONE_PREFIX, compareViews } from "../../scripts/seed-clone-plan";
import { seedFakeData } from "../../scripts/seed-fake-data";
import { artists, events, submissions, submissionArtists, submissionTracks, tracks } from "../../src/server/schema";
import { computeCampusStats } from "../../src/server/stats";
import { clearStatsFixtures, connectTestDb } from "./database";

const { db, close } = connectTestDb();
const now = new Date(Date.parse(REVEAL_AT) + 60 * 60 * 1000);
const silent = () => undefined;
const isClone = sql`${submissions.id}::text like ${`${CLONE_PREFIX}%`}`;

async function cloneCount() {
  const [{ value }] = await db.select({ value: count() }).from(submissions).where(isClone);
  return value;
}

beforeAll(async () => {
  await clearStatsFixtures(db);
  await seedFakeData(db, { count: 400, seed: 42 });
});

afterAll(async () => {
  await clearStatsFixtures(db);
  await close();
});

describe("seed:clone on PostgreSQL", { timeout: 120_000 }, () => {
  it("dry-run reports a passing gate and leaves the database untouched", async () => {
    const original = await computeCampusStats(db, now);
    const report = await cloneSubmissions(db, { count: original.participants * 2, seed: 7, commit: false, maxAttempts: 20, now, log: silent });

    expect(report.committed).toBe(false);
    expect(report.diffs).toEqual([]);
    expect(report.after.participants).toBe(original.participants + report.inserted);
    expect(await cloneCount()).toBe(0);
    expect(await computeCampusStats(db, now)).toEqual(original);
  });

  it("commits clones that keep every published ranking, then undo restores the exact stats", async () => {
    const original = await computeCampusStats(db, now);
    const [{ value: eventsBefore }] = await db.select({ value: count() }).from(events);
    const report = await cloneSubmissions(db, {
      count: original.participants * 2, seed: 7, commit: true, maxAttempts: 20, now, log: silent,
    });
    expect(report.committed).toBe(true);
    expect(report.inserted).toBe(original.participants * 2);
    expect(await cloneCount()).toBe(report.inserted);

    const cloned = await computeCampusStats(db, now);
    expect(cloned.participants).toBe(original.participants + report.inserted);
    expect(cloned.participants).toBeGreaterThan(original.participants * 2);
    expect(compareViews(original, cloned)).toEqual([]);
    expect(cloned.topArtists.map(({ name }) => name)).toEqual(original.topArtists.map(({ name }) => name));
    expect(cloned.topTracks.map(({ title }) => title)).toEqual(original.topTracks.map(({ title }) => title));
    expect(cloned.genres.map(({ name }) => name)).toEqual(original.genres.map(({ name }) => name));
    expect(cloned.faculties.map(({ id, topArtist }) => [id, topArtist]))
      .toEqual(original.faculties.map(({ id, topArtist }) => [id, topArtist]));
    expect(cloned.departments.map(({ id, topArtist }) => [id, topArtist]))
      .toEqual(original.departments.map(({ id, topArtist }) => [id, topArtist]));
    expect(cloned.nicheArtists).toEqual(original.nicheArtists);

    const [clone] = await db.select().from(submissions).where(isClone).limit(1);
    expect(clone).toMatchObject({
      flagged: false, entryMethod: "ocr", ocrCorrections: 0, contentHash: null, firstName: null, lastName: null,
    });
    expect(clone.createdAt.getTime()).toBeLessThanOrEqual(now.getTime());
    expect(clone.tokenHash).toHaveLength(32);
    const [{ value: eventsAfter }] = await db.select({ value: count() }).from(events);
    expect(eventsAfter).toBe(eventsBefore);

    await expect(cloneSubmissions(db, { count: 10, seed: 1, commit: true, maxAttempts: 1, now, log: silent }))
      .rejects.toThrow(/zaten \d+ klon/);

    const dryUndo = await undoClones(db, { commit: false });
    expect(dryUndo).toMatchObject({ committed: false, deleted: report.inserted });
    expect(await cloneCount()).toBe(report.inserted);

    const undo = await undoClones(db, { commit: true });
    expect(undo).toMatchObject({ committed: true, deleted: report.inserted });
    expect(await cloneCount()).toBe(0);
    const orphanArtists = await db.select({ value: count() }).from(submissionArtists)
      .leftJoin(submissions, eq(submissions.id, submissionArtists.submissionId))
      .where(sql`${submissions.id} is null`);
    const orphanTracks = await db.select({ value: count() }).from(submissionTracks)
      .leftJoin(submissions, eq(submissions.id, submissionTracks.submissionId))
      .where(sql`${submissions.id} is null`);
    expect([orphanArtists[0].value, orphanTracks[0].value]).toEqual([0, 0]);
    expect(await computeCampusStats(db, now)).toEqual(original);
  });

  it("rolls back every attempt and fails when no clone set can keep the rankings", async () => {
    await clearStatsFixtures(db);
    // A ve B sanatçıları, T1 ve T2 şarkıları 5'er dinleyiciyle berabere; eşitlikte kimlik
    // sırası A > B ve T1 > T2. A dinleyenler T2'yi, B dinleyenler T1'i seçer. Tek bir klon
    // hangi kaynaktan gelirse gelsin iki sıralamadan birini bozar.
    const artistA = "a0000000-0000-4000-8000-000000000001";
    const artistB = "a0000000-0000-4000-8000-000000000002";
    const track1 = "b0000000-0000-4000-8000-000000000001";
    const track2 = "b0000000-0000-4000-8000-000000000002";
    await db.insert(artists).values([
      { id: artistA, name: "Sanatçı A", nameNorm: "sanatci a" },
      { id: artistB, name: "Sanatçı B", nameNorm: "sanatci b" },
    ]);
    await db.insert(tracks).values([
      { id: track1, title: "Şarkı 1", titleNorm: "sarki 1", artistId: artistB },
      { id: track2, title: "Şarkı 2", titleNorm: "sarki 2", artistId: artistA },
    ]);
    const rows = await db.insert(submissions).values(Array.from({ length: 10 }, (_, i) => ({
      tokenHash: Buffer.alloc(32, i + 1), facultyId: "tip", minutes: 10_000 + i, entryMethod: "ocr" as const,
      createdAt: new Date("2026-11-27T12:00:00Z"),
    }))).returning({ id: submissions.id });
    await db.insert(submissionArtists).values(rows.map(({ id }, i) => ({ submissionId: id, rank: 1, artistId: i < 5 ? artistA : artistB })));
    await db.insert(submissionTracks).values(rows.map(({ id }, i) => ({ submissionId: id, rank: 1, trackId: i < 5 ? track2 : track1 })));

    const original = await computeCampusStats(db, now);
    expect(original.topArtists.map(({ name }) => name)).toEqual(["Sanatçı A", "Sanatçı B"]);
    expect(original.topTracks.map(({ title }) => title)).toEqual(["Şarkı 1", "Şarkı 2"]);
    const lines: string[] = [];
    await expect(cloneSubmissions(db, {
      count: 1, seed: 1, commit: true, maxAttempts: 3, now, log: (line) => lines.push(line),
    })).rejects.toThrow(/3 denemede .* hiçbir şey yazılmadı/);
    expect(lines.filter((line) => line.includes("reddedildi"))).toHaveLength(3);
    expect(lines.at(-1)).toContain("geri alındı");
    expect(await cloneCount()).toBe(0);
    expect(await computeCampusStats(db, now)).toEqual(original);
  });
});
