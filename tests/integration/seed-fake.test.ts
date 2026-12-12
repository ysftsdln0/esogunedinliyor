import { afterAll, describe, expect, it } from "vitest";
import { asc, count, desc, eq, max, min } from "drizzle-orm";
import { REVEAL_AT } from "../../src/config/site";
import { seedFakeData } from "../../scripts/seed-fake-data";
import { artists, events, submissions, tracks } from "../../src/server/schema";
import { computeCampusStats, computePersonalStats } from "../../src/server/stats";
import { GROUP_MINIMUM, ORG_GROUP_MINIMUM } from "../../src/server/stats-math";
import { clearStatsFixtures, connectTestDb } from "./database";

const { db, close } = connectTestDb();
const reveal = new Date(REVEAL_AT);

afterAll(async () => {
  await clearStatsFixtures(db);
  await close();
});

describe("synthetic data on PostgreSQL", () => {
  it.each([1500, 5000])("preserves stats invariants at %i submissions", async (size) => {
    await clearStatsFixtures(db);
    await seedFakeData(db, { count: size, seed: 42 });

    const start = performance.now();
    const campus = await computeCampusStats(db, reveal);
    const elapsed = performance.now() - start;
    console.info(`computeCampusStats (${size} gönderim): ${elapsed.toFixed(1)} ms`);
    if (size === 5000) expect(elapsed).toBeLessThan(500);

    const [[artistCount], [trackCount], [flagged], [eventDates], facultyCounts] = await Promise.all([
      db.select({ value: count() }).from(artists),
      db.select({ value: count() }).from(tracks),
      db.select({ value: count() }).from(submissions).where(eq(submissions.flagged, true)),
      db.select({ first: min(events.createdAt), last: max(events.createdAt) }).from(events),
      db.select({ id: submissions.facultyId, participants: count() })
        .from(submissions).where(eq(submissions.flagged, false)).groupBy(submissions.facultyId),
    ]);
    expect(artistCount.value).toBe(400);
    expect(trackCount.value).toBe(1500);
    expect(flagged.value / size).toBeCloseTo(0.03, 2);
    expect(campus.participants).toBe(size - flagged.value);
    expect(campus.avgMinutes).toBeGreaterThanOrEqual(25_000);
    expect(campus.avgMinutes).toBeLessThanOrEqual(35_000);
    expect((eventDates.last?.getTime() ?? 0) - (eventDates.first?.getTime() ?? 0))
      .toBeGreaterThan(24 * 60 * 60 * 1000);
    // İki küçük fakülte 5–9 kişidir: genel eşiğin (10) altında ama fakülte eşiğinde (5) yayımlanır.
    const small = facultyCounts.filter(({ participants }) => participants < GROUP_MINIMUM);
    expect(small).toHaveLength(2);
    expect(small.every(({ participants }) => participants >= ORG_GROUP_MINIMUM)).toBe(true);
    expect(campus.faculties.map(({ id }) => id).sort())
      .toEqual(facultyCounts.filter(({ participants }) => participants >= ORG_GROUP_MINIMUM).map(({ id }) => id).sort());
    expect(campus.nicheArtists).toHaveLength(8);
    expect(campus.nicheArtists.every(({ listeners }) => listeners === 1 || listeners === 2)).toBe(true);

    for (const top of [campus.topArtists, campus.topTracks]) {
      expect(top).toHaveLength(10);
      expect(top.map(({ rank }) => rank)).toEqual(Array.from({ length: 10 }, (_, i) => i + 1));
      expect(top.map(({ listeners }) => listeners))
        .toEqual(top.map(({ listeners }) => listeners).sort((a, b) => b - a));
      for (const { topListShare, listeners } of top) {
        expect(topListShare).toBe(listeners / campus.participants);
        expect(topListShare).toBeGreaterThan(0);
        expect(topListShare).toBeLessThanOrEqual(1);
      }
    }
    expect(campus.topArtists.every(({ name }) => /^Sanatçı \d{3}$/.test(name))).toBe(true);
    expect(campus.genres.reduce((sum, genre) => sum + genre.share, 0)).toBeCloseTo(1, 10);

    const people = await db.select({ id: submissions.id }).from(submissions)
      .where(eq(submissions.flagged, false)).orderBy(desc(submissions.minutes)).limit(5);
    for (const { id } of people) {
      const person = await computePersonalStats(db, id, reveal);
      expect(person).not.toBeNull();
      if (!person) throw new Error("Sentetik kişisel kart bulunamadı.");
      for (const percentile of [person.listenerTopPercent, person.tasteDistinctTopPercent]) {
        expect(percentile).toBeGreaterThanOrEqual(1);
        expect(percentile).toBeLessThanOrEqual(100);
      }
    }
  });

  it("replays the same seed and resets synthetic rows only", async () => {
    await clearStatsFixtures(db);
    await db.insert(submissions).values({ minutes: 40, facultyId: "tip", tokenHash: Buffer.alloc(32), entryMethod: "manual" });

    const first = await seedFakeData(db, { count: 24, seed: 99 });
    expect(first.inserted).toBe(24);
    const before = await db.select().from(submissions).orderBy(asc(submissions.id));
    expect((await seedFakeData(db, { count: 24, seed: 99 })).inserted).toBe(0);
    await seedFakeData(db, { count: 24, seed: 99, reset: true });
    expect(await db.select().from(submissions).orderBy(asc(submissions.id))).toEqual(before);
  });
});
